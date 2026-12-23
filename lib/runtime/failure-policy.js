/**
 * LLM failure classification and the deterministic retry/fallback decision.
 *
 * Without a provider retry policy, the listener owns the retry for transient
 * server/network failures and re-dispatches the same request immediately
 * (DSH's agent loop supports that via `{ kind: 'retry' }`). There are no
 * timers: a fallback patch only rewrites the member's persisted config, so it
 * takes effect on the next wake — the current turn ends (`fail`). Rate limits
 * also end the turn: hammering the same route at once burns the retry budget
 * without a backoff clock. Auth/billing/policy failures are fail-closed and
 * require a Human or the Project owner to change the environment.
 */

export const FAILURE_CATEGORY = Object.freeze({
	AUTH: 'auth',
	BILLING: 'billing',
	RATE_LIMIT: 'rate_limit',
	NETWORK: 'network',
	SERVER: 'server',
	MODEL_UNAVAILABLE: 'model_unavailable',
	CONTEXT_OVERFLOW: 'context_overflow',
	POLICY: 'policy',
	// The member session is not resumable and has used up its auto-rebuild budget (see activation-budget.js autoReseatAllowed).
	SESSION: 'session',
	UNKNOWN: 'unknown',
});

const NETWORK_CODES = new Set([
	'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'EPIPE', 'UND_ERR_CONNECT_TIMEOUT',
]);

/** Transient classes of host LLM failure codes: retrying the same route makes sense (MALFORMED_RESPONSE is handled separately by retryMalformedTurn). */
const HOST_TRANSIENT_CODES = new Set(['SERVER', 'TIMEOUT', 'TRANSPORT', 'STREAM_CLOSED', 'EMPTY_RESPONSE']);

function statusOf(error) {
	const value = error?.status ?? error?.statusCode ?? error?.response?.status ?? error?.details?.status;
	return Number.isSafeInteger(value) ? value : null;
}

function codeOf(error) {
	return String(error?.code ?? error?.details?.code ?? '').toUpperCase();
}

function textOf(error) {
	return String(error?.message ?? error?.details?.message ?? '').toLowerCase();
}

/** Map a provider/network error to one stable category + policy. */
export function classifyLlmFailure(error) {
	const status = statusOf(error);
	const code = codeOf(error);
	const text = textOf(error);
	const base = { status, code: code || null, message: error?.message ?? '' };

	if (status === 401 || status === 403 || code.includes('INVALID_API_KEY') || code.includes('UNAUTHORIZED')) {
		return { ...base, category: FAILURE_CATEGORY.AUTH, retryable: false, humanRequired: true, action: 'stop' };
	}
	// 429 must be checked first: rate-limit responses often contain "quota"/"insufficient", and checking billing first
	// would misclassify them as a fatal billing error, never retrying or falling back.
	if (status === 429 || code.includes('RATE_LIMIT') || /rate limit/.test(text)) {
		return { ...base, category: FAILURE_CATEGORY.RATE_LIMIT, retryable: true, humanRequired: false, action: 'retry_or_fallback' };
	}
	if (
		status === 402 ||
		// codeOf() already upper-cases codes: testing code with a lowercase regex never matched billing codes like `QUOTA` (#18).
		/INSUFFICIENT|BALANCE|QUOTA|BILLING|PAYMENT|CREDIT/.test(code) ||
		/insufficient|balance|quota|billing|payment|credit/.test(text)
	) {
		return { ...base, category: FAILURE_CATEGORY.BILLING, retryable: false, humanRequired: true, action: 'stop' };
	}
	// Transient failure codes from the host LLM adapter often carry no HTTP status (#18). Classify by code; otherwise everything lands in UNKNOWN and is declared fatal.
	if ((status !== null && status >= 500) || HOST_TRANSIENT_CODES.has(code)) {
		return { ...base, category: FAILURE_CATEGORY.SERVER, retryable: true, humanRequired: false, action: 'retry_or_fallback' };
	}
	if (NETWORK_CODES.has(code) || /network|timeout|timed out|socket|connection reset|dns/.test(text)) {
		return { ...base, category: FAILURE_CATEGORY.NETWORK, retryable: true, humanRequired: false, action: 'retry_or_fallback' };
	}
	if (status === 404 || /model.*(not found|unavailable)|unknown model/.test(text)) {
		return { ...base, category: FAILURE_CATEGORY.MODEL_UNAVAILABLE, retryable: false, humanRequired: false, action: 'fallback' };
	}
	if (/context.*(length|window|overflow)|too many tokens|maximum context/.test(text)) {
		return { ...base, category: FAILURE_CATEGORY.CONTEXT_OVERFLOW, retryable: false, humanRequired: false, action: 'compact_or_fallback' };
	}
	if (status === 400 && /content|policy|refus|safety/.test(text)) {
		return { ...base, category: FAILURE_CATEGORY.POLICY, retryable: false, humanRequired: true, action: 'stop' };
	}
	return { ...base, category: FAILURE_CATEGORY.UNKNOWN, retryable: false, humanRequired: true, action: 'stop' };
}

function fallbackAt(config, index) {
	const list = Array.isArray(config?.fallback) ? config.fallback : [];
	return list[index] ?? null;
}

/**
 * Decide what the request-error listener does next. `retry` re-dispatches the
 * same request immediately; `fallback` writes the config patch and ends the
 * turn (it can only take effect on the next wake, because a step's route is
 * captured before dispatch); `fail` ends the turn unchanged.
 */
/**
 * Consecutive failures for this request.
 *
 * Previously callers passed `member.attempts` (the member's **lifetime** failure count) as this attempt count,
 * so fallback indices were skipped and the retry budget was exhausted by historical failures. Here we keep a per-session windowed count:
 * an expired window is a new request (a woken member retrying should get the full budget).
 */
export function nextRequestAttempt(store, sessionId, now = Date.now(), windowMs = 10 * 60_000, stepKey) {
	const key = typeof sessionId === 'string' && sessionId !== '' ? sessionId : '(unknown)';
	const prior = store?.get?.(key);
	const attempt = prior !== undefined && prior.stepKey === stepKey && (stepKey != null || now - prior.at < windowMs)
		? prior.count + 1
		: 1;
	store?.set?.(key, { count: attempt, at: now, stepKey });
	return attempt;
}

export function memberAttemptLimit(config) {
	return Number.isSafeInteger(config?.retry?.maxAttempts)
		? Math.max(1, Math.min(config.retry.maxAttempts, 5))
		: 3;
}

export function retryDecision(failure, config = {}, attempt = 1) {
	const maxAttempts = memberAttemptLimit(config);
	// Whether fallback can run depends on "route can change", which differs from "retry the same route now":
	// model_unavailable / context_overflow explicitly declare fallback semantics with retryable=false;
	// if this returned fail purely on retryable, their fallback declarations would never be reachable.
	const fallbackCapable = failure?.retryable === true
		|| failure?.action === 'fallback'
		|| failure?.action === 'compact_or_fallback';
	if (!fallbackCapable) return { action: 'fail', attempt, reason: `${failure?.category ?? 'unknown'} has no recoverable action` };
	// The previous fallback persists across turns. Start after the active
	// route even when the new turn has a fresh request counter.
	const current = Array.isArray(config.fallback) ? config.fallback.findIndex(route =>
		route?.provider === config.provider && route?.model === config.model &&
		(route?.maxTokens === undefined || route.maxTokens === config.maxTokens) &&
		(route?.reasoningEffort === undefined || route.reasoningEffort === config.reasoningEffort)) : -1;
	const nextFallbackIndex = Math.max(current + 1, attempt - 1);
	const fallback = fallbackAt(config, nextFallbackIndex);
	if (fallback !== null) {
		// Fallback takes priority over budget: fallback is not a same-route retry, and clamping it with the budget would make maxAttempts=1
		// configurations never reach the backup route.
		return {
			action: 'fallback',
			attempt,
			fallbackIndex: nextFallbackIndex,
			patch: {
				provider: fallback.provider ?? config.provider,
				model: fallback.model ?? config.model,
				...(fallback.reasoningEffort === undefined ? {} : { reasoningEffort: fallback.reasoningEffort }),
				...(fallback.maxTokens === undefined ? {} : { maxTokens: fallback.maxTokens }),
			},
			reason: `fallback to ${fallback.provider ?? config.provider}/${fallback.model ?? config.model}`,
		};
	}
	if (failure?.retryable !== true) {
		return { action: 'fail', attempt, reason: `${failure?.category ?? 'unknown'} is not retryable and has no fallback route` };
	}
	if (attempt >= maxAttempts) return { action: 'fail', attempt, reason: `retry budget exhausted (${maxAttempts})` };
	// No fallback route configured: a rate limit would hit again at once
	// without a backoff clock — end the turn and let the next event/startup
	// try fresh instead of burning the budget on a throttled route.
	if (failure.category === FAILURE_CATEGORY.RATE_LIMIT) {
		return { action: 'fail', attempt, reason: 'rate limited; left to the next wake' };
	}
	return { action: 'retry', attempt, reason: 'same route, immediate retry' };
}

export function describeFailure(failure) {
	return `${failure.category}${failure.status ? ` HTTP ${failure.status}` : ''}${failure.code ? ` ${failure.code}` : ''}`;
}
