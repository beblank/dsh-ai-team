import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLedger } from '../lib/ledger/writer.js';
import { FOLD_STATE_VERSION } from '../lib/ledger/fold.js';
import { TeamService } from '../lib/host/service.js';
import { collectDueWork } from '../lib/host/always-on.js';
import { describeWake, canDeliverWake } from '../lib/host/waker.js';
import { createTeamTool } from '../lib/host/member-tools.js';

async function fixture(t, checkpoint) {
	const dir = await mkdtemp(join(tmpdir(), 'ai-team-timers-'));
	const projectId = 'project-a';
	let time = Date.UTC(2026, 0, 1);
	let service;
	const restart = () => {
		service?.ledger.close();
		service = new TeamService({ ledger: openLedger({ dir, projectId, checkpoint }), now: () => time });
	};
	restart();
	t.after(async () => { service.ledger.close(); await rm(dir, { recursive: true, force: true }); });
	const human = { kind: 'human', memberId: 'h1' };
	const command = (type, payload, actor = human) => service.dispatch({ projectId, actor, type, payload });
	for (const [id, kind] of [['h1', 'human'], ['owner', 'agent'], ['worker', 'agent']]) {
		await command('member.add', { id, kind, name: id });
		if (kind === 'agent') await command('member.bind', { memberId: id, sessionId: 'session-' + id });
	}
	await command('project.create', { name: 'Timers', ownerId: 'owner', workspacePath: dir });
	const tool = createTeamTool({ getState: () => service.state, dispatch: c => service.dispatch(c) });
	return {
		command, restart, get service() { return service; },
		tick: () => collectDueWork(service, projectId), advance: ms => { time += ms; },
		now: () => time, member: (id, args) => tool.execute(args, { agent: { id: 'session-' + id } }),
	};
}

test('project-level answers return only to the requester, resume after restart and clear only for that recipient', async t => {
	const f = await fixture(t);
	const request = await f.member('worker', { action:'askHuman', title:'Choose target', questions:['Which target?'] });
	const itemId = request.item.id;
	await f.command('decision.answer', { itemId, answers:[{ id:'q1', value:'beta' }] });
	const [plan] = await f.tick();
	assert.equal(plan.memberId,'worker'); assert.equal(plan.taskId,null);
	assert.match(describeWake(plan, f.service.state), /Which target\?[:] beta/);
	assert.ok(!JSON.stringify(plan).includes('beta'));
	await f.command('project.runState', {runState:'stopped'});
	f.restart(); assert.deepEqual(await f.tick(),[]);
	await f.command('project.runState', {runState:'running'});
	assert.deepEqual(await f.tick(),[plan]);
	const info = {ok:true, reason:plan.reason, planKey:plan.key, decisionId:itemId};
	await f.service.recordWake('owner',info); assert.ok(canDeliverWake(f.service.state,plan));
	await f.service.recordWake('worker',info); f.restart();
	assert.deepEqual(await f.tick(),[]); assert.equal(canDeliverWake(f.service.state,plan),false);
});

test('open decisions distinguish requesters and complete questionnaires while identical retries share an item', async t => {
	const f = await fixture(t);
	const ask = (member, questions) => f.member(member, { action:'askHuman', questions });
	const [first, retry] = await Promise.all([ask('worker',['A?']), ask('worker',[{id:'q1',text:'A?'}])]);
	assert.equal(first.item.id,retry.item.id);
	const sameTitle = await ask('worker',['B?']);
	const otherMember = await ask('owner',['A?']);
	const differentOptions = await ask('worker',[{text:'A?',options:['x','y']}]);
	assert.equal(new Set([first,sameTitle,otherMember,differentOptions].map(r=>r.item.id)).size,4);
	await f.command('inbox.ack',{itemId:first.item.id,disposition:'read'});
	f.restart();
	assert.equal((await ask('worker',['A?'])).item.id,first.item.id);
	await f.command('decision.answer',{itemId:first.item.id,answers:[{id:'q1',value:'yes'}]});
	assert.notEqual((await ask('worker',['A?'])).item.id,first.item.id);
});

test('auto answer returns through the same route, existing thread recipients get no extra wake', async t => {
	const f = await fixture(t);
	const task = (await f.command('task.create',{ title:'Owned card', resultDefinition:'check', ownerId:'owner', assigneeId:'worker' })).task;
	for (const [i,taskId] of [task.id,null].entries()) {
		await f.member('worker',{ action:'askHuman',taskId,title:'Question '+i,questions:[{text:'Proceed?',options:['yes','no'],recommendation:'yes'}] });
	}
	await f.service.autoAnswerDecisions('project-a');
	const plans = await f.tick(); assert.equal(plans.length,1);
	assert.equal(plans[0].taskId,null); assert.match(describeWake(plans[0],f.service.state),/PMO answered your/);
});

test('one-shot admission, durable pending occurrence, cancellation and matching receipt', async t => {
	const f = await fixture(t);
	const request = { id: 'review', body: 'check QA', dueAt: new Date(f.now() + 60000).toISOString() };
	const schedule = () => f.member('worker', { action: 'followup', ...request });
	assert.ok((await schedule()).ok);
	await schedule();
	assert.deepEqual(await f.tick(), []);
	f.advance(60000);
	const [plan] = await f.tick();
	f.restart();
	assert.deepEqual(await f.tick(), [plan]);
	assert.ok(canDeliverWake(f.service.state, plan));
	await f.service.recordWake('worker', { ok: true, reason: plan.reason, planKey: 'unrelated' });
	assert.deepEqual(await f.tick(), [plan]);
	await f.service.recordWake('worker', { ok: true, reason: plan.reason, planKey: plan.key });
	f.restart();
	assert.deepEqual(await f.tick(), []);
	assert.equal(f.service.state.timers.review.status, 'done');
	assert.equal(canDeliverWake(f.service.state, plan), false);
	await f.command('timer.schedule', { ...request, id: 'cancel', memberId: 'owner' });
	const [cancelled] = await f.tick();
	await f.command('timer.cancel', { id: 'cancel' });
	assert.equal(canDeliverWake(f.service.state, cancelled), false);
	assert.deepEqual(await f.tick(), []);
});

test('recurring work catches up once on its original phase and respects stop and retirement', async t => {
	const f = await fixture(t);
	const start = f.now();
	const request = { id: 'hourly', memberId: 'worker', body: 'inspect', dueAt: new Date(start).toISOString(), intervalMinutes: 60 };
	await assert.rejects(f.command('timer.schedule', request, { kind: 'agent', memberId: 'worker' }), { code: 'E_UNAUTHORIZED' });
	await Promise.all([f.command('timer.schedule', request), f.command('timer.schedule', request)]);
	await assert.rejects(f.command('timer.schedule', { ...request, intervalMinutes: 2 }), { code: 'E_CONFLICT' });
	await f.command('project.runState', { runState: 'stopped' });
	f.advance(61 * 60000 * 24);
	assert.deepEqual(await f.tick(), []);
	f.restart();
	await f.command('project.runState', { runState: 'running' });
	const [plan] = await f.tick();
	assert.equal(f.service.state.timers.hourly.nextDueAt, start + 25 * 3600000);
	assert.deepEqual(await f.tick(), [plan]);
	await f.service.recordWake('worker', { ok: true, reason: plan.reason, planKey: plan.key });
	assert.deepEqual(await f.tick(), []);
	f.advance(3600000);
	const [next] = await f.tick();
	assert.notEqual(next.key, plan.key);
	await f.command('member.retire', { memberId: 'worker', reason: 'finished' });
	assert.deepEqual(await f.tick(), []);
	assert.equal(f.service.state.timers.hourly.status, 'cancelled');
});

test('long-term instructions and indexed recall survive restart with authorship and revision checks', async t => {
	const f = await fixture(t);
	await f.command('memory.save', { id: 'rule', category: 'instruction', body: 'Use verified evidence' });
	const note = { action: 'remember', id: 'progress', category: 'reference', body: 'reports/build.txt' };
	assert.ok((await f.member('worker', note)).ok);
	assert.equal((await f.member('owner', { ...note, expectedRevision: 1 })).error.code, 'E_UNAUTHORIZED');
	assert.equal((await f.member('worker', { ...note, category: 'instruction', expectedRevision: 1 })).error.code, 'E_UNAUTHORIZED');
	assert.equal((await f.member('worker', { ...note, body: 'late' })).error.code, 'E_REVISION');
	f.restart();
	const prompt = describeWake({ memberId: 'worker', prompt: 'next' }, f.service.state);
	assert.match(prompt, /Use verified evidence/);
	assert.match(prompt, /progress/);
	assert.doesNotMatch(prompt, /reports\/build.txt/);
	assert.equal((await f.member('owner', { action: 'recall', query: 'build.txt' })).memory[0].authorId, 'worker');
	await f.command('memory.forget', { id: 'rule', expectedRevision: 1 });
	f.restart();
	assert.doesNotMatch(describeWake({ memberId: 'worker', prompt: 'next' }, f.service.state), /Use verified evidence/);
	await f.command('memory.save', { id: 'rule', category: 'instruction', body: 'Revised criteria' });
	await assert.rejects(f.command('memory.forget', { id: 'rule', expectedRevision: 1 }), { code: 'E_REVISION' });
});

test('outbox is quiet by default, paced, idempotent, cancellable and atomic with stream receipt', async t => {
	const f = await fixture(t);
	const notify = (id, body = id) => f.member('owner', { action: 'notify', id, body });
	assert.equal((await f.member('worker', { action: 'notify', id: 'no', body: 'no' })).error.code, 'E_UNAUTHORIZED');
	assert.deepEqual(await f.tick(), []);
	const before = f.service.state.stream.length;
	for (const id of ['a', 'b', 'c', 'd', 'e']) assert.ok((await notify(id)).ok);
	assert.equal((await notify('a', 'changed')).error.code, 'E_CONFLICT');
	await f.command('notification.cancel', { id: 'b' });
	await f.command('project.runState', { runState: 'stopped' });
	await f.tick();
	assert.equal(f.service.state.stream.length, before);
	await f.command('project.runState', { runState: 'running' });
	f.restart();
	await f.tick();
	assert.equal(f.service.state.stream.length, before + 3);
	f.restart();
	await Promise.all([f.tick(), f.tick(), notify('a')]);
	const posted = f.service.state.stream.slice(before);
	assert.deepEqual(posted.map(r => r.body), ['a','c','d','e']);
	assert.equal(f.service.state.outbox.a.streamSeq, posted[0].seq);
	assert.equal(f.service.bootstrap('project-a').alwaysOn.outbox.length, 5);
	assert.equal((await f.member('owner', { action: 'recall', query: 'a' })).notified[0].streamSeq, posted[0].seq);
});

test('checkpoint restores active memory, pending notification and follow-up under the project archive gate', async t => {
	const f = await fixture(t, { stateVersion: FOLD_STATE_VERSION, saveEvery: 50 });
	await f.command('memory.save', { id: 'checklist', category: 'instruction', body: 'Verify before sending' });
	await f.command('timer.schedule', { id: 'due', body: 'look', memberId: 'owner', dueAt: new Date(f.now()).toISOString() });
	await f.command('notification.queue', { id: 'notice', body: 'summary' });
	await f.command('project.archive', { archived: true });
	f.restart();
	assert.deepEqual(await f.tick(), []);
	assert.equal(f.service.state.outbox.notice.status, 'pending');
	assert.equal(f.service.state.memory.checklist.body, 'Verify before sending');
	assert.equal(f.service.state.timers.due.pendingKey, null);
	await assert.rejects(f.command('timer.schedule', { id: 'later' }), { code: 'E_INVALID_STATE' });
});

test('a failed stream append leaves a retryable outbox and a recoverable due wake', async t => {
	const f = await fixture(t);
	await f.command('notification.queue', { id: 'release', body: 'Ready for review' });
	await f.command('timer.schedule', { id: 'check', body: 'review', memberId: 'worker', dueAt: new Date(f.now()).toISOString() });
	const append = f.service.append.bind(f.service);
	f.service.append = (command, type, payload) => {
		if (type === 'stream/posted') throw Error('disk write interrupted');
		return append(command, type, payload);
	};
	await assert.rejects(f.tick(), /disk write interrupted/);
	const pendingKey = f.service.state.timers.check.pendingKey;
	assert.ok(pendingKey);
	assert.equal(f.service.state.outbox.release.status, 'pending');
	f.restart();
	assert.equal((await f.tick())[0].key, pendingKey);
	assert.equal(f.service.state.outbox.release.status, 'delivered');
	await f.tick();
	assert.equal(f.service.state.stream.filter(row => row.body === 'Ready for review').length, 1);
});

test('project ownership change withdraws an unsent owner notification; reserved keys and invalid periods fail', async t => {
	const f = await fixture(t);
	await f.member('owner', { action: 'notify', id: 'pending', body: 'review' });
	await f.command('project.owner.update', { ownerMemberId: 'worker' });
	await f.tick();
	assert.equal(f.service.state.outbox.pending.status, 'cancelled');
	assert.equal(f.service.state.stream.some(row => row.body === 'review'), false);
	for (const id of ['constructor', '__proto__', 'x/y']) {
		await assert.rejects(f.command('memory.save', { id, body: 'value' }), { code: 'E_INVALID_ARGUMENT' });
	}
	const timer = { id: 'interval', memberId: 'owner', body: 'check', dueAt: new Date(f.now()).toISOString() };
	for (const intervalMinutes of [0, -1, 0.5, 525601]) {
		await assert.rejects(f.command('timer.schedule', { ...timer, intervalMinutes }), { code: 'E_INVALID_ARGUMENT' });
	}
});
