// Time-based reminders share the task revision. Direct messages, review requests
// and handoffs keep their event-driven delivery rules.
const MINUTE = 60_000;
const INTERVALS = { pmo_review: 10 * MINUTE, pmo_stall: 30 * MINUTE, pmo_escalate: 60 * MINUTE };

export function isPacedReminder(reason) {
	return Object.hasOwn(INTERVALS, reason);
}

export function reminderDue(state, plan, now) {
	const { memberId, taskId, reason, nudgeRevision } = plan;
	const task = state.tasks?.[taskId];
	if (!task || task.tombstone || ['done', 'cancelled', 'deleted'].includes(task.status)) return false;
	if (nudgeRevision != null && task.revision !== nudgeRevision) return false;
	const receipts = state.nudgeReceipts?.[taskId]?.[memberId];
	const escalation = receipts?.pmo_escalate;
	if (reason === 'pmo_stall' && escalation && now >= escalation.at && now - escalation.at <= MINUTE) return false;
	const last = receipts?.[reason];
	// A delivered reminder without a change to the task must eventually stop.
	if (last?.count >= 3) return false;
	if (!last || now < last.at) return true;
	const interval = Math.min(4 * 60 * MINUTE, INTERVALS[reason] * 2 ** Math.min(3, last.count - 1));
	return now - last.at >= interval;
}

export function reminderReceiptPatch(state, event) {
	const { memberId, taskId, reason, nudgeRevision } = event.payload ?? {};
	if (event.type !== 'wake/delivered' || !isPacedReminder(reason) || !Number.isSafeInteger(nudgeRevision)
		|| state.tasks?.[taskId]?.revision !== nudgeRevision) return {};
	const forTask = state.nudgeReceipts?.[taskId];
	const forMember = forTask?.[memberId];
	const count = (forMember?.[reason]?.count ?? 0) + 1;
	return { nudgeReceipts: { ...state.nudgeReceipts, [taskId]: { ...forTask, [memberId]: { ...forMember, [reason]: { count, at: event.at } } } } };
}
