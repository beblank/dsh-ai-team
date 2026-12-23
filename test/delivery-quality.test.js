import test from 'node:test';
import assert from 'node:assert/strict';
import { sessionUsageReader, createDeliveryUsageCache, projectSessionSet } from '../lib/host/delivery-usage.js';
import { deliveryQuality } from '../lib/host/delivery-quality.js';

const event = (type, at, taskId) => ({ type, at, payload: { taskId } });
const bind = id => ({ type: 'member/session-bound', payload: { sessionId: id } });
const log = (type, time, data = {}) => ({ type, time, data });
const input = (id, usage) => log('assistant/message', 33, { message: { id }, usage });
const start = log('turn/start', 30, { turn: 1 });
const finish = log('turn/end', 36, { turn: 1 });
const select = taskId => log('tool/call', 34, { name: 'team', arguments: JSON.stringify({ action: 'tasks', taskId }) });
const cost = { inputTokens: 10, cacheReadTokens: 24, outputTokens: 4 };
const complete = [start, input('m1', cost), select('tsk_a'), finish];

test('failed attempts use only the last usage snapshot, unknown retries are not free steps',()=>{
	const reader=sessionUsageReader();
	const attempt={...log('assistant/attempt',31,{turn:1,stream:[{chunk:{usage:cost}},{chunk:{usage:{...cost,outputTokens:9}}}]}),seq:8};
	for (const record of [start,attempt,attempt,{...attempt,seq:9,surfaceOp:'replace'},
		log('assistant/attempt',32,{stream:[{chunk:{type:'finish',reason:{kind:'error'}}}]}),
		input('retry',cost),select('tsk_a'),finish]) reader.observe(record);
	assert.deepEqual(reader.turns[0].steps.map(s=>s.total),[43,null,38]);
});

test('only unmetered provider timeouts trigger the charge warning, including before turn end',()=>{
	const reader=sessionUsageReader();
	reader.observe(start);
	for (const [time,code,usage] of [[31,'TIMEOUT'],[32,'ABORTED'],[33,'TIMEOUT',cost]]) {
		reader.observe(log('assistant/attempt',time,{turn:1,stream:[{chunk:{usage}},{chunk:{reason:{failure:{code}}}}]}));
	}
	reader.flushIncomplete();
	const stats=at=>deliveryQuality({},[],reader,at).lifetime;
	assert.equal(stats(30).missingTimeouts,0);
	assert.equal(stats(31).missingTimeouts,1);
	assert.equal(stats(31).usage,null);
	assert.equal(stats(34).missingTimeouts,1);
	assert.equal(stats(34).missingUsageSteps,2);
	assert.equal(stats(34).usage.project.total,38);
});

test('meter settled steps during long or interrupted turns without prematurely assigning them', async () => {
	const rows=[...complete.slice(0,-1),log('assistant/attempt',35,{turn:1})];
	const backend={
		list:async()=>[{header:{id:'s'},revision:rows.length}],
		open:async()=>({read:async()=>({events:rows}),close:async()=>{}}),
	};
	const read=createDeliveryUsageCache();
	const quality=async()=>deliveryQuality({tsk_a:{}},[event('task/accepted',36,'tsk_a')],await read(backend,[bind('s')]),40).lifetime;
	const pending=await quality();
	assert.equal(pending.usage.project.total,38);
	assert.equal(pending.usage.reasons.incomplete.total,38);
	assert.equal(pending.missingUsageSteps,1);
	assert.equal(pending.covered,0);
	rows.push(finish);
	const settled=await quality();
	assert.equal(settled.usage.project.total,38);
	assert.equal(settled.usage.unassigned.total,0);
	assert.equal(settled.covered,1);
	assert.equal(settled.missingUsageSteps,1);
	const beforeEnd=deliveryQuality({tsk_a:{}},[],await read(backend,[bind('s')]),35).lifetime;
	assert.equal(beforeEnd.usage.reasons.incomplete.total,38);
	assert.equal(beforeEnd.missingUsageSteps,1);
	rows.pop();
	rows.push(log('turn/start',37,{turn:2}),log('assistant/message',38,{usage:cost}),log('turn/end',39,{turn:2}));
	const interrupted=await quality();
	assert.equal(interrupted.usage.project.total,76);
	assert.equal(interrupted.usage.reasons.incomplete.total,38);
	assert.equal(interrupted.missingUsageSteps,1);
});

test('shared steps count once, post-acceptance windows stop at reopen, cached tokens reconcile', () => {
	const events=[event('task/accepted',10,'a'),event('task/accepted',15,'b'),event('task/reopened',25,'b'),event('task/accepted',33,'b')];
	const steps=[11,20,30,35].map(at=>({at,input:2,output:1,cached:10,total:13}));
	const turn={at:36,taskId:null,taskIds:['b','a'],taskRefCount:2,steps};
	const {usage}=deliveryQuality({a:{},b:{}},events,{turns:[turn]},40).lifetime;
	assert.deepEqual(usage.shared,[{taskIds:['a','b'],steps:4,input:8,output:4,cached:40,total:52}]);
	assert.deepEqual(usage.project,usage.unassigned);
	assert.equal(usage.project.total,52);
	assert.equal(usage.afterAcceptance.total,26);
	const split=deliveryQuality({a:{},b:{}},events,{turns:[{...turn,sessionId:'s1'},
		{at:38,taskId:'b',sessionId:'s2',steps:[{at:37,input:0,output:5}]}]},40).lifetime.usage;
	assert.deepEqual(split.bySession.project.map(row=>[row.sessionId,row.total]),[['s1',52],['s2',5]]);
	assert.deepEqual(split.bySession.afterAcceptance.map(row=>row.total),[26,5]);
	assert.deepEqual(split.bySession.unassigned,split.bySession.multipleTasks);
	assert.deepEqual(split.bySession.unassigned,[{sessionId:'s1',...usage.unassigned}]);
});

test('usage excludes inherited work, display replacements and unfinished turns; overlapping task references stay unassigned', () => {
	const reader = sessionUsageReader();
	const boundary = log('user/message', 31, { content: [{ text: '[Task boundary]\nTask id: tsk_b' }] });
	for (const record of [...complete, log('session/end-seed', 29, { inherited: true }),
		start, boundary, input('m1', cost), input('m1', cost), { ...input('edited', cost), surfaceOp: { op: 'replace' } },
		select('tsk_a'), finish, start, boundary, input('m2', {inputTokens: 0, outputTokens: 0}), input('m3'), finish,
		start, input('unfinished', cost)]) reader.observe(record);
	assert.deepEqual(reader.turns, [
		{ taskId: null, at: 36, taskRefCount: 2, taskIds:['tsk_b','tsk_a'], steps: [{ at: 33, input: 10, output: 4, cached:24, total:38 }] },
		{ taskId: 'tsk_b', at: 36, taskRefCount: 1, steps: [{ at: 33, input: 0, output: 0, cached:0,total:0 }, { at: 33, input: null, output: null,cached:0,total:null }] },
	]);
});

test('project and fork ancestry scope storage; revision cache shares reads, skips inherited pages, closes and retries failures', async () => {
	const events = [bind('a'), bind('a'), bind('missing')];
	const rows = ['grandchild','b','a','foreign'].map((id,i) => ({ header: { id, parentSession: ['b','a',null,'other'][i] }, revision: '1' }));
	assert.deepEqual(projectSessionSet(events, rows), { bound: 2, missing: 1, stored: rows.slice(0,3) });
	const calls = []; let fail = true; let closed = 0;
	const persistence = { list: async () => rows, open: async (id, mode) => {
		assert.equal(mode, 'read'); calls.push(id);
		return { inheritedEventCount: 9, read: async (offset, length) => {
			assert.equal(length, 512);
			if (id === 'b' && fail) throw Error('unreadable');
			if (offset === 9) return { events: [...Array(508).fill(log('misc', 29)), ...complete] };
			assert.equal(offset, 521); return { events: [] };
		}, close: async () => { closed++; } };
	} };
	const read = createDeliveryUsageCache();
	const [a,b] = await Promise.all([read(persistence,events),read(persistence,events)]);
	assert.deepEqual(a,b); assert.equal(a.failed,1); assert.equal(a.read,2); assert.equal(a.turns.length,2);
	fail = false; rows[2].revision = '2';
	assert.equal((await read(persistence,events)).turns.length,3);
	assert.equal(calls.filter(id=>id==='grandchild').length,1); assert.equal(calls.filter(id=>id==='a').length,2);
	assert.equal(calls.length,closed);
	assert.equal((await read(null,events)).available,false);
});

test('period usage includes all recorded work and reconciles task coverage independently of acceptance', () => {
	const end = 15 * 86400_000, start = end - 7 * 86400_000;
	const turn = (id, taskRefCount, input, output, at = end) => ({
		taskId: id, taskRefCount, at, steps: [{ at, input, output }],
	});
	const turns = [
		turn('open', 1, 3, 2), turn(null, 0, 5, 0), turn(null, 2, 7, 3), turn('other', 1, 0, 0),
		turn(null, 0, null, null), turn(null, 0, 11, 4, start), turn(null, 0, 17, 5, end + 1),
	];
	const q = deliveryQuality({ open: {} }, [], { turns }, end);
	assert.equal(q.week.accepted, 0);
	assert.equal(q.week.inputPerTask, null);
	assert.equal(q.week.missingUsageSteps, 1);
	assert.deepEqual(q.week.usage, {
		project: { steps: 4, input: 15, output: 5,cached:0,total:20 },
		unassigned: { steps: 3, input: 12, output: 3,cached:0,total:15 },
		reasons: { noTaskReference: { steps: 1, input: 5, output: 0,cached:0,total:5 }, multipleTasks: { steps: 1, input: 7, output: 3,cached:0,total:10 }, unknownTask: { steps: 1, input: 0, output: 0,cached:0,total:0 } },
		afterAcceptance:{steps:0,input:0,output:0,cached:0,total:0}, shared:[],
	});
	assert.deepEqual(q.previous.usage.project, { steps: 1, input: 11, output: 4,cached:0,total:15 });
	assert.equal(q.lifetime.usage.unassigned.input, 23);
	const empty = deliveryQuality({}, [], { turns: [turn(null, 0, null, null)] }, end).week;
	assert.equal(empty.usage, null);
	assert.equal(empty.missingUsageSteps, 1);
	const zero = deliveryQuality({ open: {} }, [], { turns: [turn('open', 1, 0, 0)] }, end).week;
	assert.equal(zero.usage.project.input, 0);
	assert.equal(zero.usage.unassigned.steps, 0);
});

test('acceptance cohorts, first verdict medians and attempt rates respect the historical cutoff', () => {
	const week = 7*86400_000, cutoff = week*2;
	const tasks = { a:{createdAt:1,title:'a'}, b:{createdAt:2}, c:{createdAt:1} };
	const events = [
		event('task/submitted', week-15, 'a'), event('review/changes-requested',week-5,'a'), event('task/submitted',week,'a'),
		event('task/accepted',week+5,'a'), event('task/submitted',week+8,'b'), event('review/human_self_accept',week+14,'b'),
		event('task/submitted',week+20,'c'), event('review/accepted',cutoff+1,'c'),
	];
	const turns = [{ taskId:'a', at:week-1, steps:[{at:week-3,input:0,output:4},{at:week-2,input:null,output:null}] },
		{ taskId:null,at:week+3,steps:[{at:week+2,input:15,output:0}] },
		{ taskId:'a',at:week+7,steps:[{at:week+6,input:999,output:9}] }];
	const result = deliveryQuality(tasks,events,{turns},cutoff);
	const { week:w, previous:p, lifetime:l } = result;
	assert.deepEqual(w.metricTasks, {usage:['a'], wait:['b'], rework:['b','c']});
	assert.equal(p.accepted,0); assert.equal(p.inputPerTask,null); assert.equal(p.reworkRate,0.5); assert.equal(p.pending,1); assert.equal(p.firstWaitMs,10);
	assert.equal(w.accepted,2); assert.equal(w.covered,1); assert.equal(w.inputPerTask,0); assert.equal(w.outputPerTask,4);
	assert.equal(w.firstWaitMs,6); assert.equal(w.firstSubmitted,2); assert.equal(w.firstReviewed,1); assert.equal(w.reworkRate,0);
	assert.equal(w.unassignedSteps,1); assert.equal(w.observedSteps,2);
	assert.deepEqual(w.rows.map(r=>[r.id,r.input,r.firstWaitMs,r.missingSteps,r.returns,r.submissions]),[['b',null,6,0,0,1],['a',0,10,1,1,2]]);
	assert.equal(l.firstWaitMs,8); assert.equal(l.reworkRate,0.25);
	const empty=deliveryQuality({},[],{turns:[]},cutoff).week;
	assert.equal(empty.firstWaitMs,null); assert.equal(empty.reworkRate,null);
});
