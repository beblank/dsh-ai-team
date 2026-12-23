/**
 * Classification of wake failures.
 *
 * Field root cause (diagnosed 2026-11-12): after a member turn ends the session is still held by an active write handle;
 * `sessionQuery.observeSession` refuses to grant a read lease, so cold recovery always fails:
 *
 *   subagent "X" is unavailable
 *     cause: session "X" is already owned by an active write handle
 *
 * The plugin cannot release this lease (a Harness-side handle leak) and can only rebuild the session. Such failures are
 * **expected** and should not spam alerts as unknown faults; other causes still count as real failures.
 */

const BUSY_HANDLE = /active write handle/i;

/**
 * After hot reload the "old tree has not dispersed": the host refuses delivery rooted in another subagent tree.
 *
 * Real case (il2c 2026-11-19 04:47): after the plugin was closed and reopened in the desktop app, wake for Xuance repeatedly returned
 * `UNAUTHORIZED target belongs to another subagent tree` (zero times 11-10...11-18, zero after a full machine restart).
 * Root cause (dsh-subagent manager.ts `deliverToMember`): delivery to a resident member requires `activation.root === root`;
 * the host Agent's lifecycle hangs on the plugin scope that created it (dsh-agent-loop `initializeAgent` `ownerCtx.effect`),
 * so plugin unload tears it down, the new instance resumes a new object as root, and a turn the member opened before reload stays under the old tree. The official `subagents.prompt`
 * cannot help either: it delivers by the old root, and the old root is no longer an online Agent (rootOf: exact live caller, r43 second-round measurement).
 * After the turn ends and the host settles it, the next delivery cold-resumes under the new root — see deferred-wakes.js.
 * "another parent session" is also UNAUTHORIZED but is a lineage mismatch and is not part of this.
 */
export function isStaleTreeError(error) {
	return String(error?.code ?? '').toUpperCase() === 'UNAUTHORIZED'
		&& /another subagent tree/i.test(String(error?.message ?? ''));
}

/**
 * Team exceeds the host concurrency limit: the host caps concurrently running subagents (dsh-subagent `maxActiveSubagents`, default 8);
 * when full it **does not queue and rejects directly** (activation.ts `reserve`: `ACTIVATION_LIMIT_REACHED`
 * "subagent limit reached (active child limit: N); wait for an existing child to finish …").
 * This is not a broken session or a member failure: queue for a slot (deferred-wakes.js `capacity`).
 */
export function isCapacityError(error) {
	return String(error?.code ?? '').toUpperCase() === 'ACTIVATION_LIMIT_REACHED'
		|| /subagent limit reached/i.test(String(error?.message ?? ''));
}

/** The host limit given in the capacity error (`active child limit: N`); null when it is not a capacity error or has no number. */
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
			throw Object.assign(new Error('Project concurrency is full; wait for an available slot.'), { code: 'ACTIVATION_LIMIT_REACHED' });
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
 * Which class a wake temporarily rejected by the host belongs to for deferred re-delivery; null if not a deferral class.
 * @returns {'stale-tree'|'capacity'|null}
 */
export function deferredWakeKind(error) {
	if (isStaleTreeError(error)) return 'stale-tree';
	if (isCapacityError(error)) return 'capacity';
	return null;
}

/**
 * @param {string|null|undefined} causeChain output of `describeCauseChain()`
 * @returns {'wake.session-busy'|'wake.fail'} busy means "write lease is held, a rebuild is definitely required"
 */
export function classifyWakeFailure(causeChain) {
	return typeof causeChain === 'string' && BUSY_HANDLE.test(causeChain) ? 'wake.session-busy' : 'wake.fail';
}

/**
 * Whether the turn failed because "tool arguments were truncated in transit".
 *
 * Real case (2026-11-13): the `team` call a member made at step 4 got only as far as
 * `{"action": "tasks", "qaChecklist": ` before being cut off; the host could not parse JSON and the whole turn ended with
 * `MALFORMED_RESPONSE` — the tool did not execute, the member was not woken, and the task stopped halfway.
 * These failures are caused by **transport/sampling** and unrelated to the task: resending usually fixes it, so it is worth
 * continuing automatically once (budget in the caller) instead of leaving the member silently stalled.
 *
 * @param {{kind?: string, error?: {code?: string, message?: string}}|null|undefined} reason `turn/end` reason
 * @returns {boolean}
 */
export function isMalformedTurnError(reason) {
	if (reason === null || typeof reason !== 'object' || reason.kind !== 'error') return false;
	const error = reason.error;
	if (error === null || typeof error !== 'object') return false;
	if (String(error.code ?? '').toUpperCase() === 'MALFORMED_RESPONSE') return true;
	return /unexpected end of json input/i.test(String(error.message ?? ''));
}
