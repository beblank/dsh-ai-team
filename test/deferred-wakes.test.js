import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { deferredWakeStore } from '../lib/runtime/deferred-wake-store.js';
import { createDeferredWakes, DEFERRED_BACKOFF_MS, DEFERRED_SETTLE_MS } from '../lib/runtime/deferred-wakes.js';
import { deferredWakeKind, isCapacityError, isStaleTreeError } from '../lib/runtime/wake-failure.js';
import { isErrorEvent } from '../lib/diaglog.js';

// il2c 11-19 04:47：插件热重载后唤醒玄策，宿主 dsh-subagent deliverToMember 抛的原样错误。
const staleTree = () => Object.assign(new Error('target belongs to another subagent tree'), { code: 'UNAUTHORIZED' });
// dsh-subagent activation.ts reserve()：同时运行的子智能体达到上限时的原样错误。
const capacity = () => Object.assign(new Error('subagent limit reached (active child limit: 8); wait for an existing child to finish or complete this work with the current agents'), { code: 'ACTIVATION_LIMIT_REACHED' });

function harness({ backoffMs = [30, 60, 120], settleDelayMs = 5, redeliver } = {}) {
	const rows = [];
	const timers = [];
	const delivered = [];
	let clock = 1_000;
	const wakes = createDeferredWakes({
		redeliver: async (entry) => { delivered.push(entry); return redeliver?.(entry); },
		diag: { append: (row) => rows.push(row) },
		backoffMs,
		settleDelayMs,
		setTimer: (fn, ms) => { const timer = { fn, ms, cleared: false }; timers.push(timer); return timer; },
		clearTimer: (timer) => { if (timer) timer.cleared = true; },
		now: () => clock,
	});
	const flush = () => new Promise((resolve) => setImmediate(resolve));
	const live = () => timers.filter((timer) => !timer.cleared);
	const fire = async (timer) => { timer.cleared = true; timer.fn(); await flush(); };
	const tick = (ms = 1) => { clock += ms; };
	return { wakes, rows, timers, live, fire, delivered, flush, tick };
}

const plan = (reason, memberId = 'mem_coder') => ({ key: `${reason}:${memberId}`, memberId, taskId: 'tsk_1', reason });
const stale = (sessionId, extra = {}) => ({ kind: 'stale-tree', sessionId, projectId: 'prj_1', memberId: 'mem_coder', ...extra });
const queued = (memberId, extra = {}) => ({ kind: 'capacity', sessionId: null, projectId: 'prj_1', memberId, plan: plan('task_assigned', memberId), ...extra });
const turnEnd = { type: 'turn/end', data: { reason: { kind: 'completed' } } };

test('paused dispatch survives restart, preserves separate cards, and resumes each once', async t => {
	const dir = mkdtempSync(join(tmpdir(), 'ai-team-pause-'));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const store = deferredWakeStore(dir);
	const h = harness();
	h.wakes.attach('prj_1', store);
	const card = n => queued('mem_9', { kind: 'inbox', plan: {
		...plan('task_assigned', 'mem_9'), key: 'assign-' + n, taskId: 'tsk_' + n, queueByTask: true,
	} });
	h.wakes.defer(card(1));
	h.wakes.setPaused('prj_1', true);
	h.wakes.defer(card(2));
	h.wakes.defer(card(1));
	assert.equal(h.live().length, 0);
	h.wakes.defer({ ...card(3), projectId: 'prj_other' });
	await h.fire(h.live()[0]);
	assert.deepEqual(h.delivered.map(e => e.projectId), ['prj_other']);
	h.wakes.dispose();

	const resumed = harness({ redeliver: () => 'discard' });
	resumed.wakes.setPaused('prj_1', true);
	resumed.wakes.attach('prj_1', store);
	assert.equal(resumed.live().length, 0);
	resumed.wakes.setPaused('prj_1', false);
	resumed.wakes.setPaused('prj_1', false);
	for (const timer of resumed.live()) await resumed.fire(timer);
	assert.deepEqual(resumed.delivered.map(e => e.plan.key), ['assign-1', 'assign-2']);
	assert.deepEqual(store.read(), []);
	resumed.wakes.dispose();
});

test('a resume racing a held delivery retries promptly and a paused project consumes no released slot', async () => {
	let finish;
	const h = harness({ redeliver: () => new Promise(resolve => { finish = resolve; }) });
	const root = {};
	h.wakes.defer(queued('first', { root }));
	h.wakes.setPaused('prj_1', true);
	h.wakes.defer(queued('second', { projectId: 'other', root }));
	h.wakes.capacityReleased(root);
	assert.deepEqual(h.live().map(timer => timer.ms), [0]);
	await h.fire(h.live()[0]);
	h.wakes.setPaused('other', true);
	h.wakes.setPaused('other', false);
	finish(false);
	await h.flush();
	assert.deepEqual(h.live().map(timer => timer.ms), [0]);
	h.wakes.dispose();
});

test('message inbox keeps different source events, deduplicates a repeated event and serializes member deliveries', async t => {
	const dir = mkdtempSync(join(tmpdir(), 'ai-team-inbox-'));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const store = deferredWakeStore(dir);
	let finish;
	const h = harness({ redeliver: () => new Promise(resolve => { finish = resolve; }) });
	h.wakes.attach('prj_1', store);
	const enqueue = key => h.wakes.defer(queued('mem_9', { kind: 'inbox', plan: { ...plan('member_message','mem_9'), key } }));
	enqueue('event1');
	enqueue('event2');
	enqueue('event1');
	assert.deepEqual(store.read().map(row=>row.plan.key), ['event1','event2']);
	const [first,second] = h.live();
	await h.fire(first);
	await h.fire(second);
	assert.equal(h.delivered.length, 1);
	assert.deepEqual(h.live().map(timer => timer.ms), [5]);
	finish();
	await h.flush();
	assert.deepEqual(h.live().map(timer => timer.ms), [0]);
	await h.fire(h.live()[0]);
	assert.deepEqual(h.delivered.map(e=>e.plan.key), ['event1','event2']);
	// Crash after writing the ledger receipt but before consuming the snapshot.
	h.wakes.dispose();
	const recovered = harness();
	recovered.wakes.attach('prj_1',store,()=>[{type:'wake/delivered',payload:{planKey:'event2'}}]);
	assert.deepEqual(store.read(), []);
	assert.equal(recovered.live().length, 0);
	finish();
	await h.flush();
});

test('#166 restore receipt linkage for a pre-upgrade lead message only in its original project', async () => {
	const h = harness();
	const rows = ['prj_1','prj_other'].map((project, i) => ({
		memberId: 'mem_9', kind: 'inbox', queuedAt: 900, dueAt: 1100, tries: 0, attempts: 0,
		plan: { memberId:'mem_9', reason:'human_message', key:`human_message:${5+i}:mem_9:${project}` },
	}));
	h.wakes.attach('prj_1', { read: () => rows, write() {} });
	assert.deepEqual([...h.wakes.streamQueue('prj_1')], [[5,'queued']]);
	await h.fire(h.live()[0]);
	assert.equal(h.delivered[0].plan.streamSeq, 5);
	assert.equal(h.delivered[0].plan.key, 'human_message:5:mem_9:prj_1');
	h.wakes.dispose();
});

test('#166 workspace setup releases each queued lead message once across restart', async t => {
	const dir = mkdtempSync(join(tmpdir(), 'ai-team-stream-'));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const store = deferredWakeStore(dir);
	const h = harness();
	h.wakes.setPaused('prj_1', true);
	h.wakes.attach('prj_1', store);
	for (const seq of [5, 6, 5]) h.wakes.defer(queued('mem_9', { kind: 'inbox', plan: {
		...plan('human_message', 'mem_9'), taskId: null, key: 'msg-' + seq, streamSeq: seq,
	} }));
	assert.equal(h.live().length, 0);
	h.wakes.dispose();
	const next = harness();
	next.wakes.setPaused('prj_1', true);
	next.wakes.attach('prj_1', store);
	assert.deepEqual([...next.wakes.streamQueue('prj_1')], [[5,'queued'], [6,'queued']]);
	assert.equal(next.wakes.streamQueue('other').size, 0);
	next.wakes.setPaused('prj_1', false);
	for (const timer of next.live()) await next.fire(timer);
	assert.deepEqual(next.delivered.map(entry => entry.plan.streamSeq), [5,6]);
	assert.equal(next.wakes.streamQueue('prj_1').size, 0);
	next.wakes.dispose();
});

test('a failed transport keeps the inbox wait and retry backoff for its member', async () => {
	let finish;
	const h = harness({ redeliver: () => new Promise(resolve => { finish = resolve; }) });
	for (const key of ['event1', 'event2']) {
		h.wakes.defer(queued('mem_9', { kind: 'inbox', plan: { ...plan('human_message', 'mem_9'), key, streamSeq: Number(key.at(-1)) } }));
	}
	const [first, second] = h.live();
	await h.fire(first);
	await h.fire(second);
	finish(false);
	await h.flush();
	assert.deepEqual([...h.wakes.streamQueue('prj_1')].sort(), [[1,'retrying'], [2,'queued']]);
	assert.deepEqual(h.live().map(timer => timer.ms), [5, 120]);
	assert.deepEqual(h.delivered.map(entry => entry.plan.key), ['event1']);
	h.wakes.dispose();
});

test('one QA retains separate review cards through capacity, stale tree, restart and acknowledgements', async t => {
	const dir = mkdtempSync(join(tmpdir(), 'ai-team-qa-'));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const store = deferredWakeStore(dir);
	const h = harness();
	const project = 'prj_1';
	const member = 'mem_qa';
	const review = (id, revision, kind = 'capacity') => queued(member, {
		kind, plan: { memberId: member, taskId: id, reason: 'review_requested', revision, key: 'review-' + id + '-' + revision },
	});
	h.wakes.attach(project, store);
	h.wakes.defer(review('a', 3));
	h.wakes.defer(review('b', 3, 'stale-tree'));
	h.wakes.defer(review('a', 3));
	h.wakes.defer(queued(member));
	h.wakes.defer(review('b', 5, 'stale-tree'));
	h.wakes.defer(review('b', 3)); // 旧请求的宿主容量拒绝晚于新一版交单。
	const waiting = () => store.read().map(row => row.plan.key);
	assert.deepEqual(waiting(), ['review-a-3', 'review-b-5', 'task_assigned:mem_qa']);
	h.wakes.dispose();

	const resumed = harness({ redeliver: ({ plan }) => {
		resumed.wakes.delivered(project, member, { reason: plan.reason, taskId: plan.taskId, planKey: plan.key });
	} });
	resumed.wakes.attach(project, store);
	resumed.wakes.delivered(project, member, { reason: 'review_requested', taskId: 'b', planKey: 'review-b-3' });
	assert.equal(waiting().length, 3);
	await resumed.fire(resumed.live()[0]);
	assert.deepEqual(waiting(), ['review-b-5', 'task_assigned:mem_qa']);
	for (const timer of resumed.live()) await resumed.fire(timer);
	assert.deepEqual(resumed.delivered.map(d => d.plan.key), ['review-a-3', 'review-b-5', 'task_assigned:mem_qa']);
	assert.deepEqual(waiting(), []);
	resumed.wakes.dispose();
});

test('deferred thread notices keep each card and the review handoff across restart', async t => {
	const dir = mkdtempSync(join(tmpdir(), 'ai-team-threads-'));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const store = deferredWakeStore(dir);
	const project = 'prj_1';
	const member = 'mem_9';
	const h = harness();
	h.wakes.attach(project, store);
	const push = (reason, taskId, key) => h.wakes.defer(queued(member, { plan: { memberId: member, reason, taskId, key } }));
	push('review_requested', 'task-review', 'review');
	push('thread_reply', 'task-a', 'a1');
	h.tick(8);
	push('thread_reply', 'task-b', 'b1');
	push('thread_reply', 'task-a', 'a2');
	const schedule = () => store.read().map(({ plan, dueAt }) => [plan.key, dueAt]);
	assert.deepEqual(schedule(), [['review', 1030], ['a2', 1030], ['b1', 1038]]);
	h.wakes.dispose();

	const restored = harness({ redeliver: ({ plan }) => {
		restored.wakes.delivered(project, member, { reason: plan.reason, taskId: plan.taskId, planKey: plan.key });
	} });
	restored.wakes.attach(project, store);
	restored.wakes.delivered(project, member, { reason: 'thread_reply', taskId: 'task-a', planKey: 'a1' });
	assert.equal(schedule().length, 3);
	await restored.fire(restored.live()[1]);
	assert.deepEqual(schedule(), [['review', 1030], ['b1', 1038]]);
	for (const timer of restored.live()) await restored.fire(timer);
	assert.deepEqual(restored.delivered.map(entry => entry.plan.key), ['a2', 'review', 'b1']);
	assert.deepEqual(store.read(), []);
	restored.wakes.dispose();
});

test('restart retains the latest deferred plan, retry deadline and in-flight entry until acknowledgement', async t => {
	const dir = mkdtempSync(join(tmpdir(), 'ai-team-wake-'));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const store = deferredWakeStore(dir);
	const project = 'prj_1';
	const a = harness();
	a.wakes.attach(project, store);
	a.wakes.defer(queued('mem_9'));
	const latest = queued('mem_9', { plan: plan('startup_resume', 'mem_9') });
	a.wakes.defer(latest);
	assert.equal(store.read().length, 1);
	a.wakes.dispose();
	let release;
	const b = harness({ redeliver: () => new Promise(resolve => { release = resolve; }) });
	b.tick(20);
	b.wakes.attach(project, deferredWakeStore(dir));
	assert.equal(b.live()[0].ms, 10);
	await b.fire(b.live()[0]);
	assert.equal(store.read()[0].plan.key, latest.plan.key);
	b.wakes.dispose();
	const c = harness();
	c.tick(200);
	c.wakes.attach(project, deferredWakeStore(dir));
	assert.equal(c.live()[0].ms, 0);
	await c.fire(c.live()[0]);
	assert.deepEqual(c.delivered[0].plan, latest.plan);
	release(false);
	await b.flush();
	assert.deepEqual(store.read(), []);
	c.wakes.dispose();
});

test('failed recovery keeps work on disk and repeated attach cannot arm a second timer', async t => {
	const dir = mkdtempSync(join(tmpdir(), 'ai-team-retry-'));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const store = deferredWakeStore(dir);
	const h = harness({ redeliver: () => false });
	h.wakes.attach('prj_1', store);
	h.wakes.defer(queued('mem_9'));
	await h.fire(h.live()[0]);
	h.wakes.attach('prj_1', store);
	assert.equal(h.live().length, 1);
	assert.equal(store.read()[0].dueAt, 1120);
	h.wakes.delivered('prj_1','mem_9',{ planKey: 'unrelated' });
	assert.equal(store.read().length, 1);
	h.wakes.delivered('prj_1','mem_9',{ planKey: plan('task_assigned','mem_9').key });
	assert.deepEqual(store.read(), []);
	assert.equal(h.live().length, 0);
	const file = join(dir,'deferred-wakes.json');
	writeFileSync(file, '{"version":99}');
	const after = harness();
	after.wakes.attach('prj_1', store);
	assert.equal(after.rows[0].ev,'wake.queue.restore.fail');
	assert.equal(after.live().length, 0);
	assert.equal(readFileSync(file,'utf8'), '{"version":99}');
});

test('error kinds: stale tree (il2c 11-19) and host capacity (ACTIVATION_LIMIT_REACHED), raw or wrapped by member activation', () => {
	assert.equal(isStaleTreeError(staleTree()), true);
	assert.equal(isStaleTreeError({ code: 'unauthorized', message: 'Target belongs to another subagent tree' }), true);
	// 同为 UNAUTHORIZED 的「另一个父会话」是血缘错配（index.js 有专门处理），不是热重载暂态。
	assert.equal(isStaleTreeError({ code: 'UNAUTHORIZED', message: 'target belongs to another parent session' }), false);
	assert.equal(isStaleTreeError({ code: 'subagent/unauthorized', message: 'subagent membership in the active tree could not be verified' }), false);
	assert.equal(isCapacityError(capacity()), true);
	// MemberRuntime.activate 把宿主错误包成 E_ACTIVATION，但保留原文。
	assert.equal(isCapacityError({ code: 'E_ACTIVATION', message: `member activation failed: ${capacity().message}` }), true);
	assert.equal(isCapacityError({ code: 'NOT_RESUMABLE', message: 'already owned by an active write handle' }), false);
	assert.deepEqual([staleTree(), capacity(), new Error('boom'), null].map(deferredWakeKind), ['stale-tree', 'capacity', null, null]);
});

test('stale-tree: redelivered settle-ms after that member turn ends, once, with the latest plan', async () => {
	const { wakes, rows, live, fire, delivered, flush } = harness();
	assert.equal(wakes.defer({ ...stale('sess-coder'), plan: plan('startup_resume') }), true);
	assert.equal(wakes.defer({ ...stale('sess-coder'), plan: plan('pmo_dispatch') }), true, '没投出去又来新调度计划：换成最新的');
	assert.deepEqual(wakes.pending(), [{ kind: 'stale-tree', projectId: 'prj_1', memberId: 'mem_coder' }]);
	assert.equal(live().length, 1, '同一成员只挂一个定时器');
	wakes.observe({ id: 'other' }, turnEnd);
	wakes.observe({ id: 'sess-coder' }, { type: 'step/end' });
	assert.equal(live()[0].ms, 30, '别的会话、非 turn/end 不改 stale-tree 的定时器');
	wakes.observe({ id: 'sess-coder' }, turnEnd);
	assert.equal(live()[0].ms, 5, 'turn/end 后改为等宿主收尾（settlement）再投');
	await flush();
	assert.equal(delivered.length, 0, 'turn/end 当下不投');
	await fire(live()[0]);
	assert.deepEqual(delivered.map((entry) => [entry.kind, entry.sessionId, entry.plan.reason]), [['stale-tree', 'sess-coder', 'pmo_dispatch']]);
	wakes.delivered('prj_1', 'mem_coder', { messageId: 'm1' });
	assert.deepEqual(rows.map((row) => [row.ev, row.trigger ?? null]), [
		['wake.tree-stale', null], ['wake.tree-stale.redeliver', 'turn-end'], ['wake.tree-stale.recovered', null],
	]);
	assert.ok(rows.every((row) => !row.ev.endsWith('.fail')), '暂态不刷 errors 级失败行');
});

test('stale-tree: refusals while the old turn is open never exhaust the budget; only refusals after turn/end do', async () => {
	const { wakes, rows, timers, live, fire } = harness({ backoffMs: [30, 60, 120] });
	wakes.defer({ ...stale('s'), plan: plan('member_message') });
	for (let i = 0; i < 6; i += 1) {
		await fire(live()[0]);
		assert.equal(wakes.defer({ ...stale('s'), plan: plan('member_message'), retry: true }), true, `旧回合里第 ${i + 1} 次补投被拒：继续等`);
	}
	assert.deepEqual(timers.map((timer) => timer.ms), [30, 60, 120, 120, 120, 120, 120], '间隔逐档退避，封顶最后一档');
	wakes.observe({ id: 's' }, turnEnd);
	for (let i = 0; i < 2; i += 1) {
		await fire(live()[0]);
		assert.equal(wakes.defer({ ...stale('s'), plan: plan('member_message'), retry: true }), true);
	}
	await fire(live()[0]);
	assert.equal(wakes.defer({ ...stale('s'), plan: plan('member_message'), retry: true }), false, '旧回合已结束仍连续被拒、用尽：交还调用方按普通失败处理');
	assert.deepEqual(rows.filter((row) => row.ev.endsWith('.fail')).map((row) => [row.ev, row.attempts, row.tries]), [['wake.tree-stale.giveup.fail', 3, 9]]);
});

test('capacity: a released slot wakes the oldest waiter in that exact tree, FIFO, with timer fallback', async () => {
	const { wakes, rows, live, fire, delivered, tick } = harness({ backoffMs: [30, 60] });
	const rootA = { id: 'pmo-a' };
	const rootB = { id: 'pmo-b' };
	for (const memberId of ['mem_9', 'mem_10', 'mem_11']) { wakes.defer(queued(memberId, { root: rootA })); tick(); }
	assert.deepEqual(wakes.pending().map((entry) => entry.memberId), ['mem_9', 'mem_10', 'mem_11']);
	assert.equal(rows.at(-1).queued, 3, '入队行带当前排队人数');
	wakes.defer(queued('mem_other', { projectId: 'prj_2', root: rootB }));
	assert.equal(rows.at(-1).queued, 1);
	wakes.observe({ id: 'sess-of-mem_2' }, turnEnd);
	wakes.capacityReleased({ id: rootA.id });
	assert.equal(live().filter((timer) => timer.ms === 0).length, 0);
	wakes.capacityReleased(rootB);
	await fire(live().find((timer) => timer.ms === 0));
	assert.deepEqual(delivered.map((entry) => entry.memberId), ['mem_other']);
	wakes.capacityReleased(rootA);
	const armed = live().filter((timer) => timer.ms === 0);
	assert.equal(armed.length, 1);
	await fire(armed[0]);
	assert.deepEqual(delivered.map((entry) => [entry.kind, entry.memberId]), [['capacity', 'mem_other'], ['capacity', 'mem_9']]);
	// 名额被别人抢走：mem_9 补投又被拒 → 重新入队但保持原位（不掉到队尾）。
	wakes.defer(queued('mem_9', { retry: true, root: rootA }));
	assert.deepEqual(wakes.pending().map((entry) => entry.memberId), ['mem_9', 'mem_10', 'mem_11']);
	// 同一棵树释放两个槽位 → 依次叫最早的两位。
	wakes.capacityReleased(rootA);
	wakes.capacityReleased(rootA);
	const settle = live().filter((timer) => timer.ms === 0);
	assert.equal(settle.length, 2);
	for (const timer of settle) await fire(timer);
	assert.deepEqual(delivered.slice(2).map((entry) => entry.memberId), ['mem_9', 'mem_10']);
	// 排多久都等：反复被拒也不放弃，间隔封顶最后一档。
	for (let i = 0; i < 10; i += 1) assert.equal(wakes.defer(queued('mem_10', { retry: true, root: rootA })), true);
	assert.equal(rows.filter((row) => row.ev.endsWith('.fail')).length, 0);
	wakes.delivered('prj_1', 'mem_9', { reason: 'task_assigned' });
	assert.equal(rows.at(-1).ev, 'wake.capacity.recovered');
	assert.equal(isErrorEvent('wake.capacity.recovered'), true, '排到了在发布默认级别可见');
	assert.equal(isErrorEvent('wake.capacity'), false);
});

test('capacity: one free slot starts number seven at once; another release does not wait for its receipt', async () => {
	const root = {}, other = {};
	const seven = Promise.withResolvers();
	const h = harness({ redeliver: async ({ projectId, memberId, plan }) => {
		if (memberId === '7') await seven.promise;
		h.wakes.delivered(projectId, memberId, { planKey: plan.key });
		return 'discard'; // index.js returns the same terminal result for both a receipt and an invalid plan.
	} });
	const ready = () => h.live().filter(timer => timer.ms === 0);
	for (const id of ['7', '8', '9']) h.wakes.defer(queued(id, { root }));
	assert.equal(h.wakes.hasCapacityWaiter(other), false);
	assert.equal(h.wakes.hasCapacityWaiter(root, 4), false);
	assert.equal(h.wakes.hasCapacityWaiter(root, 3), true);
	h.wakes.capacityReleased(root);
	assert.equal(ready().length, 1);
	await h.fire(ready()[0]);
	assert.deepEqual(h.delivered.map(e => e.memberId), ['7']);
	assert.equal(h.wakes.hasCapacityWaiter(root, 3), true, 'the pending receipt still owns a slot');
	h.wakes.fillAvailable(root, 1);
	assert.equal(ready().length, 0, 'a sample cannot credit the same slot twice');
	h.wakes.capacityReleased(root);
	await h.fire(ready()[0]);
	assert.deepEqual(h.delivered.map(e => e.memberId), ['7', '8']);
	seven.resolve();
	await h.flush();
	assert.equal(ready().length, 0, 'successful receipts never chain another activation');
	h.wakes.setPaused('prj_1', true);
	assert.equal(h.wakes.hasCapacityWaiter(root), false);
	h.wakes.dispose();
});

test('capacity: an obsolete head transfers its slot once, a new capacity rejection does not', async () => {
	const root = {};
	const h = harness({ redeliver: ({ memberId }) => {
		if (memberId === '8') h.wakes.defer(queued(memberId, { root, retry: true }));
		return 'discard';
	} });
	const ready = () => h.live().filter(timer => timer.ms === 0);
	for (const id of ['7', '8', '9']) h.wakes.defer(queued(id, { root }));
	h.wakes.capacityReleased(root);
	await h.fire(ready()[0]);
	assert.equal(ready().length, 1, 'obsolete number seven did not consume the slot');
	await h.fire(ready()[0]);
	assert.equal(ready().length, 0, 'number eight was actually blocked by the host');
	assert.deepEqual(h.wakes.pending().map(e => e.memberId), ['8', '9'], 'equal timestamps retain FIFO through retry');
	await h.fire(h.live().find(timer => timer.ms === 30));
	assert.deepEqual(h.delivered.map(e => e.memberId), ['7', '8'], 'tail timer cannot overtake the older retry');
	h.wakes.capacityReleased(root);
	await h.fire(ready()[0]);
	assert.deepEqual(h.delivered.map(e => e.memberId), ['7', '8', '8']);
	h.wakes.dispose();
});

test('capacity: skip busy or already reserved recipients and use a live sample only for unpromised slots', async () => {
	const root = {};
	const held = Promise.withResolvers();
	const h = harness({ redeliver: ({ memberId }) => memberId === 'busy' ? held.promise : undefined });
	h.wakes.defer(queued('busy', { kind: 'inbox', plan: plan('member_message', 'busy') }));
	await h.fire(h.live()[0]);
	h.wakes.defer(queued('busy', { root }));
	for (const taskId of ['a', 'b']) h.wakes.defer(queued('qa', { root, plan: {
		...plan('review_requested', 'qa'), taskId, key: 'review-' + taskId,
	} }));
	for (const id of ['7', '8']) h.wakes.defer(queued(id, { root }));
	h.wakes.capacityReleased(root);
	h.wakes.fillAvailable(root, 2);
	h.wakes.fillAvailable(root, 2);
	const ready = h.live().filter(timer => timer.ms === 0);
	assert.equal(ready.length, 2);
	for (const timer of ready) await h.fire(timer);
	assert.deepEqual(h.delivered.map(e => e.plan.key), ['member_message:busy', 'review-a', 'task_assigned:7']);
	held.resolve();
	await h.flush();
	h.wakes.dispose();
});

test('capacity: restore keeps the same-millisecond retry order and exact deadline, bound only to the new live tree', async () => {
	let snapshot = [];
	const store = { read: () => snapshot, write: entries => { snapshot = structuredClone(entries); } };
	const old = {}, current = {};
	const a = harness();
	a.wakes.attach('prj_1', store);
	for (const id of ['7', '8']) a.wakes.defer(queued(id, { root: old }));
	a.wakes.capacityReleased(old);
	await a.fire(a.live().find(timer => timer.ms === 0));
	a.wakes.defer(queued('7', { root: old, retry: true }));
	assert.deepEqual(snapshot.map(entry => [entry.memberId, entry.queuedAt, entry.dueAt]), [['7', 1000, 1060], ['8', 1000, 1030]]);
	a.wakes.dispose();
	const b = harness();
	b.tick(10);
	b.wakes.attach('prj_1', store);
	b.wakes.bindRoot('prj_2', old);
	b.wakes.bindRoot('prj_1', current);
	b.wakes.capacityReleased(old);
	assert.deepEqual(b.live().map(timer => timer.ms), [50, 20]);
	assert.equal(b.wakes.hasCapacityWaiter(current), true);
	assert.equal(b.wakes.hasCapacityWaiter(old), false);
	b.wakes.capacityReleased(current);
	await b.fire(b.live().find(timer => timer.ms === 0));
	assert.deepEqual(b.delivered.map(e => e.memberId), ['7']);
	assert.equal(b.rows.find(row => row.trigger === 'slot-release').waitedMs, 10);
	b.wakes.dispose();
});

test('capacity: replacement roots revoke old reservations and stale callbacks cannot double-start a waiter', async () => {
	const h = harness();
	const old = { id: 'pmo' }, current = { id: 'pmo' };
	h.wakes.bindRoot('prj_1', old);
	h.wakes.defer(queued('7'));
	h.wakes.capacityReleased(old);
	const stale = h.live()[0];
	assert.equal(stale.ms, 0);
	h.wakes.bindRoot('prj_1', current);
	h.wakes.capacityReleased(old);
	assert.deepEqual(h.live().map(timer => timer.ms), [30]);
	h.wakes.fillAvailable(current, 1);
	await h.fire(stale);
	assert.equal(h.delivered.length, 0);
	await h.fire(h.live()[0]);
	assert.deepEqual(h.delivered.map(entry => entry.memberId), ['7']);
	h.wakes.dispose();
});

test('delivered is a no-op for members never deferred; dispose clears every timer and stops redelivery; redeliver errors are logged', async () => {
	const { wakes, rows, live, delivered, flush } = harness();
	wakes.delivered('prj_1', 'never-deferred');
	assert.equal(rows.length, 0, '普通投递成功不写行');
	wakes.defer({ ...stale('t'), plan: plan('c') });
	wakes.defer(queued('mem_9'));
	assert.equal(wakes.defer({ kind: 'nope', projectId: 'prj_1', memberId: 'x', plan: plan('z') }), false, '未知类不暂存');
	wakes.dispose();
	assert.equal(live().length, 0);
	wakes.observe({ id: 't' }, turnEnd);
	await flush();
	assert.equal(delivered.length, 0);
	assert.equal(wakes.defer(queued('mem_10')), false, '卸载后不再暂存');

	const errRows = [];
	const timers = [];
	const failing = createDeferredWakes({
		redeliver: async () => { throw new Error('ledger closed'); },
		diag: { append: (row) => errRows.push(row) },
		setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.at(-1); },
		clearTimer: () => {},
	});
	failing.defer(queued('mem_9'));
	timers[0].fn();
	await flush();
	assert.deepEqual(errRows.map((row) => row.ev), ['wake.capacity', 'wake.capacity.redeliver', 'wake.capacity.redeliver.fail']);
});

test('defaults: bounded backoff and a short settle delay', () => {
	assert.deepEqual([...DEFERRED_BACKOFF_MS], [30_000, 60_000, 120_000, 300_000, 600_000]);
	assert.equal(DEFERRED_SETTLE_MS, 5_000);
});

test('index.js defers both kinds instead of recording a failure, redelivers through the same wake path, and never fails a member for host capacity', () => {
	const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
	const catchAt = index.indexOf('const deferKind = deferredWakeKind(error);');
	assert.ok(catchAt > 0);
	const failureAt = index.indexOf('const causeChain = describeCauseChain(error);', catchAt);
	assert.ok(failureAt > catchAt, '判定在失败记录之前');
	const catchBlock = index.slice(catchAt, failureAt);
	assert.match(catchBlock, /deferredWakes\.defer\(\{ kind: deferKind, sessionId: deferMember\?\.sessionId \?\? null, root: parentInfo\.agent, projectId: projectRuntime\.id, memberId: plan\.memberId, plan, retry \}\)/);
	assert.match(catchBlock, /if \(deferKind === 'capacity' && !retry\)\s*\{\s*deferredWakes\.fillAvailable\(/, '初次入队核对是否错过释放事件');
	assert.match(catchBlock, /return;\s*\}\s*$/, '暂存后退出本次投递，跳过失败记录');
	assert.match(index, /await deliverWakePlans\(runtime, \[plan\], \{ retry: true, capacityRetry: kind === 'capacity' \}\);/, '只有已排队的容量补投可使用预留名额');
	assert.match(index, /deferredWakes\.bindRoot\(projectId, value\.agent\)/, '恢复后按本项目的真实父代理绑定容量队列');
	assert.match(index, /deferredWakes\.hasCapacityWaiter\(root, remainingSlots\)/, '新投递不能插队');
	assert.match(index, /if \(paused\(runtime\)\) return false;/, '暂停期间保留待补投的计划');
	assert.match(index, /deferredWakes\.delivered\(projectRuntime\.id, plan\.memberId, /);
	assert.match(index, /try \{ deferredWakes\.observe\(session, event\); \}/);
	assert.match(index, /ctx\.on\('subagent\/end'/);
	assert.match(index, /deferredWakes\.capacityReleased\(subagents\?\.rootOf\?\.\(parent\)\);/);
	assert.match(index, /try \{ deferredWakes\.dispose\(\); \}/);
	assert.match(index, /if \(isCapacityError\(error\)\) \{\s*treeCapacity\.record\(capacityRoot, error\);\s*diag\.append\(\{ ev: 'member\.activate\.capacity'[^\n]*\n\s*\} else if \(currentStatus !== 'retired'\) \{/, '容量满只记录当前代理树，不 failMember');
	assert.equal((index.match(/const deliverWakePlans = /g) ?? []).length, 1);
	assert.equal((index.match(/subagents\.prompt\(/g) ?? []).length, 0, 'prompt 兜底实测无效（r43 第二轮），不得引入');
});
