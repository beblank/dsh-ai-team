import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLedger } from '../lib/ledger/writer.js';
import { TeamService } from '../lib/host/service.js';
import { createTeamTool } from '../lib/host/member-tools.js';
import { canDeliverWake, describeWake, planWakes } from '../lib/host/waker.js';
import { planDispatch, planIdleStaffing } from '../lib/host/pmo.js';
import { fold } from '../lib/ledger/fold.js';

// Core model: the PMO is the team's single voice to Human in the Main stream —
// it answers chat directly, announces the tasks it opens, and reports results
// back when a wave is done. Before this, members had no way to post to the Main
// stream at all, so "Are you there?" was forced into a Task and finished work never came
// back to the conversation (r08: Human only saw their own message).

const human = { kind: 'human', memberId: 'h1' };

async function withTeam(run) {
	const root = await mkdtemp(join(tmpdir(), 'ai-team-voice-'));
	const ledger = openLedger({ dir: join(root, 'ledger'), projectId: 'prj_v', fsync: false });
	const service = new TeamService({ ledger });
	try {
		await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'h1', name: 'Human', kind: 'human' } });
		await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'lead', name: 'Moyuan', kind: 'agent' } });
		await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'coder', name: 'Xuance', kind: 'agent' } });
		await service.dispatch({ type: 'member.bind', actor: human, payload: { memberId: 'lead', sessionId: 's-lead' } });
		await service.dispatch({ type: 'member.bind', actor: human, payload: { memberId: 'coder', sessionId: 's-coder' } });
		await service.dispatch({ type: 'project.create', actor: human, payload: { workspacePath: process.cwd(), name: 'V', ownerId: 'lead' } });
		const tool = createTeamTool({ getState: () => service.state, dispatch: (command) => service.dispatch(command) });
		const as = (sessionId) => ({ agent: { id: sessionId } });
		await run({ service, tool, as });
	} finally {
		ledger.close();
		await rm(root, { recursive: true, force: true });
	}
}

test('only the PMO speaks in the Main stream, as a milestone that never reads as a Human instruction', async () => {
	await withTeam(async ({ service, tool, as }) => {
		const said = await tool.execute({ action: 'say', body: 'Yes, what do you need?' }, as('s-lead'));
		assert.equal(said.ok, true);
		const entry = service.state.stream.at(-1);
		assert.equal(entry.authorId, 'lead');
		assert.equal(entry.kind, 'milestone');
		assert.equal(entry.body, 'Yes, what do you need?');

		const denied = await tool.execute({ action: 'say', body: 'Let me say a few words too' }, as('s-coder'));
		assert.equal(denied.ok, false);
		assert.equal(denied.error.code, 'E_UNAUTHORIZED');

		// A PMO post must not wake the PMO as if Human had spoken.
		const plans = planWakes(service.state, { event: { type: 'stream/posted', payload: entry, seq: entry.seq } }, { agentId: 'lead' });
		assert.deepEqual(plans, []);
	});
});

test('while executing the checklist, re-fetching the original dispatch receipt is allowed, a new dispatch that cannot create a card is rejected, and after closing out another send can open a new checklist', async () => {
	await withTeam(async ({service}) => {
		const command = (type, payload, correlationId) => service.dispatch({type, projectId:'prj_v', actor:human, payload, correlationId});
		const dispatch = key => command('stream.post', {body:'New task: verify orders'}, key);
		const sent = await dispatch('quick-first');
		const plan = await command('project.plan', {goals:[{title:'Order',steps:[{title:'Review',assigneeId:'coder',resultDefinition:'Complete verification'}]}]});
		assert.equal(service.bootstrap('prj_v').planOptions.active, true);
		assert.deepEqual(await dispatch('quick-first'), sent);
		await assert.rejects(dispatch('quick-second'), {code:'E_TASK_BLOCKED'});
		assert.equal(service.state.stream.length, 1);
		await command('stream.post', {body:'Please add a Chinese sample'});
		assert.equal(service.state.goalPlanLocked, true);
		const [task] = plan.tasks;
		await command('task.cancel', {taskId:task.id, expectedRevision:task.revision, note:'This round is over'});
		assert.equal(service.bootstrap('prj_v').planOptions.active, false);
		await dispatch('quick-second');
		assert.equal(service.state.goalPlanLocked, false);
	});
});

test('kickoff lists all goals in one batch, focus is not bypassed before acceptance, and rework and replay keep progress on the original card', async () => {
	await withTeam(async ({ service, tool, as }) => {
		const projectId = 'prj_v';
		const command = (type, payload) => service.dispatch({ type, projectId, actor: human, payload });
		const lead = args => tool.execute(args, as('s-lead'));
		const worker = args => tool.execute(args, as('s-coder'));
		const step = title => ({ title, assigneeId: 'coder', resultDefinition: 'Verifiable ' + title });
		const plan = { action: 'plan', goals: [
			{ title: 'Sampling', steps: [step('List sources'), step('Check counts')] },
			{ title: 'Review', steps: [step('Submit report')] },
		] };
		await command('project.pmo.update', { pmoAuto: false });
		await command('stream.post', { body: 'First sample, then review' });
		assert.equal((await lead({ action: 'create', ...step('Bypass the plan') })).error.code, 'E_INVALID_STATE');
		assert.equal((await worker(plan)).error.code, 'E_UNAUTHORIZED');
		const bad = structuredClone(plan);
		bad.goals[1].steps[0].assigneeId = 'missing';
		assert.equal((await lead(bad)).error.code, 'E_INVALID_ARGUMENT');
		assert.deepEqual(service.state.tasks, {});
		const before = service.ledger.events.length;
		const [result, retry] = await Promise.all([lead(plan), lead(plan)]);
		assert.equal(result.ok, true, JSON.stringify(result));
		assert.equal(retry.error.code, 'E_CONFLICT');
		assert.equal(service.ledger.events.length, before + 1);
		const [one, two, three] = result.tasks;
		assert.deepEqual(result.tasks.map(task => task.blockedBy), [[], [one.id], [two.id]]);
		const wakes = planWakes(service.state, { event: service.ledger.events.at(-1) });
		assert.ok(wakes.length && wakes.every(wake => wake.taskId === one.id));
		const progress = () => service.bootstrap(projectId).goalProgress;
		assert.equal(progress().focus, one.id);
		const pmoAdvice = { text: 'Verify the original sample.', why: 'The checklist is missing sources.', revision: 1, basedOn: service.state.lastSeq };
		await service.recordWake('coder', { ok: false, taskId: one.id, reason: 'task_assigned', pmoAdvice });
		assert.equal(progress().goals[0].advice, undefined);
		await service.recordWake('coder', { ok: true, taskId: one.id, reason: 'task_assigned', pmoAdvice });
		assert.equal(fold(service.ledger.events).pmoAdvice.text, pmoAdvice.text);
		assert.equal(progress().goals[0].advice.why, pmoAdvice.why);
		assert.equal(progress().goals[1].blocker.detail, 2);
		assert.equal((await lead({ action: 'create', ...step('Side branch') })).error.code, 'E_TASK_BLOCKED');
		assert.equal((await worker({ action: 'claim', taskId: two.id, expectedRevision: 1 })).error.code, 'E_TASK_BLOCKED');
		const idleTeam = { ...service.state, members: { ...service.state.members, spare: { id: 'spare', kind: 'agent', role: 'Engineer' } } };
		assert.equal(planIdleStaffing(idleTeam, { now: Date.now(), inTurn: () => false }), null);
		for (const task of [one, two, three]) {
			const taskId = task.id;
			const claimed = await worker({ action: 'claim', taskId, expectedRevision: 1 });
			if (task === one) assert.equal(progress().goals[0].advice.text, pmoAdvice.text);
			const submit = expectedRevision => worker({ action: 'submit', taskId, expectedRevision, summary: 'Done', evidence: ['proof.txt'] });
			let submitted = await submit(claimed.task.revision);
			assert.equal(progress().focus, taskId);
			if (task === one) {
				const changes = await command('task.request_changes', { taskId, expectedRevision: submitted.task.revision, note: 'Missing source for item 1' });
				assert.equal(progress().goals[0].blocker.detail, 'Missing source for item 1');
				assert.equal(progress().goals[0].advice, undefined);
				submitted = await submit(changes.task.revision);
			}
			await command('task.accept', { taskId, expectedRevision: submitted.task.revision });
			const event = { type: 'task/accepted', payload: { taskId }, seq: service.state.lastSeq };
			const next = planWakes(service.state, { event }).filter(wake => wake.reason === 'task_assigned');
			assert.deepEqual(next.map(wake => wake.taskId), progress().focus ? [progress().focus] : []);
			if (task === two) assert.equal(progress().completed, 1);
		}
		assert.equal(progress().focus, null);
		assert.equal(progress().completed, 2);
		assert.deepEqual(fold(service.ledger.events).tasks, service.state.tasks);
		assert.equal(fold(service.ledger.events).goalPlanLocked, true);
		await command('project.pmo.update', { pmoAuto: true });
		const event = { type: 'task/accepted', payload: { taskId: three.id }, seq: service.state.lastSeq };
		const report = planWakes(service.state, { event }).find(wake => wake.reason === 'wave_done');
		assert.match(report.prompt, /Report each item in the goal list.*Do not start new tasks/);
		assert.equal((await service.pmoGate(projectId)).admitted, false);
		assert.equal((await lead(plan)).error.code, 'E_TASK_BLOCKED');
		assert.equal((await lead({ action: 'create', ...step('Self-started continuation') })).error.code, 'E_TASK_BLOCKED');
		await command('stream.post', { body: 'Sample another group' });
		assert.equal((await lead({ action: 'create', ...step('Skip the second-round checklist') })).error.code, 'E_INVALID_STATE');
		assert.equal((await lead(plan)).ok, true);
		assert.equal(progress().goals.length, 4);
	});
});

test('goal planning starts in parallel by global step index, explicit prerequisites unlock on acceptance, and omitted prerequisites merge all branches', async () => {
	await withTeam(async ({service, tool, as}) => {
		const command = (type, payload, actor = human) => service.dispatch({type, projectId:'prj_v', actor, payload});
		await command('member.add', {id:'writer', name:'Copywriter', kind:'agent'});
		const step = (title, assigneeId, after) => ({title, assigneeId, after, writeScopes:[title], resultDefinition:'Deliver '+title});
		const before = service.ledger.events.length;
		const result = await tool.execute({action:'plan', goals:[
			{title:'Development', steps:[step('API','coder'), step('Documentation','writer',[])]},
			{title:'Verification', steps:[step('API tests','lead',[1,1]), step('Integration','coder'), step('Delivery','lead')]},
		]}, as('s-lead'));
		assert.equal(result.ok, true, JSON.stringify(result));
		assert.equal(service.ledger.events.length, before + 1);
		const [api, docs, check, integrate] = result.tasks;
		assert.deepEqual(result.tasks.map(task => task.blockedBy), [[], [], [api.id], [docs.id,check.id], [integrate.id]]);
		const wakes = planWakes(service.state, {event:service.ledger.events.at(-1)});
		assert.deepEqual(wakes.map(wake => wake.taskId), [api.id,docs.id]);
		const act = (action, task, memberId) => command('task.'+action, {
			taskId:task.id, expectedRevision:service.state.tasks[task.id].revision,
			summary:'Submit', evidence:['result.md'], note:'Acceptance',
		}, memberId ? {kind:'agent', memberId} : human);
		await Promise.all([act('claim',api,'coder'), act('claim',docs,'writer')]);
		await act('submit',api,'coder');
		await assert.rejects(act('claim',check,'lead'), {code:'E_TASK_BLOCKED'});
		await act('accept',api);
		await act('claim',check,'lead');
		assert.equal(service.state.tasks[docs.id].status, 'in_progress');
		await act('submit',check,'lead');
		await act('accept',check);
		await assert.rejects(act('claim',integrate,'coder'), {code:'E_TASK_BLOCKED'});
		await act('submit',docs,'writer');
		await act('accept',docs);
		await act('claim',integrate,'coder');
		assert.deepEqual(fold(service.ledger.events).tasks, service.state.tasks);
	});
});

test('planning rejects invalid prerequisites without recording the batch, and same-person and write conflicts wait only on actually related branches', async () => {
	await withTeam(async ({service}) => {
		const command = (type, payload) => service.dispatch({type, projectId:'prj_v', actor:human, payload});
		for (const id of ['web','api']) await command('member.add',{id,name:id,kind:'agent'});
		const step = (title, assigneeId, scope, after) => ({title, assigneeId, writeScopes:[scope], resultDefinition:title, after});
		const plan = steps => command('project.plan', {goals:[{title:'Feature integration', steps}]});
		const one = step('Prepare the API','coder','src/api/**');
		const before = service.ledger.events.length;
		for (const invalid of [null, '1', 1, [0], [-1], [1.5], ['1'], [2], [1,3]]) {
			await assert.rejects(plan([one, step('Page','web','web/',invalid)]), {code:'E_INVALID_ARGUMENT'});
		}
		assert.equal(service.ledger.events.length, before);
		assert.deepEqual(service.state.tasks,{});
		const {tasks} = await plan([one, step('Page','web','web/',[]), step('Complete the API','api','SRC/API/user.js',[]),
			step('Update docs','coder','README.md',[]), step('Wire up','lead','web/app.js',[3]),
			step('Verify','lead','checks',[]), step('Acceptance','coder','test')]);
		const [a,b,c,d,e,f] = tasks;
		assert.deepEqual(tasks.map(task=>task.blockedBy), [[],[],[a.id],[a.id],[b.id,c.id],[e.id],[d.id,f.id]]);
	});
});

test('planning checks size and active status first; an oversized flow or an invalid preview leaves no partial path', async t => {
	await withTeam(async ({service})=>{
		const command = (type,payload) => service.dispatch({type,projectId:'prj_v',actor:human,payload});
		const options = () => service.bootstrap('prj_v').planOptions;
		const plan = steps => command('project.plan',{goals:[{title:'A verifiable goal',steps}]});
		const step = {title:'Record reproduction steps',assigneeId:'coder',resultDefinition:'Give the operation and expected result'};
		const { limits, assignees } = options();
		assert.deepEqual(assignees,['lead','coder']);
		const seq = service.state.lastSeq;
		await assert.rejects(plan(Array(limits.steps+1).fill(step)), /split the flow/);
		await assert.rejects(plan(Array.from({length:8},(_,i)=>({...step,title:'Step '+i,resultDefinition:'🎯'.repeat(limits.result)}))), /split the flow/);
		// The origin reference appears once in the request but is persisted with every card. An oversized batch must not enter per-card staging.
		const create = t.mock.method(TeamService.prototype, 'createTask');
		const goals = [{ title:'Re-verify', steps:[step,{...step,title:'Verify the fix'}] }];
		const originRefs = ['evt_' + 'a'.repeat(limits.bytes / 2)];
		await assert.rejects(command('project.plan',{goals,originRefs}), /split the flow/);
		assert.equal(create.mock.callCount(),0);
		assert.deepEqual(service.state.tasks,{});
		assert.equal(service.state.lastSeq,seq);
		await command('member.fail',{memberId:'coder',reason:'Model unavailable'});
		assert.deepEqual(options().assignees,['lead']);
		await assert.rejects(plan([{...step,assigneeId:'lead'},step]), /unavailable/);
		assert.equal(service.state.lastSeq,seq+1);
		assert.deepEqual(service.state.tasks,{});
	});
});

test('manual workbench orchestration wakes only the current executor, cross-member rework is re-verified before handoff, and replay keeps the wrap-up', async () => {
	await withTeam(async ({ service, tool, as }) => {
		const projectId = 'prj_v';
		const command = (type, payload) => service.dispatch({ type, projectId, actor: human, payload });
		await command('member.add', { id: 'qa', name: 'Baiyan', role: 'QA Acceptor', kind: 'agent' });
		await command('member.bind', { memberId: 'qa', sessionId: 's-qa' });
		const steps = ['Reproduce registration failure', 'Fix and test', 'Summarize results'].map((title, i) => ({
			title, resultDefinition: title, assigneeId: i === 1 ? 'coder' : 'lead',
		}));
		const plan = () => command('project.plan', { goals: [{ title: 'Registration', steps }] });
		const { tasks } = await plan();
		const seq = service.state.lastSeq;
		await assert.rejects(plan, { code: 'E_CONFLICT' });
		assert.equal(service.state.lastSeq, seq);
		const progress = () => service.bootstrap(projectId).goalProgress;
		const wakes = (options, event = service.ledger.events.at(-1)) => planWakes(service.state, { event }, {}, options)
			.map(wake => [wake.reason, wake.memberId, wake.taskId]);
		const startup = () => wakes({}, { type: 'team/startup' });
		const dispatchable = () => Object.values(service.state.tasks).flatMap(task => {
			const member = planDispatch(task, service.state, { now: Date.now(), inTurn: () => false });
			return member ? [[task.id, member]] : [];
		});
		assert.deepEqual(wakes(), [['task_assigned', 'lead', tasks[0].id]]);
		for (const [i, { id: taskId, assigneeId }] of tasks.entries()) {
			assert.deepEqual(dispatchable(), [[taskId, assigneeId]]);
			const queued = (reason, memberId = assigneeId) => canDeliverWake(service.state, { reason, memberId, taskId });
			assert.equal(queued('task_created', 'lead'), false, 'discard duplicate pre-upgrade owner notices');
			if (i > 0) {
				const dispatch = { type: 'pmo/dispatch', payload: { taskId, completedId: tasks[i - 1].id } };
				assert.deepEqual(wakes({}, dispatch), [['pmo_dispatch', assigneeId, taskId]]);
			}
			const act = async (member, action, payload) => {
				const result = await tool.execute({
					action, taskId, expectedRevision: service.state.tasks[taskId].revision, ...payload,
				}, as('s-' + member));
				assert.equal(result.ok, true, result.error?.message);
			};
			const submit = async () => {
				await act(assigneeId, 'submit', { summary: steps[i].title, evidence: ['result.md'] });
				assert.deepEqual(dispatchable(), []);
				assert.equal(queued('startup_resume'), false);
				assert.deepEqual(wakes(), [['review_requested', 'qa', taskId]]);
				assert.deepEqual(startup(), wakes());
			};
			assert.deepEqual(startup(), [['startup_resume', assigneeId, taskId]]);
			await act(assigneeId, 'claim');
			assert.equal(queued('task_assigned'), false);
			assert.equal(queued('pmo_dispatch'), false);
			await submit();
			if (assigneeId === 'coder') {
				await act('qa', 'requestChanges', { note: 'Add regression tests' });
				assert.equal(queued('review_requested', 'qa'), false);
				assert.deepEqual(wakes(), [['changes_requested', 'coder', taskId]]);
				assert.deepEqual(dispatchable(), []);
				assert.equal(progress().focus, taskId);
				await submit();
				assert.equal(queued('changes_requested'), false);
			}
			await act('qa', 'accept', { note: 'Review passed' });
			assert.equal(progress().focus, tasks[i + 1]?.id ?? null);
			const expected = i === tasks.length - 1 ? [['wave_done', 'lead', taskId]] : [];
			assert.deepEqual(wakes(), expected);
			assert.deepEqual(wakes({ reflect: true }), [['reflection_requested', assigneeId, taskId], ...expected]);
		}
		assert.deepEqual(dispatchable(), []);
		assert.equal(progress().completed, 1);
		assert.deepEqual(progress().goals[0].taskIds, tasks.map(task => task.id));
		const restored = fold(service.ledger.events);
		assert.equal(restored.tasks[tasks[1].id].reviewRound, 2);
		assert.deepEqual(planWakes(restored, { event: { type: 'team/startup' } }), []);
	});
});

test('say attaches only real task ids as cards', async () => {
	await withTeam(async ({ service, tool, as }) => {
		const created = await tool.execute({ action: 'create', title: '3 sorting algorithms', resultDefinition: 'node test.js all pass', ownerId: 'coder' }, as('s-lead'));
		const said = await tool.execute({ action: 'say', body: 'Assigned Xuance to implement', taskIds: [created.task.id, 'tsk_missing', created.task.id] }, as('s-lead'));
		assert.equal(said.ok, true);
		assert.deepEqual(service.state.stream.at(-1).taskIds, [created.task.id]);
	});
});

test('the last acceptance on the board wakes the PMO to report back; earlier ones do not', async () => {
	await withTeam(async ({ service, tool, as }) => {
		const first = await tool.execute({ action: 'create', title: 'A', resultDefinition: 'x', ownerId: 'coder' }, as('s-lead'));
		const second = await tool.execute({ action: 'create', title: 'B', resultDefinition: 'x', ownerId: 'coder' }, as('s-lead'));
		const finish = async (task) => {
			const claimed = await tool.execute({ action: 'claim', taskId: task.id, expectedRevision: task.revision }, as('s-coder'));
			const submitted = await tool.execute({ action: 'submit', taskId: task.id, expectedRevision: claimed.task.revision, summary: 'done', evidence: ['node test.js'] }, as('s-coder'));
			const accepted = await service.dispatch({ type: 'task.accept', actor: human, projectId: 'prj_v', payload: { taskId: task.id, expectedRevision: submitted.task.revision } });
			return planWakes(service.state, { event: { type: 'task/accepted', payload: { taskId: task.id }, seq: service.state.lastSeq }, task: accepted.task }, {});
		};
		const afterFirst = await finish(first.task);
		assert.equal(afterFirst.some((plan) => plan.reason === 'wave_done'), false, 'B is still open');
		const afterSecond = await finish(second.task);
		const report = afterSecond.find((plan) => plan.reason === 'wave_done');
		assert.equal(report?.memberId, 'lead');
		const prompt = describeWake(report, service.state);
		assert.match(prompt, /action=say/);
		// il2c 11-16: the old prompt "only report; do not start new tasks this turn" plus wave_done consuming new progress = the board idled for 7 hours.
		// With auto-advance on, decide the next step in the same turn after reporting (the card-creation gate enforces the budget).
		assert.match(prompt, /decide the next step in the same turn/);
		assert.match(prompt, /do not postpone the next step to a future time or wait for the Human to say "continue"/);
		assert.doesNotMatch(prompt, /Do not start new tasks this turn/);
		// Auto-advance off: only report and state the recommendation, leaving the decision to the Human.
		await service.dispatch({ type: 'project.pmo.update', actor: human, projectId: 'prj_v', payload: { projectId: 'prj_v', pmoAuto: false } });
		const replanned = planWakes(service.state, { event: { type: 'task/accepted', payload: { taskId: second.task.id }, seq: service.state.lastSeq } }, {});
		const manual = describeWake(replanned.find((plan) => plan.reason === 'wave_done'), service.state);
		assert.match(manual, /PMO auto-advance is off/);
		assert.doesNotMatch(manual, /decide the next step in the same turn/);
	});
});

test('a Human message no longer forces a Task: the PMO decides between answering and opening cards', async () => {
	await withTeam(async ({ service }) => {
		const posted = await service.dispatch({ type: 'stream.post', actor: human, payload: { body: 'Are you there?' } });
		const plans = planWakes(service.state, { event: { type: 'stream/posted', payload: posted.entry, seq: posted.entry.seq } }, {});
		const wake = plans.find((plan) => plan.reason === 'human_message');
		assert.equal(wake.memberId, 'lead');
		const prompt = wake.prompt ?? describeWake(wake, service.state);
		assert.doesNotMatch(prompt, /must.*create at least one Task/);
		assert.match(prompt, /do not create cards/);
		assert.match(prompt, /action=say/);
	});
});

test('a member Human @-mentioned answers that mention once in the Main stream, then the floor returns to the PMO (il2c 11-17 21:44)', async () => {
	// il2c 11-17 21:44: the Human sent "@Teacher Tony hi"; Teacher Tony was woken directly, but say was rejected, so Moyuan had to post on its behalf.
	await withTeam(async ({ service, tool, as }) => {
		await service.dispatch({ type: 'stream.post', actor: human, projectId: 'prj_v', payload: { body: '@Xuance hi, how is progress?' } });
		const answered = await tool.execute({ action: 'say', body: 'Working on #3, submitting tonight.' }, as('s-coder'));
		assert.equal(answered.ok, true);
		assert.deepEqual([service.state.stream.at(-1).authorId, service.state.stream.at(-1).kind], ['coder', 'milestone']);
		const again = await tool.execute({ action: 'say', body: 'One more point' }, as('s-coder'));
		assert.equal(again.ok, false);
		assert.match(again.error.message, /@-mentioned/);
		// The next mention grants one more reply; ordinary Human messages without a mention grant no speaking right.
		await service.dispatch({ type: 'stream.post', actor: human, projectId: 'prj_v', payload: { body: 'Thanks everyone' } });
		assert.equal((await tool.execute({ action: 'say', body: 'You are welcome' }, as('s-coder'))).ok, false);
		await service.dispatch({ type: 'stream.post', actor: human, projectId: 'prj_v', payload: { body: '@Xuance please confirm again' } });
		assert.equal((await tool.execute({ action: 'say', body: 'Confirmed, submitting tonight.' }, as('s-coder'))).ok, true);
		assert.equal((await tool.execute({ action: 'say', body: 'Speaking as usual' }, as('s-lead'))).ok, true);
	});
});
