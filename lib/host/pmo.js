import { STALLED_MEMBER_STATUSES, dependenciesDone, isReviewCandidate, needsHumanQa, overlappingWrites, teamRoles, writeScopeConflict } from '../domain/policy.js';
import { canDispatchTask } from '../domain/task.js';

/**
 * PMO decision policy.
 *
 * Human is not in the loop when PMO auto mode is on: choose the recommendation
 * when one exists, otherwise choose the option that protects delivery value
 * (complete/core) over minimum-effort options. The answer is intentionally
 * explicit so it is auditable in the Task Thread.
 */

const LOW_VALUE = /minimal|defer|postpone|do not|pause|keep the status quo|not now|documentation only|skeleton only/i;
const HIGH_VALUE = /complete|core|full|production-ready|all platforms|priority/i;
const NEGATED_RECOMMENDATION = /\bnot\s+(?:recommended|advised)\b/i;

function clean(value) {
	return typeof value === 'string' ? value.trim() : '';
}

/** Recognize option letters, also accepting `A (recommended): ...` or `B core plan`. */
function optionLetter(value) {
	const match = /^\s*\(?([A-Za-z])(?:\([^)]+\)\s*[.:]|[).:]|\s+)/.exec(value);
	return match === null ? null : match[1].toUpperCase();
}

/** Option letter named in the recommendation (`recommend B` / `choose: C` / `select A`). */
function recommendationLetter(recommendation) {
	const match = /(?:recommend|suggest|select|choose|option|pick)\s*[:-]?\s*\(?([A-Za-z])\b/i.exec(recommendation)
		?? /^\s*\(?([A-Za-z])[).:]/.exec(recommendation);
	return match === null ? null : match[1].toUpperCase();
}

/** Which option an explicit recommendation hits: letter first, then mutual containment. */
function explicitPick(options, recommendation) {
	if (recommendation === '') return null;
	const exact = options.find((option) => option === recommendation);
	if (exact !== undefined) return exact;
	if (NEGATED_RECOMMENDATION.test(recommendation)) return null;
	const letter = recommendationLetter(recommendation);
	if (letter !== null) {
		const byLetter = options.find((option) => optionLetter(option) === letter);
		if (byLetter !== undefined) return byLetter;
	}
	return options.find((option) => recommendation.includes(option) || option.includes(recommendation)) ?? null;
}

function scoreOption(value) {
	// Negations take priority over positive keywords; an option letter is not delivery value.
	if (NEGATED_RECOMMENDATION.test(value)) return -100;
	let score = 0;
	if (/\brecommend(?:ed|ation)?\b/i.test(value)) score += 20;
	if (HIGH_VALUE.test(value)) score += 12;
	if (/core|complete/i.test(value)) score += 6;
	if (LOW_VALUE.test(value)) score -= 20;
	return score;
}

/** Return [ { id, value } ] for every question. */
export function chooseDecisionAnswers(questions) {
	return (Array.isArray(questions) ? questions : []).map((question, index) => {
		const id = typeof question?.id === 'string' && question.id !== '' ? question.id : `q${index + 1}`;
		const options = Array.isArray(question?.options) ? question.options.map(clean).filter(Boolean) : [];
		const recommendation = clean(question?.recommendation);
		if (options.length > 0) {
			// If the question gives an explicit recommendation, pick it — fall back to keyword scoring only without a recommendation or when it matches no option.
			// Otherwise "recommend A" could be scored to B by keywords, and the PMO's automatic decision
			// would contradict the question's recommendation.
			const explicit = explicitPick(options, recommendation);
			if (explicit !== null) return { id, value: explicit };
			const picked = options
				.map((option) => ({ option, score: scoreOption(option) }))
				.sort((left, right) => right.score - left.score)[0];
			return { id, value: picked?.option || recommendation || 'Run the complete core plan' };
		}
		return { id, value: recommendation || 'Run the most complete, acceptable option with the highest long-term value' };
	});
}

const MINUTE = 60_000;

/**
 * Which reminders the PMO sweep should send for an active Task (in order: review / heartbeat / escalate / stall).
 *
 * Two clocks are kept separate:
 *   - threadIdle: since the last Thread entry or Task state change — used only to decide whether a heartbeat is due;
 *   - stateIdle: since the Task state (claim/submit/accept...) last changed — used for the sweep and escalation.
 * Real case (r06): the executor wrote the deliverable in the Thread and @-mentioned the reviewer without submitting, so every 10-minute heartbeat
 * reply refreshed the single clock; the sweep (30 minutes) and escalation (60 minutes) never triggered, the owner was never called, and
 * heartbeats ran 6 times an hour forever. Replies are not progress; state changes are.
 * A Task awaiting acceptance uses only the state clock (the executor's Thread chatter cannot mask silent QA).
 *
 * @param {any} task
 * @param {{ threadAt?: number|null, now: number, last?: Record<string, number> }} options
 *   last: when each reminder was last sent (review/heartbeat/escalate/stall).
 * @returns {Array<'review'|'heartbeat'|'escalate'|'stall'>}
 */
export function planTaskNudges(task, { state, threadAt = null, now, last = {} }) {
	const taskAt = Number.isFinite(task?.updatedAt) ? task.updatedAt : 0;
	if (taskAt === 0) return [];
	const stateIdle = now - taskAt;
	const threadIdle = task.status === 'pending_acceptance'
		? stateIdle
		: now - Math.max(taskAt, Number.isFinite(threadAt) ? threadAt : 0);
	const due = (kind, every) => now - (last[kind] ?? 0) >= every;
	const out = [];
	// Always remind reviewers for pending acceptance (#18): qaRequired only decides who is eligible to accept, not whether to remind.
	if (task.status === 'pending_acceptance') {
		if (stateIdle < 10 * MINUTE || task.irreversible || (state && needsHumanQa(state, task))) return out;
		if (due('review', 10 * MINUTE)) out.push('review');
		if (stateIdle >= 60 * MINUTE && due('escalate', 60 * MINUTE)) out.push('escalate');
		return out;
	}
	if (threadIdle >= 10 * MINUTE && stateIdle < 30 * MINUTE && due('heartbeat', 10 * MINUTE)) out.push('heartbeat');
	if (stateIdle >= 60 * MINUTE && due('escalate', 60 * MINUTE)) out.push('escalate');
	if (stateIdle >= 30 * MINUTE && due('stall', 30 * MINUTE)) out.push('stall');
	return out;
}

/** Re-dispatch cap per pending card: re-dispatch is a fallback for "the wake may not have arrived", not a reminder. */
export const PMO_DISPATCH_LIMIT = 3;

/**
 * Whether quick re-dispatch (R-14) for a pending card should fire: returns the responsible member id, or null.
 *
 * Busyness uses only **live turns** (host turn/start → turn/end), not the ledger projection: the ledger has no "turn end"
 * event, so a member stays running forever once session-bound — #18 and the real il2c ledger (2997 wakes,
 * 0 pmo_dispatch) both show the old check made re-dispatch dead code. At most PMO_DISPATCH_LIMIT times per card,
 * with repeated re-dispatch for the same responsible member backing off at 60 and 120 seconds; if still unclaimed, escalate via stall/escalate.
 *
 * @param {any} task
 * @param {any} state ledger projection
 * @param {{ inTurn: (sessionId: string) => boolean, last?: { at: number, count: number, memberId: string }, now: number, reservedScopes?: string[] }} options
 * @returns {string | null}
 */
export function planDispatch(task, state, { inTurn, last, now, reservedScopes }) {
	const responsibleId = task?.assigneeId ?? task?.ownerId;
	if (!canDispatchTask(state, task, responsibleId)) return null;
	if (overlappingWrites(task.writeScopes, reservedScopes)) return null;
	const responsible = state.members[responsibleId];
	if (typeof responsible.sessionId === 'string' && inTurn(responsible.sessionId)) return null;
	if (last?.memberId === responsibleId) {
		if (last.count >= PMO_DISPATCH_LIMIT) return null;
		if (last.count > 0 && now - last.at < MINUTE * 2 ** (last.count - 1)) return null;
	}
	return responsibleId;
}

/** At most three staffing reminders for the same batch of tasks and idle members; recompute when tasks or people change. */
export const PMO_STAFFING_BASE = 10 * MINUTE;

/** Unfinished cards (todo / in progress / awaiting acceptance). */
function openTasks(state) {
	return Object.values(state?.tasks ?? {}).filter((task) => task?.tombstone !== true && ['pending', 'in_progress', 'pending_acceptance'].includes(task.status));
}

export function hasWorkToStaff(state, open = openTasks(state)) {
	return open.some(task => task.status !== 'pending_acceptance' && !(task.codeDelivery && task.assigneeId));
}

/** Stats are judged per card. Dispatch passes the idle count, reserves write scopes card by card in number order, and skips conflicts. */
function claimableTasks(state, open, slots) {
	const ready = open
		.filter(task => task.status === 'pending' && task.assigneeId == null && dependenciesDone(task, state.tasks))
		.sort((a, b) => (a.number ?? 0) - (b.number ?? 0) || String(a.id).localeCompare(String(b.id)));
	const tasks = [];
	for (const task of ready) {
		if (writeScopeConflict(task, state.tasks)) continue;
		if (slots !== undefined && tasks.some(other => overlappingWrites(task.writeScopes, other.writeScopes))) continue;
		tasks.push(task);
		if (tasks.length === slots) break;
	}
	return { tasks, waiting: tasks.length < ready.length };
}

/** Developer members with no unfinished card assigned. Temporary turn entry does not change this set. */
function unassignedDevelopers(state, open) {
	return teamRoles(state).developers.filter(member => !open.some(task => task.assigneeId === member.id ||
		(task.status === 'pending_acceptance' && !task.irreversible && task.reviewTargetId === member.id)));
}

function availableNow(member, inTurn) {
	return typeof member.sessionId !== 'string' || !inTurn(member.sessionId);
}

/**
 * Always dispatch idle developers (user 2026-11-20: assign as many tasks as there are development-capable roles, promptly; the PMO assigns new tasks to new members promptly).
 *
 * While the board still has todo or in-progress cards, find **idle developers**:
 * active, neither lead nor reviewer (teamRoles), with no unfinished card (including awaiting acceptance — by rule they cannot claim a new card then),
 * and not in a turn. Then:
 * - with **claimable todos** (pending, unassigned, dependencies done): one per person in queue order, asking them to claim (claims);
 * - if todos are insufficient: hand the remaining idle developers (spare) to the lead to split new cards and assign directly — the team tool has no reassign action, so assigned cards are untouched.
 * New members are found at the next sweep (≤60s). The same situation is re-prompted only after 10 and 20 minutes.
 *
 * @param {any} state ledger projection
 * @param {{ now: number, inTurn: (sessionId: string) => boolean, last?: { at: number, signature: string, repeats: number } }} options
 * @returns {{ claims: Array<{ memberId: string, taskId: string }>, spare: string[], signature: string, repeats: number } | null}
 */
export function planIdleStaffing(state, { now, inTurn, last = { at: 0, signature: '', repeats: 0 } }) {
	const open = openTasks(state);
	if (!hasWorkToStaff(state, open)) return null;
	// One dispatch briefly puts members in a turn; never treat the same tasks as new work and dispatch repeatedly because of that.
	const available = unassignedDevelopers(state, open);
	const idle = available.filter(member => availableNow(member, inTurn));
	if (idle.length === 0) return null;
	const {tasks, waiting} = claimableTasks(state, open, idle.length);
	const claims = tasks.map((task, index) => ({ memberId: idle[index].id, taskId: task.id }));
	// When existing todos are waiting for write scopes to be released, no extra call to the lead to split cards is needed.
	const spare = waiting || open.some(task => task.goalPath) ? [] : idle.slice(tasks.length).map((member) => member.id);
	if (!claims.length && !spare.length) return null;
	const signature = JSON.stringify([available.map(member => member.id), open.map(task => [task.id, task.revision, task.status, task.assigneeId])]);
	const repeats = signature === last.signature ? last.repeats + 1 : 0;
	if (repeats >= PMO_DISPATCH_LIMIT) return null;
	if (repeats > 0) {
		if (now - last.at < PMO_STAFFING_BASE * 2 ** (repeats - 1)) return null;
	} else if (now - last.at < MINUTE) {
		return null;
	}
	return { claims, spare, signature, repeats };
}

/** Staffing advice: a card must wait this long to count as "slow"; cooldown after the same kind of advice. */
export const STAFFING_ADVICE_WAIT = 30 * MINUTE;
export const STAFFING_ADVICE_COOLDOWN = 4 * 60 * MINUTE;
/** Default host limit on concurrently running subagents (dsh-subagent maxActiveSubagents); the capacity error's number is authoritative. */
export const HOST_SUBAGENT_LIMIT = 8;

function taskAge(task, now) {
	// A lead change updates the card, but awaiting acceptance is timed from this round's submission.
	const waitingSince = task.status === 'pending_acceptance' && Number.isFinite(task.submittedAt)
		? task.submittedAt : task.updatedAt;
	const since = Number(waitingSince ?? task.createdAt ?? now);
	return Number.isFinite(since) ? Math.max(0, now - since) : 0;
}

function waitingSummary(tasks, now) {
	let oldest = 0;
	let total = 0;
	for (const task of tasks) {
		const age = taskAge(task, now);
		oldest = Math.max(oldest, age);
		total += age;
	}
	return { count: tasks.length, oldestMinutes: Math.round(oldest / MINUTE), meanMinutes: tasks.length ? Math.round(total / tasks.length / MINUTE) : 0 };
}

function tasksWithoutReviewer(state, tasks) {
	const members = Object.values(state.members ?? {});
	return tasks.filter((task) => !members.some((member) => isReviewCandidate(member, task, state)));
}

export const ACCEPTANCE_ACTIVITY = new Map([
	['task/submitted', 'submitted'],
	['task/accepted', 'accepted'],
	['review/accepted', 'accepted'],
	['review/human_self_accept', 'accepted'],
	['task/changes-requested', 'returned'],
	['review/changes-requested', 'returned'],
]);

/** An unlinked sample uses wall time. Consecutive samples count newly appended records. */
export function staffingReview(state, events, {
	now, intervalMs, since = now - intervalMs, afterSeq = null, capacity, capacitySource = null,
	occupiedSlots = null, remainingSlots = null, inTurn, advice = [], suppressed = [],
}) {
	const headSeq = state.lastSeq ?? null;
	const people = new Map(Object.values(state.members ?? {})
		.filter((member) => member.kind === 'agent' && member.status !== 'retired')
		.map(({ id, role, status }) => [id, { id, role: role || 'Unassigned role', status, submitted: 0, accepted: 0, returned: 0 }]));
	const submissions = new Map();
	const acceptanceActivity = { submitted: 0, accepted: 0, returned: 0, humanSelfAccepted: 0 };
	for (const event of events) {
		if (afterSeq === null) {
			if (!Number.isFinite(event.at) || event.at <= since || event.at > now) continue;
		} else if (!Number.isSafeInteger(event.seq) || event.seq <= afterSeq || event.seq > headSeq) continue;
		const activity = ACCEPTANCE_ACTIVITY.get(event.type);
		const taskId = event.payload?.taskId ?? event.payload?.id;
		if (activity === undefined || typeof taskId !== 'string' || taskId === '') continue;
		acceptanceActivity[activity] += 1;
		if (activity === 'submitted') {
			const member = event.actor?.kind === 'agent' ? people.get(event.actor.memberId) : undefined;
			submissions.set(taskId, member);
			if (member) member.submitted += 1;
		} else {
			const selfAccepted = activity === 'accepted' && (event.type === 'review/human_self_accept' || event.payload?.selfExecuted === true);
			const member = submissions.get(taskId);
			if (selfAccepted) acceptanceActivity.humanSelfAccepted += 1;
			else if (member) member[activity] += 1;
			submissions.delete(taskId);
		}
	}
	const groups = new Map();
	for (const member of people.values()) {
		const group = groups.get(member.role) ?? { role: member.role, members: [], assigned: [], inProgress: 0 };
		group.members.push({ ...member, returnRate: member.submitted ? member.returned / member.submitted : null });
		groups.set(member.role, group);
	}
	const open = openTasks(state);
	const waitingReview = open.filter(({ status }) => status === 'pending_acceptance');
	const missingReviewers = tasksWithoutReviewer(state, waitingReview);
	const activeMemberTurns = typeof inTurn === 'function'
		? [...people.keys()].map((id) => state.members[id].sessionId).filter((id) => typeof id === 'string' && inTurn(id)).length
		: null;
	for (const task of open) {
		const group = groups.get(people.get(task.assigneeId)?.role);
		if (!group) continue;
		if (task.status === 'pending') group.assigned.push(task);
		if (task.status === 'in_progress') group.inProgress += 1;
	}
	return {
		since, now, afterSeq, headSeq, capacity, capacitySource, capacityScope: 'agent-tree', occupiedSlots, remainingSlots, activeMemberTurns,
		claimable: waitingSummary(claimableTasks(state, open).tasks, now),
		pendingAcceptance: waitingSummary(waitingReview, now),
		acceptanceActivity,
		pendingAcceptanceWithoutReviewer: { ...waitingSummary(missingReviewers, now), taskIds: missingReviewers.map(({ id }) => id) },
		roles: [...groups.values()].map(({ assigned, ...group }) => ({ ...group, assignedQueue: waitingSummary(assigned, now) })),
		advice,
		suppressed,
	};
}

/**
 * Staffing advice (user 2026-11-20: from a management view, add people when progress is too slow; the Human decides). The plugin judges from the board itself, not from a model:
 * - Not enough developers: claimable todos have waited ≥ 30 minutes with no idle developer (planIdleStaffing dispatches idle developers first).
 *   suggested count = waiting todos, at most 3.
 * - Not enough QA: cards awaiting acceptance have waited ≥ 30 minutes, and they have no eligible reviewer, the team has no QA role, or each QA role has ≥ 2 cards. Suggest adding 1.
 * When team headcount plus the suggested count exceeds the host's concurrent-run limit, state in the reasons that the extra people will queue and the speedup is limited.
 * When someone in that role is stalled (failed / unavailable, waiting for Human recovery), switch to "suggest recovery": the person still exists, just stopped; recovering is faster than adding,
 * and takes no new slot (real case il2c 2026-11-20: QA member Baiyan stalled with a model error at 06:53, two cards awaited acceptance for 9 hours, while the old version said "the team has no QA, suggest adding 1").
 * The same kind of advice is raised at most once per 4 hours; do not repeat while the previous one is unread. Cooldown reads the ledger inbox and survives restart.
 *
 * @param {any} state ledger projection
 * @param {{ now: number, inTurn: (sessionId: string) => boolean, capacity?: number, remainingSlots?: number | null, humanId?: string | null, wait?: number, onSuppressed?: (entry: object) => void }} options the "slow" threshold wait comes from the staffingAdviceMinutes setting
 * @returns {Array<{ role: 'developer' | 'qa', action: 'add' | 'recover', count: number, memberIds: string[], title: string, reasons: string[], taskIds: string[] }>}
 */
export function planStaffingAdvice(state, { now, inTurn, capacity = HOST_SUBAGENT_LIMIT, remainingSlots = null, humanId = null, wait = STAFFING_ADVICE_WAIT, onSuppressed }) {
	const open = openTasks(state);
	if (open.length === 0) return [];
	const age = (task) => taskAge(task, now);
	const minutes = (ms) => Math.round(ms / MINUTE);
	const { qas, stalled } = teamRoles(state);
	const advice = [];
	const longest = (tasks) => minutes(Math.max(...tasks.map(age)));
	const names = (members) => members.map((member) => member.name ?? member.id).join(', ');
	const recover = (role, members, waited) => ({ role, action: 'recover', count: members.length, memberIds: members.map((member) => member.id),
		reasons: [`${waited}, but ${role === 'developer' ? 'developer' : 'QA'} ${names(members)} stalled (failure notice in the inbox): they can take over once recovered, with no need to add people`] });
	const waitingWork = claimableTasks(state, open).tasks.filter((task) => age(task) >= wait);
	if (waitingWork.length > 0 && !unassignedDevelopers(state, open).some(member => availableNow(member, inTurn))) {
		const waited = `${waitingWork.length} pending task${waitingWork.length === 1 ? '' : 's'} waited ${longest(waitingWork)} minutes, and all developers are busy`;
		advice.push({ taskIds: waitingWork.map((task) => task.id), ...(stalled.developers.length > 0
			? recover('developer', stalled.developers, waited)
			: { role: 'developer', action: 'add', count: Math.min(waitingWork.length, 3), memberIds: [], reasons: [waited] }) });
	}
	const waitingReview = open.filter((task) => task.status === 'pending_acceptance' && !task.irreversible && age(task) >= wait);
	const missingReviewers = tasksWithoutReviewer(state, waitingReview);
	if (waitingReview.length > 0 && (missingReviewers.length > 0 || qas.length === 0 || waitingReview.length >= 2 * qas.length)) {
		const affected = missingReviewers.length > 0 ? missingReviewers : waitingReview;
		const waited = `${affected.length} card${affected.length === 1 ? '' : 's'} awaiting acceptance waited ${longest(affected)} minutes`;
		const restorable = stalled.qas.filter((member) =>
			affected.some((task) => isReviewCandidate({ ...member, status: 'idle' }, task, state)));
		const shortage = qas.length === 0 ? 'the team has no QA member'
			: missingReviewers.length > 0 ? 'no reviewer satisfies the task rules'
				: `${qas.length} QA members each have ${Math.ceil(waitingReview.length / qas.length)} cards`;
		advice.push({ taskIds: affected.map((task) => task.id), ...(restorable.length > 0
			? recover('qa', restorable, waited)
			: { role: 'qa', action: 'add', count: 1, memberIds: [], reasons: [`${waited}, ${shortage}`] }) });
	}
	const headcount = Object.values(state?.members ?? {}).filter((member) => member?.kind === 'agent' && member.status !== 'retired' && !STALLED_MEMBER_STATUSES.includes(member.status)).length;
	const recent = (role) => Object.values(state?.inbox ?? {}).find((item) =>
		item.ref?.kind === 'staffing_advice' && item.ref.role === role
		&& (humanId === null || item.memberId === humanId)
		&& (item.state === 'unread' || now - Number(item.createdAt ?? 0) < STAFFING_ADVICE_COOLDOWN));
	return advice.filter(({ role, action, taskIds }) => {
		const prior = recent(role);
		if (prior === undefined) return true;
		onSuppressed?.({ role, action, taskIds, reason: prior.state === 'unread' ? 'unread-advice' : 'cooldown' });
		return false;
	}).map((entry) => {
		const reasons = [...entry.reasons];
		const who = entry.role === 'developer' ? 'developer' : 'QA';
		if (entry.action === 'recover') return { ...entry, reasons, title: `Suggest recovering the stalled ${who}: ${reasons.join('; ')}` };
		if (remainingSlots !== null && remainingSlots < entry.count) {
			reasons.push(`At sampling time this agent tree had ${remainingSlots} free concurrency slots; new members starting together will queue`);
		} else if (headcount + entry.count > capacity) {
			reasons.push(`The team has ${headcount} AI members; with this agent tree's ${capacity} concurrency slots, running them all at once will queue`);
		}
		return { ...entry, reasons, title: `Suggest adding ${entry.count} ${who}: ${reasons.join('; ')}` };
	});
}
