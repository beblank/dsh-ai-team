import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { deferredWakeStore } from '../lib/runtime/deferred-wake-store.js';
import { createDeferredWakes, DEFERRED_BACKOFF_MS, DEFERRED_SETTLE_MS } from '../lib/runtime/deferred-wakes.js';
import { deferredWakeKind, isCapacityError, isStaleTreeError } from '../lib/runtime/wake-failure.js';
import { isErrorEvent } from '../lib/diaglog.js';

// il2c 11-19 04:47: after a plugin hot reload, waking Xuance surfaced the raw error thrown by the host dsh-subagent deliverToMember.
const staleTree = () => Object.assign(new Error('target belongs to another subagent tree'), { code: 'UNAUTHORIZED' });
// dsh-subagent activation.ts reserve(): the raw error when the number of concurrently running subagents reaches the limit.
const capacity = () => Object.assign(new Error('subagent limit reached (active child limit: 8); wait for an existing child to finish or complete this work with the current agents'), { code: 'ACTIVATION_LIMIT_REACHED' });

function harness({ backoffMs = [30, 60, 120], settleDelayMs = 5, redeliver, onChange, onCapacityDelivered, isCurrent } = {}) {
	const rows = [];
	const timers = [];
	const delivered = [];
	let clock = 1_000;
	const wakes = createDeferredWakes({
		redeliver: async (entry) => { delivered.push(entry); return redeliver?.(entry); },
		onChange, onCapacityDelivered, isCurrent,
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

test('member queue: per-project FIFO view omits private fields, obsolete cards and acknowledged in-flight entries', async () => {
	const pending = Promise.withResolvers();
	const obsolete = new Set();
	const h = harness({
		redeliver: () => pending.promise,
		isCurrent: (projectId, entry) => !obsolete.has(projectId + '/' + entry.taskId),
	});
	const review = (taskId, projectId = 'prj_1') => queued('qa', { projectId, plan: {
		...plan('review_requested', 'qa'), key: 'private-key-' + taskId, taskId, prompt: 'private text', revision: 7,
	} });
	const first = review('one');
	h.wakes.defer(first);
	h.wakes.defer(review('other', 'prj_2'));
	h.wakes.defer(queued('lead', { kind: 'inbox', plan: {
		...plan('human_message', 'lead'), taskId: null, streamSeq: 999, attachments: [{ name: 'private' }],
	} }));
	h.wakes.defer(review('two'));
	h.wakes.defer(queued('dev', { kind: 'stale-tree', sessionId: 'private-session' }));
	const read = () => h.wakes.memberQueue('prj_1');
	const expected = [
		{ memberId: 'qa', reason: 'capacity', taskId: 'one' },
		{ memberId: 'lead', reason: 'inbox', taskId: null },
		{ memberId: 'dev', reason: 'stale-tree', taskId: 'tsk_1' },
	];
	assert.deepEqual(read(), expected);
	assert.deepEqual(h.wakes.memberQueue('prj_2'), [{ memberId: 'qa', reason: 'capacity', taskId: 'other' }]);
	read()[0].taskId = 'tampered';
	await h.fire(h.live()[0]);
	assert.deepEqual(read(), expected, 'unacknowledged delivery stays visible');
	h.wakes.delivered('prj_1', 'qa', { reason: first.plan.reason, taskId: 'one', planKey: first.plan.key });
	assert.deepEqual(read(), [expected[1], { ...expected[0], taskId: 'two' }, expected[2]]);
	obsolete.add('prj_1/two');
	assert.deepEqual(read(), expected.slice(1));
	assert.equal(h.wakes.pending().length, 4, 'read-only filtering must not discard pending transports');
	pending.resolve('discard');
	await h.flush();
	assert.deepEqual(read(), expected.slice(1));
	h.wakes.dispose();
	assert.deepEqual(read(), []);
});

test('member queue: changes publish once per project, never for a timer, duplicate or acknowledged completion', async () => {
	const changes = [], root = {};
	const pending = Promise.withResolvers();
	const h = harness({ onChange: id => changes.push(id), redeliver: entry => entry.projectId === 'prj_1' ? pending.promise : 'discard' });
	const item = queued('dev', { root });
	h.wakes.defer(item);
	h.wakes.defer(item);
	h.wakes.defer(queued('dev', { projectId: 'prj_2' }));
	assert.deepEqual(changes, ['prj_1', 'prj_2']);
	h.wakes.defer({ ...item, plan: { ...item.plan, taskId: 'next' } });
	h.wakes.fillAvailable(root, 0);
	h.wakes.fillAvailable(root, 1);
	h.wakes.fillAvailable(root, 1);
	await h.fire(h.live().find(timer => timer.ms === 0));
	assert.deepEqual(changes.slice(2), ['prj_1'], 'replacement changes the card, the reservation does not');
	h.wakes.delivered('prj_1', 'dev', { planKey: item.plan.key });
	assert.deepEqual(h.wakes.memberQueue('prj_1'), []);
	assert.equal(h.wakes.hasCapacityWaiter(root), false, 'receipt consumes the reservation before the callback returns');
	pending.resolve(false);
	await h.flush();
	assert.deepEqual(h.live().map(timer => timer.ms), [30], 'late transport failure cannot re-arm the acknowledged item');
	assert.deepEqual(changes.slice(3), ['prj_1']);
	h.wakes.defer({ ...item, projectId: 'prj_2', kind: 'stale-tree' });
	assert.equal(h.wakes.memberQueue('prj_2')[0].reason, 'stale-tree');
	await h.fire(h.live()[0]);
	assert.deepEqual(h.wakes.memberQueue('prj_2'), []);
	assert.deepEqual(changes.slice(4), ['prj_2', 'prj_2'], 'reason change and stale plan removal');
	h.wakes.dispose();
});

test('member queue: restoration publishes only outstanding work and a failed observer cannot stop delivery', async () => {
	const notifications = [];
	const h = harness({
		onChange(id) { notifications.push(id); throw new Error('subscriber closed'); },
		isCurrent(id, plan) { if (plan.memberId === 'broken') throw new Error('missing source'); return true; },
	});
	const row = id => ({ ...queued(id), queuedAt: 900, dueAt: 1100, attempts: 0, tries: 0 });
	const store = { read: () => [row('a'), row('b')], write() {} };
	h.wakes.attach('prj_1', store, () => [{ type: 'wake/delivered', payload: { planKey: row('a').plan.key } }]);
	assert.deepEqual(h.wakes.memberQueue('prj_1'), [{ memberId: 'b', reason: 'capacity', taskId: 'tsk_1' }]);
	assert.deepEqual(notifications, ['prj_1']);
	assert.equal(h.rows[0].ev, 'wake.queue.change.fail');
	await h.fire(h.live()[0]);
	assert.equal(h.delivered.length, 1);
	assert.deepEqual(notifications, ['prj_1', 'prj_1']);
	h.wakes.defer(queued('broken'));
	h.wakes.defer(queued('valid'));
	assert.deepEqual(h.wakes.memberQueue('prj_1').map(entry => entry.memberId), ['valid']);
	assert.equal(h.rows.at(-1).ev, 'wake.queue.current.fail');
	h.wakes.dispose();
});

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

test('a paused project still delivers direct conversations from users and members; memory or workspace gates keep all messages',async()=>{
	const h = harness();
	h.wakes.setPaused('prj_1', true);
	const root = {};
	h.wakes.defer(queued('mem_coder',{root,plan:{...plan('member_message'),directSeq:7}}));
	h.wakes.defer(queued('mem_other',{kind:'inbox',plan:plan('member_message','mem_other')}));
	h.wakes.capacityReleased(root);
	assert.equal(h.live().length,0);
	h.wakes.setPaused('prj_1', true, true);
	assert.equal(h.live().length,1);
	await h.fire(h.live()[0]);
	assert.deepEqual(h.delivered.map(e=>e.plan.directSeq),[7]);
	assert.equal(h.live().length,0);
	h.wakes.setPaused('prj_1', false);
	await h.fire(h.live()[0]);
	assert.deepEqual(h.delivered.map(e=>e.memberId),['mem_coder','mem_other']);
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

test('a skipped shared activation requeues its waiting message once, then backs off on repeated collisions', async () => {
	const message = queued('dev', { kind:'inbox', plan:plan('member_message','dev') });
	const h = harness({ redeliver: entry => {
		h.wakes.defer(message);
		assert.deepEqual(h.wakes.pending(), [], 'ordinary duplicates do not requeue an in-flight message');
		if (h.delivered.length <= 2) {
			h.wakes.defer({ ...entry, retry:true });
			h.wakes.defer({ ...entry, retry:true });
		} else {
			h.wakes.delivered(entry.projectId, entry.memberId, { reason:entry.plan.reason, planKey:entry.plan.key });
			h.wakes.defer({ ...entry, retry:true }); // A late skip must not resurrect an acknowledged message.
		}
		return 'discard';
	} });
	h.wakes.defer(message);
	for (const ms of [0, 0, 30]) {
		assert.deepEqual(h.live().map(timer => timer.ms), [ms]);
		await h.fire(h.live()[0]);
	}
	assert.deepEqual(h.live(), []);
	assert.deepEqual(h.wakes.memberQueue('prj_1'), []);
	assert.equal(h.rows.some(row => row.ev === 'wake.inbox.redeliver.fail'), false);
	assert.equal(h.rows.filter(row => row.ev === 'wake.inbox.recovered').length, 1);
	h.wakes.dispose();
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
	h.wakes.defer(review('b', 3)); // The host capacity rejection for the old request arrived after the new submission version.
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
	// An UNAUTHORIZED "another parent session" is a lineage mismatch (handled specially in index.js), not a hot-reload transient.
	assert.equal(isStaleTreeError({ code: 'UNAUTHORIZED', message: 'target belongs to another parent session' }), false);
	assert.equal(isStaleTreeError({ code: 'subagent/unauthorized', message: 'subagent membership in the active tree could not be verified' }), false);
	assert.equal(isCapacityError(capacity()), true);
	// MemberRuntime.activate wraps the host error as E_ACTIVATION but preserves the original text.
	assert.equal(isCapacityError({ code: 'E_ACTIVATION', message: `member activation failed: ${capacity().message}` }), true);
	assert.equal(isCapacityError({ code: 'NOT_RESUMABLE', message: 'already owned by an active write handle' }), false);
	assert.deepEqual([staleTree(), capacity(), new Error('boom'), null].map(deferredWakeKind), ['stale-tree', 'capacity', null, null]);
});

test('stale-tree: redelivered settle-ms after that member turn ends, once, with the latest plan', async () => {
	const { wakes, rows, live, fire, delivered, flush } = harness();
	assert.equal(wakes.defer({ ...stale('sess-coder'), plan: plan('startup_resume') }), true);
	assert.equal(wakes.defer({ ...stale('sess-coder'), plan: plan('pmo_dispatch') }), true, 'nothing was delivered and a new dispatch plan arrived: replace it with the latest');
	assert.deepEqual(wakes.pending(), [{ kind: 'stale-tree', projectId: 'prj_1', memberId: 'mem_coder' }]);
	assert.equal(live().length, 1, 'only one timer per member');
	wakes.observe({ id: 'other' }, turnEnd);
	wakes.observe({ id: 'sess-coder' }, { type: 'step/end' });
	assert.equal(live()[0].ms, 30, 'other sessions and non-turn/end events do not change the stale-tree timer');
	wakes.observe({ id: 'sess-coder' }, turnEnd);
	assert.equal(live()[0].ms, 5, 'after turn/end, wait for the host to settle before delivering');
	await flush();
	assert.equal(delivered.length, 0, 'do not deliver right at turn/end');
	await fire(live()[0]);
	assert.deepEqual(delivered.map((entry) => [entry.kind, entry.sessionId, entry.plan.reason]), [['stale-tree', 'sess-coder', 'pmo_dispatch']]);
	wakes.delivered('prj_1', 'mem_coder', { messageId: 'm1' });
	assert.deepEqual(rows.map((row) => [row.ev, row.trigger ?? null]), [
		['wake.tree-stale', null], ['wake.tree-stale.redeliver', 'turn-end'], ['wake.tree-stale.recovered', null],
	]);
	assert.ok(rows.every((row) => !row.ev.endsWith('.fail')), 'transients do not spam errors-level failure rows');
});

test('stale-tree: refusals while the old turn is open never exhaust the budget; only refusals after turn/end do', async () => {
	const { wakes, rows, timers, live, fire } = harness({ backoffMs: [30, 60, 120] });
	wakes.defer({ ...stale('s'), plan: plan('member_message') });
	for (let i = 0; i < 6; i += 1) {
		await fire(live()[0]);
		assert.equal(wakes.defer({ ...stale('s'), plan: plan('member_message'), retry: true }), true, `retry ${i + 1} in the old turn was rejected: keep waiting`);
	}
	assert.deepEqual(timers.map((timer) => timer.ms), [30, 60, 120, 120, 120, 120, 120], 'interval backs off step by step, capped at the last step');
	wakes.observe({ id: 's' }, turnEnd);
	for (let i = 0; i < 2; i += 1) {
		await fire(live()[0]);
		assert.equal(wakes.defer({ ...stale('s'), plan: plan('member_message'), retry: true }), true);
	}
	await fire(live()[0]);
	assert.equal(wakes.defer({ ...stale('s'), plan: plan('member_message'), retry: true }), false, 'the old turn ended while retries kept being rejected and were exhausted: hand back to the caller as a normal failure');
	assert.deepEqual(rows.filter((row) => row.ev.endsWith('.fail')).map((row) => [row.ev, row.attempts, row.tries]), [['wake.tree-stale.giveup.fail', 3, 9]]);
});

test('capacity: a released slot wakes the oldest waiter in that exact tree, FIFO, with timer fallback', async () => {
	const { wakes, rows, live, fire, delivered, tick } = harness({ backoffMs: [30, 60] });
	const rootA = { id: 'pmo-a' };
	const rootB = { id: 'pmo-b' };
	for (const memberId of ['mem_9', 'mem_10', 'mem_11']) { wakes.defer(queued(memberId, { root: rootA })); tick(); }
	assert.deepEqual(wakes.pending().map((entry) => entry.memberId), ['mem_9', 'mem_10', 'mem_11']);
	assert.equal(rows.at(-1).queued, 3, 'the queue row carries the current queue length');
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
	// The slot was taken by someone else: mem_9 retry is rejected again -> re-enqueue but keep its position (do not drop to the tail).
	wakes.defer(queued('mem_9', { retry: true, root: rootA }));
	assert.deepEqual(wakes.pending().map((entry) => entry.memberId), ['mem_9', 'mem_10', 'mem_11']);
	// The same tree releases two slots -> call the earliest two in order.
	wakes.capacityReleased(rootA);
	wakes.capacityReleased(rootA);
	const settle = live().filter((timer) => timer.ms === 0);
	assert.equal(settle.length, 2);
	for (const timer of settle) await fire(timer);
	assert.deepEqual(delivered.slice(2).map((entry) => entry.memberId), ['mem_9', 'mem_10']);
	// Wait as long as it takes: do not give up on repeated rejections; the interval is capped at the last step.
	for (let i = 0; i < 10; i += 1) assert.equal(wakes.defer(queued('mem_10', { retry: true, root: rootA })), true);
	assert.equal(rows.filter((row) => row.ev.endsWith('.fail')).length, 0);
	wakes.delivered('prj_1', 'mem_9', { reason: 'task_assigned' });
	assert.equal(rows.at(-1).ev, 'wake.capacity.recovered');
	assert.equal(isErrorEvent('wake.capacity.recovered'), true, 'getting a slot is visible at the shipped default level');
	assert.equal(isErrorEvent('wake.capacity'), false);
});

test('capacity: a second end while DSH already counts the first retry is resampled on receipt', async () => {
	const root = {}, receipt = Promise.withResolvers();
	let running = 2;
	const sample = tree => h.wakes.fillAvailable(tree, 2 - running);
	const h = harness({
		onCapacityDelivered: sample,
		redeliver: async ({ projectId, memberId, plan }) => {
			running++;
			sample(root);
			if (memberId === 'C') await receipt.promise;
			h.wakes.delivered(projectId, memberId, { planKey:plan.key });
			return 'discard';
		},
	});
	for (const id of ['C','D','E']) h.wakes.defer(queued(id, { root }));
	const ready = () => h.live().filter(timer=>timer.ms===0);
	running--; // A ends, C starts and is counted by DSH.
	sample(root);
	await h.fire(ready()[0]);
	running--; // B ends, C's ledger write has not completed yet.
	sample(root);
	assert.equal(ready().length,0);
	receipt.resolve();
	await h.flush();
	assert.equal(ready().length,1,'D starts immediately without waiting for a third end or a backoff timer');
	await h.fire(ready()[0]);
	assert.deepEqual(h.delivered.map(row=>row.memberId), ['C','D']);
	assert.equal(ready().length,0);
	assert.equal(running,2);
	h.wakes.dispose();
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

test('capacity: lowering the cap never credits a slot, reopening uses the first unpromised slot only once', async () => {
	const root = {};
	const held = Promise.withResolvers();
	const h = harness({ redeliver: () => held.promise });
	for (const id of ['7', '8', '9']) h.wakes.defer(queued(id, { root }));
	const ready = () => h.live().filter(timer => timer.ms === 0);
	for (const active of [6, 5, 4]) h.wakes.fillAvailable(root, Math.max(0, 4 - active));
	assert.equal(ready().length, 0);
	h.wakes.fillAvailable(root, 1);
	h.wakes.fillAvailable(root, 1);
	assert.equal(ready().length, 1);
	await h.fire(ready()[0]);
	h.wakes.fillAvailable(root, 1);
	assert.equal(ready().length, 0, 'a promised but unconfirmed start still counts');
	h.wakes.delivered('prj_1', '7', { planKey: plan('task_assigned', '7').key });
	h.wakes.fillAvailable(root, 1);
	assert.equal(ready().length, 1, 'confirmed start now belongs to the live host count');
	await h.fire(ready()[0]);
	assert.deepEqual(h.delivered.map(entry => entry.memberId), ['7', '8']);
	held.resolve();
	await h.flush();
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
	assert.equal(rows.length, 0, 'ordinary successful delivery writes no row');
	wakes.defer({ ...stale('t'), plan: plan('c') });
	wakes.defer(queued('mem_9'));
	assert.equal(wakes.defer({ kind: 'nope', projectId: 'prj_1', memberId: 'x', plan: plan('z') }), false, 'unknown kinds are not deferred');
	wakes.dispose();
	assert.equal(live().length, 0);
	wakes.observe({ id: 't' }, turnEnd);
	await flush();
	assert.equal(delivered.length, 0);
	assert.equal(wakes.defer(queued('mem_10')), false, 'no more deferral after dispose');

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
	assert.ok(failureAt > catchAt, 'the decision happens before the failure record');
	const catchBlock = index.slice(catchAt, failureAt);
	assert.match(catchBlock, /deferredWakes\.defer\(\{ kind: deferKind, sessionId: deferMember\?\.sessionId \?\? null, root: parentInfo\.agent, projectId: projectRuntime\.id, memberId: plan\.memberId, plan, retry \}\)/);
	assert.match(catchBlock, /if \(deferKind === 'capacity' && !retry\)\s*\{\s*deferredWakes\.fillAvailable\(/, 'on first enqueue, check whether a release event was missed');
	assert.match(catchBlock, /return;\s*\}\s*$/, 'after deferring, exit this delivery and skip the failure record');
	assert.match(index, /await deliverWakePlans\(runtime, \[plan\], \{ retry: true, capacityRetry: kind === 'capacity', human: !!plan.directSeq \}\);/, 'only queued capacity retries may use reserved slots');
	assert.match(index, /deferredWakes\.bindRoot\(projectId, value\.agent\)/, 'after recovery, bind the capacity queue to this project\'s real parent agent');
	assert.match(index, /deferredWakes\.hasCapacityWaiter\(root, remainingSlots\)/, 'new deliveries cannot jump the queue');
	assert.match(index, /if \(heap.active \|\| \(!plan.directSeq && paused\(runtime\)\)\) return false;/, 'keep dispatch plans while paused; defer direct conversations too when memory is tight');
	assert.match(index, /deferredWakes\.delivered\(projectRuntime\.id, plan\.memberId, /);
	assert.match(index, /try \{ deferredWakes\.observe\(session, event\); \}/);
	assert.match(index, /ctx\.on\('subagent\/end'/);
	assert.match(index, /const root = subagents\?\.rootOf\?\.\(parent\)(?: \?\? parent)?;[\s\S]{0,150}resampleCapacity\(root, true\);/);
	assert.match(index, /onCapacityDelivered: resampleCapacity/);
	assert.match(index, /onSettled: resampleCapacity/);
	assert.match(index, /remainingSlots === null && confirmedEnd/, 'unknown capacity grants a slot only on a real end');
	assert.match(index, /try \{ deferredWakes\.dispose\(\); \}/);
	assert.match(index, /if \(isCapacityError\(error\)\) \{\s*treeCapacity\.record\(capacityRoot, error\);\s*diag\.append\(\{ ev: 'member\.activate\.capacity'[^\n]*\n\s*\} else if \(currentStatus !== 'retired'\) \{/, 'a full capacity only records the current agent tree; do not failMember');
	assert.equal((index.match(/const deliverWakePlans = /g) ?? []).length, 1);
	assert.equal((index.match(/subagents\.prompt\(/g) ?? []).length, 0, 'the prompt fallback measured ineffective (r43 round 2) and must not be introduced');
});
