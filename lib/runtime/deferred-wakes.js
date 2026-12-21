/**
 * 延后唤醒：宿主暂时投不进、但不是会话坏了的唤醒，暂存起来，等时机到了按原路补投，不记失败。
 *
 * 两类（判定见 wake-failure.js）：
 *
 * - `stale-tree`（热重载后「旧树未散」）：实机 il2c 2026-11-19 04:47，插件关再开后唤醒玄策连续
 *   `UNAUTHORIZED target belongs to another subagent tree`。成员重载前开的回合常驻在旧宿主 Agent
 *   那棵树下；宿主在**该成员**回合结束、空闲后把它收掉（dsh-subagent `watchLocalSettlement`），之后的
 *   投递在新根下冷恢复。所以等该成员 `turn/end` + settleDelayMs 再投（r43：旧回合结束 5 秒后补投成功）。
 *   旧回合结束后仍被拒、退避用尽才放弃并记 `.fail`。
 * - `capacity`：DSH 按根代理树预留子智能体槽位，满了返回 `ACTIVATION_LIMIT_REACHED`。
 *   一棵树释放槽位时，按入队顺序补投该树最早的计划。退避定时器兜底，容量拒绝次数不设上限。
 *
 * 同一成员的讨论与验收按任务合并，消息和决策按来源事件保留，其余调度计划按成员合并。成员队列串行补投。最终投到记
 * `wake.<类>.recovered`（errors 级可见）。
 */

export const DEFERRED_BACKOFF_MS = Object.freeze([30_000, 60_000, 120_000, 300_000, 600_000]);
export const DEFERRED_SETTLE_MS = 5_000;

/** 各类的诊断事件前缀；名字沿用 0.4.138 的 `wake.tree-stale.*`，已有的日志检索不失效。 */
const EVENT = Object.freeze({ 'stale-tree': 'wake.tree-stale', capacity: 'wake.capacity', inbox: 'wake.inbox' });
export const isMessageWake = ({ reason }) => ['member_message', 'human_message', 'human_mention', 'human_decision', 'decision_answer', 'scheduled_followup'].includes(reason);
export const DEFERRED_KINDS = Object.freeze(Object.keys(EVENT));

/**
 * @param {{
 *   redeliver: (entry: { kind: string, sessionId: string|null, projectId: string, memberId: string, plan: any }) => Promise<unknown>,
 *   onChange?: (projectId: string) => void,
 *   onCapacityDelivered?: (root: object) => void,
 *   isCurrent?: (projectId: string, plan: any) => boolean,
 *   diag?: { append?: (row: object) => void },
 *   backoffMs?: readonly number[],
 *   settleDelayMs?: number,
 *   setTimer?: (fn: () => void, ms: number) => any,
 *   clearTimer?: (handle: any) => void,
 *   now?: () => number,
 * }} options
 */
export function createDeferredWakes({
	redeliver, onChange, onCapacityDelivered, isCurrent, diag, backoffMs = DEFERRED_BACKOFF_MS, settleDelayMs = DEFERRED_SETTLE_MS,
	setTimer = setTimeout, clearTimer = clearTimeout, now = () => Date.now(),
}) {
	/** keyOf(projectId, memberId, plan) → { key, kind, sessionId, root, projectId, memberId, plan, queuedAt, timer, armedBy } */
	const pending = new Map();
	/**
	 * key → { kind, tries, attempts, ended, queuedAt }。queuedAt 是首次入队时间：补投又被拒时仍按它排队，不掉到队尾。
	 * 出现在这里即「曾被暂存」，投到时据此记 recovered。
	 * tries：被拒总次数，只决定下一次间隔（封顶最后一档）；attempts（仅 stale-tree）：该成员旧回合结束**之后**
	 * 仍被拒的次数，用尽才放弃——回合没结束前被拒是预期之中（r43：2 分钟的旧回合里被拒 3 次）。
	 */
	const state = new Map();
	const stores = new Map();
	const running = new Map();
	// Explicit conversations may continue while automatic dispatch is stopped.
	// Missing workspaces and heap pressure still hold every kind of message.
	const pausedProjects = new Map();
	const held = entry => pausedProjects.has(entry.projectId) &&
		!(entry.plan.directSeq && pausedProjects.get(entry.projectId));
	const roots = new Map();
	const notified = new Map();
	let sequence = 0;
	// A rejected retry is reinserted into the Map. Keep its original place
	// even when several independent assignments arrived in one millisecond.
	const byAge = (a, b) => a.queuedAt - b.queuedAt || a.order - b.order;
	const sameMember = (a, b) => a.projectId === b.projectId && a.memberId === b.memberId;
	const memberKey = entry => JSON.stringify([entry.projectId, entry.memberId]);
	const taskOf = plan => typeof plan?.taskId === 'string' && plan.taskId !== '' ? plan.taskId : null;
	// Pending supersedes an older in-flight plan for the same key. A receipt
	// clears state before the transport promise settles, so omit it immediately.
	const projectEntries = projectId => [...new Map([...running, ...pending]).values()]
		.filter(entry => entry.projectId === projectId && state.has(entry.key)).sort(byAge);
	const notify = (projectId, entries) => {
		if (!onChange) return;
		// Timer rearming and pending -> running alone do not change the queue.
		const signature = entries.length ? JSON.stringify(entries.map(({ memberId, kind, plan, retrying }) =>
			[memberId, kind, taskOf(plan), plan.key, Boolean(retrying)])) : undefined;
		if (signature === notified.get(projectId)) return;
		if (signature) notified.set(projectId, signature);
		else notified.delete(projectId);
		try { onChange(projectId); }
		catch (error) { diag?.append?.({ ev: 'wake.queue.change.fail', projectId, message: error.message }); }
	};
	const save = (projectId) => {
		const store = stores.get(projectId);
		if (disposed || (!store && !onChange)) return;
		const project = projectEntries(projectId);
		// Snapshot order preserves the tie-breaker without changing the store format.
		if (store) {
			const entries = project.map(({ kind, memberId, plan, sessionId, queuedAt, dueAt, key }) => {
				const { tries, attempts, ended } = state.get(key);
				return { kind, memberId, plan, sessionId, queuedAt, dueAt, tries, attempts, ended };
			});
			try { store.write(entries); }
			catch (error) { diag?.append?.({ ev: 'wake.queue.save.fail', projectId, message: error.message }); }
		}
		notify(projectId, project);
	};
	let disposed = false;
	const keyOf = (projectId, memberId, plan) => {
		if (plan?.taskId && (plan.reason === 'thread_reply' || plan.reason === 'review_requested' || plan.reason === 'pmo_review'
			|| (plan.queueByTask && !isMessageWake(plan)))) {
			return JSON.stringify([projectId, memberId, plan.reason, plan.taskId]);
		}
		return JSON.stringify([projectId, memberId, plan && isMessageWake(plan) ? plan.key : null]);
	};
	const ev = (kind, suffix = '') => `${EVENT[kind]}${suffix}`;
	const backoff = tries => backoffMs[Math.min(tries, backoffMs.length - 1)];
	const arm = (entry, ms, trigger) => {
		clearTimer(entry.timer);
		entry.armedBy = trigger;
		entry.dueAt = now() + ms;
		if (held(entry)) {
			entry.timer = undefined;
			return;
		}
		const timer = setTimer(() => {
			if (entry.timer === timer && pending.get(entry.key) === entry) fire(entry, trigger);
		}, ms);
		entry.timer = timer;
		entry.timer?.unref?.();
	};

	const inTree = (entry, root) => entry.kind === 'capacity' && entry.root === root
		&& state.has(entry.key) && !held(entry);
	// A release adds one opportunity. A capacity sample already includes
	// slots promised to earlier deliveries, including ones still starting.
	const fill = (root, count, sample = false) => {
		if (disposed || !root || !pending.size || !Number.isSafeInteger(count) || count <= 0) return;
		const busy = new Set();
		for (const entry of running.values()) {
			if (sample && inTree(entry, root)) count--;
			busy.add(memberKey(entry));
		}
		const waiting = [];
		for (const entry of pending.values()) {
			if (!inTree(entry, root)) continue;
			if (entry.armedBy === 'slot-release') {
				if (sample) count--;
				busy.add(memberKey(entry));
			} else waiting.push(entry);
		}
		if (count <= 0) return;
		const changed = new Set();
		for (const entry of waiting.sort(byAge)) {
			const member = memberKey(entry);
			if (busy.has(member)) continue;
			busy.add(member);
			arm(entry, 0, 'slot-release');
			changed.add(entry.projectId);
			if (--count === 0) break;
		}
		for (const id of changed) save(id);
	};

	const fire = (entry, trigger) => {
		const { key, kind, sessionId, projectId, memberId, plan, root } = entry;
		if (disposed || held(entry)) return;
		if ([...running.values()].some(active => sameMember(active, entry))) {
			arm(entry, settleDelayMs, 'busy');
			if (trigger === 'slot-release') fill(root, 1);
			save(projectId);
			return;
		}
		// A tail timer must not overtake an older retry, including when the
		// release and the fallback timers become due in the same event loop.
		if (kind === 'capacity' && root && trigger !== 'slot-release') {
			const ahead = [...pending.values()].find(other => inTree(other, root) && byAge(other, entry) < 0
				&& ![...running.values()].some(active => sameMember(active, other)));
			if (ahead) {
				arm(entry, Math.max(1, ahead.dueAt - now()), 'timer');
				save(projectId);
				return;
			}
		}
		pending.delete(key);
		running.set(key, entry);
		clearTimer(entry.timer);
		diag?.append?.({ ev: ev(kind, '.redeliver'), projectId, memberId, sessionId, trigger, tries: state.get(key)?.tries ?? 0, waitedMs: now() - entry.queuedAt, reason: plan?.reason ?? null });
		Promise.resolve()
			.then(() => !disposed && redeliver({ kind, sessionId, projectId, memberId, plan }))
			.catch((error) => {
				diag?.append?.({ ev: ev(kind, '.redeliver.fail'), projectId, memberId, sessionId, message: error?.message ?? String(error) });
				return false;
			})
			.then((result) => {
				running.delete(key);
				if (disposed) return;
				// A second child can end after DSH has counted this activation but
				// before its receipt. fill(sample) conservatively counted it again.
				// Recheck only a confirmed delivery, never mint a synthetic end.
				if (kind === 'capacity' && entry.root && !state.has(key)) onCapacityDelivered?.(entry.root);
				if (result === false && !pending.has(key) && state.has(key)) {
					entry.retrying = true;
					pending.set(key, entry);
					if (entry.resumedDuringDelivery) arm(entry, 0, 'project-resumed');
					else arm(entry, backoffMs.at(-1), 'timer');
					delete entry.resumedDuringDelivery;
				}
				// delivered() has already consumed the state of a successful wake.
				// An obsolete plan used no slot: transfer just this one opportunity
				// asynchronously, never sweep the whole queue on one end event.
				if (result === 'discard' && !pending.has(key)) {
					const unused = state.delete(key);
					if (unused && trigger === 'slot-release' && entry.root === root) fill(root, 1);
				}
				if (result !== false && !pending.has(key)) {
					// Only advance an already-due inbox delivery held behind this member's transport.
					const next = [...pending.values()].find(waiting => waiting.projectId === projectId && waiting.memberId === memberId
						&& waiting.kind === 'inbox' && waiting.armedBy === 'busy');
					if (next) arm(next, 0, 'member-idle');
				}
				save(projectId);
			});
	};

	return {
		setPaused(projectId, paused, allowDirect = false) {
			if (pausedProjects.has(projectId) === paused && (!paused || pausedProjects.get(projectId) === allowDirect)) return false;
			if (paused) pausedProjects.set(projectId, allowDirect);
			else pausedProjects.delete(projectId);
			for (const entry of running.values()) {
				if (entry.projectId === projectId && !held(entry)) entry.resumedDuringDelivery = true;
			}
			for (const entry of pending.values()) {
				if (entry.projectId !== projectId) continue;
				if (held(entry)) clearTimer(entry.timer);
				else arm(entry, 0, 'project-resumed');
			}
			return true;
		},
		attach(projectId, store, ledgerEvents = () => []) {
			if (disposed || stores.has(projectId)) return;
			let entries;
			try { entries = store.read(); }
			catch (error) {
				diag?.append?.({ ev: 'wake.queue.restore.fail', projectId, message: error.message });
				return;
			}
			stores.set(projectId, store);
			if (!entries.length) return;
			const outstanding = new Set(entries.map(row => row.plan.key));
			for (const event of ledgerEvents()) {
				if (event.type === 'wake/delivered' || (event.type === 'wake/failed' && event.payload.directSeq)) outstanding.delete(event.payload.planKey);
			}
			for (const row of entries) {
				if (!outstanding.has(row.plan.key)) continue;
				// 0.4.197 already included the source sequence in the scoped deduplication key.
				if (row.plan.reason === 'human_message' && row.plan.streamSeq == null) {
					const seq = Number(row.plan.key.split(':', 2)[1]);
					if (Number.isSafeInteger(seq) && seq > 0 && row.plan.key === `human_message:${seq}:${row.memberId}:${projectId}`) {
						row.plan = { ...row.plan, streamSeq: seq };
					}
				}
				const key = keyOf(projectId, row.memberId, row.plan);
				const order = ++sequence;
				const entry = { ...row, key, projectId, order, root: row.kind === 'capacity' ? roots.get(projectId)?.deref() ?? null : null };
				state.set(key, { kind: row.kind, tries: row.tries, attempts: row.attempts, ended: row.ended, queuedAt: row.queuedAt, order });
				pending.set(key, entry);
				arm(entry, Math.max(0, row.dueAt - now()), 'restore');
			}
			if (outstanding.size !== entries.length) save(projectId);
			else if (onChange) notify(projectId, projectEntries(projectId));
			diag?.append?.({ ev: 'wake.queue.restored', projectId, count: outstanding.size });
		},
		/**
		 * 暂存一条被宿主暂时拒绝的唤醒。retry=true 表示这是补投又被拒。
		 * @param {{ kind: 'stale-tree'|'capacity'|'inbox', sessionId?: string|null, root?: object|null, projectId: string, memberId: string, plan: any, retry?: boolean }} input
		 * @returns {boolean} false：放弃（仅 stale-tree 退避用尽）、未知类或已卸载，调用方按普通失败处理
		 */
		defer({ kind, sessionId = null, root = null, projectId, memberId, plan, retry = false }) {
			if (disposed || !Object.hasOwn(EVENT, kind)) return false;
			const key = keyOf(projectId, memberId, plan);
			const active = running.get(key);
			const previous = pending.get(key);
			if (kind === 'inbox') {
				// Only the active delivery can requeue itself after its shared activation
				// was skipped. Ordinary duplicates and late callbacks stay suppressed.
				if (previous?.plan.key === plan.key) return true;
				if (active?.plan.key === plan.key && (!retry || !state.has(key))) return true;
			}
			if (retry && active && previous && previous.plan.key !== plan.key) return true;
			// 旧交单延迟返回的容量拒绝，不能把返工后的新一版换回去。
			if (plan.reason === 'review_requested' && (previous ?? active)?.plan.revision > plan.revision) return true;
			if (kind === 'capacity') root ??= roots.get(projectId)?.deref() ?? null;
			let s = state.get(key);
			if (s?.kind !== kind) s = { kind, tries: 0, attempts: 0, ended: false, queuedAt: now(), order: ++sequence };
			state.set(key, s);
			if (retry) {
				s.tries += 1;
				if (kind === 'stale-tree' && s.ended) s.attempts += 1;
			}
			if (kind === 'stale-tree' && s.attempts >= backoffMs.length) {
				if (previous !== undefined) clearTimer(previous.timer);
				pending.delete(key);
				state.delete(key);
				save(projectId);
				diag?.append?.({ ev: ev(kind, '.giveup.fail'), projectId, memberId, sessionId, attempts: s.attempts, tries: s.tries, reason: plan?.reason ?? null });
				return false;
			}
			if (previous !== undefined && previous.kind === kind && previous.root === root) {
				// 还没投出去又来新计划：换成最新的；排队位置与定时器照旧。
				Object.assign(previous, { plan, sessionId: sessionId ?? previous.sessionId });
				save(projectId);
				return true;
			}
			if (previous !== undefined) clearTimer(previous.timer);
			// Give the waiting message one immediate turn, then back off on repeated collisions.
			const delayMs = kind !== 'inbox' ? backoff(s.tries) : s.tries <= 1 ? 0 : backoff(s.tries - 2);
			const entry = { key, kind, sessionId, root, projectId, memberId, plan, queuedAt: s.queuedAt, order: s.order, timer: undefined, armedBy: null };
			pending.set(key, entry);
			arm(entry, delayMs, 'timer');
			save(projectId);
			diag?.append?.({ ev: ev(kind), projectId, memberId, sessionId, tries: s.tries, attempts: s.attempts, delayMs, queued: [...pending.values()].filter((item) => item.kind === kind && item.root === root).length, reason: plan?.reason ?? null });
			return true;
		},
		/** 投递成功：曾被暂存过的成员记一行 recovered，并清掉计数。 */
		delivered(projectId, memberId, context = {}) {
			const key = keyOf(projectId, memberId, { ...context, key: context.planKey });
			const s = state.get(key);
			if (s === undefined) return;
			const waiting = pending.get(key);
			const current = waiting ?? running.get(key);
			if (current && context.planKey && current.plan.key !== context.planKey) return;
			if (waiting) {
				clearTimer(waiting.timer);
				pending.delete(key);
			}
			diag?.append?.({ ev: ev(s.kind, '.recovered'), projectId, memberId, tries: s.tries, attempts: s.attempts, ...context });
			state.delete(key);
			save(projectId);
		},
		/**
		 * 旧树上的成员回合结束后等待宿主收尾，此后再被拒才计入放弃次数。
		 */
		observe(session, event) {
			const sessionId = session?.id;
			if (event?.type !== 'turn/end' || typeof sessionId !== 'string') return;
			for (const entry of pending.values()) {
				if (entry.kind !== 'stale-tree' || entry.sessionId !== sessionId) continue;
				const s = state.get(entry.key);
				if (s !== undefined) s.ended = true;
				arm(entry, settleDelayMs, 'turn-end');
				save(entry.projectId);
			}
		},
		/** A persisted snapshot has no live Agent. Bind only the owning project's exact root. */
		bindRoot(projectId, root) {
			if (disposed || !root) return;
			roots.set(projectId, new WeakRef(root));
			// A restored, already-due retry may itself be creating the parent.
			for (const entry of running.values()) {
				if (entry.projectId === projectId && entry.kind === 'capacity') entry.root ??= root;
			}
			let changed = false;
			for (const entry of pending.values()) {
				if (entry.projectId !== projectId || entry.kind !== 'capacity' || entry.root === root) continue;
				// An end on the previous tree cannot reserve a slot on its replacement.
				if (entry.armedBy === 'slot-release') {
					arm(entry, backoff(state.get(entry.key)?.tries ?? 0), 'timer');
					changed = true;
				}
				entry.root = root;
			}
			if (changed) save(projectId);
		},
		hasCapacityWaiter(root, remainingSlots) {
			if (disposed || !root) return false;
			const waiting = new Set();
			for (const entry of [...running.values(), ...pending.values()]) {
				if (inTree(entry, root)) waiting.add(memberKey(entry));
			}
			return waiting.size > 0 && (!Number.isSafeInteger(remainingSlots) || waiting.size >= remainingSlots);
		},
		fillAvailable(root, remainingSlots) {
			fill(root, remainingSlots, true);
		},
		/** DSH releases the reservation before subagent/end. Only stale-tree needs a settle delay. */
		capacityReleased(root) {
			fill(root, 1);
		},
		// Return only the first relevant assignment for each member. Validation
		// here is read-only: transport still owns retries and receipt handling.
		memberQueue(projectId) {
			const members = new Map();
			for (const { memberId, kind, plan } of projectEntries(projectId)) {
				if (members.has(memberId)) continue;
				try { if (isCurrent && !isCurrent(projectId, plan)) continue; }
				catch {
					diag?.append?.({ ev: 'wake.queue.current.fail', projectId, memberId });
					continue;
				}
				members.set(memberId, { memberId, reason: kind, taskId: taskOf(plan) });
			}
			return [...members.values()];
		},
		// Include in-flight deliveries until the ledger has a receipt. Never expose the prompt.
		streamQueue(projectId) {
			const queue = new Map();
			for (const entry of projectEntries(projectId)) {
				const { plan } = entry;
				if (plan.reason !== 'human_message' || !Number.isSafeInteger(plan.streamSeq)) continue;
				queue.set(plan.streamSeq, entry.retrying ? 'retrying' : entry.kind === 'capacity' ? 'capacity' : 'queued');
			}
			return queue;
		},
		/** 测试与诊断：当前暂存的成员，按入队先后。 */
		pending: () => [...pending.values()].sort(byAge).map(({ kind, projectId, memberId }) => ({ kind, projectId, memberId })),
		dispose() {
			disposed = true;
			for (const entry of pending.values()) clearTimer(entry.timer);
			pending.clear();
			roots.clear();
			notified.clear();
			state.clear();
		},
	};
}
