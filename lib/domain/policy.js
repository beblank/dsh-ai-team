import { ERRORS, fail } from './errors.js';
import { isQaMember, isReviewerMember } from './member-profile.js';

/** @typedef {{ kind: 'human'|'agent'|'system', memberId?: string }} Actor */

/** Member statuses allowed to hold work or review; failed members are out. */
export const ACTIVE_MEMBER_STATUSES = Object.freeze(['provisioning', 'running', 'idle']);
/** Member states that are stalled waiting for Human recovery (model error, broken session); retired means an intentional departure and is not included. */
export const STALLED_MEMBER_STATUSES = Object.freeze(['failed', 'unavailable']);

/**
 * The single authority for "which Agent may review this Task" (INV-04/Q-05):
 * active, not the current assignee, never a past claimant. QA-required Tasks
 * narrow candidates to QA members. The command layer additionally resolves the
 * acting member; Human review is the fallback (policy reasons live in
 * reviewEligibility below).
 */
/** Member id of the project lead (ledger owner); one ledger, one project. */
export function projectOwnerId(state) {
	const project = Object.values(state?.projects ?? {})[0];
	return project?.ownerMemberId ?? project?.ownerId ?? null;
}

/**
 * The lead only dispatches delivery and does not check outputs (user 2026-11-18): project owner or team members with duty lead.
 * They are excluded from reviewer candidates and cannot accept/return others' outputs — content checking belongs entirely to reviewers.
 */
export function isLeadMember(member, state) {
	if (member?.kind !== 'agent') return false;
	if (member.duty === 'lead') return true;
	const owner = projectOwnerId(state);
	return owner !== null && member.id === owner;
}

/** In a two-person trial the lead reviews the first card. With a QA role added, independent QA returns. */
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

/** Manual confirmation is required, or there is no member eligible for independent review. Being busy does not change eligibility. */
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

/** Order by queue arrival: createdAt, then id (stable, does not jitter with status). */
const byJoin = (a, b) => String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')) || String(a.id).localeCompare(String(b.id));

/**
 * The two kinds of working people on the team (shared by pairing and idle dispatch): active (provisioning/running/idle), non-lead Agents,
 * reviewers (isQaMember) go to qas, the rest to developers; each sorted by queue arrival.
 * Stalled members (failed / unavailable: model error, broken session, waiting for Human recovery) are listed separately as stalled and do not pair or take idle work;
 * retired means an intentional departure and does not count.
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
 * Default developer↔reviewer pairing. Actual submissions also depend on who is idle then; already assigned reviewers are not re-paired with the roster.
 *
 * Developer = active Agents that are neither lead nor reviewer; reviewer = active reviewers (isQaMember). Both sides sort by queue arrival;
 * developer i pairs with reviewer (i mod reviewerCount): when reviewerCount equals developerCount it is strict 1:1; with only 1 reviewer all developers pair with it;
 * with fewer reviewers than developers, spread as evenly as possible. New members go to the tail; existing pairs do not change.
 * @returns {Map<string, string>} developer memberId → reviewer memberId; empty when there is no reviewer
 */
export function reviewPairs(state) {
	const { developers, qas } = teamRoles(state);
	const pairs = new Map();
	if (qas.length === 0) return pairs;
	developers.forEach((developer, index) => pairs.set(developer.id, qas[index % qas.length].id));
	return pairs;
}

// A null on a new submission means not assigned yet and must not fall back to static pairing. Old ledgers and blueprint trials keep the old rule.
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

/** Plan only versions that have not yet secured a reviewer. Keep in-review tasks first, then assign one card per idle member in delivery order. */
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
	// A member whose own delivered card is awaiting acceptance cannot claim the next card, but may still independently verify others' deliveries.
	// Counting such not-yet-startable todos as in progress would make both sides hold the next card and wait on each other forever.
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
		// Rework prefers the person familiar with the last conclusion. Candidates for forced QA cards already passed eligibility and history checks.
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
 * Write scopes (user 2026-11-20: parallel code writing must prevent overwriting each other). Scopes are relative paths in the workspace — files or directories,
 * separated by `/` or `\`, a trailing `/`, `/*`, or `/**` means the whole directory; `.` or empty means the whole workspace. Comparison is case-insensitive
 * (Windows workspaces). Two scopes overlap = one is the other or a descendant of it.
 */
export function normalizeScope(scope) {
	const text = String(scope ?? '').trim().replace(/\\/g, '/').normalize('NFC');
	// Paths outside the workspace cannot prove independence. Absolute paths, drive letters, and UNC from different platforms are conservatively mutually exclusive.
	if (text.startsWith('/') || text.includes(':') || /^~(?:\/|$)/.test(text)) return '';
	const parts = [];
	let glob = false;
	for (const part of text.split('/')) {
		if (!part || part === '.') continue;
		if (part === '..') {
			if (!parts.length || glob) return '';
			parts.pop();
		} else if (/[. ]$/.test(part)) {
			// Windows may ignore dots or spaces at segment ends.
			return '';
		} else if (/[*?]/.test(part)) {
			glob = true; // Wildcards keep only a determinable directory prefix.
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

/** Planning, same-batch dispatch, and actual claiming share the write-scope decision. The caller decides which cards to compare. */
export function overlappingWrites(mine, others) {
	if (!mine?.length || !others?.length) return undefined;
	for (const theirs of others) {
		const hit = mine.find(scope => scopesOverlap(scope, theirs));
		if (hit !== undefined) return { mine: hit, theirs };
	}
	return undefined;
}

/**
 * This card's write scope overlaps another card currently in_progress: return the first conflicting card and the overlapping pair of scopes; cards without declared scopes are not considered.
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
