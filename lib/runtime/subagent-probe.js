/**
 * Provider registration probe for SubagentRuntime.
 *
 * Real incident (reported in issue #1 comments): desktop DSH 0.2.2-rc.2's SubagentRuntime removed
 * `list()` (present in rc.1, returning providers.keys()), and the plugin's
 * `typeof subagents.list === 'function' ? subagents.list() : []` emptiness check
 * **mistook a missing capability for an empty state** — member activation always returned 503, wake silently returned, and nothing was logged.
 *
 * General rule: probe code must not treat "cannot ask" as "none". Allow when you cannot ask, so the real call
 * (startActivation) fails with a reason and is then logged.
 */

/**
 * @returns {'no-service'|'unknown'|'empty'|'ready'}
 *   no-service — the subagents service does not exist at all (callers fall back to the existing E_RUNTIME_UNAVAILABLE);
 *   unknown    — the host has no list() introspection method (rc.2+); cannot judge, so allow;
 *   empty      — confirmed that no provider is registered yet;
 *   ready      — at least one provider.
 */
export function probeProviderRegistration(subagents) {
	if (subagents === undefined || subagents === null) return 'no-service';
	if (typeof subagents.list !== 'function') return 'unknown';
	let providers;
	try {
		providers = subagents.list();
	} catch {
		return 'unknown';
	}
	return Array.isArray(providers) && providers.length > 0 ? 'ready' : 'empty';
}

/** Whether the probe result should block activation/wake (only a confirmed empty blocks). */
export function blocksActivation(state) {
	return state === 'empty';
}
