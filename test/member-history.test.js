import test from 'node:test';
import assert from 'node:assert/strict';
import { readMemberHistory } from '../lib/host/member-history.js';
import { createSessionReader } from '../lib/host/session-reader.js';

const user = (content, source = { kind: 'user' }, id) => ({ type: 'user/message', data: { source, content, id } });
const answer = content => ({ type: 'assistant/message', data: { message: { content }, stream: ['隐藏流'] } });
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
		isMember: () => true, persistence: () => assert.fail('在线成员不能访问冷日志') });
	const read = (args = {}) => readMemberHistory({ runtime, memberId: 'member', reader, ...args });
	return { member, state, runtime, session, events, ranges, read };
}

test('成员历史只呈现本会话公开输入和回复，不包含继承前缀、自动注入、工具、思考、建议或原始附件', async () => {
	const host = fixture(user('继承的内容'), answer('继承的回复'),
		user('运行上下文', { kind: 'runtime-context' }), user('委派', relay),
		user('内部续跑', { kind: 'goal' }), user('内部通知', { kind: 'subagent-settled' }),
		{ type: 'system/message', data: { content: '指令' } },
		{ type: 'developer/message', data: { content: '指令' } },
		{ type: 'tool/result', data: { content: '敏感工具结果' } },
		{ type: 'assistant/attempt', data: { message: { content: '失败' } } },
		{ type: 'session/next-input', data: { text: '建议内容' } },
		{ ...user('压缩摘要'), surfaceOp: { replace: [2, 5] } },
		user([{ type: 'text', text: '我的提问' }, { type: 'image', url: 'private.jpg' }]),
		answer([{ type: 'text', text: '中间分析' }, { type: 'tool-call', arguments: '隐藏参数' }]),
		{ type: 'assistant/message', data: { interrupted: true, message: { content: '中断前缀' } } },
		answer([{ type: 'reasoning', text: '隐藏推理' }, { type: 'text', text: '公开回复' }]));
	host.session.inheritedEventCount = 2;
	const result = await host.read();
	assert.deepEqual(host.ranges, [[2, 16]]);
	assert.deepEqual(result.messages, [
		{ seq: 12, at: 112, role: 'user', text: '我的提问\n[image]' },
		{ seq: 15, at: 115, role: 'assistant', text: '公开回复' },
	]);
});

test('带继承前缀的会话缺少分界时，在线、冷读和旧版后端都应在读取消息前拒绝', async () => {
	const host = fixture(user('父会话输入'), answer('成员回复'));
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
	assert.deepEqual((await host.read()).messages.map(row => row.text), ['成员回复']);
});

test('旧消息向前分页，追加新回复不移位，长工具区间可继续翻页，旧会话或非法游标拒绝访问', async () => {
	const host = fixture(...Array.from({ length: 80 }, (_, i) => answer(String(i))),
		...Array(512).fill({ type: 'tool/result' }), user('最近问题'));
	const latest = await host.read();
	assert.deepEqual(latest.messages.map(row => row.text), ['最近问题']);
	assert.deepEqual(host.ranges, [[81, 593]]);
	host.events.push({ ...answer('新回复'), seq: 593, time: 700 });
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

test('冷会话借用单条只读观察，翻页不重复扫描，换绑、跨项目或读取出错都释放租约并隐藏内部路径', async () => {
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

test('非子会话、其他父会话、重复绑定、已离队和跨项目成员全部拒绝，不能读取同名会话', async () => {
	const host = fixture(answer('不可见'));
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

test('私信从首次激活到原生回复只出现一次，回执不跨成员、项目或会话，不展示自动化投递内容', async () => {
	const host = fixture(user('角色设定和内部步骤', relay, 'initial'), answer('第一条回复'),
		user('原生消息', { kind: 'user', rpcId: 'request-2' }, 'native'), answer('第二条回复'),
		user('别的任务', relay, 'unrelated'));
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
	const first = message('第一次私信', 1);
	const { messages } = await host.read();
	assert.equal(messages[0].delivery, 'queued');
	assert.equal(messages[0].seq, -first);
	host.member.sessionId = 'child';
	ledger.push({ type: 'member/session-bound', seq: 2, projectId: 'p', payload: { memberId: 'member', sessionId: 'child' } });
	const bound = await host.read();
	assert.deepEqual(bound.messages.slice(0, 2).map(row => row.text), ['第一次私信', '第一条回复']);
	assert.equal(bound.messages[0].delivery, 'queued');
	receipt(first, 'initial');
	const second = message('原生消息', 2);
	message('其他项目', 3);
	ledger.at(-1).projectId = 'elsewhere';
	message('其他成员', 4, { memberId: 'other' });
	message('旧会话', 5, { sessionId: 'old' });
	message('技能进化自动生成', 6, { direct: false });
	receipt(message('发送未成功', 7), null, 'wake/failed');
	message('排队中', 8);
	const beforeReceipt = await host.read();
	receipt(second, 'native');
	const after = await host.read();
	assert.deepEqual(after.messages, beforeReceipt.messages);
	assert.deepEqual(after.messages.map(row => [row.text, row.delivery]), [
		['第一次私信', 'delivered'], ['第一条回复', undefined], ['原生消息', 'delivered'],
		['第二条回复', undefined], ['发送未成功', 'failed'], ['排队中', 'queued'],
	]);
	assert.deepEqual(after.messages.slice(0, 4).map(row => row.seq), [0, 1, 2, 3]);
	host.member.sessionId = 'replacement';
	host.session.id = host.session.header.id = 'replacement';
	host.events.length = 0;
	assert.deepEqual((await host.read()).messages, []);
});
