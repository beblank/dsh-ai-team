import { memberMessages, validMemberSession, matchesMemberHeader } from './member-messages.js';
import { humanText, publicReportText } from './session-next-input.js';

const WINDOW = 512;
const PAGE = 40;
const changed = () => Object.assign(new Error('The member session changed; refresh and try again.'), { code: 'E_SESSION_CHANGED', status: 409 });
const unavailable = () => Object.assign(new Error('Cannot read the member session right now; try again later.'), { code: 'E_SESSION_UNAVAILABLE', status: 503 });

function currentBinding(runtime, memberId) {
	const state = runtime?.service.state;
	const member = state?.members?.[memberId];
	if (!state?.projects?.[runtime.id] || member?.kind !== 'agent' || member.id !== memberId ||
		member.status === 'retired' || (member.projectId && member.projectId !== runtime.id)) {
		throw Object.assign(new Error('Project or member does not exist.'), { code: 'NOT_FOUND', status: 404 });
	}
	if (!validMemberSession(state, member)) throw changed();
	return { sessionId: member.sessionId ?? null, parent: state.hostSessionId };
}

// The cursor is only an exclusive upper bound within the bound session. Never use a session ID from the URL to locate a log.
function cursor(before, sessionId) {
	if (before == null) return;
	const offset = Number(before.slice(before.lastIndexOf(':') + 1));
	if (!sessionId || !Number.isSafeInteger(offset) || offset <= 0 || before !== sessionId + ':' + offset) throw changed();
	return offset;
}

async function windowOf(reader, query, { sessionId, parent }, before, signal) {
	function verify(header) {
		if (!matchesMemberHeader(header, sessionId, parent)) throw changed();
	}
	function ownStart(source) {
		verify(source.header);
		const first = source.inheritedEventCount ?? (source.header.isSeeded ? undefined : 0);
		if (!Number.isSafeInteger(first) || first < 0) throw changed();
		return first;
	}
	function bounds(first, end) {
		if (!Number.isSafeInteger(end) ||
			end < first || (before != null && (before > end || before <= first))) throw changed();
		const until = before ?? end;
		return { first, from: Math.max(first, until - WINDOW), until };
	}
	const meta = await reader.stat(sessionId, { signal });
	if (!meta) throw unavailable();
	verify(meta.header);
	// A JSONL stat may expose only revision. Use the host's read-only view of this one cold session so
	// paging within the same revision reuses the host cache, without listing sessions, resuming Agents, or holding a write lease.
	if (meta.eventCount == null && typeof query?.observeSession === 'function') {
		const lease = await query.observeSession(sessionId, { projectionMode: 'none', signal });
		try {
			const range = bounds(ownStart(lease), lease.events.length);
			return { ...range, events: lease.events.slice(range.from, range.until) };
		} finally { lease[Symbol.dispose](); }
	}
	const handle = await reader.open(sessionId, 'read', { signal });
	try {
		const first = ownStart(handle);
		const end = handle.eventCount ?? meta.eventCount;
		// Compatible with older backends that lack sessionQuery and do not report a total length. That backend
		// decodes the target log on every read, so read it once at first rather than repeatedly decoding from the start in small chunks.
		if (end == null && before == null) {
			const { events } = await handle.read(first, undefined, { signal });
			const range = bounds(first, first + events.length);
			return { ...range, events: events.slice(range.from - first) };
		}
		const range = bounds(first, end ?? before);
		const { events } = await handle.read(range.from, range.until - range.from, { signal });
		if (events.length !== range.until - range.from) throw changed();
		return { ...range, events };
	} finally { await handle.close(); }
}

// The first direct message may be delivered with activation; the host records it as an agent-message with instructions.
// Align the user's original text only through delivery receipts for the same member and session; do not decompose or pass back model prompts.
function directIndex(runtime, memberId, sessionId) {
	const inbox = new Map(), requests = new Map();
	for (const { event, receipt, binding } of memberMessages(runtime.ledger.events, memberId)) {
		const sent = receipt?.payload;
		if (event.projectId !== runtime.id || binding !== sessionId || (sent?.sessionId && sent.sessionId !== sessionId)) continue;
		const row = { seq: -event.seq, role: 'user', at: event.at, text: event.payload.body, correlationId: event.correlationId,
			delivery: !receipt ? 'queued' : receipt.type === 'wake/delivered' ? 'delivered' : 'failed' };
		requests.set(event.correlationId, row);
		if (row.delivery === 'delivered' && sent.messageId) inbox.set(sent.messageId, row);
	}
	return { inbox, requests };
}

function render(runtime, memberId, { parent, sessionId }, page, latest) {
	const { inbox, requests } = directIndex(runtime, memberId, sessionId);
	const messages = [];
	let offset = page.until;
	while (offset > page.from && messages.length < PAGE) {
		offset--;
		const event = page.events[offset - page.from];
		if (event.seq !== offset) throw changed();
		if (event.surfaceOp && event.surfaceOp !== 'append') continue;
		const at = Number.isFinite(event.time) ? event.time : null;
		if (event.type === 'user/message') {
			const source = event.data?.source;
			const relay = source?.kind === 'agent-message' && source.form === 'relay' && source.senderSessionId === parent;
			const direct = source?.kind === 'user' ? inbox.get(event.data.id) ?? requests.get(source.rpcId)
				: relay ? inbox.get(event.data.id) : undefined;
			if (direct) {
				requests.delete(direct.correlationId);
				messages.push({ ...direct, seq: offset, delivery: 'delivered' });
			} else {
				const text = humanText(event);
				if (text) messages.push({ seq: offset, role: 'user', text, at });
			}
		} else if (event.type === 'assistant/message' && !event.data?.interrupted) {
			const text = publicReportText(event);
			if (text) messages.push({ seq: offset, role: 'assistant', text, at });
		}
	}
	messages.reverse();
	// First paint immediately shows queued messages, received messages that have not started a step, and failed messages.
	// Once their real log enters the current page, replace temporary negative sequence numbers with the host seq above.
	if (latest) {
		const since = offset > page.first ? page.events[offset - page.from]?.time : null;
		for (const pending of [...requests.values()].slice(-PAGE)) {
			if (since != null && pending.delivery !== 'queued' && pending.at <= since) continue;
			// A very short first turn may write the reply first and the delivery receipt afterward. The original text must still appear above the reply.
			const index = messages.findIndex(row => row.at != null &&
				(row.at > pending.at || (row.at === pending.at && row.role === 'assistant')));
			messages.splice(index < 0 ? messages.length : index, 0, pending);
		}
	}
	return { projectId: runtime.id, memberId, sessionId, messages, nextBefore: offset > page.first ? sessionId + ':' + offset : null };
}

export async function readMemberHistory({ runtime, memberId, before, reader, query, signal }) {
	const binding = currentBinding(runtime, memberId);
	const upper = cursor(before, binding.sessionId);
	let page = { first: 0, from: 0, until: 0, events: [] };
	if (binding.sessionId) {
		try {
			page = await windowOf(reader, query, binding, upper, signal);
			signal?.throwIfAborted();
		} catch (error) {
			// Host errors may contain local paths or log content and must not leak to the browser.
			if (error?.code === 'E_SESSION_CHANGED') throw changed();
			throw unavailable();
		}
		const current = currentBinding(runtime, memberId);
		if (binding.sessionId !== current.sessionId || binding.parent !== current.parent) throw changed();
	}
	return render(runtime, memberId, binding, page, upper == null);
}
