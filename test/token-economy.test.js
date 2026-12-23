import assert from 'node:assert/strict';
import test from 'node:test';
import { createTeamTool } from '../lib/host/member-tools.js';
import { canDeliverWake, planWakes } from '../lib/host/waker.js';
import { applyEvent, initialState } from '../lib/ledger/fold.js';

test('thirteen parallel submissions fit the host tool budget and QA can still fetch each original proof', async () => {
	const tasks = Object.fromEntries(Array.from({length:13}, (_,n) => {
		const id = 'task-' + n;
		return [id, { id, number:n+1, title:'Export check '+n, ownerId:'lead', assigneeId:'worker'+n, revision:3,
			status:'pending_acceptance', resultDefinition:'Verify all deliverables', blockedBy:[],
			summary:'Completed '+n, evidence:['report-'+n+' \n'+'evidence in Chinese'.repeat(120)] }];
	}));
	const state = { projects:{p:{}}, members:{qa:{id:'qa',kind:'agent',sessionId:'s'}}, tasks, threads:{} };
	const tool = createTeamTool({getState:()=>state});
	const read = async args => {
		const request = {action:'tasks',...args};
		const value = await tool.execute(request,{agent:{id:'s'}});
		const [{text}] = tool.output.render(request, value);
		assert.ok(text.length <= 8192);
		return JSON.parse(text);
	};
	const list = await read({});
	assert.equal(list.tasks.length,13);
	assert.equal(list.nextOffset,null);
	assert.match(list.hint,/taskId/);
	for (const row of list.tasks) {
		assert.equal(row.status,'pending_acceptance');
		assert.equal(row.revision,3);
		assert.equal(row.submission,undefined);
		const [detail] = (await read({taskId:row.id})).tasks;
		assert.equal(detail.submission.evidence[0].label,tasks[row.id].evidence[0]);
		assert.equal(detail.resultDefinition,tasks[row.id].resultDefinition);
	}
});

test('dependency-heavy indexes page by complete cards and retain the absolute continuation offset', async () => {
	const tasks = Object.fromEntries(Array.from({length:20}, (_,n) => {
		const id = 'task-' + n;
		return [id, { id, number:n+1, title:id, status:'pending', revision:1, goalPath:{title:'Summary'},
			blockedBy:Array.from({length:50},(_,k)=>'prerequisite-task-number-'+k) }];
	}));
	const state = { projects:{p:{}}, members:{a:{id:'a',kind:'agent',sessionId:'s'}}, tasks, threads:{} };
	const tool = createTeamTool({getState:()=>state});
	const seen = [];
	let offset = 0;
	do {
		const page = await tool.execute({action:'tasks',offset},{agent:{id:'s'}});
		assert.ok(page.tasks.length && page.tasks.length<20);
		assert.ok(JSON.stringify(page).length<=8192);
		seen.push(...page.tasks.map(row=>row.id));
		offset = page.nextOffset;
		if (offset!==null) assert.equal(offset,seen.length);
	} while(offset!==null);
	assert.deepEqual(seen,Object.keys(tasks));
});

test('large task lists page the active index; lookup and history retain full acceptance evidence', async () => {
	const tasks = Object.fromEntries(Array.from({ length: 50 }, (_, n) => {
		const id = 't' + n;
		return [id, { id, number: n, revision: 4, title: id, blockedBy: [], resultDefinition: 'verify the artifact', evidence: ['report.txt'], summary: 'result', status: n < 23 ? 'pending' : 'done', ownerId: 'a' }];
	}));
	const state = { members: { a: { id: 'a', kind: 'agent', sessionId: 's' } }, projects: { p: {} }, tasks, threads: {} };
	const tool = createTeamTool({ getState: () => state });
	const run = args => tool.execute({ action: 'tasks', ...args }, { agent: { id: 's' } });
	const page = await run({});
	assert.equal(page.scope, 'active');
	assert.equal(page.total, 23);
	assert.equal(page.tasks.length, 20);
	assert.equal(page.tasks[0].resultDefinition, undefined);
	const rest = await run({ offset: page.nextOffset });
	assert.equal(rest.nextOffset, null);
	assert.equal(new Set([...page.tasks, ...rest.tasks].map(t => t.id)).size, 23);
	assert.equal((await run({ scope: 'all', query: 't49' })).tasks[0].id, 't49');
	const detail = (await run({ taskId: 't49' })).tasks[0];
	assert.equal(detail.resultDefinition, 'verify the artifact');
	assert.equal(detail.submission.evidence[0].label, 'report.txt');
	assert.equal((await run({ taskId: 'toString' })).ok, false);
	assert.equal((await run({ offset: -1 })).ok, false);
});

test('model output preserves evidence whitespace and the cursor in compact thread results', () => {
	const result = {
		ok: true, taskId: 'task', headSeq: 44,
		entries: [{ seq: 44, body: 'acceptance command\n  expected: "green"\n  actual:   "green"\n', refs: ['proof.txt'] }],
		nextPage: { action: 'thread', taskId: 'task', baseSeq: 44, offset: 20 },
	};
	const [{ text }] = createTeamTool({}).output.render({ action: 'thread' }, result);
	assert.equal(text.includes('\n'), false);
	assert.deepEqual(JSON.parse(text), result);
});

test('reply rendering omits only a confirmed echo and keeps concurrent feedback and the stored entry intact', () => {
	const render = createTeamTool({}).output.render;
	const args = { action: 'reply', body: '  Re-run passed.  ' };
	const entry = { seq: 4, baseSeq: 2, authorId: 'worker', body: 'Re-run passed.', refs: [] };
	const receipt = { ok: true, taskId: 'task', headSeq: 4, entry, missed: [{ seq: 3, authorId: 'qa', body: 'Please attach the result' }], note: 'posted' };
	const read = (a, v) => JSON.parse(render(a, v)[0].text);
	const compact = read(args, receipt);
	assert.deepEqual(compact, { ...receipt, entry: { seq: 4, baseSeq: 2, authorId: 'worker', refs: [] } });
	assert.equal(receipt.entry.body, 'Re-run passed.');
	assert.deepEqual(read({ ...args, body: 'changed' }, receipt), receipt);
	assert.deepEqual(read({ action: 'thread' }, receipt), receipt);
	const error = { ok: false, error: { code: 'E_TEST' }, entry };
	assert.deepEqual(read(args, error), error);
});

test('submit receipts omit the caller’s exact handoff while preserving the independent review copy', () => {
	const render = (args, result) => JSON.parse(createTeamTool({}).output.render(args, result)[0].text);
	const proof = 'build.log\n  2 passed';
	const submission = { summary: 'ok', evidence: [{ label: proof, ref: '' }] };
	const task = { id: 't', revision: 3, status: 'pending_acceptance', evidenceCount: 1 };
	const stored = { ok: true, task: { ...task, submission }, event: 'task/submitted' };
	const submit = { action: 'submit', summary: '  ok  ', evidence: [proof] };
	for (const args of [submit, { action: 'submit', body: 'ok', evidence: proof }]) {
		assert.deepEqual(render(args, stored), { ...stored, task });
	}
	for (const args of [{ ...submit, evidence: [proof, 'extra'] }, { ...submit, summary: 'changed' }, { action: 'tasks' }]) {
		assert.deepEqual(render(args, stored), stored);
	}
	for (const variant of [{ ...submission, evidence: [{ label: proof, ref: 'artifact-1' }] }, { ...submission, verifiedAt: 123 }]) {
		const result = { ...stored, task: { ...task, submission: variant } };
		assert.deepEqual(render(submit, result), result);
	}
	const error = { ok: false, error: { code: 'E_REVISION' } };
	assert.deepEqual(render(submit, error), error);
	assert.deepEqual(stored.task.submission, submission);
});

test('a successful profile write renders a receipt while reads and failures retain their content', () => {
	const render = createTeamTool({}).output.render;
	const member = { id: 'a', name: 'Worker', profileVersion: 8, notes: ['long history'] };
	for (const action of ['evolve', 'distill', 'note', 'skill']) {
		assert.deepEqual(JSON.parse(render({ action }, { ok: true, member })[0].text).member, { id: 'a', name: 'Worker', profileVersion: 8 });
	}
	assert.deepEqual(JSON.parse(render({ action: 'member' }, { ok: true, member })[0].text).member, member);
	const error = { ok: false, error: { code: 'E_UNAUTHORIZED' } };
	assert.deepEqual(JSON.parse(render({ action: 'evolve' }, error)[0].text), error);
});

test('a worker waits for every prerequisite while owners, reviewers and direct discussion remain reachable', () => {
	const task = { id: 't', ownerId: 'lead', assigneeId: 'dev', status: 'pending', revision: 2, blockedBy: ['a', 'b'] };
	const state = { members: { lead: { id: 'lead', kind: 'agent' }, dev: { id: 'dev', kind: 'agent' } },
		tasks: { t: task, a: { status: 'done' }, b: { status: 'pending_acceptance' } } };
	const allowed = (reason, memberId = 'dev') => canDeliverWake(state, { reason, memberId, taskId: 't' });
	for (const reason of ['pmo_dispatch', 'pmo_stall', 'pmo_heartbeat']) assert.equal(allowed(reason), false);
	for (const reason of ['thread_reply', 'member_message', 'pmo_escalate']) assert.ok(allowed(reason));
	assert.ok(allowed('pmo_stall', 'lead'));
	for (const dependency of [{ status: 'cancelled' }, { status: 'pending', tombstone: true }, undefined]) {
		state.tasks.b = dependency;
		assert.ok(allowed('pmo_heartbeat'));
		assert.ok(allowed('pmo_stall'));
	}
	state.tasks.b = { status: 'done' };
	for (const reason of ['pmo_dispatch', 'pmo_stall', 'pmo_heartbeat']) assert.ok(allowed(reason));
	task.assigneeId = null;
	assert.equal(allowed('pmo_dispatch'), false);
	assert.ok(allowed('pmo_dispatch', 'lead'));
	for (const project of [{ pmoAuto: false }, { runState: 'stopped' }, { status: 'archived' }]) {
		assert.equal(canDeliverWake({ ...state, projects: { p: project } }, { reason: 'pmo_dispatch', taskId: 't', memberId: 'lead' }), false);
	}
});

test('#166 main chat receipts belong to the exact message and project, never to a mention', () => {
	let state = initialState();
	function send(type, payload, projectId = 'p') {
		state = applyEvent(state, { seq: state.lastSeq + 1, type, projectId, payload, at: Date.now() });
	}
	for (const body of ['a','b']) send('stream/posted', { kind: 'human_message', body });
	const lead = { reason:'human_message', memberId:'lead', streamSeq:1 };
	send('wake/delivered', { ...lead, reason:'human_mention' });
	send('wake/delivered', lead, 'another');
	assert.equal(state.stream[0].delivery, undefined);
	send('wake/failed', { ...lead, streamSeq:2 });
	send('wake/delivered', lead);
	send('wake/failed', lead);
	assert.deepEqual(state.stream.map(row => row.delivery), ['delivered','failed']);
});

test('reminders back off on delivered receipts per task revision and recipient; handoff paths stay live', () => {
	const minute = 60_000;
	const at = Date.now() - 7 * 3600000;
	let state = { ...initialState(), members: { a: { kind: 'agent', id: 'a', status: 'idle' }, b: { kind: 'agent', id: 'b', status: 'running' } },
		tasks: { t: { id: 't', status: 'in_progress', revision: 4, ownerId: 'a', assigneeId: 'b', claimHistory: ['b'] } } };
	const send = (type, payload, time) => { state = applyEvent(state, { seq: state.lastSeq + 1, type, payload, at: time }); };
	const plans = planWakes(state, { event: { type: 'pmo/stall', payload: { taskId: 't', bucket: 1 } } });
	const plan = plans.find(p => p.memberId === 'a');
	assert.equal(plan.nudgeRevision, 4);
	const receipt = { ...plan };
	send('wake/failed', receipt, at);
	assert.ok(canDeliverWake(state, plan, at));
	send('wake/delivered', receipt, at);
	assert.equal(canDeliverWake(state, plan, at + 29 * minute), false);
	assert.ok(canDeliverWake(state, plan, at + 30 * minute));
	send('wake/delivered', receipt, at + 30 * minute);
	assert.equal(canDeliverWake(state, plan, at + 60 * minute), false);
	assert.ok(canDeliverWake(state, plan, at + 90 * minute));
	send('wake/delivered', { ...receipt, reason: 'pmo_escalate' }, at + 90 * minute);
	assert.equal(canDeliverWake(state, plan, at + 90 * minute), false);
	assert.ok(canDeliverWake(state, { ...plan, memberId: 'b' }, at + 90 * minute));
	send('wake/delivered', receipt, at + 91 * minute);
	assert.equal(canDeliverWake(state, plan, at + 48 * 60 * minute), false);
	for (const reason of ['human_message', 'thread_reply']) assert.ok(canDeliverWake(state, { ...plan, reason }, at + 90 * minute));
	const review = { ...plan, reason: 'review_requested' };
	assert.equal(canDeliverWake(state, review), false);
	send('task/submitted', { taskId: 't', revision: 5, summary: 'ready', evidence: ['test'] }, at + 91 * minute);
	assert.ok(canDeliverWake(state, review));
	assert.equal(state.nudgeReceipts.t, undefined);
	send('wake/delivered', receipt, at + 92 * minute);
	assert.equal(state.nudgeReceipts.t, undefined);
	const reminder = { ...review, reason:'pmo_review', nudgeRevision:5 };
	for(let i=0;i<3;i++){
		const time=at+(100+i*60)*minute;
		assert.ok(canDeliverWake(state,reminder,time));
		send('wake/delivered',reminder,time);
	}
	assert.equal(canDeliverWake(state,reminder,at+48*60*minute),false);
	assert.equal(canDeliverWake(state,review),true);
	assert.equal(canDeliverWake(state, { ...review, memberId: 'b' }), false);
	assert.equal(canDeliverWake(state, plan, at + 92 * minute), false);
	const closed = { ...state, tasks: { t: { ...state.tasks.t, status: 'done' } } };
	assert.equal(canDeliverWake(closed, review), false);
	assert.equal(canDeliverWake(closed, { ...plan, reason: 'thread_reply' }), false);
	assert.ok(canDeliverWake(closed, { ...plan, reason: 'human_message' }));
});
