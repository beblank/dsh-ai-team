/**
 * Project weekly report projection (R-11 / view composition discipline): window aggregation of the same ledger projection, producing
 * a data structure shared by positive/negative readings — positive = what was completed and how much passed first try;
 * negative = what was reworked, how often Human intervened, and how many tasks remain blocked. Pure counting projection,
 * no new events, no new data structures.
 *
 * Definitions (all from existing projection fields):
 *   - completed: status=done and updatedAt within the window (a done task's updatedAt is its acceptance time);
 *   - reworked: reviewRound ≥ 2 (went through task/changes-requested) with activity in the window;
 *   - humanTouches: Thread entries with authorId === humanId (at within the window) +
 *     answered decisions (requiresDecision and state==='done', ackedAt within the window);
 *   - humanTasks: active tasks with ownerId === humanId (the "handed to a Human" workload view).
 */

export function weeklyView(state, { now = Date.now(), weeks = 1 } = {}) {
	const windowStart = now - weeks * 7 * 24 * 60 * 60 * 1000;
	const humanId = state.humanMemberId
		?? Object.values(state.members ?? {}).find((member) => member.kind === 'human')?.id
		?? null;

	const completed = [];
	const reworked = [];
	let createdCount = 0;
	for (const task of Object.values(state.tasks ?? {})) {
		if (task.tombstone === true) continue;
		const touchedAt = Math.max(task.updatedAt ?? 0, task.createdAt ?? 0);
		if (task.createdAt >= windowStart) createdCount += 1;
		if (task.status === 'done' && (task.updatedAt ?? 0) >= windowStart) {
			completed.push({
				taskId: task.id,
				number: task.number ?? null,
				title: task.title ?? '',
				ownerName: state.members?.[task.ownerId]?.name ?? task.ownerId ?? null,
				reviewRound: task.reviewRound ?? 1,
				updatedAt: task.updatedAt ?? null,
			});
		}
		if ((task.reviewRound ?? 0) >= 2 && touchedAt >= windowStart) {
			reworked.push({
				taskId: task.id,
				number: task.number ?? null,
				title: task.title ?? '',
				reviewRound: task.reviewRound,
			});
		}
	}

	let humanThreadMessages = 0;
	for (const thread of Object.values(state.threads ?? {})) {
		for (const entry of thread.entries ?? []) {
			if ((entry.at ?? 0) >= windowStart && entry.authorId === humanId) humanThreadMessages += 1;
		}
	}
	let decisionsAnswered = 0;
	for (const item of Object.values(state.inbox ?? {})) {
		if (item.type !== 'decision_required' || item.requiresDecision !== true) continue;
		if (item.state !== 'done' && item.state !== 'resolved') continue;
		// PMO auto-answers (decision.auto === true) are not Human intervention: if the weekly report's
		// "zero Human" definition counted auto-decisions, real manual intervention would never be visible.
		if (item.decision?.auto === true) continue;
		if ((item.ackedAt ?? 0) >= windowStart) decisionsAnswered += 1;
	}
	const humanTasks = humanId === null ? 0
		: Object.values(state.tasks ?? {}).filter((task) =>
			task.tombstone !== true && ['pending', 'in_progress', 'pending_acceptance'].includes(task.status)
			&& (task.ownerId === humanId || task.assigneeId === humanId)).length;

	const completedTitles = completed.map((row) => '#' + (row.number ?? row.taskId) + ' ' + row.title);
	return {
		windowStart,
		generatedAt: now,
		weeks,
		completedCount: completed.length,
		createdCount,
		reworkedCount: reworked.length,
		humanThreadMessages,
		decisionsAnswered,
		humanTasks,
		completed,
		reworked,
		// Positive reading's data face: completed items and straight-through tasks with "zero Human speech".
		positive: { completedTitles, humanThreadMessages, decisionsAnswered },
		// Negative reading's data face: the rework list (reviewRound>=2) and tasks still blocked/waiting on a Human.
		negative: { reworkedTitles: reworked.map((row) => '#' + (row.number ?? row.taskId) + ' ' + row.title), humanTasks },
	};
}
