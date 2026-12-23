import { randomUUID } from 'node:crypto';

// DSH's on-disk open may decode the whole log first. Borrow only sessions already online: never wake or
// release the host's session, and never put a Session in the plugin cache or a model request.
export function createSessionReader({ sessions, persistence, isMember, diag }) {
	const generations = new WeakMap();
	function live(id) {
		const session = sessions()?.get?.(id);
		if (session?.id !== id || !Number.isSafeInteger(session.seq) || session.seq < 0 ||
			typeof session.snapshotEvents !== 'function') return;
		return session;
	}
	function describe(session) {
		if (!generations.has(session)) generations.set(session, randomUUID());
		return {
			header: session.header,
			eventCount: session.seq,
			revision: 'live:' + generations.get(session) + ':' + session.seq,
		};
	}
	return {
		async stat(id, options) {
			const session = live(id);
			const meta = session ? describe(session) : await persistence()?.stat(id, options);
			if (!meta) return;
			const member = meta.header?.origin === 'subagent' || Boolean(isMember(id));
			diag?.append({ ev: 'session.read.source', sessionId: id, online: Boolean(session), member, count: meta.eventCount });
			return { ...meta, member };
		},
		async list() {
			const snapshots = await persistence().list();
			return snapshots.map(snapshot => {
				const session = live(snapshot.header.id);
				return session ? describe(session) : snapshot;
			});
		},
		async open(id, access, options) {
			if (access !== 'read') throw new Error('read-only session reader');
			options?.signal?.throwIfAborted();
			const session = live(id);
			if (!session) return persistence().open(id, access, options);
			const end = session.seq;
			return {
				header: session.header,
				eventCount: end,
				// Preserve the host's unknown values; a session with an inherited prefix must not treat a missing boundary as zero.
				inheritedEventCount: session.inheritedEventCount,
				read(offset, length, { signal } = {}) {
					signal?.throwIfAborted();
					return { events: offset >= end ? [] : session.snapshotEvents(offset, Math.min(end, offset + length)) };
				},
				close() {},
			};
		},
	};
}
