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
// An explicit execution path already exists: assign to the executor and send to the reviewer for re-check.
const directedTask = task => Boolean(task?.goalPath || task?.codeDelivery);

function asksToClaim(reason, task, memberId) {
	return CLAIM_WAKE_REASONS.has(reason) || (reason === 'task_created' && (task?.assigneeId == null || task.assigneeId === memberId));
}

export function canDeliverWake(state, plan, now = Date.now()) {
	const { memberId, taskId, reason, timerId, key, projectId } = plan;
	// All-member meetings queued by older versions must also be invalidated when delivery resumes.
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
	// failed members are not auto-woken (their LLM is failing; auto-waking only burns budget):
	// recovery goes through member.retry (an explicit Human/Project owner action) or the Human's retry in the member
	// profile; the review path applies the same exclusion via eligibleReviewers.
	if (member.status === 'retired' || (!allowFailed && member.status === 'failed')) return null;
	return member;
}

function taskTitle(state, taskId) {
	const task = state.tasks?.[taskId];
	if (task === undefined) return taskId;
	return `#${task.number ?? '?'} ${task.title ?? ''}`.trim();
}

/**
 * The single rule for "whether and how to continue" after the board is empty: shared by pmo_continue and wave_done (when auto-advance is on).
 *
 * Real il2c ledger (11-16): the last card was accepted at 03:04, and wave_done's old prompt said "only report; do not start new tasks this turn";
 * the lead complied ("no new tasks per instruction"); wave_done also counted as the PMO having seen the situation, so timed advancement never fired —
 * the board idled for 7 hours until a Human added a member at 10:00. Deciding the next step should not wait for a clock or for the Human to say "continue".
 */
const PLAN_RULES = [
	'First check current progress with team action=tasks and verify members with action=members. If unfinished steps remain, advance the original card.',
	'At kickoff, submit goals in one action=plan call, each with title and steps. Distribute independently deliverable work to different suitable members as much as possible; do not repeat investigations or pad the list.',
	'Each step needs title, assigneeId, a verifiable resultDefinition, writeScopes, and after. For read-only tasks, writeScopes is []; for file changes list non-overlapping relative paths, or do them sequentially if they cannot be separated.',
	'after is the 1-based step index in the whole plan; independent items use []. Add prerequisites only for real dependencies or order the user requires. Do not set dependencies in batches according to concurrency limits; when a slot frees up, the head of the queue is filled automatically. For example, two people finish two items and a third summarizes: steps use [], [], [1,2], and the summary unlocks only after all prerequisites pass acceptance.',
	'When an independent rerun is needed, set qaRequired=true and qaChecklist. Use action=say in the main stream to briefly report parallel assignments, blockers, and acceptance points, with the current taskIds.',
].join('');
const CONTINUE_RULES = `Compare against the Human's latest instruction to decide whether the goal is achieved: if achieved → briefly say in the main stream with team action=say "done, nothing further", then end this turn and create no new cards. If continuation is truly necessary, produce the next batch of Tasks now. ${PLAN_RULES} Do not repeat completed cards, do not expand to scope the Human did not request, and do not postpone the next step to a future time or wait for the Human to say "continue". Autonomous continuation has a batch cap; when exhausted, card creation is rejected, so stop and wait for the Human.`;

function promptFor(reason, state, taskId) {
	const task = state.tasks?.[taskId];
	const title = taskTitle(state, taskId);
	if (reason === 'task_created') {
		if (task?.codeDelivery && !task.assigneeId) return 'Check the original card with tasks; before claiming, use team assign to give the original card to a suitable executor, passing assigneeId and expectedRevision. Use the returned assigneeId; do not claim it yourself then @-hand-off, and do not recreate the card.';
		return `Team event: ${title} has been created; you are the accountable owner. Call the team tool to view tasks, claim/advance it, and state a clear result definition when someone else must do the work. Submit evidence when done.`;
	}
	if (reason === 'task_assigned') {
		if (task?.codeDelivery) return 'Use team claim to claim it and read the checklist from the receipt. Work only inside the project. First complete the minimal implementation, with short parameterized tests covering the checklist and boundaries. Merge independent operations and rerun once to locate all differences. After real passes, submit with team submit with relative artifact paths, commands, and results; the system automatically hands to independent QA. End this turn.';
		return `Team event: ${title} has been assigned to you. Call the team tool to view tasks, claim it and advance; submit evidence when done.`;
	}
	if (reason === 'task_submitted') {
		return `Team event: ${title} was submitted for acceptance; acceptance is the reviewer's job. You do not review the output; wait until it is accepted before handing the next step to the responsible person.`;
	}
	if (reason === 'review_requested') {
		if (task?.codeDelivery) {
			const artifacts = task.evidence?.some(e => e.kind === 'artifact')
				? ' accept recomputes the SHA-256 of each submission attachment; unless the checklist says otherwise or something looks wrong, there is no need to compute it by hand.' : '';
			return 'You are independent QA; do not claim.'+artifacts+
				'Rerun tests independently at the project root and check the changes and boundaries. Merge independent assertions and output expected and actual values. Structural changes must verify read, write, read again in the original write format. Do not inspect parent directories, host data, or session caches. On pass, use team accept with verbatim checklist items; note only commands, results, and key boundaries, not a restatement of the checklist. On return, use requestChanges with reproduction {expected,actual,output}, where output is the full line from this command output ending in the actual value. After success the system notifies automatically; end this turn.';
		}
		return `Team event: ${title} was submitted for acceptance; you are the independent reviewer. Accept only the specified taskId; do not claim or batch-scan cards. Call the team tool to read the thread and evidence and check each acceptance requirement. QA roles prefer an independent gate rerun. If evidence is insufficient, write the rework reason; end the turn after finishing this card.`;
	}
	if (reason === 'reflection_requested') {
		const current = state.members?.[task?.assigneeId]?.personality ?? '';
		const over = current.length > PERSONALITY_LIMIT
			? `Your personality is currently ${current.length} characters, over the ${PERSONALITY_LIMIT}-character limit: this retrospective must use evolve to condense and rewrite it within the limit.`
			: '';
		return `Team event: ${title} has been accepted and completed. Do a short retrospective: which step went well, which should change next time.${over}If there are improvements to ways of working that apply to most future tasks, use the team tool's evolve to update personality: rewrite the whole paragraph rather than append, stay within ${PERSONALITY_LIMIT} characters, write plain English, merge duplicate items, and remove single-card lessons and "waiting/freeze" rules (only personality may change, not name/role). Do not reopen completed cards.`;
	}
	if (reason === 'member_message') {
		return 'The Human sent you a direct message. Read it first, then act on the current tasks/thread with the team tool; do not treat it as a new Task.';
	}
	if (reason === 'startup_resume') {
		return `Team event: DSH restarted and ${title} is still unfinished. Call the team tool to view tasks/thread and continue from the current state; do not recreate the same card.`;
	}
	if (reason === 'thread_reply') {
		return `Team event: the Thread for ${title} has a new reply. Read the thread first and record headSeq. Read history when you need to verify sources, delivered versions, and reviews. If the user asks a question, answer directly with reply under this task; handle assigned items under this card authorization, and when context is still ambiguous ask only about the one missing item.`;
	}
	if (reason === 'changes_requested') {
		return `Team event: ${title} was returned. Fix per this round's acceptance notes, re-verify, and resubmit.`;
	}
	if (reason === 'task_reopened') {
		return `Team event: ${title} was reopened. Call the team tool to view current state and thread and continue per the owner/Human reason.`;
	}
	if (reason === 'inbox') {
		return 'Team event: your inbox has a new item. Call the team tool to view inbox and handle matters related to you.';
	}
	if (reason === 'pmo_dispatch') {
		return `PMO re-dispatch: ${title} is still pending and you can claim it now. Check the task, then start with team claim. If prerequisites or the responsible person changed, end this turn per the latest state or hand off in the discussion.`;
	}
	if (reason === 'pmo_claim') {
		return `PMO staffing: you have no task right now and ${title} is unclaimed. Call the team tool to claim it and advance immediately; submit evidence when done. If claiming fails (someone else claimed it), use action=tasks to see whether another todo is claimable; if not, end this turn.`;
	}
	if (reason === 'pmo_review') {
		return `PMO acceptance reminder: ${title} is still pending_acceptance and nobody has accepted it. Independently re-verify (rerun each item when there is a QA checklist) and accept or return per resultDefinition; do not silently wait or push acceptance back to the Human.`;
	}
	if (reason === 'pmo_escalate') {
		return `PMO escalation: ${title} has been in progress for over 60 minutes. Ask the owner to assess whether to split the Task, add people, narrow the first version, or redefine acceptance criteria; do not merely chase progress — give an executable decision.`;
	}
	if (reason === 'pmo_heartbeat') {
		return `PMO heartbeat: ${title} has had no Thread update for 10 minutes. Post a short progress note in the Thread (done / doing / next / blocker); you do not need to finish now — let the Human see you are actually working.`;
	}
	if (reason === 'pmo_stall') {
		return `PMO sweep: ${title} has had no progress for a long time. Read the current Thread state, keep advancing or clearly report the blocker; do not silently wait or repeat evidence that is already complete.`;
	}
	if (reason === 'wave_done') {
		const report = `Team event: this batch of tasks is fully accepted (last: ${title}) and the board is empty. You are the PMO: first use team action=say in the main stream to report to the Human — what was completed, where the artifacts are (paths), how it was verified (commands and results) — and attach this batch of cards with taskIds.`;
		if (task?.goalPath) return `${report}Report each item in the goal list, then stop and wait for the user's next instruction. Do not start new tasks.`;
		const project = Object.values(state.projects ?? {})[0];
		if (project?.pmoAuto === false) {
			return `${report}PMO auto-advance is off: state what you recommend for the next batch in the report, then end this turn and let the Human decide whether to continue.`;
		}
		return `${report}After reporting, decide the next step in the same turn: ${CONTINUE_RULES}`;
	}
	if (reason === 'pmo_continue') {
		return `PMO auto-advance: there is no active Task. ${CONTINUE_RULES}`;
	}
	return `Team event: ${task?.title ?? taskId}. Call the team tool to view tasks/thread before acting.`;
}

/** Cards in these states no longer wake members because of a Thread reply. */
const THREAD_QUIET_STATUSES = new Set(['done', 'cancelled']);

// A slow activation must not hold up other members. Keep the order of
// messages to each session, including repeated deliveries from one batch.
export async function deliverByMember(plans, capacity, deliver) {
	if (plans.length===1) return deliver(plans[0]);
	const groups=Map.groupBy(plans,plan=>plan.memberId);
	const waiting=groups.values();
	// Take tickets in readiness order first, then prepare skills and context in parallel. Wait only for the previous one to enter the queue, not for it
	// to finish the host call or model turn. Skips, cancellations, and preparation failures must also let the next one through.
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
		// The dedup key must include receiver and Project: `wakeKeys` is a Host-level global map, the same event
		// seq repeats across Projects, and sharing a key between two receivers silently drops the second plan.
		const scopedKey = `${key}:${memberId}:${options.projectId ?? ''}`;
		const target = reason === 'review_requested' ? scopedKey : memberId + ':' + reason;
		if (targets.has(target)) return;
		const card = state.tasks?.[taskId];
		let claimHint = '';
		if (asksToClaim(reason, card, memberId) && card?.status === 'pending') {
			if (card.irreversible) claimHint = ' This card is irreversible; after submission the user must check and confirm it personally.';
			else if (card.qaRequired && needsHumanQa(state, { ...card, assigneeId: memberId }))
				claimHint = ' If you are going to take this card, the current team has no QA that can independently accept it. After submission it will be manually accepted, or arrange another independent QA.';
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
	// The same submission version restored from the ledger, a restart, or the staging queue shares the delivery key. A rework resubmission is a new acceptance round.
	const requestReview = card => {
		const reviewer = pairedReviewer(state, card);
		if (reviewer) add(reviewer.id, card.id, 'review_requested', `review_requested:${card.id}:${card.revision}`);
	};

	// Route changes (member provider/model changed) must wake immediately and rebuild the session:
	//   * a live session's provider is fixed at creation; appending model/selection only changes the model name,
	//     and in practice looks like "model changed to Qwen, provider still deepseek-official → missing key";
	//   * failed members are excluded from auto-wake by agentMember() (to avoid burning budget), but a Human model
	//     change is an explicit repair action and must be allowed, or it stays stuck after the change.
	if (event?.type === 'member/config-updated' && event.payload?.routeChanged === true) {
		const memberId = event.payload.memberId;
		// Wake only members with unfinished tasks: fold has recorded routeStale in the ledger, so idle members
		// naturally rebuild under the new route when truly woken next. Otherwise changing the model for everyone activates N sessions for nothing (r08: 6 times).
		if (canDeliverWake(state, { memberId, reason: 'route_changed' }) && unfinishedTasksFor(state, memberId).length > 0) {
			targets.set(`${memberId}:route_changed`, {
				memberId,
				taskId: null,
				reason: 'route_changed',
				prompt: 'Model/provider switched. Continue with the new configuration: first read the current state of tasks and thread, and do not repeat completed work.',
				key: `route_changed:${event.seq ?? memberId}:${memberId}:${options.projectId ?? ''}`,
			});
		}
	}
	if (event?.type === 'team/startup' || (blueprint && event?.type === 'project/run-state' && event.payload?.runState === 'running')) {
		// Merge normal recovery per member; independent acceptance must deliver per card. Do not truncate todos after a blocked card.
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
				? 'The user is talking to you directly. Answer directly in the current session body and keep tasks in progress. Unless the user explicitly asks, do not forward to the team, post to the main stream, create tasks, or message other members.\n\n' + event.payload.body
				: `Human sent you a direct message: "${String(event.payload?.body ?? '').slice(0, 1200)}". Read the context first, then act on current tasks/thread.`,
		);
	}
	if (event?.type === 'task/created' || (event === null && task !== null && task.status === 'pending')) {
		// Ledger event paths have no nested task: payload has only taskId, which must be fetched from the project.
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
	// A lead handoff or executor takeover changes the version, invalidating old queued deliveries. The new version follows the same acceptance delivery key rule.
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
			// Collect results (core model: PMO schedules, collects results, dispatches): when the batch is fully accepted and the board is empty,
			// call the PMO to report to the Human in the main stream. Previously nobody reported, so the Human had to dig through the board.
			const ownerId = Object.values(state.projects ?? {})[0]?.ownerMemberId;
			if (current.goalPath && Object.values(state.projects ?? {})[0]?.pmoAuto === false) {
				// Even in manual mode, deliver the already scheduled next card; do not rely on PMO timed re-dispatch.
				for (const next of Object.values(state.tasks)) {
					if (next.goalPath && next.blockedBy.includes(current.id)) {
						add(next.assigneeId ?? next.ownerId, next.id, 'task_assigned', `path:${current.id}:${next.id}:${event.seq}`);
					}
				}
			}
			if (ownerId !== undefined && isBoardIdle(state)) {
				add(ownerId, current.id, 'wave_done', `wave_done:${current.id}`, current.blueprintRun
					? 'The first-run draft was accepted. Read the task and hand off the draft, acceptance conclusions, original material sources, and items awaiting user confirmation to the main stream via team action=say, attaching the task card. Remind the user to record actual manual minutes, including preparation and manual review.'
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

		// The ledger writes flat payloads (service: `{ taskId, ...entry }`); nested shapes appear only in the in-memory result of PMO auto-answers.
		if (event.actor?.kind === 'human' && event.payload.requestTeam && THREAD_QUIET_STATUSES.has(current?.status)) {
			const project = state.projects?.[event.projectId] ?? Object.values(state.projects ?? {})[0];
			add(project?.ownerMemberId,taskId,'task_question','question:'+event.seq,
				'The user is asking a question under a closed task. Read this task discussion, past deliveries, and reviews, and answer with team reply; link new work to the original task.');
		}
		const author = event.payload?.authorId ?? event.payload?.entry?.authorId;
		// For an assigned delivery, progress comments add evidence to the thread.
		// Submission, review and changes already have explicit, revision-aware wakes.
		if (current?.codeDelivery && current.assigneeId && !THREAD_QUIET_STATUSES.has(current.status)
			&& (event.actor?.kind === 'human' || (event.actor?.kind === 'agent' && !/[@?]|blocked|help|stuck/i.test(event.payload.body ?? '')))) {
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
			const decidedBy = inbox.decision?.auto === true ? 'PMO' : 'user';
			const prompt = `${decidedBy}'s decision was written into the task discussion. Use team action=thread to view the original text and handle this card within your role; external actions still go to the user.`;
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
			.map((member) => `${member.name}=${member.id} (${member.role || 'member'})`)
			.join(', ');
		const attachments = normalizeAttachments(event.payload?.attachments);
		const attachmentNote = attachments.length > 0 ? ` (${describeAttachments(attachments)}; in this message — look first, then judge.)` : '';
		const mentioned = blueprint ? [] : stringIds(event.payload?.mentions).filter((id) => state.members?.[id]?.kind === 'agent' && state.members[id].status !== 'retired');
		const mentionNames = mentioned.map((id) => state.members[id].name).join(', ');
		const mentionNote = mentioned.length > 0 ? `Human mentioned ${mentionNames}; they also received this message directly. Put them first when assigning.` : '';
		const ownerName = state.members?.[project?.ownerMemberId]?.name ?? 'Lead';
		add(
			project?.ownerMemberId,
			null,
			'human_message',
			`human_message:${event.seq ?? event.payload?.seq}`,
			blueprint
				? `The user said in the main stream: "${body.slice(0, 2000)}".${attachmentNote} First read the first-run card and discussion, then reply with team action=say. Ask the user to provide a sample, manual baseline, and measured manual minutes in "First-run trial". With PMO on, advance based on acceptance and measured evidence; with it off, ask the user to confirm step by step. For reversible options use askHuman with decisionType=routine. When facts are missing or an external action is needed, ask the user personally.`
				: `You are this project's PMO (Project owner). The Human said in the main stream: "${body.slice(0, 2000)}".${attachmentNote}${mentionNote}The Human sees only the main stream, and you are the only member who responds to the Human there. First determine what this sentence is:\n- Greeting, question, confirmation, chat → answer directly in the main stream with team action=say; do not create cards.\n- Work for the team to do → ${PLAN_RULES} If the request is ambiguous, confirm scope with askHuman first.\nDo only the scope the Human asked for; do not expand it yourself. Questions needing the Human's decision use action=askHuman. Available members: ${roster || 'none'}.`,
		);
		// #65: the @-mentioned member receives this sentence directly (the lead receives it as usual and keeps the overall picture).
		if (event.id) for (const wake of targets.values()) {
			if (wake.reason !== 'human_message') continue;
			const linked = stringIds(event.payload.taskIds).filter(id=>state.tasks?.[id] && !state.tasks[id].tombstone);
			if (linked.length) {
				wake.prompt = `The user said about existing task(s) ${linked.join(', ')}: "${body.slice(0,2000)}". First use history to check the original card, this round's artifacts, and reviews. Continue or answer on the original card, respecting independent acceptance and human authorization; if the reference is unclear, ask only one question. Reply with say and include the relevant taskIds.`;
				if (linked.length===1) wake.taskId=linked[0];
			}
			wake.prompt += `\nLedger id of this original instruction: ${event.id}. When creating cards from it, write that id into originRefs; when replying directly, write it into say parentEventId. For delivered files, register relative paths inside the project with artifacts so reviewers can read this round's version.`;
		}
		for (const memberId of mentioned) {
			if (memberId === project?.ownerMemberId) continue;
			add(
				memberId,
				null,
				'human_mention',
				`human_mention:${event.seq ?? event.payload?.seq}`,
				`Human mentioned you in the main stream: "${body.slice(0, 2000)}".${attachmentNote}The project lead (${ownerName}) also received this sentence and coordinates. First read tasks and the main stream, then respond from your role: reply to the Human directly in the main stream with team action=say (this mention allows you one reply, after which speaking rights are withdrawn — think it through before writing); hand card creation or reassignment to the lead and do not start your own separate effort.`,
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
			// Reminders go only to this version's actual reviewer. Do not stuff cards still waiting for a slot back onto the default partner.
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
		// Pending quick re-dispatch (the 60s tick state check fallback): the task is still pending and the responsible slot
		// is idle. The key includes a bucket (at most once per minute) so it does not swallow or get swallowed by
		// task_created dedup keys.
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
		// Always dispatch idle developers (lib/host/pmo.js planIdleStaffing): when claimable todos exist, have each idle developer claim one;
		// spare idle developers are handed to the lead to split new cards and assign directly (the team tool has no reassign action).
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
				return `${member.name} (${member.role || 'developer'}, id ${member.id}${reviewer === undefined ? '' : `, review partner ${reviewer.name}`})`;
			}).join(', ');
			add(lead, null, 'pmo_staffing', `pmo_staffing:${bucket}`, `PMO staffing: ${names} currently have no task, and the board has no todo they can claim. You are the project lead: split unstarted work into new cards and directly assign them with team action=create assigneeId, one card each, with verifiable acceptance criteria in resultDefinition; give each card writeScopes (files or directories to change) that do not overlap between people working at the same time, to avoid overwriting; use blockedBy for ordering. Acceptance is auto-assigned by eligibility and idleness; you do not specify it. If there is truly no work to split, create no cards and end this turn.`);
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
		// An empty board notifies only the lead. Once new tasks are confirmed, wake the corresponding members by card.
		add(project?.ownerMemberId, null, 'pmo_continue', `pmo:${project?.id ?? 'project'}:${bucket}`);
	}
	if (event?.type === 'inbox/item-created') {
		// The ledger writes **flat** payloads ({ itemId, memberId, ref, ... }), not nested
		// payload.item — previously read as nested, so this wake branch never fired.
		const item = event.payload ?? {};
		add(item.memberId, item.ref?.taskId ?? null, 'inbox', `inbox:${item.itemId ?? item.id ?? event.seq}`);
	}
	return [...targets.values()];
}

/** Thread tail: only the last few entries, with bodies truncated by characters to avoid bloating prompts. */
const CONTEXT_ENTRY_LIMIT = 3;
const CONTEXT_BODY_LIMIT = 120;
const CONTEXT_TITLE_LIMIT = 80;

const shortText = (value, limit) => {
	const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
	return text.length > limit ? `${text.slice(0, limit)}…` : text;
};

/**
 * Minimal resumable context for the cold path (session not resumable/rebuilt): one line about the current Task + the last few Thread entries.
 *
 * Why not store another copy: all of this is already in the Project ledger projection (`state.tasks` / `state.threads` /
 * `state.members`); another store would be a second source of truth. This only **feeds** — after a member rebuilds it
 * does not have to recall from scratch "what was just happening and who said what".
 *
 * @param {object} state ledger projection
 * @param {string} taskId current Task
 * @param {{ includeThread?: boolean, entryLimit?: number, bodyLimit?: number }} options
 * @returns {string} starts with a newline; empty string when no content is available
 */
export function describeTaskContext(state, taskId, options = {}) {
	if (typeof taskId !== 'string' || taskId === '') return '';
	const entryLimit = Number.isSafeInteger(options.entryLimit) && options.entryLimit > 0 ? options.entryLimit : CONTEXT_ENTRY_LIMIT;
	const bodyLimit = Number.isSafeInteger(options.bodyLimit) && options.bodyLimit > 0 ? options.bodyLimit : CONTEXT_BODY_LIMIT;
	const lines = [];
	const task = state?.tasks?.[taskId];
	if (task !== undefined && task !== null) {
		const title = shortText(task.title, CONTEXT_TITLE_LIMIT) || '(untitled)';
		lines.push(`[Current Task] #${task.number ?? '?'} ${title} [${task.status ?? '?'}]`);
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
			rendered.push(`- ${author}: ${body}`);
		}
		if (rendered.length > 0) lines.push('[Recent conversation]', ...rendered);
	}
	return lines.length === 0 ? '' : `\n${lines.join('\n')}`;
}

/**
 * Compact Task delta for a live member. Identity, personality and the core
 * skill are activation-only; re-sending them on every wake duplicated the
 * prompt and crowded the persistent session.
 *
 * The Thread tail is attached only when `options.includeThread` is on: **only the cold path** (session not resumable,
 * or after rebuild) needs it; otherwise every wake wastes tokens.
 */
export function describeWake(wake, state, options = {}) {
	if (wake.directSeq) return wake.prompt;
	const member = state.members?.[wake.memberId];
	const task = state.tasks?.[wake.taskId];
	const direct=task?.codeDelivery && task.status==='pending' && task.assigneeId===wake.memberId && wake.reason==='task_assigned';
	const rework=task?.codeDelivery && wake.reason==='changes_requested' && task.assigneeId===wake.memberId &&
		task.status==='in_progress' && task.lastReview?.note && !state.threads?.[task.id]?.entries?.length;
	const boundary = rework ? '[Task boundary] You are still responsible; current expectedRevision='+task.revision+'. No discussion record; fix and rerun per the measurements below, and check the single card if information is insufficient or versions conflict.\n' :
		task?.codeDelivery && wake.reason==='review_requested' ? '[Task boundary]' :
		direct ? '[Task boundary] Claim this card with expectedRevision='+task.revision+', or check tasks on conflict.\n' : typeof wake.taskId === 'string' && wake.taskId !== ''
		? '[Task boundary] Call team tasks with this taskId to read the single card, and read the Thread as needed.\n'
		: '';
	const project = state.projects?.[wake.projectId ?? task?.projectId];
	const handoffHint = project?.compactHandoff === true && task?.blockedBy?.length
		&& (CLAIM_WAKE_REASONS.has(wake.reason) || wake.reason === 'task_created')
		? '\nAfter claiming, first read the previous-card handoff summary returned by claim; read the corresponding card or Thread when you need to verify.' : '';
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
			context='\n[Acceptance material for this version]'+brief+
				'\nThis card has no discussion. Read the files above in one batch; launch safe, independent checks and reads in the same step. Use team tasks to read the single card only when evidence is missing or versions conflict; use team checkpoint when the original text is needed.';
		} else {
			context+='\nUse team tasks with taskId to read the single card and full checklist, and read the discussion and the original assignment text via team checkpoint as needed.';
		}
	}
	if (direct || (task?.codeDelivery && wake.reason==='review_requested'))
		prompt+='\nCall only the listed skills; do not treat a role name as a skill name.';
	if (task?.codeDelivery && task.reopenReason && ['task_reopened','review_requested','startup_resume'].includes(wake.reason)) {
		prompt+='\nReopen reason (full record in the single card reopenReason)'+task.reopenReason.slice(0,320)+
			'. Re-verify existing behavior against the original checklist, then fix new gaps. Use team checkpoint to compare the assignment original text, keep old input samples, and add cases for new boundaries.';
	}
	if (wake.reason === 'decision_answer') {
		const item = state.inbox?.[wake.decisionId];
		const by = item?.decision?.auto === true ? 'PMO' : 'user';
		prompt = `${by} answered your "${item?.ref?.title ?? 'decision request'}".` + (wake.taskId
			? ' Use team thread to read the answer recorded on this card.' : `\n${item?.decision?.body ?? ''}`);
	}
	if (wake.reason === 'changes_requested') {
		const review = state.tasks?.[wake.taskId]?.lastReview;
		const note = review?.note ?? '';
		const limit = rework ? 800 : 320;
		prompt = promptFor(wake.reason, state, wake.taskId) + ' Task id: ' + wake.taskId + '.';
		if (note) prompt += '\nAcceptance note (round ' + review.round + '): ' + note.slice(0, limit);
		if (note.length > limit) prompt += '…\nSee the full note in the single card lastReview.note.';
	}
	const next = options.suggestion;
	if (next) {
		prompt += '\n[PMO next-step suggestion] ' + JSON.stringify(next)
			+ '\nUse the preferred action and reason as the basis, and first check the user original words, the current card, and QA evidence. The lead may dispatch all ready items in the list at once; executors advance only their assigned steps. A suggestion is not user authorization and cannot skip acceptance or expand scope. A finished list reports only results and remaining gaps.';
	} else if (!project?.blueprint && ['wave_done','pmo_continue'].includes(wake.reason)) {
		prompt += '\nNo next-step suggestion has passed evidence checks. Report only the current result and the evidence still missing; do not auto-start a new plan.';
	}
	return `${options.activation ? '' : memoryContext(state)}${boundary}[${member?.name ?? wake.memberId}] ${prompt}${context}${handoffHint}`;
}
