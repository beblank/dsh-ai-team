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
	// 成员会话不可续接且已用掉自动重建额度（见 activation-budget.js autoReseatAllowed）。
	SESSION: 'session',
	UNKNOWN: 'unknown',
});

const NETWORK_CODES = new Set([
	'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'EPIPE', 'UND_ERR_CONNECT_TIMEOUT',
]);

/** 宿主 LLM 失败码中的瞬时类：同路由重试有意义（MALFORMED_RESPONSE 另由 retryMalformedTurn 处理）。 */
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
	// 429 必须先判：限流响应常带 "quota"/"insufficient" 字样，若先走 billing
	// 分支就会被当成致命计费错误，永远不重试也不换路。
	if (status === 429 || code.includes('RATE_LIMIT') || /rate limit/.test(text)) {
		return { ...base, category: FAILURE_CATEGORY.RATE_LIMIT, retryable: true, humanRequired: false, action: 'retry_or_fallback' };
	}
	if (
		status === 402 ||
		// codeOf() 已转大写：此前用小写正则测 code，`QUOTA` 等计费码永远匹配不到（#18）。
		/INSUFFICIENT|BALANCE|QUOTA|BILLING|PAYMENT|CREDIT/.test(code) ||
		/insufficient|balance|quota|billing|payment|credit/.test(text)
	) {
		return { ...base, category: FAILURE_CATEGORY.BILLING, retryable: false, humanRequired: true, action: 'stop' };
	}
	// 宿主 LLM 适配层的瞬时失败码常不带 HTTP status（#18），按码判定，否则全落进 UNKNOWN 判死。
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
 * 本次请求的连续失败次数。
 *
 * 此前调用方把 `member.attempts`（成员**生命周期**里的失败计数）当成本次尝试数传进来，
 * 于是换路索引被跳过、重试预算被历史失败提前耗尽。这里按会话维护一个窗口内的计数：
 * 窗口过期即视为新请求（成员被唤醒重试时应当拿到完整预算）。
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
	// 换路（fallback）能否执行取决于“路由可变”，与“同路由立刻重试”不同：
	// model_unavailable / context_overflow 明确声明了 fallback 语义且 retryable=false，
	// 若这里按 retryable 一刀切返回 fail，它们的 fallback 声明就永远不可达。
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
		// 换路优先于预算：fallback 不是同路由重试，预算钳制它会让 maxAttempts=1
		// 的配置永远走不到备用路由。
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
