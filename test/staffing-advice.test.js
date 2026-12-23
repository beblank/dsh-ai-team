import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HOST_SUBAGENT_LIMIT, STAFFING_ADVICE_COOLDOWN, STAFFING_ADVICE_WAIT, planStaffingAdvice, staffingReview } from '../lib/host/pmo.js';
import { capacityLimit, observeTreeCapacity } from '../lib/runtime/wake-failure.js';
import { ProjectRuntime } from '../lib/host/project-runtime.js';

// User, 2026-11-20: when progress is slow, suggest adding people (developers or QA) for the Human to decide; members beyond the host concurrency limit queue.
const MIN = 60_000;
const NOW = 1000 * MIN;
const agent = (id, role, createdAt, extra = {}) => ({ id, name: id, kind: 'agent', status: 'running', role, createdAt, ...extra });
const card = (id, status, updatedAt, extra = {}) => ({ id, number: Number(id.slice(1)), title: id, status, updatedAt, assigneeId: null, ownerId: 'lead', blockedBy: [], writeScopes: [], claimHistory: [], ...extra });
function team(members, tasks, inbox = {}) {
	return {
		projects: { p1: { id: 'p1', ownerMemberId: 'lead' } },
		members: Object.fromEntries([{ id: 'human', kind: 'human' }, agent('lead', 'PMO Lead', '0', { duty: 'lead' }), ...members].map((m) => [m.id, m])),
		tasks: Object.fromEntries(tasks.map((t) => [t.id, t])),
		inbox,
	};
}
const advise = (state, extra = {}) => planStaffingAdvice(state, { now: NOW, inTurn: () => false, humanId: 'human', ...extra });
const devs = [agent('dev1', 'Engineer', '1'), agent('dev2', 'Engineer', '2')];
const busy = [card('t1', 'in_progress', NOW, { assigneeId: 'dev1' }), card('t2', 'in_progress', NOW, { assigneeId: 'dev2' })];

test('ready work waiting 30+ minutes with every developer busy → suggest that many developers (max 3)', () => {
	const waiting = [card('t3', 'pending', NOW - 40 * MIN), card('t4', 'pending', NOW - 31 * MIN), card('t5', 'pending', NOW - 5 * MIN)];
	const [advice, ...rest] = advise(team([...devs, agent('qa1', 'QA Acceptor', '3')], [...busy, ...waiting]));
	assert.equal(rest.length, 0);
	assert.equal(advice.role, 'developer');
	assert.equal(advice.count, 2, 'only count those that waited 30 minutes');
	assert.deepEqual(advice.taskIds, ['t3', 't4']);
	assert.match(advice.title, /^Suggest adding 2 developer: 2 pending tasks waited 40 minutes, and all developers are busy$/);
	assert.equal(STAFFING_ADVICE_WAIT, 30 * MIN);
	assert.equal(advise(team([...devs, agent('qa1', 'QA Acceptor', '3')], [...busy, ...waiting]), { wait: 3 * MIN })[0].count, 3, 'a shorter configured threshold: all three count');
});

test('no developer advice when someone is idle (staffing hands them the card), the wait is short, or the card is blocked', () => {
	const old = NOW - 60 * MIN;
	assert.deepEqual(advise(team([...devs, agent('dev3', 'Engineer', '3', { status: 'idle' })], [...busy, card('t3', 'pending', old)])), [], 'dev3 is idle');
	assert.deepEqual(advise(team(devs, [...busy, card('t3', 'pending', NOW - 10 * MIN)])), []);
	assert.deepEqual(advise(team(devs, [...busy, card('t3', 'pending', old, { blockedBy: ['t1'] })])), [], 'the dependency is unfinished, adding people cannot help');
	assert.deepEqual(advise(team(devs, [card('t1', 'in_progress', NOW, { assigneeId: 'dev1', writeScopes: ['src/'] }), card('t2', 'in_progress', NOW, { assigneeId: 'dev2' }), card('t3', 'pending', old, { writeScopes: ['src/a.js'] })])), [], 'write scope conflict, adding people still has to wait');
});

test('acceptance queue: suggest one QA when there is none, or each QA has 2+ cards waiting 30+ minutes', () => {
	const old = NOW - 45 * MIN;
	const twoWaiting = [card('t1', 'pending_acceptance', old, { assigneeId: 'dev1' }), card('t2', 'pending_acceptance', old, { assigneeId: 'dev2' })];
	const none = advise(team(devs, [twoWaiting[0]]));
	assert.deepEqual(none.map((a) => [a.role, a.count]), [['qa', 1]]);
	assert.match(none[0].title, /team has no QA member/);
	const one = advise(team([...devs, agent('qa1', 'QA Acceptor', '3')], twoWaiting));
	assert.match(one[0].title, /^Suggest adding 1 QA: 2 cards awaiting acceptance waited 45 minutes, 1 QA members each have 2 cards$/);
	assert.deepEqual(advise(team([...devs, agent('qa1', 'QA Acceptor', '3'), agent('qa2', 'QA Acceptor', '4')], twoWaiting)), [], 'two QAs with one card each: not slow');
});

test('a long-waiting card without an eligible QA is surfaced even with a staffed review role (#116)', () => {
	const pending = card('t1', 'pending_acceptance', NOW - 45 * MIN, {
		assigneeId: 'dev1', qaRequired: true, claimHistory: ['qa1'],
	});
	const qa = agent('qa1', 'QA Acceptor', '3', { sessionId: 'review-session' });
	const state = team([...devs, qa], [pending]);
	const [advice] = advise(state);
	assert.equal(advice?.action, 'add');
	assert.deepEqual(advice.taskIds, ['t1']);
	assert.match(advice.title, /no reviewer satisfies the task rules/);
	const report = staffingReview(state, [], {
		now: NOW, intervalMs: 180 * MIN, capacity: 8, capacitySource: 'default',
		inTurn: (sessionId) => sessionId === 'review-session',
	});
	assert.deepEqual(report.pendingAcceptanceWithoutReviewer, { count: 1, oldestMinutes: 45, meanMinutes: 45, taskIds: ['t1'] });
	assert.equal(report.activeMemberTurns, 1);
	assert.equal(report.capacitySource, 'default');
	assert.equal(report.capacityScope, 'agent-tree');
	assert.equal(report.occupiedSlots, null);
	assert.equal(report.remainingSlots, null);
	const spare = agent('qa2', 'QA Acceptor', '4', { status: 'failed' });
	const withSpare = team([...devs, qa, spare], [pending]);
	assert.deepEqual(advise(withSpare)[0]?.memberIds, ['qa2']);
	const assignedBefore = { ...pending, claimHistory: ['qa1', 'qa2'] };
	assert.equal(advise(team([...devs, qa, spare], [assignedBefore]))[0]?.action, 'add');
	assert.deepEqual(advise(team([...devs, qa, { ...spare, status: 'idle' }], [pending])), []);
});

// Real il2c run, 2026-11-20: QA member Baiyan stalled at 06:53 with a model error (member/llm-failed), two cards awaited acceptance for 555 minutes,
// and the old version treated the stalled person as nonexistent and said "the team has no QA, suggest adding 1" — the person is still there; recovery is enough.
test('a stalled QA or developer is recovered, not replaced: the advice names them and skips the queue note', () => {
	const old = NOW - 555 * MIN;
	const waiting = [card('t1', 'pending_acceptance', old, { assigneeId: 'dev1' }), card('t2', 'pending_acceptance', old, { assigneeId: 'dev2' })];
	const many = Array.from({ length: 7 }, (_, i) => agent(`d${i}`, 'Engineer', String(i)));
	const [qa] = advise(team([...many, agent('qa1', 'QA Acceptor', '9', { name: 'Baiyan', status: 'failed' })], waiting));
	assert.equal(qa.role, 'qa');
	assert.equal(qa.action, 'recover');
	assert.deepEqual(qa.memberIds, ['qa1']);
	assert.equal(qa.title, 'Suggest recovering the stalled QA: 2 cards awaiting acceptance waited 555 minutes, but QA Baiyan stalled (failure notice in the inbox): they can take over once recovered, with no need to add people');
	assert.doesNotMatch(qa.title, /no QA member|queue/);
	assert.equal(advise(team([...devs, agent('qa1', 'QA Acceptor', '3', { status: 'retired' })], waiting))[0].action, 'add', 'retirement is an intentional departure: suggest adding people as usual');

	const [dev] = advise(team([...devs, agent('dev3', 'Engineer', '3', { name: 'Qinglan', status: 'unavailable' }), agent('qa1', 'QA Acceptor', '4')], [...busy, card('t3', 'pending', NOW - 40 * MIN)]));
	assert.equal(dev.action, 'recover');
	assert.match(dev.title, /^Suggest recovering the stalled developer: 1 pending task waited 40 minutes, and all developers are busy, but developer Qinglan stalled/);
});

test('over the host limit the advice says the extra members queue; one per kind per 4 hours, none while the last is unread', () => {
	const many = Array.from({ length: 7 }, (_, i) => agent(`d${i}`, 'Engineer', String(i)));
	const tasks = [...many.map((m, i) => card(`t${i}`, 'in_progress', NOW, { assigneeId: m.id })), card('t9', 'pending', NOW - 50 * MIN)];
	const [advice] = advise(team(many, tasks));
	assert.match(advice.title, /The team has 8 AI members; with this agent tree's 8 concurrency slots, running them all at once will queue/);
	assert.doesNotMatch(advise(team(many, tasks), { capacity: 12 })[0].title, /queue/);
	assert.match(advise(team(many, tasks), { capacity: 12, remainingSlots: 0 })[0].title, /At sampling time this agent tree had 0 free concurrency slots/);
	assert.equal(HOST_SUBAGENT_LIMIT, 8);
	const item = (state, createdAt) => ({ i1: { id: 'i1', memberId: 'human', type: 'decision_required', state, createdAt, ref: { kind: 'staffing_advice', role: 'developer' } } });
	assert.deepEqual(advise(team(many, tasks, item('unread', NOW - 10 * 60 * MIN))), [], 'the previous advice is still unread');
	assert.deepEqual(advise(team(many, tasks, item('read', NOW - 60 * MIN))), [], 'cooling down');
	assert.equal(advise(team(many, tasks, item('read', NOW - STAFFING_ADVICE_COOLDOWN))).length, 1);
	const suppressed = [];
	const onSuppressed = (entry) => suppressed.push(entry);
	advise(team(many, tasks, item('unread', NOW - 10 * 60 * MIN)), { onSuppressed });
	advise(team(many, tasks, item('read', NOW - 60 * MIN)), { onSuppressed });
	assert.deepEqual(suppressed.map(({ reason, taskIds }) => [reason, taskIds]), [['unread-advice', ['t9']], ['cooldown', ['t9']]]);
});

test('read-only staffing review keeps named roles and pairs returns with submissions in the observation window (#116)', () => {
	const members = [agent('biz', 'Business', 1), agent('ux', 'UX', 2), agent('left', 'QA Acceptor', 3, { status: 'retired' })];
	const state = team(members, [
		card('t1', 'pending', NOW - 40 * MIN, { assigneeId: 'biz' }),
		card('t2', 'pending', NOW - 20 * MIN, { assigneeId: 'biz' }),
		card('t3', 'in_progress', NOW, { assigneeId: 'ux' }),
		card('t4', 'pending', NOW - 10 * MIN),
		card('t5', 'pending', NOW - 90 * MIN, { blockedBy: ['t3'] }),
		card('t6', 'pending_acceptance', NOW - 15 * MIN),
		card('t7', 'done', NOW - 100 * MIN, { assigneeId: 'biz' }),
	]);
	const event = (type, taskId, minutes, memberId) => ({ type: `task/${type}`, at: NOW - minutes * MIN, actor: { kind: 'agent', memberId }, payload: { taskId } });
	const events = [
		event('submitted', 'old', 181, 'biz'),
		event('changes-requested', 'old', 110, 'lead'),
		event('submitted', 'work', 90, 'biz'),
		event('changes-requested', 'work', 80, 'lead'),
		event('submitted', 'work', 70, 'biz'),
		event('accepted', 'work', 60, 'lead'),
		event('submitted', 'still-pending', 20, 'biz'),
		event('submitted', 'departed', 10, 'left'),
		{ type: 'review/accepted', at: NOW - 8 * MIN, payload: { id: 'historic' } },
		{ type: 'task/submitted', at: NOW - 6 * MIN, actor: { kind: 'human' }, payload: { taskId: 'human-work' } },
		{ type: 'review/human_self_accept', at: NOW - 4 * MIN, payload: { taskId: 'human-work' } },
		{ type: 'task/accepted', at: NOW + 1000, payload: { taskId: 'future' } },
		{ type: 'task/accepted', at: NOW, payload: {} },
	];
	const advice = advise(state);
	const input = structuredClone({ state, events });
	const report = staffingReview(state, events, { now: NOW, intervalMs: 180 * MIN, capacity: 12, advice });
	assert.deepEqual({ state, events }, input);
	assert.equal(report.since, NOW - 180 * MIN);
	assert.equal(report.capacity, 12);
	assert.deepEqual(report.claimable, { count: 1, oldestMinutes: 10, meanMinutes: 10 });
	assert.deepEqual(report.pendingAcceptance, { count: 1, oldestMinutes: 15, meanMinutes: 15 });
	assert.deepEqual(report.acceptanceActivity, { submitted: 5, accepted: 3, returned: 2, humanSelfAccepted: 1 });
	const business = report.roles.find(({ role }) => role === 'Business');
	assert.deepEqual(business.assignedQueue, { count: 2, oldestMinutes: 40, meanMinutes: 30 });
	assert.deepEqual(business.members[0], { id: 'biz', role: 'Business', status: 'running', submitted: 3, returned: 1, accepted: 1, returnRate: 1 / 3 });
	const design = report.roles.find(({ role }) => role === 'UX');
	assert.equal(design.inProgress, 1);
	assert.equal(design.members[0].returnRate, null);
	assert.equal(report.roles.some(({ role }) => role === 'QA Acceptor'), false);
	assert.deepEqual(report.advice, advice);
});

test('adjacent staffing samples count new ledger events despite shorter or longer tick intervals', () => {
	const event = (seq, at) => ({ seq, at, type: 'task/accepted', payload: { taskId: `task-${seq}` } });
	const entries = [event(9, NOW - MIN), event(10, NOW - 20), event(11, NOW), event(12, NOW + 30), event(13, NOW + 50)];
	const initial = staffingReview({ lastSeq: 10 }, entries.slice(0, 2), { now: NOW, intervalMs: MIN });
	assert.equal(initial.acceptanceActivity.accepted, 1);
	assert.deepEqual([initial.afterSeq, initial.headSeq], [null, 10]);
	// One new acceptance has the same timestamp as the earlier sample, and an unseen tail
	// must wait for its projection even if its timestamp is already in the observation window.
	for (const now of [NOW + MIN - 95, NOW + MIN + 100]) {
		const next = staffingReview({ lastSeq: 12 }, entries, { now, intervalMs: MIN, since: initial.now, afterSeq: initial.headSeq });
		assert.equal(next.acceptanceActivity.accepted, 2);
		assert.deepEqual([next.since, next.afterSeq, next.headSeq], [NOW, 10, 12]);
	}
});

test('capacity limit is read from the host refusal message', () => {
	assert.equal(capacityLimit({ code: 'ACTIVATION_LIMIT_REACHED', message: 'subagent limit reached (active child limit: 2); wait for an existing child to finish' }), 2);
	assert.equal(capacityLimit({ code: 'E_ACTIVATION', message: 'subagent limit reached (active child limit: 12); wait' }), 12);
	assert.equal(capacityLimit({ code: 'UNAUTHORIZED', message: 'active child limit: 3' }), null);
	assert.equal(capacityLimit({ code: 'ACTIVATION_LIMIT_REACHED', message: 'limit' }), null);
	assert.equal(capacityLimit({ code: 'ACTIVATION_LIMIT_REACHED', message: 'active child limit: 0' }), null);
});

test('the same live limit drives dispatch, staffing and the workbench, including a reduction below running', () => {
	let configured = 0, running = 5;
	const state = observeTreeCapacity({ maxConcurrentAgents: { get: () => configured } });
	const root = {};
	const host = { maxActiveSubagents:12, capacityOf: () => ({ limit:host.maxActiveSubagents,running }) };
	assert.deepEqual(state.snapshot(null, host), { hostLimit:12, configuredLimit:null, limit:12, source:'host', running:0, available:12 });
	assert.deepEqual(state.snapshot(root, host), { hostLimit:12, configuredLimit:null, limit:12, source:'host-live', running:5, available:7 });
	configured = 3;
	assert.deepEqual(state.read(root,host), { capacity:3, capacitySource:'host-live', occupiedSlots:5, remainingSlots:0 });
	running = 2;
	assert.equal(state.snapshot(root,host).available,1);
	configured = 24;
	assert.equal(state.snapshot(root,host).limit,12);
	host.maxActiveSubagents = 4;
	assert.equal(state.snapshot(root,host).available,2);
	configured = 0;
	host.maxActiveSubagents = 16;
	assert.equal(state.read(root,host).remainingSlots,14);
});

test('slow activation and cold restore share a project cap without blocking other roots or resident messages', async () => {
	const state = observeTreeCapacity({ maxConcurrentAgents:1 });
	const root = {}, other = {};
	const deferred = Promise.withResolvers();
	const host = {
		startActivation(spec) { return spec.parent===other ? 'other' : deferred.promise; },
		sendMessage(parent,id) { assert.equal(this,host); return id; },
	};
	const guarded = state.guard(host);
	const first = guarded.startActivation({parent:root});
	await assert.rejects(guarded.sendMessage(root,'cold'), {code:'ACTIVATION_LIMIT_REACHED'});
	assert.equal(await guarded.startActivation({parent:other}),'other');
	deferred.reject(new Error('cancelled'));
	await assert.rejects(first,/cancelled/);
	assert.equal(await guarded.sendMessage(root,'cold'),'cold');
	state.started(root, {id:'cold',runId:'a'});
	state.started(root, {id:'cold',runId:'b'});
	state.ended(root, {id:'cold',runId:'a'});
	assert.equal(state.snapshot(root,host).running,1);
	assert.equal(await guarded.sendMessage(root,'cold'),'cold');
	await assert.rejects(guarded.startActivation({request:{parent:root}}), {code:'ACTIVATION_LIMIT_REACHED'});
	state.ended(root, {id:'cold',runId:'b'});
	assert.equal(state.snapshot(root,host).available,1);
});

test('a warm send that becomes a cold restore holds its old slot through the residency gap', async () => {
	const root = {}, old = {id:'member',runId:'old'}, next = {id:'member',runId:'next'};
	let running = 1;
	const first=Promise.withResolvers(), second=Promise.withResolvers(), settled=[];
	const sends=[first,second];
	const host = {
		capacityOf: () => ({running,limit:8}),
		sendMessage: () => sends.shift().promise,
		startActivation: () => ++running,
	};
	const state = observeTreeCapacity({maxConcurrentAgents:1, onSettled:tree=>settled.push(state.read(tree,host).remainingSlots)});
	const guarded=state.guard(host);
	state.started(root,old);
	const a=guarded.sendMessage(root,old.id);
	const b=guarded.sendMessage(root,old.id);
	running=0;
	state.ended(root,old);
	assert.equal(state.read(root,host).remainingSlots,0);
	await assert.rejects(guarded.startActivation({parent:root}), {code:'ACTIVATION_LIMIT_REACHED'});
	running=1;
	state.started(root,next);
	first.resolve();
	await a;
	state.ended(root,old);
	assert.equal(state.active(root,old.id),true,'a late end cannot clear the replacement run');
	running=0;
	state.ended(root,next);
	await assert.rejects(guarded.startActivation({parent:root}), {code:'ACTIVATION_LIMIT_REACHED'});
	second.reject(new Error('cancelled'));
	await assert.rejects(b,/cancelled/);
	assert.deepEqual(settled,[0,1]);
	assert.equal(await guarded.startActivation({parent:root}),1);
});

test('a named setup stops reserving twice after publication; anonymous setup resamples when it settles', async () => {
	const root={}, gate=Promise.withResolvers(), settled=[];
	let running=0;
	const host={
		capacityOf:()=>({running,limit:8}),
		startActivation:()=>{ running++; return gate.promise; },
	};
	const state=observeTreeCapacity({maxConcurrentAgents:3,onSettled:tree=>settled.push(state.read(tree,host).remainingSlots)});
	const guarded=state.guard(host);
	const known=guarded.startActivation({parent:root,childId:'named'});
	state.started(root,{id:'named',runId:'a'});
	assert.equal(state.read(root,host).remainingSlots,2);
	const unknown=guarded.startActivation({parent:root});
	await assert.rejects(guarded.startActivation({parent:root}),{code:'ACTIVATION_LIMIT_REACHED'});
	gate.resolve();
	await Promise.all([known,unknown]);
	assert.equal(settled.at(-1),1);
	await guarded.startActivation({parent:root});
	assert.equal(running,3);
});

test('each live project root retains only its own observed activation limit', () => {
	const observations = observeTreeCapacity();
	const rootA = { session: { id: 'pmo-one' } };
	const rootB = { session: { id: 'pmo-two' } };
	const rebuiltRoot = { session: rootA.session };
	const reached = (limit) => ({ code: 'ACTIVATION_LIMIT_REACHED', message: `active child limit: ${limit}` });
	observations.record(rootA, reached(2));
	assert.deepEqual(observations.read(rootB), { capacity: null, capacitySource: 'default', occupiedSlots: null, remainingSlots: null });
	observations.record(rootB, reached(6));
	observations.record(rootA, { code: 'UNAUTHORIZED', message: 'another subagent tree' });
	assert.deepEqual(observations.read(rootA), { capacity: 2, capacitySource: 'host', occupiedSlots: null, remainingSlots: null });
	assert.equal(observations.read(rootB).capacity, 6);
	assert.equal(observations.read(rebuiltRoot).capacity, null);
});

test('live occupied and available slots follow the exact tree and fall back when a snapshot is unavailable', () => {
	const failures = [];
	const observations = observeTreeCapacity({ diag: { append: (row) => failures.push(row) } });
	const rootA = { id: 'root-a' };
	const rootB = { id: 'root-b' };
	const replaced = { id: rootA.id };
	observations.record(rootA, { code: 'ACTIVATION_LIMIT_REACHED', message: 'active child limit: 8' });
	const host = { capacityOf(root) {
		assert.equal(this, host);
		if (root === rootA) return { running: 2, limit: 1 };
		if (root === rootB) return { running: 0, limit: 6 };
		throw Object.assign(new Error('requires exact live caller'), { code: 'UNAUTHORIZED' });
	} };
	assert.deepEqual(observations.read(rootA, host), { capacity: 1, capacitySource: 'host-live', occupiedSlots: 2, remainingSlots: 0 });
	assert.deepEqual(observations.read(rootB, host), { capacity: 6, capacitySource: 'host-live', occupiedSlots: 0, remainingSlots: 6 });
	assert.equal(observations.read(replaced, host).remainingSlots, null);
	assert.deepEqual(observations.read(rootA, { capacityOf: () => ({ running: -1, limit: 8 }) }),
		{ capacity: 8, capacitySource: 'host', occupiedSlots: null, remainingSlots: null });
	assert.deepEqual(failures.map(({ ev, rootId, code }) => [ev, rootId, code]), [
		['pmo.staffing.capacity.fail', 'root-a', 'UNAUTHORIZED'], ['pmo.staffing.capacity.fail', 'root-a', null],
	]);
	const review = staffingReview(team([agent('dev', 'Engineer', '1', { sessionId: 'dev-session' })], []), [], {
		now: NOW, intervalMs: 180 * MIN, ...observations.read(rootA, host), inTurn: (id) => id === 'dev-session',
	});
	assert.deepEqual([review.occupiedSlots, review.remainingSlots, review.activeMemberTurns, review.capacitySource], [2, 0, 1, 'host-live']);
});

test('the advice lands in the Human inbox without questions, so it is never auto-answered', async () => {
	const root = await mkdtemp(join(tmpdir(), 'aiteam-advice-'));
	try {
		const runtime = await ProjectRuntime.open({ rootDir: root });
		const service = runtime.service;
		const item = await service.recordStaffingAdvice(runtime.id, { role: 'developer', count: 2, title: 'Suggest adding 2 developer: x', reasons: ['x'], taskIds: ['t3'] });
		const stored = service.state.inbox[item.id];
		assert.equal(stored.memberId, service.humanId());
		assert.equal(stored.ref.kind, 'staffing_advice');
		assert.equal(stored.ref.title, 'Suggest adding 2 developer: x');
		assert.equal(stored.ref.questions, undefined);
		assert.equal(stored.ref.action, 'add');
		assert.deepEqual(stored.ref.taskNumbers, {}, 'when the card is not on the board, do not write card numbers; the UI shows the sequence');
		assert.deepEqual(await service.autoAnswerDecisions(runtime.id), []);
		assert.equal(service.state.inbox[item.id].state, 'unread');
		assert.equal(planStaffingAdvice({ ...service.state, tasks: { t3: card('t3', 'pending', 0) } }, { now: Date.now(), inTurn: () => false, humanId: service.humanId() }).some((a) => a.role === 'developer'), false, 'an unread advice in the ledger blocks duplicates');
		const turningOff = service.dispatch({ type: 'project.pmo.update', projectId: runtime.id,
			actor: { kind: 'human', memberId: service.humanId() }, payload: { pmoAuto: false } });
		const queued = service.recordStaffingAdvice(runtime.id, { role: 'qa', count: 1, title: 'Suggest adding one QA', reasons: ['test'], taskIds: [] });
		await turningOff;
		assert.equal(await queued, null);
		assert.deepEqual(Object.keys(service.state.inbox), [item.id]);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

test('index.js records advice each PMO tick and learns the host limit from capacity refusals', async () => {
	const index = await readFile(new URL('../index.js', import.meta.url), 'utf8');
	assert.match(index, /const adviceList = planStaffingAdvice\(staffingState, \{/);
	assert.match(index, /const review = staffingReview\(staffingState, projectRuntime\.ledger\.events/);
	assert.match(index, /staffingAdviceMinutes: z\.number\(\)\.step\(1\)\.min\(1\)\.max\(1440\)\.default\(30\)/);
	assert.match(index, /staffingReviewMinutes: z\.number\(\)\.step\(1\)\.min\(0\)\.max\(1440\)\.default\(0\)/);
	assert.match(index, /await projectRuntime\.service\.recordStaffingAdvice\(projectRuntime\.id, advice\)/);
	assert.equal((index.match(/treeCapacity\.record\([\w.]+, error\);/g) ?? []).length, 2, 'two sites: activation and delivery');
	assert.match(index, /treeCapacity\.read\(hosts\.get\(projectRuntime\.id\)\?\.agent, serviceOf\(ctx, 'subagents'\)\)/);
});
