/**
 * Resolve "which subagent provider to use for starting member sessions".
 *
 * Real incident (issue #1 comments, DSH 0.2.2-rc.2): `SubagentRuntime` has no `list()`, and the plugin
 * used `(subagents.list?.() ?? [])[0]` to get a name, got `undefined`, and `MemberRuntime.activate`
 * failed directly with `E_RUNTIME_UNAVAILABLE: no subagent provider or parent Agent is available`.
 * 0.4.79 fixed only the "empty → 503" probe; these five value lookups remained, so activation still failed everywhere.
 *
 * Rule: trust config first, then `list()` (rc.1 and earlier), then validate the candidate name with `getProvider()`
 * (the only method left since rc.2); the default candidate is `spawn` registered in dsh-base.
 */

export const DEFAULT_SUBAGENT_PROVIDER = 'spawn';

/** Dispatch takes only the first candidate. Diagnostics reuse the same lookup order but report only names confirmed by the host. */
function* subagentProviders(subagents, preferred, allowUnverified = false) {
	if (subagents == null) return;
	const candidates = new Set();
	if (typeof preferred === 'string' && preferred.trim() !== '') candidates.add(preferred.trim());
	let listed = [];
	if (typeof subagents.list === 'function') {
		try {
			const names = subagents.list();
			if (Array.isArray(names)) listed = names.filter(name => typeof name === 'string' && name.trim() !== '');
			for (const name of listed) candidates.add(name);
		} catch {
			// list() exists but throws: treat it as unenumerable and continue validating candidate names.
		}
	}
	candidates.add(DEFAULT_SUBAGENT_PROVIDER);
	for (const name of candidates) {
		if (typeof subagents.getProvider !== 'function') {
			// When it cannot be verified, keep the older host behavior where startActivation makes the final decision.
			if (allowUnverified || listed.includes(name)) yield { name };
			continue;
		}
		try {
			const provider = subagents.getProvider(name);
			if (provider != null) yield { name, provider };
		} catch {
			// Failure to query one candidate does not affect other candidates.
		}
	}
}

export function resolveSubagentProviderName(subagents, preferred) {
	return subagentProviders(subagents, preferred, true).next().value?.name;
}

export function describeSubagentProviders(subagents, preferred) {
	const providerCaps = Array.from(subagentProviders(subagents, preferred), ({ name, provider }) => ({
		name,
		capabilities: provider?.capabilities ?? null,
		inheritsParentContext: provider?.inheritsParentContext ?? null,
		continuable: provider?.continuable ?? (typeof provider?.prepareContinuable === 'function'),
		start: typeof provider?.start === 'function',
	}));
	return { providers: providerCaps.map(item => item.name), providerCaps };
}

/**
 * Whether the member failed due to "runtime/provider unavailable" — such failures are unrelated to the task and should retry automatically after the runtime recovers.
 * @param {{status?: string, lastFailure?: {message?: string|null, category?: string}|null}} member
 */
export function isRuntimeUnavailableFailure(member) {
	if (member === null || typeof member !== 'object' || member.status !== 'failed') return false;
	const failure = member.lastFailure;
	if (failure === null || typeof failure !== 'object') return false;
	const text = `${failure.category ?? ''} ${failure.message ?? ''}`;
	return /E_RUNTIME_UNAVAILABLE|no subagent provider|no subagent provider or parent Agent/i.test(text);
}
