import { ACCEPTANCE_ACTIVITY } from './pmo.js';
import { taskNoticeActivity, noticeWindow } from './task-notices.js';

const WEEK = 7 * 24 * 60 * 60 * 1000;

function median(values) {
	if (!values.length) return null;
	values.sort((a, b) => a - b);
	return (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2;
}

function usageCount() {
	return { steps: 0, input: 0, output: 0, cached:0, total:0 };
}

function countStep(total, step) {
	total.steps++;
	total.input += step.input;
	total.output += step.output;
	total.cached += step.cached ?? 0;
	total.total += step.total ?? step.input + step.output + (step.cached ?? 0);
}

function qualityWindow(tasks, events, turns, start, end) {
	const inWindow = at => at > start && at <= end;
	const open = new Map();
	const first = new Map();
	const attempts = [];
	const accepted = new Map();
	const completed = new Map();
	const submissions = new Map();
	const returns = new Map();
	for (const event of events) {
		if (event.at > end) continue;
		const id = event.payload?.taskId;
		if (!id) continue;
		const kind = ACCEPTANCE_ACTIVITY.get(event.type);
		if (kind === 'submitted') {
			submissions.set(id, (submissions.get(id) ?? 0) + 1);
			const attempt = { id, submitted: event.at, decision: null };
			open.set(id, attempt);
			if (!first.has(id)) first.set(id, attempt);
			if (inWindow(event.at)) attempts.push(attempt);
		} else if (kind) {
			const attempt = open.get(id);
			if (attempt && event.at >= attempt.submitted) {
				attempt.decision = kind;
				attempt.reviewed = event.at;
			}
			open.delete(id);
			if (kind === 'returned') returns.set(id, (returns.get(id) ?? 0) + 1);
			if (kind === 'accepted') {
				if (!completed.has(id)) completed.set(id,[]);
				completed.get(id).push({from:event.at,to:Infinity});
			}
			if (kind === 'accepted' && inWindow(event.at)) {
				const wait = first.get(id);
				accepted.set(id, {
					id, number: tasks[id]?.number ?? null, title: tasks[id]?.title ?? id, acceptedAt: event.at,
					firstWaitMs: wait?.reviewed == null ? null : wait.reviewed - wait.submitted,
					submissions: submissions.get(id) ?? 0, returns: returns.get(id) ?? 0,
					input: null, output: null, steps: 0, missingSteps: 0,
				});
			}
		} else if (['task/reopened', 'task/cancelled', 'task/deleted'].includes(event.type)) {
			if (open.has(id)) open.get(id).decision = 'withdrawn';
			open.delete(id);
			const interval=completed.get(id)?.at(-1);
			if (interval && interval.to===Infinity) interval.to=event.at;
		}
	}
	const project = usageCount();
	const unassigned = usageCount();
	const afterAcceptance = usageCount();
	const shared = new Map();
	const reasons = {};
	// Fold the exact same billable steps into session rows. Never divide a
	// shared step among tasks or attribute a partial turn to its future task.
	const bySession = new Map();
	function account(group, key, sessionId, step) {
		countStep(group, step);
		if (!sessionId) return;
		if (!bySession.has(key)) bySession.set(key, new Map());
		const sessions = bySession.get(key);
		if (!sessions.has(sessionId)) sessions.set(sessionId, { sessionId, ...usageCount() });
		countStep(sessions.get(sessionId), step);
	}
	let missingUsageSteps = 0;
	let missingTimeouts = 0;
	for (const turn of turns) {
		// A turn crossing the cutoff still incurred costs before the cutoff.
		// Its final task references were not available in that window.
		const incomplete = turn.incomplete || turn.at > end;
		const row = incomplete ? undefined : accepted.get(turn.taskId);
		const ids = incomplete ? [] : turn.taskId ? [turn.taskId] : (turn.taskIds ?? []);
		const sharedIds = turn.taskRefCount > 1 ? [...new Set(ids.filter(id=>Object.hasOwn(tasks,id)))].sort() : [];
		const key = JSON.stringify(sharedIds);
		let reason;
		if (incomplete) reason = 'incomplete';
		else if (turn.taskRefCount > 1) reason = 'multipleTasks';
		else if (!turn.taskId) reason = 'noTaskReference';
		else if (!Object.hasOwn(tasks, turn.taskId)) reason = 'unknownTask';
		for (const step of turn.steps) {
			if (inWindow(step.at)) {
				if (step.input === null) {
					missingUsageSteps++;
					if (step.timeout) missingTimeouts++;
				} else {
					account(project, 'project', turn.sessionId, step);
					if (ids.length && ids.every(id=>completed.get(id)?.some(({from,to})=>step.at>from && step.at<to))) account(afterAcceptance,'afterAcceptance',turn.sessionId,step);
					if (sharedIds.length > 1) {
						if (!shared.has(key)) shared.set(key,{...usageCount(),taskIds:sharedIds});
						countStep(shared.get(key),step);
					}
					if (reason) {
						account(unassigned, 'unassigned', turn.sessionId, step);
						account(reasons[reason] ??= usageCount(), reason, turn.sessionId, step);
					}
				}
			}
			if (!row || step.at > row.acceptedAt || step.at < (tasks[row.id]?.createdAt ?? 0)) continue;
			if (step.input === null) { row.missingSteps++; continue; }
			row.input = (row.input ?? 0) + step.input;
			row.output = (row.output ?? 0) + step.output;
			row.steps++;
		}
	}
	const rows = [...accepted.values()].sort((a, b) => b.acceptedAt - a.acceptedAt);
	const covered = rows.filter(row => row.steps > 0);
	const firstSubmissions = [...first.values()].filter(attempt => inWindow(attempt.submitted));
	const waits = firstSubmissions.filter(attempt => attempt.reviewed != null).map(attempt => attempt.reviewed - attempt.submitted);
	const returned = attempts.filter(attempt => attempt.decision === 'returned').length;
	return {
		start: Number.isFinite(start) ? start : null, end, accepted: rows.length, covered: covered.length,
		inputPerTask: covered.length ? covered.reduce((n, row) => n + row.input, 0) / covered.length : null,
		outputPerTask: covered.length ? covered.reduce((n, row) => n + row.output, 0) / covered.length : null,
		firstWaitMs: median(waits), firstReviewed: waits.length, firstSubmitted: firstSubmissions.length,
		submitted: attempts.length, returned, pending: attempts.filter(attempt => !attempt.decision).length,
		reworkRate: attempts.length ? returned / attempts.length : null, rows,
		metricTasks: {
			usage: covered.map(row => row.id),
			wait: firstSubmissions.filter(attempt => attempt.reviewed != null).map(attempt => attempt.id),
			rework: [...new Set(attempts.map(attempt => attempt.id))],
		},
		unassignedSteps: unassigned.steps, observedSteps: project.steps, missingUsageSteps, missingTimeouts,
		usage: project.steps ? { project, unassigned, reasons, afterAcceptance,
			...(bySession.size ? { bySession:Object.fromEntries([...bySession].map(([key,group])=>[key,[...group.values()].sort((a,b)=>b.total-a.total)])) } : {}),
			shared:[...shared.values()].sort((a,b)=>b.total-a.total) } : null,
	};
}

export function deliveryQuality(tasks, events, usage, now = Date.now()) {
	const { turns, actionsBySession, ...sessions } = usage;
	const activity = taskNoticeActivity(events, actionsBySession);
	const window = (start, end) => ({
		...qualityWindow(tasks, events, turns, start, end), notices: noticeWindow(activity, start, end, tasks),
	});
	return {
		asOf: now, sessions,
		week: window(now - WEEK, now),
		previous: window(now - 2 * WEEK, now - WEEK),
		lifetime: window(-Infinity, now),
	};
}
