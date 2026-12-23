import test from 'node:test';
import assert from 'node:assert/strict';
import { readMemberHistory } from '../lib/host/member-history.js';
import { createSessionReader } from '../lib/host/session-reader.js';

const user = (content, source = { kind: 'user' }, id) => ({ type: 'user/message', data: { source, content, id } });
const answer = content => ({ type: 'assistant/message', data: { message: { content }, stream: ['hidden stream'] } });
const relay = { kind: 'agent-message', form: 'relay', senderSessionId: 'parent' };
function fixture(...items) {
	const member = { id: 'member', kind: 'agent', sessionId: 'child' };
	const state = { projects: { p: {} }, hostSessionId: 'parent', members: { member } };
	const runtime = { id: 'p', service: { state }, ledger: { events: [] } };
	const events = items.map((item, seq) => ({ ...item, seq, time: 100 + seq }));
	const ranges = [];
	const session = {
		id: 'child', header: { id: 'child', origin: 'subagent', parentSession: 'parent' },
		get seq() { return events.length; },
		snapshotEvents(from, end) { ranges.push([from, end]); return events.slice(from, end); },
	};
	const reader = createSessionReader({ sessions: () => ({ get: id => id === session.id ? session : undefined }),
		isMember: () => true, persistence: () => assert.fail('online members cannot access cold logs') });
	const read = (args = {}) => readMemberHistory({ runtime, memberId: 'member', reader, ...args });
	return { member, state, runtime, session, events, ranges, read };
}

test('member history shows only this session public inputs and replies, excluding inherited prefixes, auto injections, tools, reasoning, suggestions and raw attachments', async () => {
	const host = fixture(user('Inherited content'), answer('Inherited reply'),
		user('Runtime context', { kind: 'runtime-context' }), user('Delegated', relay),
		user('Internal continuation', { kind: 'goal' }), user('Internal notice', { kind: 'subagent-settled' }),
		{ type: 'system/message', data: { content: 'Instructions' } },
		{ type: 'developer/message', data: { content: 'Instructions' } },
		{ type: 'tool/result', data: { content: 'Sensitive tool result' } },
		{ type: 'assistant/attempt', data: { message: { content: 'Failure' } } },
		{ type: 'session/next-input', data: { text: 'Suggested content' } },
		{ ...user('Compacted summary'), surfaceOp: { replace: [2, 5] } },
		user([{ type: 'text', text: 'My question' }, { type: 'image', url: 'private.jpg' }]),
		answer([{ type: 'text', text: 'Intermediate analysis' }, { type: 'tool-call', arguments: 'Hidden arguments' }]),
		{ type: 'assistant/message', data: { interrupted: true, message: { content: 'Interrupted prefix' } } },
		answer([{ type: 'reasoning', text: 'Hidden reasoning' }, { type: 'text', text: 'Public reply' }]));
	host.session.inheritedEventCount = 2;
	const result = await host.read();
	assert.deepEqual(host.ranges, [[2, 16]]);
	assert.deepEqual(result.messages, [
		{ seq: 12, at: 112, role: 'user', text: 'My question\n[image]' },
		{ seq: 15, at: 115, role: 'assistant', text: 'Public reply' },
	]);
});

test('when a session with inherited prefix lacks the boundary, online, cold and legacy backends all reject before reading messages', async () => {
	const host = fixture(user('Parent session input'), answer('Member reply'));
	const header = host.session.header;
	header.isSeeded = true;
	await assert.rejects(host.read(), { status: 409 });
	assert.deepEqual(host.ranges, []);
	let released = 0, reads = 0;
	const reader = {
		stat: async () => ({ header }),
		open: async () => ({ header, read() { reads++; return { events: host.events }; }, close() { released++; } }),
	};
	const query = { observeSession: async () => ({
		header, get events() { reads++; return host.events; }, [Symbol.dispose]() { released++; },
	}) };
	await assert.rejects(host.read({ reader, query }), { status: 409 });
	await assert.rejects(host.read({ reader }), { status: 409 });
	assert.equal(reads, 0);
	assert.equal(released, 2);
	host.session.inheritedEventCount = 1;
	assert.deepEqual((await host.read()).messages.map(row => row.text), ['Member reply']);
});

test('old messages page backwards, appending a new reply does not shift them, long tool ranges continue paging, and old sessions or invalid cursors are rejected', async () => {
	const host = fixture(...Array.from({ length: 80 }, (_, i) => answer(String(i))),
		...Array(512).fill({ type: 'tool/result' }), user('Latest question'));
	const latest = await host.read();
	assert.deepEqual(latest.messages.map(row => row.text), ['Latest question']);
	assert.deepEqual(host.ranges, [[81, 593]]);
	host.events.push({ ...answer('New reply'), seq: 593, time: 700 });
	const middle = await host.read({ before: latest.nextBefore });
	const oldest = await host.read({ before: middle.nextBefore });
	assert.deepEqual([...oldest.messages, ...middle.messages].map(row => row.seq), Array.from({ length: 80 }, (_, i) => i));
	assert.equal(oldest.nextBefore, null);
	for (const before of ['other:1', 'child:777', 'child:0', 'child:1e2', 'child:-20', '']) {
		await assert.rejects(host.read({ before }), { status: 409 });
	}
	host.member.sessionId = 'new';
	await assert.rejects(host.read({ before: latest.nextBefore }), { status: 409 });
});

test('a cold session borrows one read-only observation, pagination does not rescan, and rebinding, cross-project or read errors release the lease and hide internal paths', async () => {
	const host = fixture(...Array.from({ length: 50 }, (_, i) => answer(String(i))));
	const header = host.session.header;
	const reader = { stat: async () => ({ header, revision: 'r1' }) };
	let released = 0;
	const query = { observeSession: async (id, options) => {
		assert.equal(id, 'child');
		assert.equal(options.projectionMode, 'none');
		return { header, inheritedEventCount: 1, events: host.events, [Symbol.dispose]() { released++; } };
	} };
	const page = await host.read({ reader, query });
	assert.equal(page.messages.length, 40);
	assert.equal((await host.read({ reader, query, before: page.nextBefore })).messages.length, 9);
	assert.equal(released, 2);
	const acquire = query.observeSession;
	query.observeSession = async (...args) => ({ ...await acquire(...args), header: { ...header, parentSession: 'other' } });
	await assert.rejects(host.read({ reader, query }), { status: 409 });
	query.observeSession = async (...args) => {
		host.member.sessionId = 'new';
		return acquire(...args);
	};
	await assert.rejects(host.read({ reader, query }), { status: 409 });
	assert.equal(released, 4);
	host.member.sessionId = 'child';
	reader.open = async () => ({ header, read() { throw new Error('private/log.jsonl'); }, close() { released++; } });
	await assert.rejects(host.read({ reader }), error => error.status === 503 && !error.message.includes('private'));
	assert.equal(released, 5);
});

test('non-child sessions, other parents, duplicate bindings, departed and cross-project members are all rejected; a same-named session cannot be read', async () => {
	const host = fixture(answer('Invisible'));
	const { header } = host.session;
	for (const [key, value] of [['id', 'other'], ['parentSession', 'other'], ['origin', 'main']]) {
		const old = header[key];
		header[key] = value;
		await assert.rejects(host.read(), { status: 409 });
		header[key] = old;
	}
	host.state.members.other = { ...host.member, id: 'other' };
	await assert.rejects(host.read(), { status: 409 });
	delete host.state.members.other;
	host.member.projectId = 'other';
	await assert.rejects(host.read(), { status: 404 });
	host.member.projectId = 'p';
	host.member.status = 'retired';
	await assert.rejects(host.read(), { status: 404 });
	assert.deepEqual(host.ranges, []);
});

test('private messages appear once from first activation to native reply; receipts do not cross members, projects or sessions, and automated delivery content is not shown', async () => {
	const host = fixture(user('Role setup and internal steps', relay, 'initial'), answer('First reply'),
		user('Native message', { kind: 'user', rpcId: 'request-2' }, 'native'), answer('Second reply'),
		user('Another task', relay, 'unrelated'));
	const ledger = host.runtime.ledger.events;
	function message(text, n, options = {}) {
		const seq = ledger.length + 1;
		ledger.push({ seq, projectId: 'p', at: 100 + seq, actor: { kind: 'human' }, type: 'member/message',
			correlationId: 'request-' + n, payload: { memberId: 'member', direct: true, body: text,
				sessionId: host.member.sessionId, ...options } });
		return seq;
	}
	function receipt(directSeq, messageId, type = 'wake/delivered') {
		ledger.push({ seq: ledger.length + 1, type, projectId: 'p',
			payload: { memberId: 'member', reason: 'member_message', directSeq, sessionId: 'child', messageId } });
	}
	host.member.sessionId = null;
	const first = message('First private message', 1);
	const { messages } = await host.read();
	assert.equal(messages[0].delivery, 'queued');
	assert.equal(messages[0].seq, -first);
	host.member.sessionId = 'child';
	ledger.push({ type: 'member/session-bound', seq: 2, projectId: 'p', payload: { memberId: 'member', sessionId: 'child' } });
	const bound = await host.read();
	assert.deepEqual(bound.messages.slice(0, 2).map(row => row.text), ['First private message', 'First reply']);
	assert.equal(bound.messages[0].delivery, 'queued');
	receipt(first, 'initial');
	const second = message('Native message', 2);
	message('Other project', 3);
	ledger.at(-1).projectId = 'elsewhere';
	message('Other member', 4, { memberId: 'other' });
	message('Old session', 5, { sessionId: 'old' });
	message('Auto-generated by skill evolution', 6, { direct: false });
	receipt(message('Send failed', 7), null, 'wake/failed');
	message('Queued', 8);
	const beforeReceipt = await host.read();
	receipt(second, 'native');
	const after = await host.read();
	assert.deepEqual(after.messages, beforeReceipt.messages);
	assert.deepEqual(after.messages.map(row => [row.text, row.delivery]), [
		['First private message', 'delivered'], ['First reply', undefined], ['Native message', 'delivered'],
		['Second reply', undefined], ['Send failed', 'failed'], ['Queued', 'queued'],
	]);
	assert.deepEqual(after.messages.slice(0, 4).map(row => row.seq), [0, 1, 2, 3]);
	host.member.sessionId = 'replacement';
	host.session.id = host.session.header.id = 'replacement';
	host.events.length = 0;
	assert.deepEqual((await host.read()).messages, []);
});
