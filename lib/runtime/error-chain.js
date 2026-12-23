/**
 * Flatten an Error's cause chain into a single searchable line.
 *
 * Real case: when `subagents.sendMessage` fails, the outer layer only shows
 * `subagent "X" is unavailable`; the real reason (persistence cannot read the session, descriptor
 * not resumable, lineage check failed) is dropped on `cause`, so diagnostic logs cannot locate it.
 */

const MAX_DEPTH = 4;
const MAX_PART = 240;

/**
 * @param {unknown} error
 * @returns {string|null} `code: message ← code: message`; returns null when there is no cause
 */
export function describeCauseChain(error) {
	if (error === undefined || error === null) return null;
	const parts = [];
	const seen = new Set();
	let current = error.cause;
	let depth = 0;
	while (current !== undefined && current !== null && depth < MAX_DEPTH && !seen.has(current)) {
		seen.add(current);
		const code = typeof current.code === 'string' && current.code !== '' ? `${current.code}: ` : '';
		const message = typeof current.message === 'string' ? current.message : String(current);
		parts.push(`${code}${message}`.slice(0, MAX_PART));
		current = current.cause;
		depth += 1;
	}
	return parts.length === 0 ? null : parts.join(' ← ');
}
