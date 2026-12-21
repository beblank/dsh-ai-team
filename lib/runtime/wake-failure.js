/**
 * 唤醒失败的归类。
 *
 * 实机根因（2026-11-12 确诊）：成员回合结束后会话仍被一个活跃写句柄占用，
 * `sessionQuery.observeSession` 拒绝发放读租约，冷恢复必然失败：
 *
 *   subagent "X" is unavailable
 *     cause: session "X" is already owned by an active write handle
 *
 * 插件无法释放这个租约（属 Harness 侧的句柄泄漏），只能重建会话。这类失败是
 * **可预期的**，不应按未知故障刷告警；其它原因仍然算真实失败。
 */

const BUSY_HANDLE = /active write handle/i;

/**
 * 热重载后「旧树未散」：宿主拒绝以另一棵子智能体树的根投递。
 *
 * 实机（il2c 2026-11-19 04:47）：插件在桌面版里关再开后，唤醒玄策连续
 * `UNAUTHORIZED target belongs to another subagent tree`（11-10…11-18 零次，整机重启后零次）。
 * 根因（dsh-subagent manager.ts `deliverToMember`）：成员常驻时投递要求 `activation.root === root`；
 * 宿主 Agent 的生命周期挂在创建它的插件作用域上（dsh-agent-loop `initializeAgent` 的 `ownerCtx.effect`），
 * 插件卸载即拆，新实例 resume 出新对象当根，而成员重载前开的回合仍常驻在旧树下。官方 `subagents.prompt`
 * 也救不了：它按旧根投递，旧根已不是在线 Agent（rootOf：exact live caller，r43 第二轮实测）。
 * 回合结束、宿主把它收掉（settlement）之后，下一次投递在新根下冷恢复——见 deferred-wakes.js。
 * 同为 UNAUTHORIZED 的「another parent session」是血缘错配，不在此列。
 */
export function isStaleTreeError(error) {
	return String(error?.code ?? '').toUpperCase() === 'UNAUTHORIZED'
		&& /another subagent tree/i.test(String(error?.message ?? ''));
}

/**
 * 团队超过宿主并发上限：宿主同时运行的子智能体有上限（dsh-subagent `maxActiveSubagents`，默认 8），
 * 满了**不排队、直接拒绝**（activation.ts `reserve`：`ACTIVATION_LIMIT_REACHED`
 * 「subagent limit reached (active child limit: N); wait for an existing child to finish …」）。
 * 不是会话坏了，也不是成员失败：排队等名额（deferred-wakes.js `capacity`）。
 */
export function isCapacityError(error) {
	return String(error?.code ?? '').toUpperCase() === 'ACTIVATION_LIMIT_REACHED'
		|| /subagent limit reached/i.test(String(error?.message ?? ''));
}

/** 容量报错里宿主给出的上限（`active child limit: N`）；不是容量报错或没带数字时返回 null。 */
export function capacityLimit(error) {
	if (!isCapacityError(error)) return null;
	const match = /active child limit:\s*(\d+)/i.exec(String(error?.message ?? ''));
	const limit = match === null ? null : Number(match[1]);
	return Number.isSafeInteger(limit) && limit > 0 ? limit : null;
}

/** Sample the exact live Agent tree. Older hosts only reveal a limit in their capacity errors. */
export function observeTreeCapacity({ diag, maxConcurrentAgents, onSettled } = {}) {
	const limits = new WeakMap(), residents = new WeakMap(), pending = new WeakMap();
	const positive = n => Number.isSafeInteger(n) && n > 0 ? n : null;
	const configured = () => positive(maxConcurrentAgents?.get?.() ?? maxConcurrentAgents);
	const active = (root, id) => residents.get(root)?.has(id) === true;

	function snapshot(root, subagents) {
		const configuredLimit = configured();
		let hostLimit = positive(subagents?.maxActiveSubagents) ?? limits.get(root) ?? null;
		let source = hostLimit === null ? 'default' : 'host';
		let running = residents.get(root)?.size ?? null;
		if (root != null && typeof subagents?.capacityOf === 'function') {
			try {
				const sample = subagents.capacityOf(root);
				if (!Number.isSafeInteger(sample?.running) || sample.running < 0 || !positive(sample.limit)) {
					throw new Error('capacityOf returned invalid slot counts');
				}
				hostLimit = sample.limit;
				running = sample.running;
				source = 'host-live';
			} catch (error) {
				diag?.append({ ev: 'pmo.staffing.capacity.fail', rootId: root.id ?? null, code: error?.code ?? null, message: error?.message ?? String(error) });
			}
		}
		const limit = hostLimit && configuredLimit ? Math.min(hostLimit, configuredLimit) : hostLimit ?? configuredLimit;
		if (configuredLimit || !root || positive(subagents?.maxActiveSubagents)) running ??= 0;
		// A warm send may still need to restore its target after subagent/end.
		// Charge its setup only between the old residency and the new start.
		// Concurrent sends to the same id share that one possible restoration.
		let reserved = 0;
		if (configuredLimit && (!hostLimit || configuredLimit < hostLimit)) {
			for (const id of pending.get(root)?.keys() ?? []) if (!active(root, id)) reserved++;
		}
		const available = limit === null || running === null ? null : Math.max(0, limit - running - reserved);
		return { hostLimit, configuredLimit, limit, running, available, source };
	}

	// DSH reserves its own slots. Protect a lower plugin limit even when two slow
	// setup calls overlap before the host reports the first reservation.
	async function admit(root, subagents, id, start) {
		if (!root || maxConcurrentAgents == null) return start();
		if (configured() && !active(root, id) && snapshot(root, subagents).available === 0) {
			throw Object.assign(new Error('项目并发已满，等待可用名额。'), { code: 'ACTIVATION_LIMIT_REACHED' });
		}
		// A child without a preassigned id cannot safely be matched to a rise
		// in capacityOf(). Release this conservative hold as soon as setup settles.
		const key = id ?? Symbol();
		const holds = pending.get(root) ?? new Map();
		pending.set(root, holds);
		holds.set(key, (holds.get(key) ?? 0) + 1);
		try { return await start(); }
		finally {
			if (holds.get(key) === 1) holds.delete(key);
			else holds.set(key, holds.get(key) - 1);
			if (!holds.size) pending.delete(root);
			if (configured()) onSettled?.(root);
		}
	}
	return {
		snapshot, active,
		started(root, { id, runId }) {
			if (!residents.has(root)) residents.set(root, new Map());
			residents.get(root).set(id, runId);
		},
		ended(root, { id, runId }) {
			const sessions = residents.get(root);
			if (sessions?.get(id) === runId) sessions?.delete(id);
		},
		guard(subagents, root) {
			if (!subagents) return subagents;
			return {
				startActivation: subagents.startActivation && (spec => admit(spec.parent ?? spec.request?.parent, subagents, spec.childId ?? spec.request?.childId, () => subagents.startActivation(spec))),
				sendMessage: subagents.sendMessage && ((parent, id, ...args) => admit(parent, subagents, id, () => subagents.sendMessage(parent, id, ...args))),
				prompt: subagents.prompt && ((request, signal) => admit(root, subagents, request.childSessionId, () => subagents.prompt(request, signal))),
			};
		},
		read(root, subagents) {
			const { limit, source, running, available } = snapshot(root, subagents);
			return { capacity: limit, capacitySource: source, occupiedSlots: running, remainingSlots: available };
		},
		record(root, error) {
			if (root == null || typeof root !== 'object') return;
			const limit = capacityLimit(error);
			if (limit !== null) limits.set(root, limit);
		},
	};
}

/**
 * 被宿主暂时拒绝、该延后重投的唤醒属于哪一类；不属于延后类返回 null。
 * @returns {'stale-tree'|'capacity'|null}
 */
export function deferredWakeKind(error) {
	if (isStaleTreeError(error)) return 'stale-tree';
	if (isCapacityError(error)) return 'capacity';
	return null;
}

/**
 * @param {string|null|undefined} causeChain `describeCauseChain()` 的输出
 * @returns {'wake.session-busy'|'wake.fail'} busy 表示「写租约被占用，必然需要重建」
 */
export function classifyWakeFailure(causeChain) {
	return typeof causeChain === 'string' && BUSY_HANDLE.test(causeChain) ? 'wake.session-busy' : 'wake.fail';
}

/**
 * 回合是否因「工具参数在传输中截断」而失败。
 *
 * 实机（2026-11-13）：成员在第 4 步发起的 `team` 调用只到
 * `{"action": "tasks", "qaChecklist": ` 就断了，宿主解析不出 JSON，整轮以
 * `MALFORMED_RESPONSE` 结束——工具没执行、成员也没被唤醒，任务停在半路。
 * 这类失败是**传输/采样**造成的，与任务本身无关：重发一次通常就好，所以值得
 * 自动续跑一次（预算见调用方），而不是让成员静默停摆。
 *
 * @param {{kind?: string, error?: {code?: string, message?: string}}|null|undefined} reason `turn/end` 的 reason
 * @returns {boolean}
 */
export function isMalformedTurnError(reason) {
	if (reason === null || typeof reason !== 'object' || reason.kind !== 'error') return false;
	const error = reason.error;
	if (error === null || typeof error !== 'object') return false;
	if (String(error.code ?? '').toUpperCase() === 'MALFORMED_RESPONSE') return true;
	return /unexpected end of json input/i.test(String(error.message ?? ''));
}
