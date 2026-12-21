import { randomUUID } from 'node:crypto';

// DSH 的磁盘 open 可能先解码整份日志。只借用已经在线的会话，不唤醒、
// 不释放宿主的会话，也不把 Session 放进插件的缓存或模型请求。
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
				// 保留宿主的未知值，带继承前缀的会话不能把缺失的分界当作零。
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
