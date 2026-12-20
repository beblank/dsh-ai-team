import { randomUUID } from 'node:crypto';

// Acquire only around the host change. Resolve parents before entering and wait
// for model output after leaving, so children never wait on a slot held by a parent.
export async function withMemberStart(queue, kind, start, { signal, releaseOnStart = false } = {}) {
	signal?.throwIfAborted();
	if (!queue) return start();
	const release = await queue.enter(kind, signal);
	if (!release || queue.closed) throw Object.assign(new Error('plugin is shutting down'), { code:'E_PROJECT_PAUSED' });
	if (signal?.aborted) {
		release(false);
		signal.throwIfAborted();
	}
	try {
		// A stop may wait for a running tool which itself needs the queue.
		// The caller still awaits completion, but the slot covers only initiation.
		if (releaseOnStart) return start();
		return await start();
	} finally {
		release();
	}
}

/**
 * One FIFO per plugin instance, shared by all projects. A slot covers creation
 * or delivery, binding or a review handoff, never the model's turn.
 * The second slot lets an unrelated member start even if one host call stalls.
 */
export function createMemberStartQueue({
	clients = new Set(), now = () => performance.now(), setTimer = setTimeout, clearTimer = clearTimeout, log = () => {}, onChange,
} = {}) {
	const pending = [], frames = new Map(), retryAfter = new WeakMap();
	let active = 0, closed = false, timer = null, lastStart = -Infinity, interval = 60;

	function pump() {
		// A busy visible renderer must catch up before taking on another session.
		// A slow host call alone still leaves one slot available.
		if (closed || active >= 2 || frames.size || !pending.length || timer !== null) return;
		const start = now();
		const wait = lastStart + interval - start;
		if (wait > 0) {
			timer = setTimer(() => { timer = null; pump(); }, Math.ceil(wait));
			return;
		}
		lastStart = start; // A stalled event loop must not replay overdue reservations in a burst.
		active++;
		const { grant, queued, kind } = pending.shift();
		let released = false;
		grant((changed = true) => {
			if (released || closed) return;
			released = true;
			if (!changed) {
				active--;
				pump();
				return;
			}
			const bound = now();
			afterPaint(timedOut => {
				const finish = now();
				// Pace starts by observed host + renderer time. Back off quickly, recover gradually.
				const target = Math.max(60, Math.min(400, (finish - start) / 2));
				interval = Math.ceil(Math.max(target, interval * 0.75 + target * 0.25));
				active--;
				log({ ev: 'member.start.flow', kind, waitMs: Math.round(start-queued), setupMs: Math.round(bound-start),
					frameMs: Math.round(finish-bound), timedOut, interval, active, queued: pending.length });
				pump();
			});
		});
		pump();
	}

	// Workbenches that opt in answer after frames and idle time. No client data
	// or project identifiers are sent. Legacy clients and headless hosts need no ack.
	function afterPaint(done) {
		const ids = new Map();
		let limit;
		const finish = timedOut => {
			clearTimer(limit);
			for (const [id,client] of ids) {
				frames.delete(id);
				// Only the unresponsive connection backs off. Probe it again after a quiet period.
				if (timedOut) retryAfter.set(client, now() + 30_000);
			}
			done(timedOut);
		};
		for (const client of clients) {
			const { frames: enabled, res } = client;
			if (!enabled || res.writableEnded || res.destroyed || retryAfter.get(client) > now()) continue;
			const id = randomUUID();
			ids.set(id, client);
			try { res.write('event: session-frame\ndata: ' + id + '\n\n'); }
			catch { ids.delete(id); }
		}
		if (!ids.size) return done(false);
		limit = setTimer(() => finish(true), 5000);
		const group = { ids, limit, finish };
		for (const id of ids.keys()) frames.set(id, group);
	}

	function acknowledge(id) {
		const group = frames.get(id);
		if (!group) return false;
		frames.delete(id);
		group.ids.delete(id);
		if (!group.ids.size) group.finish(false);
		return true;
	}

	return {
		get closed() { return closed; },
		memberQueue(projectId) {
			return pending.filter(item => item.member?.projectId === projectId)
				.map(({ member }) => ({ memberId: member.memberId, taskId: member.taskId ?? null, reason: 'starting' }));
		},
		enter(kind = 'start', signal, member) {
			if (closed) return Promise.resolve(null);
			return new Promise((resolve, reject) => {
				signal?.throwIfAborted();
				const item = { queued: now(), kind, member, grant(release) {
					signal?.removeEventListener('abort', abort);
					if (member && !closed) onChange?.(member.projectId);
					resolve(release);
				} };
				const abort = () => {
					const index = pending.indexOf(item);
					if (index >= 0) pending.splice(index, 1);
					if (member) onChange?.(member.projectId);
					reject(signal.reason);
				};
				signal?.addEventListener('abort', abort, { once: true });
				pending.push(item);
				if (member) onChange?.(member.projectId);
				pump();
			});
		},
		acknowledge,
		disconnect(client) {
			clients.delete(client);
			retryAfter.delete(client);
			for (const [id,group] of frames) if (group.ids.get(id) === client) acknowledge(id);
		},
		dispose() {
			closed = true;
			if (timer !== null) clearTimer(timer);
			for (const group of new Set(frames.values())) clearTimer(group.limit);
			frames.clear();
			for (const { grant } of pending.splice(0)) grant(null);
		},
	};
}
