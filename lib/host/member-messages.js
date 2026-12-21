// The ledger owns one append-only array per project. Index its direct messages
// lazily, without putting their content in shared board snapshots or checkpoints.
const indexes = new WeakMap();

export function validMemberSession(state, member) {
	const id = member.sessionId;
	return id == null || (!!state.hostSessionId && state.hostSessionId !== id && typeof id === 'string' &&
		/^[\w-][\w.-]{0,255}$/.test(id) &&
		!Object.values(state.members).some(other => other.id !== member.id && other.sessionId === id));
}

export function matchesMemberHeader(header, sessionId, parent) {
	return header?.id === sessionId && header.origin === 'subagent' && header.parentSession === parent;
}

export function memberMessages(events, memberId) {
	if (!Array.isArray(events)) return [];
	let index = indexes.get(events);
	if (!index || index.offset > events.length || events[index.offset - 1] !== index.last) {
		index = { offset: 0, members: new Map(), requests: new Map(), unbound: new Map() };
		indexes.set(events, index);
	}
	while (index.offset < events.length) {
		const event = events[index.offset++];
		index.last = event;
		const p = event.payload;
		if (!p?.memberId) continue;
		if (event.type === 'member/message' && p.direct === true && event.actor?.kind === 'human') {
			const row = { event, binding: p.sessionId ?? null };
			if (!index.members.has(p.memberId)) index.members.set(p.memberId, []);
			index.members.get(p.memberId).push(row);
			index.requests.set(event.seq, row);
			if (!row.binding) {
				if (!index.unbound.has(p.memberId)) index.unbound.set(p.memberId, []);
				index.unbound.get(p.memberId).push(row);
			}
		} else if (event.type === 'member/session-bound' && p.sessionId) {
			for (const row of index.unbound.get(p.memberId) ?? []) {
				if (!row.receipt && row.event.projectId === event.projectId) row.binding = p.sessionId;
			}
			index.unbound.delete(p.memberId);
		} else if ((event.type === 'wake/delivered' || event.type === 'wake/failed') && p.reason === 'member_message') {
			const row = index.requests.get(p.directSeq);
			if (row?.event.payload.memberId === p.memberId && row.event.projectId === event.projectId &&
				row.receipt?.type !== 'wake/delivered') row.receipt = event;
		}
	}
	return index.members.get(memberId) ?? [];
}
