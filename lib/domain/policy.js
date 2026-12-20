import { ERRORS, fail } from './errors.js';
import { isQaMember, isReviewerMember } from './member-profile.js';

/** @typedef {{ kind: 'human'|'agent'|'system', memberId?: string }} Actor */

/** Member statuses allowed to hold work or review; failed members are out. */
export const ACTIVE_MEMBER_STATUSES = Object.freeze(['provisioning', 'running', 'idle']);
/** 停摆、等 Human 恢复的成员状态（模型报错、会话坏了）；退役 retired 是有意离队，不在此列。 */
export const STALLED_MEMBER_STATUSES = Object.freeze(['failed', 'unavailable']);

/**
 * The single authority for "which Agent may review this Task" (INV-04/Q-05):
 * active, not the current assignee, never a past claimant. QA-required Tasks
 * narrow candidates to QA members. The command layer additionally resolves the
 * acting member; Human review is the fallback (policy reasons live in
 * reviewEligibility below).
 */
/** 项目主理人（账本 owner）的成员 id；一个账本一个项目。 */
export function projectOwnerId(state) {
	const project = Object.values(state?.projects ?? {})[0];
	return project?.ownerMemberId ?? project?.ownerId ?? null;
}

/**
 * 主理人只调度交付，不核对产出（用户 2026-11-18）：项目 owner 或团队里职责是 lead 的成员。
 * 他们不进验收候选，也不能对别人的产出验收/退回——内容核对整体归验收人。
 */
export function isLeadMember(member, state) {
	if (member?.kind !== 'agent') return false;
	if (member.duty === 'lead') return true;
	const owner = projectOwnerId(state);
	return owner !== null && member.id === owner;
}

/** 双人试跑由负责人复核首发卡。加了验收岗位后回到独立 QA。 */
export function leadReviewBlocked(state, member, task) {
	if (!isLeadMember(member, state)) return false;
	const project = Object.values(state?.projects ?? {})[0];
	return !(project?.blueprint && task?.blueprintRun && task.qaRequired !== true && member.id === projectOwnerId(state));
}

export function isReviewCandidate(member, task, state = null) {
	if (member?.kind !== 'agent' || task.irreversible === true) return false;
	if (state !== null && leadReviewBlocked(state, member, task)) return false;
	if (!ACTIVE_MEMBER_STATUSES.includes(member.status)) return false;
	if (member.id === task.assigneeId) return false;
	if (Array.isArray(task.claimHistory) && task.claimHistory.includes(member.id)) return false;
	if (task.qaRequired === true && !isQaMember(member)) return false;
	return true;
}

/** 必须人工确认，或没有任何符合独立验收条件的成员。暂时在忙不改变资格。 */
export function needsHumanQa(state, task) {
	return !!task && (task.irreversible === true || !Object.values(state.members ?? {}).some(member => isReviewCandidate(member, task, state)));
}

/**
 * Ranked review candidates for the Waker: QA first, then reviewer roles,
 * then any other eligible Agent. Older members win ties.
 */
export function eligibleReviewers(state, task) {
	if (task === undefined || task === null) return [];
	const candidates = Object.values(state.members ?? {}).filter((member) => isReviewCandidate(member, task, state));
	const rank = (member) => (isQaMember(member) ? 0 : isReviewerMember(member) ? 1 : 2);
	return candidates.sort((a, b) => rank(a) - rank(b) || String(a.createdAt).localeCompare(String(b.createdAt)));
}

/** 按入队先后排：createdAt，其次 id（稳定，不随状态抖动）。 */
const byJoin = (a, b) => String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')) || String(a.id).localeCompare(String(b.id));

/**
 * 团队里干活的两类人（配对、空闲派活共用这一份判定）：在岗（provisioning/running/idle）、不是主理人的 Agent，
 * 验收人（isQaMember）归 qas，其余归 developers；各按入队先后排。
 * 停摆的（failed / unavailable：模型报错、会话坏了，等 Human 恢复）另列 stalled，不参与配对和派活；
 * 退役（retired）是有意离队，不算。
 * @returns {{ developers: any[], qas: any[], stalled: { developers: any[], qas: any[] } }}
 */
export function teamRoles(state) {
	const agents = Object.values(state?.members ?? {})
		.filter((member) => member?.kind === 'agent' && !isLeadMember(member, state));
	const split = (members) => ({
		developers: members.filter((member) => !isQaMember(member)).sort(byJoin),
		qas: members.filter((member) => isQaMember(member)).sort(byJoin),
	});
	return {
		...split(agents.filter((member) => ACTIVE_MEMBER_STATUSES.includes(member.status))),
		stalled: split(agents.filter((member) => STALLED_MEMBER_STATUSES.includes(member.status))),
	};
}

/**
 * 开发↔验收默认搭档。实际交单还要看当时的空闲人员，已分配的验收不随名册重新配对。
 *
 * 开发 = 在岗的 Agent 里既不是主理人也不是验收人的；验收 = 在岗的验收人（isQaMember）。两边各按入队先后排，
 * 第 i 个开发配第 (i mod 验收人数) 个验收：验收人数 = 开发数时严格 1:1；只有 1 个验收人时所有开发都配给他；
 * 验收人少于开发时尽量平均。新加的人排在队尾，已有配对不变。
 * @returns {Map<string, string>} 开发 memberId → 验收 memberId；没有验收人时为空
 */
export function reviewPairs(state) {
	const { developers, qas } = teamRoles(state);
	const pairs = new Map();
	if (qas.length === 0) return pairs;
	developers.forEach((developer, index) => pairs.set(developer.id, qas[index % qas.length].id));
	return pairs;
}

// 新交单的 null 表示暂未分配，不能回落到静态配对。旧账本和蓝图试跑保留原规则。
export function pairedReviewer(state, task) {
	if (task === undefined || task === null) return undefined;
	if (task.status === 'pending_acceptance' && Object.hasOwn(task, 'reviewTargetId')) {
		const assigned = task.reviewTargetId && state.members?.[task.reviewTargetId];
		return assigned && isReviewCandidate(assigned, task, state) ? assigned : undefined;
	}
	const pairedId = reviewPairs(state).get(task.assigneeId);
	const paired = pairedId === undefined ? undefined : state.members?.[pairedId];
	if (paired !== undefined && isReviewCandidate(paired, task, state)) return paired;
	return eligibleReviewers(state, task)[0];
}

/** 只规划尚未占到验收人的版本。先保留在审任务，再按交付顺序为每位空闲成员分一张。 */
export function reviewAssignments(state, inTurn, submission) {
	const busy = new Set();
	const nextWork = new Set();
	const awaiting = new Set();
	const waiting = [];
	for (const task of Object.values(state.tasks ?? {})) {
		if (task.tombstone || task.id === submission?.id) continue;
		if (task.status === 'pending_acceptance') {
			awaiting.add(task.assigneeId);
			if (task.irreversible) continue;
			const assigned = pairedReviewer(state, task);
			if (assigned) busy.add(assigned.id);
			else if (Object.hasOwn(task, 'reviewTargetId')) waiting.push(task);
		} else if (task.status === 'in_progress') {
			busy.add(task.assigneeId);
		} else if (task.status === 'pending' && dependenciesDone(task, state.tasks)) nextWork.add(task.assigneeId);
	}
	// 自己交付的卡待验收期间不能认领下一卡，仍可独立核对他人的交付。
	// 若把这类尚不能开工的待办也算在执行，双方都带下一卡时就会彼此等死。
	if (submission) awaiting.add(submission.assigneeId);
	for (const id of nextWork) if (!awaiting.has(id)) busy.add(id);
	waiting.sort((a,b) => a.submittedSeq - b.submittedSeq || a.submittedAt - b.submittedAt || a.number - b.number);
	if (submission && !submission.irreversible) waiting.push(submission);
	const result = new Map();
	if (!waiting.length) return result;
	const pairs = reviewPairs(state);
	for (const task of waiting) {
		const free = eligibleReviewers(state, task).filter(member => !busy.has(member.id)
			&& member.status !== 'provisioning' && !(member.sessionId && inTurn?.(member.sessionId)));
		// 返工优先找熟悉上一次结论的人。强制 QA 卡的候选集已经过资格和经手历史检查。
		const preferred = task.lastReview?.reviewerId ?? pairs.get(task.assigneeId);
		const reviewer = free.find(member => member.id === preferred) ?? free[0];
		if (!reviewer) continue;
		result.set(task.id, reviewer.id);
		busy.add(reviewer.id);
	}
	return result;
}

export function isHuman(actor) {
	return actor?.kind === 'human';
}

export function memberIdOf(actor) {
	return actor?.memberId ?? null;
}

export function assertRevision(task, expectedRevision) {
	if (expectedRevision === undefined || expectedRevision === null) return;
	if (task.revision !== expectedRevision) {
		fail(ERRORS.REVISION, `task ${task.id} revision ${String(expectedRevision)} is stale; current is ${String(task.revision)}`, {
			details: { taskId: task.id, expectedRevision, currentRevision: task.revision },
		});
	}
}

export function isOwnerOrHuman(task, actor) {
	return isHuman(actor) || (memberIdOf(actor) !== null && task.ownerId === memberIdOf(actor));
}

export function assertOwnerOrHuman(task, actor) {
	if (!isOwnerOrHuman(task, actor)) {
		fail(ERRORS.UNAUTHORIZED, 'only the accountable owner or Human may perform this action', {
			details: { taskId: task.id, ownerId: task.ownerId, actor: memberIdOf(actor) },
		});
	}
}

export function assertAssignee(task, actor) {
	if (memberIdOf(actor) === null || task.assigneeId !== memberIdOf(actor)) {
		fail(ERRORS.UNAUTHORIZED, 'only the current assignee may perform this action', {
			details: { taskId: task.id, assigneeId: task.assigneeId, actor: memberIdOf(actor) },
		});
	}
}

/**
 * 写入范围（用户 2026-11-20：多人并行写代码要防互相覆盖）。范围是工作区里的相对路径——文件或目录，
 * `/` 或 `\` 分隔都行，末尾的 `/`、`/*`、`/**` 视为整个目录；`.` 或空串是整个工作区。比较不分大小写
 * （Windows 工作区）。两个范围重叠 = 一个是另一个本身或其下级。
 */
export function normalizeScope(scope) {
	const text = String(scope ?? '').trim().replace(/\\/g, '/').normalize('NFC');
	// 工作区之外的路径无法证明相互独立。不同平台的绝对路径、盘符和 UNC 都保守互斥。
	if (text.startsWith('/') || text.includes(':') || /^~(?:\/|$)/.test(text)) return '';
	const parts = [];
	let glob = false;
	for (const part of text.split('/')) {
		if (!part || part === '.') continue;
		if (part === '..') {
			if (!parts.length || glob) return '';
			parts.pop();
		} else if (/[. ]$/.test(part)) {
			// Windows 可能忽略段尾的点或空格。
			return '';
		} else if (/[*?]/.test(part)) {
			glob = true; // 通配符只保留可确定的目录前缀。
		} else if (!glob) {
			parts.push(part.toLowerCase());
		}
	}
	return parts.join('/');
}

export function scopesOverlap(left, right) {
	const a = normalizeScope(left);
	const b = normalizeScope(right);
	if (a === '' || b === '') return true;
	return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

/** 计划、同批派发和实际认领共用写范围判定。调用方决定需要比较哪些卡。 */
export function overlappingWrites(mine, others) {
	if (!mine?.length || !others?.length) return undefined;
	for (const theirs of others) {
		const hit = mine.find(scope => scopesOverlap(scope, theirs));
		if (hit !== undefined) return { mine: hit, theirs };
	}
	return undefined;
}

/**
 * 这张卡的写入范围和别人正在做（in_progress）的卡重叠：返回第一张冲突卡与重叠的那对范围；没声明范围的卡不参与判定。
 * @returns {{ task: any, mine: string, theirs: string } | undefined}
 */
export function writeScopeConflict(task, tasksById) {
	const mine = task?.writeScopes ?? [];
	if (mine.length === 0) return undefined;
	for (const other of Object.values(tasksById ?? {})) {
		if (other === task || other.id === task.id || other.status !== 'in_progress' || other.tombstone === true) continue;
		const conflict = overlappingWrites(mine, other.writeScopes);
		if (conflict) return { task: other, ...conflict };
	}
	return undefined;
}

export function dependenciesDone(task, tasksById) {
	return (task.blockedBy ?? []).every((id) => tasksById?.[id]?.status === 'done');
}

export function memberHasInProgress(tasksById, memberId) {
	if (memberId === null) return undefined;
	return Object.values(tasksById ?? {}).find((candidate) => candidate.assigneeId === memberId && candidate.status === 'in_progress');
}

/** A member must not start the next Task while their previous Task awaits QA. */
export function memberHasPendingAcceptance(tasksById, memberId) {
	if (memberId === null) return undefined;
	return Object.values(tasksById ?? {}).find((candidate) => candidate.assigneeId === memberId && candidate.status === 'pending_acceptance');
}

/**
 * A reviewer is eligible when the task is in pending_acceptance and the
 * reviewer never claimed it (Agent) or is Human. Human self-accept is allowed
 * but must be recorded as non-independent.
 */
export function reviewEligibility(task, actor) {
	if (task.status !== 'pending_acceptance') {
		return { eligible: false, reason: 'task is not pending_acceptance', code: ERRORS.INVALID_STATE };
	}
	const memberId = memberIdOf(actor);
	if (isHuman(actor)) {
		return {
			eligible: true,
			selfExecuted: memberId !== null && task.claimHistory.includes(memberId),
			reason: 'human fallback',
		};
	}
	if (memberId === null) {
		return { eligible: false, reason: 'unknown member', code: ERRORS.UNAUTHORIZED };
	}
	if (task.assigneeId === memberId) {
		return { eligible: false, reason: 'current assignee cannot review', code: ERRORS.NOT_ELIGIBLE };
	}
	if (task.claimHistory.includes(memberId)) {
		return { eligible: false, reason: 'a past claimant cannot review', code: ERRORS.NOT_ELIGIBLE };
	}
	return { eligible: true, selfExecuted: false, reason: 'independent reviewer' };
}

export function assertReviewEligible(task, actor) {
	const result = reviewEligibility(task, actor);
	if (!result.eligible) {
		fail(result.code ?? ERRORS.NOT_ELIGIBLE, result.reason ?? 'reviewer is not eligible', {
			details: { taskId: task.id, actor: memberIdOf(actor) },
		});
	}
	return result;
}

export function assertIrreversibleConfirmation(task, actor, confirmed) {
	if (!task.irreversible) return;
	if (!isHuman(actor)) {
		fail(ERRORS.IRREVERSIBLE_CONFIRM, 'an Agent may only suggest acceptance for an irreversible Task', {
			details: { taskId: task.id },
		});
	}
	if (confirmed !== true) {
		fail(ERRORS.IRREVERSIBLE_CONFIRM, 'Human confirmation is required for an irreversible Task', {
			details: { taskId: task.id },
		});
	}
}
