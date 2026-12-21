/**
 * Event-driven wake planner. The Host delivers each plan with
 * `subagents.sendMessage`/MemberRuntime.wake.
 *
 * The planner is pure; it returns targets and a short prompt. Delivery,
 * deduplication and permission checks stay in the Host.
 */

import { PERSONALITY_LIMIT, unfinishedTasksFor } from '../domain/member-profile.js';
import { dependenciesDone, needsHumanQa, pairedReviewer, projectOwnerId, reviewPairs } from '../domain/policy.js';
import { GOAL_PLAN_EVENT, ROSTER_BATCH_EVENT, TASK_BATCH_EVENT, draftChanges, isBoardIdle, pmoHasNews } from '../ledger/fold.js';
import { describeAttachments, normalizeAttachments } from '../domain/rich-message.js';
import { blocksBlueprintTask } from '../domain/team-blueprint.js';
import { canDispatchTask } from '../domain/task.js';
import { decisionReplyPlan, memoryContext } from './always-on.js';
import { isPacedReminder, reminderDue } from '../domain/task-reminder.js';
import { hasWorkToStaff } from './pmo.js';

const CLAIM_WAKE_REASONS = new Set(['task_assigned', 'pmo_dispatch', 'pmo_claim']);
// 已有明确执行路径，派给执行人、送审给复核人即可。
const directedTask = task => Boolean(task?.goalPath || task?.codeDelivery);

function asksToClaim(reason, task, memberId) {
	return CLAIM_WAKE_REASONS.has(reason) || (reason === 'task_created' && (task?.assigneeId == null || task.assigneeId === memberId));
}

export function canDeliverWake(state, plan, now = Date.now()) {
	const { memberId, taskId, reason, timerId, key, projectId } = plan;
	// 旧版已排队的全员会议也必须在恢复投递时失效。
	if (reason === 'pmo_meeting') return false;
	if (reason?.startsWith('pmo_')) {
		const project = state.projects?.[projectId] ?? Object.values(state.projects ?? {})[0];
		if (project?.pmoAuto === false || project?.runState === 'stopped' || project?.status === 'archived') return false;
		if (reason === 'pmo_continue' || reason === 'pmo_staffing') {
			if (!project || project.ownerMemberId !== memberId || project.blueprint || state.goalPlanLocked) return false;
			if (reason === 'pmo_continue' ? !isBoardIdle(state) || !pmoHasNews(state) : !hasWorkToStaff(state)) return false;
		}
	}
	if (isPacedReminder(reason) && !reminderDue(state, plan, now)) return false;
	if (reason === 'decision_answer') {
		const project = state.projects?.[projectId];
		if (!project || project.status === 'archived' || project.runState === 'stopped') return false;
		const current = decisionReplyPlan(state, state.inbox?.[plan.decisionId], projectId);
		return current !== null && current.key === key && current.memberId === memberId && current.taskId === taskId;
	}
	if (reason === 'scheduled_followup') {
		const project = state.projects?.[projectId];
		if (!project || project.status === 'archived' || project.runState === 'stopped') return false;
		const timer = state.timers?.[timerId];
		if (!timer || timer.memberId !== memberId || timer.pendingKey !== key || timer.status !== 'scheduled') return false;
	}
	const task = state.tasks?.[taskId];
	if (reason==='task_reopened' && task?.codeDelivery &&
		(task.tombstone || !['pending','in_progress'].includes(task.status) || memberId!==(task.assigneeId??task.ownerId)
			|| (plan.revision!=null && plan.revision!==task.revision))) return false;
	if (reason==='wave_done' && (!task || task.tombstone || task.status!=='done' || !isBoardIdle(state) ||
		(plan.revision!=null && plan.revision!==task.revision))) return false;
	if (reason === 'task_created' && directedTask(task) && task.assigneeId) return false;
	if (reason === 'startup_resume' && (!task || task.tombstone || task.status === 'pending_acceptance' ||
		THREAD_QUIET_STATUSES.has(task.status) || (directedTask(task) && memberId !== (task.assigneeId ?? task.ownerId)))) return false;
	if (reason === 'pmo_heartbeat' && (!task || task.tombstone || !['pending', 'in_progress'].includes(task.status)
		|| memberId !== (task.assigneeId ?? task.ownerId))) return false;
	if (task?.goalPath && task.status === 'pending' && !dependenciesDone(task, state.tasks)
		&& ['task_created', 'startup_resume'].includes(reason)) return false;
	if (reason === 'task_question') {
		const project = state.projects?.[projectId] ?? Object.values(state.projects ?? {})[0];
		if (!project || project.status === 'archived' || project.runState === 'stopped' || !task || task.tombstone || memberId !== project.ownerMemberId) return false;
	}
	if (reason === 'pmo_escalate' && task?.status === 'pending_acceptance' && needsHumanQa(state, task)) return false;
	// Keep ownership escalation live while a worker waits for an explicit prerequisite.
	if ((reason === 'pmo_stall' || reason === 'pmo_heartbeat') && task?.status === 'pending'
		&& memberId === (task.assigneeId ?? task.ownerId) && !dependenciesDone(task, state.tasks)
		&& task.blockedBy.every(id => {
			const dependency = state.tasks[id];
			return dependency && !dependency.tombstone && ['pending', 'in_progress', 'pending_acceptance', 'done'].includes(dependency.status);
		})) return false;
	if (reason === 'pmo_dispatch' && memberId !== (task?.assigneeId ?? task?.ownerId)) return false;
	// A returned submission may have moved to a different assignee or review round while queued.
	if (reason === 'changes_requested' && (!task || task.tombstone || task.status !== 'in_progress'
		|| task.assigneeId !== memberId || task.lastReview?.verdict !== 'changes_requested'
		|| (plan.reviewRound != null && task.lastReview.round !== plan.reviewRound))) return false;
	if ((reason === 'review_requested' || reason === 'pmo_review') && (task?.status !== 'pending_acceptance' || task.tombstone
		|| (plan.revision != null && plan.revision !== task.revision) || pairedReviewer(state, task)?.id !== memberId)) return false;
	// A queued reply can outlive the card, including while the host is offline.
	if (reason === 'thread_reply' && (!task || task.tombstone || THREAD_QUIET_STATUSES.has(task.status)
		|| (task.blueprintRun && blocksBlueprintTask(state, taskId)))) return false;
	if (reason === 'human_decision') {
		if (!task?.blueprintRun || task.tombstone || THREAD_QUIET_STATUSES.has(task.status) || blocksBlueprintTask(state, taskId)) return false;
		const worker = task.status === 'pending_acceptance' ? pairedReviewer(state, task)?.id : task.assigneeId;
		if (memberId !== task.ownerId && memberId !== worker) return false;
	}
	if (asksToClaim(reason, task, memberId)) return canDispatchTask(state, task, memberId);
	return agentMember(state, memberId, reason === 'route_changed') !== null;
}

function text(value) {
	return typeof value === 'string' ? value : '';
}

function stringIds(value) {
	return Array.isArray(value) ? [...new Set(value.filter((id) => typeof id === 'string' && id !== ''))] : [];
}

function agentMember(state, memberId, allowFailed = false) {
	if (typeof memberId !== 'string') return null;
	const member = state.members?.[memberId];
	if (member === undefined || member.kind !== 'agent') return null;
	// failed 成员不自动唤醒（其 LLM 正在失败，自动唤醒只会烧预算）：
	// 恢复走 member.retry（Human/Project owner 显式动作）或 Human 在成员
	// 资料里的「重试」；review 路径另经 eligibleReviewers 的同一排除。
	if (member.status === 'retired' || (!allowFailed && member.status === 'failed')) return null;
	return member;
}

function taskTitle(state, taskId) {
	const task = state.tasks?.[taskId];
	if (task === undefined) return taskId;
	return `#${task.number ?? '?'} ${task.title ?? ''}`.trim();
}

/**
 * 看板空了之后「要不要续开、怎么续开」的唯一规则：pmo_continue 与 wave_done（自动推进开启时）共用。
 *
 * il2c 实账本（11-16）：03:04 最后一张卡验收，wave_done 的旧提示词是「只汇报，不要在本回合续开新任务」，
 * 主理人照做（「遵令未开新任务」）；wave_done 又算作 PMO 已看过局面，定时推进于是一直不触发——
 * 看板空转 7 小时，直到 10 点 Human 加了一名成员才被叫醒。判断下一步不该等钟点，也不该等 Human 说「继续」。
 */
const PLAN_RULES = [
	'先用 team action=tasks 查当前进度、action=members 核对成员。有未完步骤就沿原卡推进。',
	'开工时一次用 action=plan 提交 goals，每个目标写 title 和 steps。把能独立交付的工作尽量同时分给不同的合适成员，不重复调查、不凑数。',
	'每步写 title、assigneeId、可验证的 resultDefinition、writeScopes 和 after。只读任务的 writeScopes 填 []，改文件要列互不重叠的相对路径，无法分开就依次做。',
	'after 是整份计划从 1 起算的前置步骤序号，独立项都填 []，只为真实依赖或用户指定顺序添加前置。不要按并发上限分批设依赖，名额空出时队首会自动补位。例如两人同时完成两项后第三人汇总，三步依次填 []、[]、[1,2]，所有前置通过验收后才解锁汇总。',
	'需要独立复跑时写 qaRequired=true 和 qaChecklist。用 action=say 在主对话简报并行分工、阻塞和验收点，附当前 taskIds。',
].join('');
const CONTINUE_RULES = `对照 Human 最近一次的指令判断目标是否已经达成：已达成 → 用 team action=say 在主对话简短说明「已完成、暂无后续」，然后结束本回合，不开新卡。确有必要继续时，现在就产出下一批 Task。${PLAN_RULES}不要重复已完成卡，不要扩大到 Human 没要求的范围，也不要把下一步推迟到某个时间点或等 Human 说「继续」。自主续开有批次上限，用尽时建卡会被拒绝，那时停下等 Human。`;

function promptFor(reason, state, taskId) {
	const task = state.tasks?.[taskId];
	const title = taskTitle(state, taskId);
	if (reason === 'task_created') {
		if (task?.codeDelivery && !task.assigneeId) return '按 tasks 查原卡，用 team assign 在认领前将原卡交给适合的执行者，传 assigneeId 和 expectedRevision。以返回的 assigneeId 为准，不自领后 @ 转交，不重复建卡。';
		return `Team event: ${title} 已创建，你是 accountable owner。调用 team 工具查看 tasks，认领/推进它；需要别人做时写清结果定义。完成后提交证据。`;
	}
	if (reason === 'task_assigned') {
		if (task?.codeDelivery) return '用 team claim 认领并从回执读清单。只在项目内工作。先完成最小实现，用简短参数化测试覆盖清单和边界。合并独立操作，一次复跑定位所有差异。实际通过后 team submit 带 artifacts 相对路径、命令与结果，系统自动交给独立 QA，结束本回合。';
		return `Team event: ${title} 已分派给你。调用 team 工具查看 tasks，认领后推进；完成后 submit 证据。`;
	}
	if (reason === 'task_submitted') {
		return `Team event: ${title} 已提交待验收，验收由验收人负责。你不看产出内容；等它被验收后再把下一步交给对应负责人。`;
	}
	if (reason === 'review_requested') {
		if (task?.codeDelivery) {
			const artifacts = task.evidence?.some(e => e.kind === 'artifact')
				? 'accept 会逐个复算交单附件的 SHA-256，除非清单另有要求或发现异常，无需手算。' : '';
			return '你是独立 QA，不要 claim。'+artifacts+
				'在项目根目录独立复跑测试，核对改动和边界。合并独立断言，输出期望和实测。结构变更须按原写入格式验证读、写、再读。不得查上级目录、宿主数据或会话缓存。通过用 team accept 逐条原文 checks，note 只写命令、结果和关键边界，勿复述清单。退回用 requestChanges 附 reproduction {expected,actual,output}，output 是本次命令输出中以实测值结尾的完整一行。成功后系统自动通知，结束本回合。';
		}
		return `Team event: ${title} 已提交待验收，你是独立 reviewer。只验收本次指定的 taskId，不认领、不批量扫卡。调用 team 工具读 thread 与证据，逐项核对验收要求。QA 角色优先独立复跑门禁。证据不足就写明返工理由，完成本卡后结束回合。`;
	}
	if (reason === 'reflection_requested') {
		const current = state.members?.[task?.assigneeId]?.personality ?? '';
		const over = current.length > PERSONALITY_LIMIT
			? `你的个性现在 ${current.length} 字，已超过 ${PERSONALITY_LIMIT} 字上限：这次复盘必须用 evolve 把它精简重写到上限以内。`
			: '';
		return `Team event: ${title} 已被验收完成。做一次简短复盘：哪一步做得好、哪一步下次要改。${over}如果有对以后多数任务都适用的工作方式改进，调用 team 工具 evolve 更新 personality：整段重写而不是追加，不超过 ${PERSONALITY_LIMIT} 字，用平实中文，合并重复条目，删掉只针对某张卡的教训和「等待/冻结」类规则（只能改个性，不改名字/角色）。不要重开已完成的卡。`;
	}
	if (reason === 'member_message') {
		return 'Human 给你发了一条私信。先读消息，再用 team 工具按当前 tasks/thread 行动；不要把它当成新 Task。';
	}
	if (reason === 'startup_resume') {
		return `Team event: DSH 已重启，${title} 仍未完成。调用 team 工具查看 tasks/thread，从当前状态继续；不要重新创建同一张卡。`;
	}
	if (reason === 'thread_reply') {
		return `Team event: ${title} 的 Thread 有新回复。先读 thread 并记录 headSeq。需要核对来源、交付版本和审查时读 history。用户提问就在本任务下用 reply 直接答复；交办事项按本卡授权办理，上下文仍有歧义时只追问缺失的一项。`;
	}
	if (reason === 'changes_requested') {
		return `Team event: ${title} 被退回。按本轮验收意见修正，重新验证后提交。`;
	}
	if (reason === 'task_reopened') {
		return `Team event: ${title} 被重开。调用 team 工具查看当前状态与 thread，按 owner/Human 的理由继续。`;
	}
	if (reason === 'inbox') {
		return 'Team event: 你的收件箱有新条目。调用 team 工具查看 inbox，处理与你有关的事项。';
	}
	if (reason === 'pmo_dispatch') {
		return `PMO 补派：${title} 仍处于待处理，当前可由你认领。核对任务后用 team claim 开工。若前置任务或责任人已经变化，按最新状态结束本轮或在讨论中交接。`;
	}
	if (reason === 'pmo_claim') {
		return `PMO 派活：你现在没有任务，${title} 待认领。调用 team 工具认领（claim）并立即推进，完成后 submit 证据；认领失败（已被别人认领）就用 action=tasks 看还有没有你能认领的待办，没有就结束本回合。`;
	}
	if (reason === 'pmo_review') {
		return `PMO 验收提醒：${title} 仍处于 pending_acceptance，还没有人验收。请独立复核（有 QA checklist 时逐项复跑）并按 resultDefinition 验收或退回；不要静默等待，也不要把验收推回 Human。`;
	}
	if (reason === 'pmo_escalate') {
		return `PMO 升级：${title} 已超过 60 分钟仍在进行。请 owner 评估是否需要拆分 Task、补充人手、缩小首版范围或重定验收标准；不要只催进度，给出可执行决定。`;
	}
	if (reason === 'pmo_heartbeat') {
		return `PMO 心跳：${title} 已 10 分钟没有 Thread 更新。请在 Thread 发一条简短进度（已完成 / 正在做 / 下一步 / 卡点），不要求现在完成；让 Human 能看到你确实在工作。`;
	}
	if (reason === 'pmo_stall') {
		return `PMO 巡检：${title} 已长时间没有新进展。读 Thread 当前状态，继续推进或明确报告卡点；不要静默等待，也不要重复已完成的证据。`;
	}
	if (reason === 'wave_done') {
		const report = `Team event: 本批任务已全部验收（最后一张：${title}），看板已空。你是 PMO：先用 team action=say 在主对话向 Human 汇报结果——完成了什么、产物在哪（路径）、怎么验证（命令与结果），并用 taskIds 附上这批卡。`;
		if (task?.goalPath) return `${report}按目标清单逐项汇报，然后停止，等待用户下一条指令。不要续开任务。`;
		const project = Object.values(state.projects ?? {})[0];
		if (project?.pmoAuto === false) {
			return `${report}PMO 自动推进已关闭：汇报里写明你建议的下一批做什么，然后结束本回合，由 Human 决定是否继续。`;
		}
		return `${report}汇报完在同一回合里接着判断下一步：${CONTINUE_RULES}`;
	}
	if (reason === 'pmo_continue') {
		return `PMO 自动推进：当前没有 active Task。${CONTINUE_RULES}`;
	}
	return `Team event: ${task?.title ?? taskId}。调用 team 工具查看 tasks/thread 后行动。`;
}

/** 这些状态的卡不再因 Thread 回复唤醒成员。 */
const THREAD_QUIET_STATUSES = new Set(['done', 'cancelled']);

// A slow activation must not hold up other members. Keep the order of
// messages to each session, including repeated deliveries from one batch.
export async function deliverByMember(plans, capacity, deliver) {
	if (plans.length===1) return deliver(plans[0]);
	const groups=Map.groupBy(plans,plan=>plan.memberId);
	const waiting=groups.values();
	// 先按就绪顺序取号，再并行准备技能与上下文。只等前一位进队，不等它
	// 完成宿主调用或模型回合。跳过、取消和准备失败也必须放行下一位。
	let tail = Promise.resolve();
	let failed=false;
	async function worker() {
		for (const group of waiting) {
			for (const plan of group) {
				const previous = tail;
				const ticket = Promise.withResolvers();
				tail = previous.then(() => ticket.promise);
				const inOrder = async () => { await previous; ticket.resolve(); };
				try {
					if (await deliver(plan, inOrder)===false) failed=true;
				} finally {
					ticket.resolve();
				}
			}
		}
	}
	await Promise.all(Array.from({length:Math.min(groups.size,Math.max(1,capacity))},worker));
	if (failed) return false;
}

/**
 * @param {any} state ledger projection
 * @param {{ event?: {type:string,payload?:any,seq?:number}, task?: any, thread?: any, item?: any }} result
 * @param {{ agentId?: string }} actor
 * @returns {Array<{memberId:string, taskId:string|null, reason:string, prompt:string, key:string}>}
 */
export function planWakes(state, result, actor = {}, options = {}) {
	const event = result?.event ?? null;
	if (event?.type === TASK_BATCH_EVENT || event?.type === GOAL_PLAN_EVENT || event?.type === ROSTER_BATCH_EVENT) {
		return (draftChanges(event) ?? []).flatMap((change) => planWakes(state, { event: { ...event, ...change } }, actor, options));
	}
	const task = result?.task ?? null;
	const blueprint = Boolean(Object.values(state.projects ?? {})[0]?.blueprint);
	const targets = new Map();
	const add = (memberId, taskId, reason, key, promptOverride) => {
		if (!canDeliverWake(state, { memberId, taskId, reason })) return;
		// A thread author must not be woken by their own reply, and the reviewer
		// candidate is already filtered by eligibility. Other Agent-authored
		// events (notably a Lead creating a task owned by itself) still need a
		// wake so the same member can claim it.
		if (actor.agentId !== undefined && memberId === actor.agentId && (reason === 'thread_reply' || reason === 'review_requested')) return;
		// 去重键必须带上接收者与 Project：`wakeKeys` 是 Host 级全局表，同一 event
		// seq 在多个 Project 里会重复，两个接收者共用键会让第二个计划被静默丢弃。
		const scopedKey = `${key}:${memberId}:${options.projectId ?? ''}`;
		const target = reason === 'review_requested' ? scopedKey : memberId + ':' + reason;
		if (targets.has(target)) return;
		const card = state.tasks?.[taskId];
		let claimHint = '';
		if (asksToClaim(reason, card, memberId) && card?.status === 'pending') {
			if (card.irreversible) claimHint = ' 此卡不可逆，交单后必须由用户亲自核对并确认。';
			else if (card.qaRequired && needsHumanQa(state, { ...card, assigneeId: memberId }))
				claimHint = ' 若由你领卡，当前团队没有可独立验收此卡的 QA。交单后由人工验收，或另配一位独立 QA。';
		}
		targets.set(target, {
			memberId,
			taskId: taskId ?? null,
			...(reason === 'human_message' && Number.isSafeInteger(event.seq) ? { streamSeq: event.seq } : {}),
			...(reason === 'member_message' && event.payload?.direct === true && Number.isSafeInteger(event.seq)
				? { directSeq: event.seq } : {}),
			...(isPacedReminder(reason) ? { nudgeRevision: state.tasks[taskId].revision } : {}),
			...(reason==='wave_done' || reason==='review_requested' || reason==='pmo_review' || (reason==='task_reopened' && card?.codeDelivery) ? {revision:card.revision} : {}),
			...(reason === 'changes_requested' ? { reviewRound: state.tasks[taskId].lastReview.round } : {}),
			reason,
			prompt: (promptOverride ?? promptFor(reason, state, taskId)) + claimHint + (taskId ? ` Task id: ${taskId}.` : ''),
			key: scopedKey,
		});
	};
	// 同一版交单从账本、重启或暂存队列恢复时共用投递键。返工再交则是新一轮验收。
	const requestReview = card => {
		const reviewer = pairedReviewer(state, card);
		if (reviewer) add(reviewer.id, card.id, 'review_requested', `review_requested:${card.id}:${card.revision}`);
	};

	// 路由变更（成员 provider/model 改过）必须立即唤醒并重建会话：
	//   * 已存活会话的 provider 在创建时固定，追加 model/selection 只改模型名，
	//     实机会表现成「模型换成 Qwen、provider 仍是 deepseek-official → 缺 key」；
	//   * 失败成员被 agentMember() 排除在自动唤醒之外（避免烧预算），但 Human 改
	//     模型就是明确的修复动作，必须放行，否则改完仍然卡死。
	if (event?.type === 'member/config-updated' && event.payload?.routeChanged === true) {
		const memberId = event.payload.memberId;
		// 只唤醒手上有未完成任务的成员：fold 已把 routeStale 记进账本，空闲成员下次被
		// 真正唤醒时自然在新路由下重建。否则改一次全员模型就空转激活 N 个会话（r08：6 次）。
		if (canDeliverWake(state, { memberId, reason: 'route_changed' }) && unfinishedTasksFor(state, memberId).length > 0) {
			targets.set(`${memberId}:route_changed`, {
				memberId,
				taskId: null,
				reason: 'route_changed',
				prompt: '模型/提供方已切换。按新配置继续：先读 tasks 与 thread 的当前状态，不要重复已完成的工作。',
				key: `route_changed:${event.seq ?? memberId}:${memberId}:${options.projectId ?? ''}`,
			});
		}
	}
	if (event?.type === 'team/startup' || (blueprint && event?.type === 'project/run-state' && event.payload?.runState === 'running')) {
		// 普通恢复按成员合并，独立验收则每张卡都需投递。不能截断受阻卡之后的待办。
		const unfinished = Object.values(state.tasks ?? {})
			.filter((entry) => entry.tombstone !== true && ['pending', 'in_progress', 'pending_acceptance'].includes(entry.status));
		for (const entry of unfinished) {
			const pilot = blueprint && entry.blueprintRun;
			if (pilot && blocksBlueprintTask(state, entry.id)) continue;
			if (entry.status === 'pending_acceptance') {
				requestReview(entry);
				continue;
			}
			if (directedTask(entry)) {
				add(entry.assigneeId ?? entry.ownerId, entry.id, 'startup_resume', `startup:${entry.id}`);
				continue;
			}
			if (pilot) {
				const key = `blueprint-resume:${entry.id}:${event.seq ?? 'startup'}`;
				add(entry.assigneeId, entry.id, 'startup_resume', key);
				continue;
			}
			add(entry.ownerId, entry.id, 'startup_resume', `startup:${entry.id}`);
			add(entry.assigneeId, entry.id, 'startup_resume', `startup:${entry.id}`);
		}
	}
	if (event?.type === 'member/message') {
		add(
			event.payload?.memberId,
			null,
			'member_message',
			`member_message:${event.seq ?? event.payload?.memberId}`,
			event.payload?.direct === true
				? '用户正在与你直接交谈。请在当前会话用正文直接回答，保留正在执行的任务。除非用户明确要求，不要转发给团队、发到主对话、创建任务或向其他成员发消息。\n\n' + event.payload.body
				: `Human 给你发私信：“${String(event.payload?.body ?? '').slice(0, 1200)}”。先读上下文，再按当前 tasks/thread 行动。`,
		);
	}
	if (event?.type === 'task/created' || (event === null && task !== null && task.status === 'pending')) {
		// 账本事件路径没有嵌套 task：payload 只有 taskId，必须回投影里取。
		const created = task ?? (event?.payload?.taskId === undefined ? null : state.tasks?.[event.payload.taskId]) ?? null;
		if (created !== null && created !== undefined) {
			if (!created.blueprintRun) add(created.ownerId, created.id, 'task_created', `task_created:${created.id}`);
			add(created.assigneeId, created.id, 'task_assigned', `task_assigned:${created.id}`);
		}
	}
	if (event?.type === 'task/assigned') {
		const taskId = event.payload?.taskId;
		add(event.payload?.assigneeId, taskId, 'task_assigned', `task_assigned:${event.seq ?? ''}:${taskId}`);
	}
	// 负责人转交或执行人接管会变更版本，旧的排队投递随之失效。新版本沿用同一验收投递键规则。
	if (event?.type === 'task/submitted' || event?.type === 'review/assigned' ||
		event?.type === 'task/reassigned' || event?.type === 'task/taken-over') {
		const card = state.tasks?.[event.payload?.taskId];
		if (card?.status === 'pending_acceptance' && !(card.blueprintRun && blocksBlueprintTask(state, card.id)) &&
			(event.payload.revision == null || event.payload.revision === card.revision) &&
			(event.type !== 'review/assigned' || event.payload.reviewTargetId === card.reviewTargetId)) requestReview(card);
	}
	if (!blueprint && ((event?.type==='project/run-state' && event.payload?.runState==='running') ||
		event?.type==='project/workspace-changed')) {
		for (const card of Object.values(state.tasks ?? {})) {
			if (!card.tombstone && card.status==='pending_acceptance' && card.reviewTargetId) requestReview(card);
		}
	}
	if (event?.type === 'task/accepted' || event?.type === 'review/accepted') {
		const current = state.tasks?.[event.payload?.taskId];
		if (current !== undefined && current !== null) {
			// One reflection per Task, independent of whether the HTTP result or
			// the ledger event scheduled it (they carry different seq context).
			if (!current.blueprintRun && (options.reflect ?? !directedTask(current))) add(current.assigneeId, current.id, 'reflection_requested', `reflection:${current.id}`);
			// 回收结果（核心模型：PMO 排会、回收结果、派活）：这一批全部验收、看板空了，
			// 叫 PMO 在主对话向 Human 汇报。此前没人汇报，Human 只能去看板里翻。
			const ownerId = Object.values(state.projects ?? {})[0]?.ownerMemberId;
			if (current.goalPath && Object.values(state.projects ?? {})[0]?.pmoAuto === false) {
				// 手动模式也投递已经排定的下一张卡，不依赖 PMO 定时补派。
				for (const next of Object.values(state.tasks)) {
					if (next.goalPath && next.blockedBy.includes(current.id)) {
						add(next.assigneeId ?? next.ownerId, next.id, 'task_assigned', `path:${current.id}:${next.id}:${event.seq}`);
					}
				}
			}
			if (ownerId !== undefined && isBoardIdle(state)) {
				add(ownerId, current.id, 'wave_done', `wave_done:${current.id}`, current.blueprintRun
					? '首发草稿已验收。读任务，把草稿、验收结论、原材料出处和待用户确认事项通过 team action=say 交接到主对话，附上任务卡。提醒用户登记实际人工耗时，包括准备和人工复核。'
					: undefined);
			}
		}
	}
	if (event?.type === 'task/changes-requested' || event?.type === 'review/changes-requested') {
		const current = state.tasks?.[event.payload?.taskId];
		add(current?.assigneeId, event.payload?.taskId, 'changes_requested', `changes:${event.seq ?? event.payload?.taskId}`);
	}
	if (event?.type === 'task/reopened') {
		const reopened = state.tasks?.[event.payload?.taskId];
		const key = reopened?.codeDelivery ? `reopened:${reopened.id}:${event.payload.revision}` : `reopened:${event.seq ?? event.payload?.taskId}`;
		add(reopened?.codeDelivery && reopened.assigneeId ? reopened.assigneeId : reopened?.ownerId, event.payload?.taskId, 'task_reopened', key);
	}
	if (event?.type === 'thread/posted') {
		const taskId = event.payload?.taskId;
		const current = state.tasks?.[taskId];

		// 账本写的是扁平载荷（service: `{ taskId, ...entry }`）；嵌套形状只在 PMO 自动答复的内存结果里出现。
		if (event.actor?.kind === 'human' && event.payload.requestTeam && THREAD_QUIET_STATUSES.has(current?.status)) {
			const project = state.projects?.[event.projectId] ?? Object.values(state.projects ?? {})[0];
			add(project?.ownerMemberId,taskId,'task_question','question:'+event.seq,
				'用户正在已关闭的任务下提问。读取本任务的讨论、历史交付和审查意见，用 team reply 回答；需要新的工作时关联原任务。');
		}
		const author = event.payload?.authorId ?? event.payload?.entry?.authorId;
		// For an assigned delivery, progress comments add evidence to the thread.
		// Submission, review and changes already have explicit, revision-aware wakes.
		if (current?.codeDelivery && current.assigneeId && !THREAD_QUIET_STATUSES.has(current.status)
			&& (event.actor?.kind === 'human' || (event.actor?.kind === 'agent' && !/[@?？]|阻塞|求助|blocked/i.test(event.payload.body ?? '')))) {
			if (event.actor?.kind === 'human') {
				const target = current.status === 'pending_acceptance' ? pairedReviewer(state, current)?.id : current.assigneeId;
				// A client may mirror the reopen reason into the thread. Reuse the delivery key
				// so that an undelivered wake can still be retried, without losing a new question.
				const mirror = current.status==='in_progress' && current.reopenReason && current.reopenReason===event.payload.body &&
					current.reopenedAt!=null && event.at>=current.reopenedAt && event.at-current.reopenedAt<=1000;
				if (mirror) add(target,taskId,'task_reopened',`reopened:${taskId}:${current.revision}`);
				else add(target ?? current.ownerId, taskId, 'thread_reply', 'thread:' + taskId + ':' + event.seq);
			}
			return [...targets.values()];
		}
		const reviewer = current?.blueprintRun && current.status === 'pending_acceptance' ? pairedReviewer(state, current)?.id : null;
		for (const memberId of [current?.ownerId, current?.assigneeId, reviewer]) {
			if (memberId !== undefined && memberId !== author) {
				add(memberId, taskId, 'thread_reply', `thread:${taskId}:${event.seq ?? event.payload?.entry?.seq}`);
			}
		}
	}
	if (!blueprint && event?.type === 'inbox/acked' && event.payload?.answerWakeKey) {
		const plan = decisionReplyPlan(state, state.inbox?.[event.payload.itemId], options.projectId);
		if (plan && canDeliverWake(state, plan)) targets.set(plan.key, plan);
	}
	if (blueprint && event?.type === 'inbox/acked') {
		const inbox = state.inbox?.[event.payload?.itemId];
		const taskId = inbox?.ref?.taskId;
		const current = state.tasks?.[taskId];
		if (inbox?.ref?.blueprintDecision === true && inbox.state === 'resolved' && current?.blueprintRun
			&& !THREAD_QUIET_STATUSES.has(current.status) && !blocksBlueprintTask(state, taskId)) {
			const worker = current.status === 'pending_acceptance' ? pairedReviewer(state, current)?.id : current.assigneeId;
			const decidedBy = inbox.decision?.auto === true ? 'PMO' : '用户';
			const prompt = `${decidedBy}的决定已写入任务讨论。用 team action=thread 查看原文，按本岗位处理当前卡，外部动作继续交给用户。`;
			for (const memberId of new Set([current.ownerId, worker])) {
				add(memberId, taskId, 'human_decision', `human_decision:${event.seq}`, prompt);
			}
		}
	}
	if (event?.type === 'stream/posted' && event.payload?.kind === 'human_message') {
		const project = Object.values(state.projects ?? {})[0];
		const body = typeof event.payload?.body === 'string' ? event.payload.body : '';
		const roster = Object.values(state.members ?? {})
			.filter((member) => member.kind === 'agent' && member.status !== 'retired')
			.map((member) => `${member.name}=${member.id}（${member.role || '成员'}）`)
			.join('、');
		const attachments = normalizeAttachments(event.payload?.attachments);
		const attachmentNote = attachments.length > 0 ? `（${describeAttachments(attachments)}，就在这条消息里，先看再判断。）` : '';
		const mentioned = blueprint ? [] : stringIds(event.payload?.mentions).filter((id) => state.members?.[id]?.kind === 'agent' && state.members[id].status !== 'retired');
		const mentionNames = mentioned.map((id) => state.members[id].name).join('、');
		const mentionNote = mentioned.length > 0 ? `Human 点名了 ${mentionNames}，他们也直接收到了这句话；安排时以他们为先。` : '';
		const ownerName = state.members?.[project?.ownerMemberId]?.name ?? '负责人';
		add(
			project?.ownerMemberId,
			null,
			'human_message',
			`human_message:${event.seq ?? event.payload?.seq}`,
			blueprint
				? `用户在主对话说：“${body.slice(0, 2000)}”。${attachmentNote}先读首发卡片和讨论，再用 team action=say 回复。请用户在「首发试跑」提供样本、手工基线和实测人工耗时。PMO 开启时按验收及实测证据推进，关闭时请用户逐步确认。可逆选项用 askHuman 并标记 decisionType=routine。缺事实或需要对外动作时提请用户本人确认。`
				: `你是本项目的 PMO（Project owner）。Human 在主对话说：“${body.slice(0, 2000)}”。${attachmentNote}${mentionNote}Human 只看主对话，你是唯一在主对话回应 Human 的成员。先判断这句话是什么：\n- 打招呼、提问、确认、闲聊 → 直接用 team action=say 在主对话回答，不建卡。\n- 要团队完成的工作 → ${PLAN_RULES}需求含糊时先用 askHuman 确认范围。\n只做 Human 要的范围，不要自行扩大。需要 Human 拍板的问题用 action=askHuman。可用成员：${roster || '无'}。`,
		);
		// #65：被 @ 的成员直接收到这句话（负责人照常收到并掌握全局）。
		if (event.id) for (const wake of targets.values()) {
			if (wake.reason !== 'human_message') continue;
			const linked = stringIds(event.payload.taskIds).filter(id=>state.tasks?.[id] && !state.tasks[id].tombstone);
			if (linked.length) {
				wake.prompt = '用户针对已有任务 '+linked.join('、')+' 说：“'+body.slice(0,2000)+'”。先用 history 核对原卡、本轮产物和审查。沿用原卡办理或回答，尊重独立验收和人工授权；指代不清时只问一个问题。用 say 回复并带上相关 taskIds。';
				if (linked.length===1) wake.taskId=linked[0];
			}
			wake.prompt += '\n本条原始指令的账本编号：'+event.id+'。由此建卡时把该编号写入 originRefs，直接回复时写入 say 的 parentEventId。交付文件时用 artifacts 登记项目内相对路径，以便审查者读取本轮版本。';
		}
		for (const memberId of mentioned) {
			if (memberId === project?.ownerMemberId) continue;
			add(
				memberId,
				null,
				'human_mention',
				`human_mention:${event.seq ?? event.payload?.seq}`,
				`Human 在主对话点名你：“${body.slice(0, 2000)}”。${attachmentNote}项目负责人（${ownerName}）也收到了这句话并统筹安排。先读 tasks 与主对话，再从你的岗位回应：用 team action=say 在主对话直接回复 Human（这次点名你可以回一条，回完发言权收回，想清楚再写全）；需要建卡、改派的交给负责人，不要自己另开一摊。`,
			);
		}
		for (const plan of targets.values()) {
			if (attachments.length > 0 && (plan.reason === 'human_message' || plan.reason === 'human_mention')) plan.attachments = attachments;
		}
	}
	if (event?.type === 'pmo/review') {
		const task = state.tasks?.[event.payload?.taskId];
		if (task !== undefined) {
			const bucket = event.payload?.bucket ?? Math.floor(Date.now() / 600_000);
			// 提醒只交给本版实际验收人。不得把还在等名额的卡重新塞回默认搭档。
			const reviewer = pairedReviewer(state, task);
			if (reviewer !== undefined) {
				add(reviewer.id, task.id, 'pmo_review', `pmo_review:${task.id}:${task.revision}:${reviewer.id}:${bucket}`);
			}
		}
	}
	if (event?.type === 'pmo/escalate') {
		const task = state.tasks?.[event.payload?.taskId];
		if (task !== undefined) {
			const bucket = event.payload?.bucket ?? Math.floor(Date.now() / 3_600_000);
			add(task.ownerId, task.id, 'pmo_escalate', `pmo_escalate:${task.id}:${bucket}`);
			// Handoffs and meeting decisions live in Thread text; the wake
			// matrix cannot see them. Escalation therefore also reaches the
			// Project owner, who may take the card or re-point it.
			const projectOwner = Object.values(state.projects ?? {})[0]?.ownerMemberId;
			if (projectOwner !== undefined && projectOwner !== task.ownerId) {
				add(projectOwner, task.id, 'pmo_escalate', `pmo_escalate_owner:${task.id}:${bucket}`);
			}
		}
	}
	if (event?.type === 'pmo/dispatch') {
		// Pending 快速补派（60s tick 的状态检查兜底）：任务仍 pending 且责任位
		// 空闲。key 带 bucket（每分钟最多一次），避免与创建时的 task_created
		// 去重键互相吞掉。
		for(const taskId of event.payload?.taskIds ?? [event.payload?.taskId]) {
			const task=state.tasks?.[taskId];
			if (task?.status !== 'pending') continue;
			const bucket = event.payload?.bucket ?? Math.floor(Date.now() / 60_000);
			const responsibleId = task.assigneeId ?? task.ownerId;
			add(responsibleId, task.id, 'pmo_dispatch', `pmo_dispatch:${task.id}:${bucket}`);
		}
	}
	if (event?.type === 'pmo/heartbeat') {
		const task = state.tasks?.[event.payload?.taskId];
		if (task !== undefined) {
			const target = event.payload?.memberId ?? task.assigneeId ?? task.ownerId;
			const bucket = event.payload?.bucket ?? Math.floor(Date.now() / 600_000);
			add(target, task.id, 'pmo_heartbeat', `pmo_heartbeat:${task.id}:${bucket}`);
		}
	}
	if (event?.type === 'pmo/staffing') {
		// 空闲必派（lib/host/pmo.js planIdleStaffing）：有可认领的待办就叫空闲开发各认领一张；
		// 不够分的空闲开发交给主理人拆新卡、直接指派（team 工具没有改派动作）。
		const bucket = event.payload?.bucket ?? Math.floor(Date.now() / 60_000);
		for (const claim of event.payload?.claims ?? []) {
			const claimTask = state.tasks?.[claim?.taskId];
			if (claimTask === undefined || claimTask.status !== 'pending') continue;
			add(claim.memberId, claimTask.id, 'pmo_claim', `pmo_claim:${claimTask.id}:${bucket}`);
		}
		const spare = (event.payload?.spare ?? []).map((memberId) => state.members?.[memberId]).filter((member) => member !== undefined);
		const lead = projectOwnerId(state);
		if (spare.length > 0 && lead !== null) {
			const pairs = reviewPairs(state);
			const names = spare.map((member) => {
				const reviewer = state.members?.[pairs.get(member.id)];
				return `${member.name}（${member.role || '开发'}，id ${member.id}${reviewer === undefined ? '' : `，验收搭档 ${reviewer.name}`}）`;
			}).join('、');
			add(lead, null, 'pmo_staffing', `pmo_staffing:${bucket}`, `PMO 派活：${names} 当前没有任务，看板上也没有他们能认领的待办。你是项目负责人：把还没开工的工作拆成新卡，用 team action=create 直接 assigneeId 给他们，每人一张，resultDefinition 写可验证的验收标准；每张卡写 writeScopes（要改的文件或目录），同一时间不同人的卡范围不重叠，避免互相覆盖；有先后关系的用 blockedBy。验收会按资格和空闲情况自动分配，不用你指定。确实没有可拆的工作就不建卡，直接结束本回合。`);
		}
	}
	if (event?.type === 'pmo/stall') {
		const task = state.tasks?.[event.payload?.taskId];
		if (task !== undefined) {
			const bucket = event.payload?.bucket ?? Math.floor(Date.now() / 1_800_000);
			for (const memberId of task.codeDelivery && task.assigneeId ? [task.assigneeId] : [task.ownerId, task.assigneeId]) {
				add(memberId, task.id, 'pmo_stall', `pmo_stall:${task.id}:${bucket}`);
			}
		}
	}
	if (event?.type === 'pmo/continue') {
		const project = Object.values(state.projects ?? {})[0];
		const bucket = event.payload?.bucket ?? Math.floor(Date.now() / 600_000);
		// 空看板仅通知主理人。确定有新任务后，按卡片唤醒对应成员。
		add(project?.ownerMemberId, null, 'pmo_continue', `pmo:${project?.id ?? 'project'}:${bucket}`);
	}
	if (event?.type === 'inbox/item-created') {
		// 账本写的是**扁平**载荷（{ itemId, memberId, ref, ... }），不是嵌套的
		// payload.item —— 之前按嵌套读，这条唤醒分支永远不触发。
		const item = event.payload ?? {};
		add(item.memberId, item.ref?.taskId ?? null, 'inbox', `inbox:${item.itemId ?? item.id ?? event.seq}`);
	}
	return [...targets.values()];
}

/** Thread 尾巴：只带最近几条，正文按字符截断，避免把提示词撑大。 */
const CONTEXT_ENTRY_LIMIT = 3;
const CONTEXT_BODY_LIMIT = 120;
const CONTEXT_TITLE_LIMIT = 80;

const shortText = (value, limit) => {
	const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
	return text.length > limit ? `${text.slice(0, limit)}…` : text;
};

/**
 * 冷路径（会话不可恢复/重建）的最小可续跑上下文：当前 Task 一句话 + Thread 最近几条。
 *
 * 为什么不另存一份：这些都已在 Project 账本投影里（`state.tasks` / `state.threads` /
 * `state.members`），再建一份存储就是第二个真相源。这里只负责**投喂**——成员重建后
 * 不必从零开始回忆「刚才在做什么、谁说了什么」。
 *
 * @param {object} state 账本投影
 * @param {string} taskId 当前 Task
 * @param {{ includeThread?: boolean, entryLimit?: number, bodyLimit?: number }} options
 * @returns {string} 以换行开头；没有可用内容时返回空串
 */
export function describeTaskContext(state, taskId, options = {}) {
	if (typeof taskId !== 'string' || taskId === '') return '';
	const entryLimit = Number.isSafeInteger(options.entryLimit) && options.entryLimit > 0 ? options.entryLimit : CONTEXT_ENTRY_LIMIT;
	const bodyLimit = Number.isSafeInteger(options.bodyLimit) && options.bodyLimit > 0 ? options.bodyLimit : CONTEXT_BODY_LIMIT;
	const lines = [];
	const task = state?.tasks?.[taskId];
	if (task !== undefined && task !== null) {
		const title = shortText(task.title, CONTEXT_TITLE_LIMIT) || '（无标题）';
		lines.push(`【当前 Task】#${task.number ?? '?'} ${title} [${task.status ?? '?'}]`);
	}
	if (options.includeThread === true) {
		const entries = Array.isArray(state?.threads?.[taskId]?.entries)
			? state.threads[taskId].entries.slice(-entryLimit)
			: [];
		const rendered = [];
		for (const entry of entries) {
			const body = shortText(entry?.body, bodyLimit);
			if (body === '') continue;
			const author = state?.members?.[entry?.authorId]?.name ?? entry?.authorId ?? '?';
			rendered.push(`- ${author}：${body}`);
		}
		if (rendered.length > 0) lines.push('【最近对话】', ...rendered);
	}
	return lines.length === 0 ? '' : `\n${lines.join('\n')}`;
}

/**
 * Compact Task delta for a live member. Identity, personality and the core
 * skill are activation-only; re-sending them on every wake duplicated the
 * prompt and crowded the persistent session.
 *
 * `options.includeThread` 打开时才附 Thread 尾巴：**只有冷路径**（会话不可恢复、
 * 或重建后）才需要它，否则每次唤醒都白烧 token。
 */
export function describeWake(wake, state, options = {}) {
	if (wake.directSeq) return wake.prompt;
	const member = state.members?.[wake.memberId];
	const task = state.tasks?.[wake.taskId];
	const direct=task?.codeDelivery && task.status==='pending' && task.assigneeId===wake.memberId && wake.reason==='task_assigned';
	const rework=task?.codeDelivery && wake.reason==='changes_requested' && task.assigneeId===wake.memberId &&
		task.status==='in_progress' && task.lastReview?.note && !state.threads?.[task.id]?.entries?.length;
	const boundary = rework ? '【Task 边界】仍由你负责，当前 expectedRevision='+task.revision+'。无讨论记录，按下方实测修复并复跑，信息不足或版本冲突再查单卡。\n' :
		task?.codeDelivery && wake.reason==='review_requested' ? '【Task 边界】' :
		direct ? '【Task 边界】认领本卡用 expectedRevision='+task.revision+'，冲突再查 tasks。\n' : typeof wake.taskId === 'string' && wake.taskId !== ''
		? '【Task 边界】按本次 taskId 调用 team tasks 查单卡，按需读取 Thread。\n'
		: '';
	const project = state.projects?.[wake.projectId ?? task?.projectId];
	const handoffHint = project?.compactHandoff === true && task?.blockedBy?.length
		&& (CLAIM_WAKE_REASONS.has(wake.reason) || wake.reason === 'task_created')
		? '\n领取后先看 claim 返回的前卡交接摘要；需要核对时再读对应卡片或 Thread。' : '';
	let context = describeTaskContext(state, wake.taskId, options);
	let prompt = wake.prompt;
	// Render from the live card. Never truncate criteria to fit the handoff.
	if (task?.codeDelivery && wake.reason==='review_requested') {
		const files=task.evidence?.filter(e=>e.kind==='artifact').map(e=>e.label) ?? [];
		const brief=JSON.stringify({expectedRevision:task.revision,title:task.title,
			resultDefinition:task.resultDefinition,qaChecklist:task.qaChecklist,files});
		if (files.length && task.qaChecklist?.length && brief.length<=2048 &&
			task.status==='pending_acceptance' && pairedReviewer(state,task)?.id===wake.memberId &&
			!state.threads?.[task.id]?.entries?.length && !task.blueprintRun) {
			context='\n【本版验收资料】'+brief+
				'\n本卡无讨论。直接批量读取上述文件，安全且互不依赖的检查与读取同一步发起。仅缺证据或版本冲突时用 team tasks 查单卡，需要原文用 team checkpoint。';
		} else {
			context+='\n按 taskId 用 team tasks 查单卡及完整清单，按需读讨论和 team checkpoint 交办原文。';
		}
	}
	if (direct || (task?.codeDelivery && wake.reason==='review_requested'))
		prompt+='\n只调用已列出的技能，不把岗位名当作 skill 名称。';
	if (task?.codeDelivery && task.reopenReason && ['task_reopened','review_requested','startup_resume'].includes(wake.reason)) {
		prompt+='\n重开原因（完整记录见单卡 reopenReason）'+task.reopenReason.slice(0,320)+
			'。按原始清单复验已有行为，再修补新缺口。用 team checkpoint 对照交办时原文，保留旧输入样本，新增边界另加用例。';
	}
	if (wake.reason === 'decision_answer') {
		const item = state.inbox?.[wake.decisionId];
		const by = item?.decision?.auto === true ? 'PMO' : '用户';
		prompt = `${by}已答复你提出的「${item?.ref?.title ?? '决策请求'}」。` + (wake.taskId
			? '用 team thread 读取这张卡上记录的答复。' : `\n${item?.decision?.body ?? ''}`);
	}
	if (wake.reason === 'changes_requested') {
		const review = state.tasks?.[wake.taskId]?.lastReview;
		const note = review?.note ?? '';
		const limit = rework ? 800 : 320;
		prompt = promptFor(wake.reason, state, wake.taskId) + ' Task id: ' + wake.taskId + '.';
		if (note) prompt += '\n验收意见（第 ' + review.round + ' 轮）：' + note.slice(0, limit);
		if (note.length > limit) prompt += '…\n完整意见见单卡 lastReview.note。';
	}
	const next = options.suggestion;
	if (next) {
		prompt += '\n【PMO 下一步建议】' + JSON.stringify(next)
			+ '\n以首选行动和理由为依据，先核对用户原话、当前卡和 QA 证据。负责人可同时派出清单内所有就绪项，执行人只推进分配给自己的步骤。建议不代表用户授权，不能跳过验收或扩展范围。已结束的清单只汇报结果与遗留缺口。';
	} else if (!project?.blueprint && ['wave_done','pmo_continue'].includes(wake.reason)) {
		prompt += '\n暂无通过证据核对的下一步建议。只汇报当前结果及仍缺的证据，不自动续开计划。';
	}
	return `${options.activation ? '' : memoryContext(state)}${boundary}[${member?.name ?? wake.memberId}] ${prompt}${context}${handoffHint}`;
}
