/**
 * Read models derived from one Project's ledger state.
 *
 * These are pure functions: no I/O, no clocks beyond the passed `now`, no
 * new events. The Host routes and the workbench both consume the same shapes.
 */

import { isInformationalThreadMention } from '../domain/inbox.js';
import { needsHumanQa, pairedReviewer, STALLED_MEMBER_STATUSES } from '../domain/policy.js';
import { isTaskBlocked } from '../ledger/fold.js';

function nameOf(state, memberId) {
	if (memberId === null || memberId === undefined) return null;
	return state.members?.[memberId]?.name ?? memberId;
}

const isBlocked = (state, task) => isTaskBlocked(state, task);

/** The goal list only references tasks and stores no progress or focus that could drift. Ungrouped historical cards keep the project goal. */
export function goalProgress(state, project, tasks) {
	const groups = new Map();
	const decisions = new Map(Object.values(state.inbox ?? {})
		.filter(item => item.requiresDecision && ['read', 'unread'].includes(item.state) && item.ref?.taskId)
		.map(item => [item.ref.taskId, item.ref.title]));
	let focus = null;
	let updatedAt = project.createdAt;
	for (const task of tasks.slice().sort((a, b) => a.number - b.number)) {
		const key = task.goalPath?.firstNumber ?? 0;
		if (!groups.has(key)) groups.set(key, {
			title: task.goalPath?.title ?? (project.goal || project.name), taskIds: [], done: 0, cancelled: 0,
		});
		const goal = groups.get(key);
		goal.taskIds.push(task.id);
		updatedAt = Math.max(updatedAt ?? 0, task.updatedAt ?? 0);
		if (task.status === 'done') goal.done++;
		else if (task.status === 'cancelled') goal.cancelled++;
		else if (!goal.currentId) {
			goal.currentId = task.id;
			focus ??= task.id;
			const member = state.members[task.assigneeId ?? task.ownerId];
			const dependency = task.blockedBy.find(id => state.tasks[id]?.status !== 'done');
			if (decisions.has(task.id)) goal.blocker = { kind: 'decision', detail: decisions.get(task.id) };
			else if (dependency) goal.blocker = { kind: 'dependency', detail: state.tasks[dependency]?.number ?? dependency };
			else if (task.needsHumanQa) goal.blocker = { kind: 'humanQa' };
			else if (task.changesRequested) goal.blocker = { kind: 'changes', detail: state.tasks[task.id].lastReview.note };
			else if (STALLED_MEMBER_STATUSES.includes(member?.status)) goal.blocker = { kind: 'failure', detail: member.name };
		}
	}
	const goals = [...groups.values()];
	// Show only suggestions actually delivered to the current assignee. A claim can reuse them; reassignment, rejection, or user correction invalidates them.
	const advice = state.pmoAdvice;
	const task = state.tasks[focus];
	if (task?.goalPath && advice?.taskId === focus && advice.memberId === task.assigneeId &&
		((task.status === 'pending' && task.revision === advice.revision) ||
		 (task.status === 'in_progress' && task.revision === advice.revision + 1)) &&
		!state.stream.some(e => e.kind === 'human_message' && e.seq > advice.basedOn)) {
		groups.get(task.goalPath.firstNumber).advice = { text: advice.text, why: advice.why };
		updatedAt = Math.max(updatedAt, advice.at);
	}
	return { goals, focus, updatedAt, completed: goals.filter(goal => goal.done === goal.taskIds.length).length };
}

function threadReplies(state, taskId) {
	return state.threads?.[taskId]?.headSeq ?? 0;
}

export function evidenceRef(entry) {
	const label = typeof entry === 'string' ? entry : String(entry?.label ?? entry?.value ?? entry?.text ?? entry?.kind ?? '');
	const ref = typeof entry?.ref === 'string' ? entry.ref : /^(?:https?:\/\/|evt_|tsk_)/i.test(label) ? label : '';
	return {label,ref};
}

/** One compact Task card shared by board, quadrants and bootstrap. */
export function taskCard(state, task) {
	const reviewing = task.status === 'pending_acceptance';
	const target = reviewing ? pairedReviewer(state, task) : undefined;
	const human = reviewing && !target && needsHumanQa(state, task);
	return {
		id: task.id,
		number: task.number ?? null,
		title: task.title ?? '',
		status: task.status,
		owner: nameOf(state, task.ownerId ?? task.accountableOwnerId),
		ownerId: task.ownerId ?? task.accountableOwnerId ?? null,
		assignee: nameOf(state, task.assigneeId),
		assigneeId: task.assigneeId ?? null,
		replies: threadReplies(state, task.id),
		following: (state.followers?.[task.id] ?? []).length > 0,
		blockedBy: Array.isArray(task.blockedBy) ? [...task.blockedBy] : [],
		...(task.goalPath ? { goalPath: task.goalPath } : {}),
		blocked: isBlocked(state, task),
		writeScopes: Array.isArray(task.writeScopes) ? [...task.writeScopes] : [],
		revision: task.revision,
		reviewRound: task.reviewRound ?? 0,
		changesRequested: task.lastReview?.verdict === 'changes_requested',
		originRefs: task.originRefs ?? [],
		resultDefinition: task.blueprintRun
			? `${task.resultDefinition}\n\nUser-provided material follows. Use it as the source of evidence.\n\n${task.blueprintRun.sample}`
			: task.resultDefinition ?? '',
		irreversible: task.irreversible === true,
		qaRequired: task.qaRequired === true,
		...(task.blueprintRun ? {blueprintRun:true} : {}),
		...(reviewing ? { reviewTargetId:target?.id ?? null, reviewTargetName:target?.name ?? null, reviewQueued:!target && !human } : {}),
		...(human ? { needsHumanQa: true } : {}),
		...(task.verification ? { verification: task.verification } : {}),
		qaChecklist: task.qaChecklist ?? [],
		// The acceptance panel must show "what was submitted": the domain writes summary/evidence on the task root,
		// so normalize that into the submission shape the panel consumes and normalize evidence entries ({kind,value}
		// → {label,ref}); otherwise the panel always shows the "no evidence" placeholder. When both are empty return null
		// so the panel can distinguish "not submitted" from "submitted empty content".
		submission: (() => {
			const summary = typeof task.summary === 'string' ? task.summary : '';
			const evidence = (Array.isArray(task.evidence) ? task.evidence : []).map(evidenceRef);
			if (summary === '' && evidence.length === 0) return null;
			return { summary, evidence };
		})(),
		// The completion panel reads completedAt / acceptedBy, while the domain stores only acceptedAt and reviewerId;
		// project them here into the panel fields, otherwise done cards always show "no information".
		completedAt: task.status === 'done' ? doneAt(task) : (task.acceptedAt ?? null),
		reviewerId: task.reviewerId ?? task.lastReview?.reviewerId ?? null,
		acceptedBy: task.reviewerId === undefined || task.reviewerId === null ? null : nameOf(state, task.reviewerId),
		evidenceCount: Array.isArray(task.evidence) ? task.evidence.length : 0,
		createdAt: task.createdAt ?? null,
		updatedAt: task.updatedAt ?? null,
		lastReplyAt: state.threads?.[task.id]?.lastAt ?? null,
	};
}

function doneAt(task) {
	return task.acceptedAt ?? task.updatedAt ?? 0;
}

/** Four-column board, pending/blocked split by badge not by column. */
export function boardView(state, options = {}) {
	const doneLimit = Number.isSafeInteger(options.doneLimit) && options.doneLimit > 0 ? options.doneLimit : 50;
	const tasks = Object.values(state.tasks ?? {}).filter((task) => task.tombstone !== true);
	const buckets = { todo: [], in_progress: [], pending_acceptance: [], done: [] };
	for (const task of tasks) {
		if (task.status === 'pending') buckets.todo.push(task);
		else if (task.status === 'in_progress') buckets.in_progress.push(task);
		else if (task.status === 'pending_acceptance') buckets.pending_acceptance.push(task);
		else if (task.status === 'done') buckets.done.push(task);
	}
	buckets.done.sort((left, right) => doneAt(right) - doneAt(left));
	const doneTotal = buckets.done.length;
	const todo = buckets.todo
		.sort((left, right) => (left.number ?? 0) - (right.number ?? 0))
		.map((task) => taskCard(state, task));
	const inProgress = buckets.in_progress
		.sort((left, right) => (left.updatedAt ?? 0) - (right.updatedAt ?? 0))
		.map((task) => taskCard(state, task));
	const pendingAcceptance = buckets.pending_acceptance
		.sort((left, right) => (left.updatedAt ?? 0) - (right.updatedAt ?? 0))
		.map((task) => taskCard(state, task));
	const done = buckets.done.slice(0, doneLimit).map((task) => taskCard(state, task));
	return {
		rev: state.lastSeq ?? 0,
		columns: { todo, in_progress: inProgress, pending_acceptance: pendingAcceptance, done },
		counts: {
			todo: todo.length,
			in_progress: inProgress.length,
			pending_acceptance: pendingAcceptance.length,
			done: doneTotal,
		},
		blockedCount: [...buckets.todo, ...buckets.pending_acceptance].filter((task) => isBlocked(state, task)).length,
		doneHasMore: doneTotal > done.length,
		doneLimit,
	};
}

/** The project overview buckets accepted tasks by the latest seven 24-hour windows and counts current work by present ownership. */
export function projectOverview(state, board, now = Date.now()) {
	const dayMs = 24 * 60 * 60 * 1000;
	const dayEnds = Array.from({ length: 7 }, (_, index) => now - (6 - index) * dayMs);
	const memberTasks = new Map(Object.values(state.members ?? {})
		.filter((member) => member.kind === 'agent' && member.status !== 'retired')
		.map((member) => [member.id, { active: [], reviews: [], daily: dayEnds.map(() => []) }]));
	let accepted = 0;
	let firstPass = 0;
	let sampleSize = 0;
	const cycles = [];
	const metricTasks = {accepted:[], firstPass:[], cycle:[]};
	for (const task of Object.values(state.tasks ?? {})) {
		if (task.tombstone === true) continue;
		const executor = memberTasks.get(task.assigneeId);
		if (task.status === 'pending_acceptance') memberTasks.get(pairedReviewer(state,task)?.id)?.active.push(task.id);
		if (['pending', 'in_progress', 'pending_acceptance'].includes(task.status)) executor?.active.push(task.id);
		if (task.status !== 'done' || !Number.isFinite(task.acceptedAt)) continue;
		const slot = 6 - Math.floor((now - task.acceptedAt) / dayMs);
		if (slot < 0 || slot > 6) continue;
		accepted += 1;
		metricTasks.accepted.push(task.id);
		executor?.daily[slot].push(task.id);
		memberTasks.get(task.reviewerId)?.reviews.push(task.id);
		if (task.reviewRound >= 1) {
			sampleSize += 1;
			metricTasks.firstPass.push(task.id);
			if (task.reviewRound === 1) firstPass += 1;
		}
		if (Number.isFinite(task.claimedAt) && task.claimedAt <= task.acceptedAt) {
			metricTasks.cycle.push(task.id);
			cycles.push((task.acceptedAt - task.claimedAt) / 60_000);
		}
	}
	cycles.sort((a, b) => a - b);
	const middle = Math.floor(cycles.length / 2);
	const medianMinutes = cycles.length ? Math.round(((cycles[middle] + cycles[Math.floor((cycles.length - 1) / 2)]) / 2) * 10) / 10 : null;
	const evidenceTaskIds = board.columns.done.filter((task) => task.submission?.evidence.some((entry) => entry.label.trim() || entry.ref.trim()))
		.slice(0, 6).map((task) => task.id);
	const collaboration = Array.from(memberTasks, ([memberId, groups]) => {
		const daily = groups.daily.map(ids => ids.length);
		return { memberId, active: groups.active.length, reviews: groups.reviews.length, deliveries: daily.reduce((sum, n) => sum + n, 0), daily };
	});
	return { dayEnds, accepted, firstPass, sampleSize, medianMinutes, cycleSamples: cycles.length, collaboration, memberTasks: Object.fromEntries(memberTasks), evidenceTaskIds, metricTasks };
}

function quadrantItem(state, task, category) {
	return {
		id: task.id,
		kind: 'task',
		category,
		title: task.title ?? '',
		taskId: task.id,
		taskNumber: task.number ?? null,
		ownerName: nameOf(state, task.ownerId ?? task.accountableOwnerId),
		assigneeName: nameOf(state, task.assigneeId),
		waitingSince: task.updatedAt ?? null,
		doneAt: category === 'done' ? doneAt(task) : null,
		evidenceCount: Array.isArray(task.evidence) ? task.evidence.length : 0,
	};
}

/**
 * Four quadrants by attention, not by priority:
 * Q1 needs you, Q2 in motion, Q3 waiting/blocked, Q4 recently done.
 * One Task appears in exactly one quadrant (Q1 > Q3 > Q2 > Q4).
 */
export function quadrantsView(state, options = {}) {
	const now = Number.isFinite(options.now) ? options.now : Date.now();
	const q4Limit = Number.isSafeInteger(options.q4Limit) && options.q4Limit > 0 ? Math.min(options.q4Limit, 50) : 20;
	const q4Days = Number.isFinite(options.q4Days) && options.q4Days > 0 ? options.q4Days : 7;
	const humanId = options.humanMemberId ?? state.humanMemberId ?? 'mem_human';
	const cutoff = now - q4Days * 24 * 60 * 60 * 1000;

	const tasks = Object.values(state.tasks ?? {}).filter((task) => task.tombstone !== true);
	const used = new Set();
	const q1 = [];
	const q2 = [];
	const q3 = [];
	const q4 = [];

	for (const task of tasks) {
		if (task.status !== 'pending_acceptance') continue;
		const humanMustReview = needsHumanQa(state, task) || task.assigneeId === humanId;
		if (humanMustReview) {
			q1.push(quadrantItem(state, task, task.irreversible ? 'irreversible' : 'review'));
			used.add(task.id);
		}
	}

	for (const item of Object.values(state.inbox ?? {})) {
		if (item.memberId !== humanId || item.requiresDecision !== true) continue;
		if (isInformationalThreadMention(item)) continue;
		if (item.state === 'resolved' || item.state === 'dismissed' || item.state === 'superseded') continue;
		q1.push({
			id: item.id,
			kind: 'inbox',
			category: 'decision',
			title: item.ref?.title ?? item.type ?? 'decision_required',
			taskId: item.ref?.taskId ?? null,
			taskNumber: null,
			ownerName: null,
			assigneeName: null,
			waitingSince: item.createdAt ?? null,
			doneAt: null,
			evidenceCount: 0,
		});
	}

	for (const task of tasks) {
		if (used.has(task.id)) continue;
		if (task.status === 'pending' && task.ownerId === humanId && isBlocked(state, task)) {
			q1.push(quadrantItem(state, task, 'owner_blocked'));
			used.add(task.id);
		}
	}

	for (const task of tasks) {
		if (used.has(task.id)) continue;
		if (task.status === 'in_progress') {
			q2.push(quadrantItem(state, task, 'in_progress'));
			used.add(task.id);
		}
	}

	for (const task of tasks) {
		if (used.has(task.id)) continue;
		if (task.status === 'pending' && isBlocked(state, task)) {
			q3.push(quadrantItem(state, task, 'blocked'));
			used.add(task.id);
		}
	}

	for (const task of tasks) {
		if (used.has(task.id)) continue;
		const at = doneAt(task);
		if (task.status === 'done' && at >= cutoff) {
			q4.push(quadrantItem(state, task, 'done'));
			used.add(task.id);
		}
	}

	const byWaiting = (left, right) => (left.waitingSince ?? 0) - (right.waitingSince ?? 0);
	const q1Rank = { irreversible: 0, review: 1, decision: 2, owner_blocked: 3 };
	q1.sort((left, right) => (q1Rank[left.category] - q1Rank[right.category]) || byWaiting(left, right));
	q2.sort((left, right) => (right.waitingSince ?? 0) - (left.waitingSince ?? 0));
	q3.sort(byWaiting);
	q4.sort((left, right) => (right.doneAt ?? 0) - (left.doneAt ?? 0));
	const q4Total = q4.length;
	// q4Limit is the panel's display limit (passed in by the caller per window); count/total still report all completions,
	// and only items is limited — previously limit was echoed back and items was hardcoded to slice(0,5), making the parameter useless.
	// Preview truncation does not affect the drill-down range. Decisions and tasks are counted separately even when they point to the same card.
	const group = (items, limit = 5) => ({
		count: items.length, items: items.slice(0, limit),
		taskIds: items.filter(item => item.kind === 'task').map(item => item.taskId),
	});
	return {
		rev: state.lastSeq ?? 0,
		generatedAt: now,
		q1: { ...group(q1), inboxIds: q1.filter(item => item.kind === 'inbox').map(item => item.id) },
		q2: group(q2),
		q3: group(q3),
		q4: { ...group(q4, q4Limit), total: q4Total, limit: q4Limit },
	};
}
