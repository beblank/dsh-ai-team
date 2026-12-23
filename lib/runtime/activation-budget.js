/**
 * Auto-rebuild budget: stop the "failure → self-heal rebuild → failure again" loop on the plugin side.
 *
 * Field report (issue #1): a single "are you there" ran for 7 hours and dispatched over 200 subagents. The chain was
 * "wake fails (session not resumable/auth failure) → auto-rebuild → new session fails → next wake rebuilds again";
 * as long as wakes keep coming (thread replies, PMO heartbeats), the loop has no ceiling.
 *
 * Here auto-rebuild gets a sliding-window budget: the same member is rebuilt at most limit times within windowMs;
 * past that it is **no longer auto-rebuilt**; instead write a visible diagnostic and leave the member failed (waiting for Human action).
 * Normal team work stays far below this threshold; only a loop hits it.
 */

const DEFAULT_LIMIT = 6;
const DEFAULT_WINDOW_MS = 30 * 60 * 1000;

/**
 * @param {{ limit?: number, windowMs?: number }} options
 */
export function createActivationBudget(options = {}) {
	const limit = Number.isSafeInteger(options.limit) && options.limit > 0 ? options.limit : DEFAULT_LIMIT;
	const windowMs = Number.isSafeInteger(options.windowMs) && options.windowMs > 0 ? options.windowMs : DEFAULT_WINDOW_MS;
	/** @type {Map<string, number[]>} memberId -> timestamps of recent rebuilds */
	const taken = new Map();
	return {
		/** Record a rebuild and return whether it was allowed (check first, then record; a rejection consumes no budget). */
		take(memberId, now = Date.now()) {
			if (typeof memberId !== 'string' || memberId === '') return { allowed: true, count: 0 };
			const recent = (taken.get(memberId) ?? []).filter((at) => now - at < windowMs);
			if (recent.length >= limit) {
				taken.set(memberId, recent);
				return { allowed: false, count: recent.length, limit, windowMs };
			}
			recent.push(now);
			taken.set(memberId, recent);
			return { allowed: true, count: recent.length, limit, windowMs };
		},
		/** Read-only query; consumes no budget. */
		peek(memberId, now = Date.now()) {
			const recent = (taken.get(memberId) ?? []).filter((at) => now - at < windowMs);
			return recent.length;
		},
		reset(memberId) {
			taken.delete(memberId);
		},
	};
}
