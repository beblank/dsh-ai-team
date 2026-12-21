import { memberMessages, validMemberSession, matchesMemberHeader } from './member-messages.js';
import { humanText, publicReportText } from './session-next-input.js';

const WINDOW = 512;
const PAGE = 40;
const changed = () => Object.assign(new Error('成员会话已变更，请刷新后重试。'), { code: 'E_SESSION_CHANGED', status: 409 });
const unavailable = () => Object.assign(new Error('暂时无法读取成员会话，请稍后重试。'), { code: 'E_SESSION_UNAVAILABLE', status: 503 });

function currentBinding(runtime, memberId) {
	const state = runtime?.service.state;
	const member = state?.members?.[memberId];
	if (!state?.projects?.[runtime.id] || member?.kind !== 'agent' || member.id !== memberId ||
		member.status === 'retired' || (member.projectId && member.projectId !== runtime.id)) {
		throw Object.assign(new Error('项目或成员不存在。'), { code: 'NOT_FOUND', status: 404 });
	}
	if (!validMemberSession(state, member)) throw changed();
	return { sessionId: member.sessionId ?? null, parent: state.hostSessionId };
}

// 游标只代表所绑定会话内的排他性上界。不得用 URL 里的会话 ID 去找日志。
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
	// JSONL 的 stat 可能只有 revision。借宿主对这一条冷会话的只读观察，
	// 同一版本翻页复用宿主缓存，绝不列举会话、恢复 Agent 或持有写租约。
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
		// 兼容没有 sessionQuery、也不报告总长度的旧后端。该后端每次
		// read 都会解码目标日志，首次只读一次，不按小段反复从头解码。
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

// 首条私信可能随激活投递，宿主记录的是带指令的 agent-message。
// 只以同一成员、同一会话的投递回执对齐用户原文，不拆解或回传模型提示词。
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
	// 首屏立即呈现仍在排队、已接收但尚未进入步骤以及失败的消息。
	// 一旦其真实日志进入当前页，用上面的宿主 seq 代替临时负序号。
	if (latest) {
		const since = offset > page.first ? page.events[offset - page.from]?.time : null;
		for (const pending of [...requests.values()].slice(-PAGE)) {
			if (since != null && pending.delivery !== 'queued' && pending.at <= since) continue;
			// 极短的首轮可能先写入回复、随后才写投递回执。原文仍应在回复上方。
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
			// 宿主错误可能含本机路径、日志内容，不能透给浏览器。
			if (error?.code === 'E_SESSION_CHANGED') throw changed();
			throw unavailable();
		}
		const current = currentBinding(runtime, memberId);
		if (binding.sessionId !== current.sessionId || binding.parent !== current.parent) throw changed();
	}
	return render(runtime, memberId, binding, page, upper == null);
}
