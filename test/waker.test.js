import test from 'node:test';
import assert from 'node:assert/strict';
import { canDeliverWake, deliverByMember, describeWake, planWakes } from '../lib/host/waker.js';
import { TASK_BATCH_EVENT, applyEvent } from '../lib/ledger/fold.js';
import { createTeamTool } from '../lib/host/member-tools.js';

const state = {
	members: {
		h1: { id: 'h1', name: 'Human', kind: 'human', status: 'idle' },
		a1: { id: 'a1', name: 'Shenzhou', kind: 'agent', status: 'running', sessionId: 's1' },
		a2: { id: 'a2', name: 'Linlan', kind: 'agent', status: 'idle', sessionId: 's2' },
		a3: { id: 'a3', name: 'Former member', kind: 'agent', status: 'retired', sessionId: 's3' },
	},
	tasks: {
		t1: { id: 't1', number: 1, title: 'Fix the regression', status: 'pending', ownerId: 'a1', assigneeId: null },
		t2: { id: 't2', number: 2, title: 'Acceptance review', status: 'pending_acceptance', ownerId: 'a1', assigneeId: 'a2' },
	},
	inbox: {},
	projects: { p1: { id: 'p1', ownerMemberId: 'a1' } },
};

test('task creation wakes the Agent owner but not Human or retired', () => {
	const plans = planWakes(state, { task: { ...state.tasks.t1 } }, {});
	assert.deepEqual(plans.map((item) => [item.memberId, item.reason]), [['a1', 'task_created']]);
	const humanOwned = planWakes({ ...state, tasks: { ...state.tasks, t1: { ...state.tasks.t1, ownerId: 'h1' } } }, { task: { ...state.tasks.t1, ownerId: 'h1' } }, {});
	assert.equal(humanOwned.length, 0);
});

test('assignment and submission wake the responsible Agent', () => {
	const assignedState = {
		...state,
		tasks: { ...state.tasks, t1: { ...state.tasks.t1, assigneeId: 'a2' }, t2: { ...state.tasks.t2, status: 'done' } },
	};
	const assigned = planWakes(assignedState, { event: { type: 'task/assigned', seq: 4, payload: { taskId: 't1', assigneeId: 'a2' } } }, {});
	assert.deepEqual(assigned.map((item) => [item.memberId, item.reason]), [['a2', 'task_assigned']]);
	const submitted = planWakes(state, { event: { type: 'task/submitted', seq: 5, payload: { taskId: 't2' } } }, {});
	// a1 is the lead: it only schedules and does not read deliverables, so submission does not ask it to review; with no other eligible reviewer, leave it to the Human.
	assert.deepEqual(submitted.map((item) => [item.memberId, item.reason]), []);
	const event = { type: 'task/changes-requested', seq: 6, at: 500, payload: { taskId: 't2', note: 'Re-run results are still missing' } };
	const returned = applyEvent(state, event);
	const changes = planWakes(returned, { event }, {});
	assert.deepEqual(changes.map((item) => [item.memberId, item.reason]), [['a2', 'changes_requested']]);
});

test('a queued rework handoff uses the current verdict, assignee and review round', async () => {
	const note = 'Attach failing test cases after re-running.'.repeat(90);
	const event = { type: 'review/changes-requested', at: 7, seq: 7, payload: { taskId: 't2', round: 2, note } };
	const pending = { ...state, tasks: { t2: { ...state.tasks.t2, blockedBy: [] } } };
	const returned = applyEvent(pending, event);
	const [plan] = planWakes(returned, { event });
	assert.equal(plan.reviewRound, 2);
	assert.ok(canDeliverWake(returned, plan));
	const prompt = describeWake(plan, returned);
	assert.ok(prompt.includes(note.slice(0, 320)));
	assert.ok(!prompt.includes(note));
	assert.match(prompt, /lastReview.note/);
	const tool = createTeamTool({ getState: () => returned });
	const context = { agent: { id: 's2' }, projectId: 'p1' };
	const detail = await tool.execute({ action: 'tasks', taskId: 't2' }, context);
	assert.equal(detail.ok, true, JSON.stringify(detail.error));
	assert.equal(detail.tasks[0].lastReview.note, note);
	const list = await tool.execute({ action: 'tasks' }, context);
	assert.ok(list.tasks.every(card => !Object.hasOwn(card, 'lastReview')));
	const changed = fields => ({ ...returned, tasks: { t2: { ...returned.tasks.t2, ...fields } } });
	const code=changed({codeDelivery:true,revision:4});
	assert.match(describeWake(plan,code),/expectedRevision=4.*No discussion record/);
	assert.ok(describeWake(plan,code).includes(note.slice(0,800)));
	assert.match(describeWake(plan,code),/See the full note in the single card/);
	assert.doesNotMatch(describeWake(plan,{...code,threads:{t2:{entries:[{body:'New constraint'}]}}}),/No discussion record/);
	assert.equal(canDeliverWake(changed({ status: 'pending_acceptance' }), plan), false);
	assert.equal(canDeliverWake(changed({ assigneeId: 'a1' }), plan), false);
	assert.equal(canDeliverWake(changed({ lastReview: { round: 3, verdict: 'changes_requested', note: 'new' } }), plan), false);
});

test('a confirmed task batch folds every card and plans the usual assignment wake once per card', () => {
	const initial = { ...state, tasks: {}, lastSeq: 1 };
	const changes = ['new-1', 'new-2'].map((taskId, index) => ({
		type: 'task/created', payload: { taskId, number: index + 1, title: 'Organize documentation', ownerId: 'h1', assigneeId: 'a2' },
	}));
	const event = { type: TASK_BATCH_EVENT, seq: 2, at: 1, actor: { kind: 'human' }, payload: { changes } };
	const next = applyEvent(initial, event);
	assert.deepEqual(Object.keys(next.tasks), ['new-1', 'new-2']);
	assert.equal(next.lastSeq, 2);
	assert.equal(applyEvent(next, event), next);
	const plans = planWakes(next, { event }, {}, { projectId: 'p1' });
	assert.deepEqual(plans.map(({ taskId, memberId, reason }) => [taskId, memberId, reason]), [
		['new-1', 'a2', 'task_assigned'], ['new-2', 'a2', 'task_assigned'],
	]);
	assert.equal(new Set(plans.map(({ key }) => key)).size, 2);
	const invalid = { ...event, payload: { changes: [...changes, { type: 'member/left-team', payload: { memberId: 'a2' } }] } };
	assert.deepEqual(applyEvent(initial, invalid).tasks, {});
	assert.deepEqual(planWakes(next, { event: invalid }), []);
});

test('a Human DM wakes exactly the target member', () => {
	const plans = planWakes(state, {
		event: { type: 'member/message', seq: 11, payload: { memberId: 'a2', authorId: 'h1', body: 'Look at #2' } },
	}, {});
	assert.deepEqual(plans.map((item) => [item.memberId, item.reason]), [['a2', 'member_message']]);
	assert.match(plans[0].prompt, /Look at #2/);
	assert.equal(plans[0].key, 'member_message:11:a2:');
});

const working = { ...state, tasks: { ...state.tasks, t2: { ...state.tasks.t2, status: 'in_progress' } } };

test('restart resumes unfinished Tasks once without timers', () => {
	const plans = planWakes(working, { event: { type: 'team/startup' } }, {});
	assert.deepEqual(plans.map((item) => [item.memberId, item.taskId, item.reason]), [
		['a1', 't1', 'startup_resume'],
		['a2', 't2', 'startup_resume'],
	]);
	assert.match(plans[0].prompt, /DSH restarted/);
	assert.ok(plans.every((item) => item.key.startsWith('startup:')));
	assert.equal(new Set(plans.map((item) => item.key)).size, plans.length, 'each recipient gets its own dedupe key');
	assert.deepEqual(planWakes(state, { event: { type: 'team/startup' } }).map(item => item.taskId), ['t1'],
		'an old submission with no independent reviewer must not restart the executor');
});

test('startup restores every outstanding review to the same QA with PMO off, once per submission', async () => {
	const qa = { id: 'qa', kind: 'agent', duty: 'qa', status: 'idle' };
	const submitted = { ...state.tasks.t2, revision: 3, qaRequired: true };
	const team = {
		...state,
		projects: { p1: { ...state.projects.p1, pmoAuto: false } },
		members: { ...state.members, qa },
		tasks: {
			t1: { ...submitted, id: 't1', number: 1, goalPath: { title: 'Parallel' } },
			t2: { ...submitted, codeDelivery: true },
			t3: { ...submitted, id: 't3', number: 3 },
			done: { ...submitted, id: 'done', status: 'done' },
			deleted: { ...submitted, id: 'deleted', tombstone: true },
		},
	};
	const plan = event => planWakes(team, { event }, {}, { projectId: 'p1' });
	const resume = () => plan({ type: 'team/startup' });
	const submit = taskId => plan({ type: 'task/submitted', seq: 42, payload: { taskId } })[0];
	const plans = resume();
	assert.deepEqual(plans.map(w => [w.memberId, w.reason, w.taskId]), [
		['qa', 'review_requested', 't1'], ['qa', 'review_requested', 't2'], ['qa', 'review_requested', 't3'],
	]);
	assert.equal(new Set(plans.map(w => w.key)).size, 3);
	for (const wake of plans) assert.equal(wake.key, submit(wake.taskId).key);
	const seen = [];
	await deliverByMember(plans, 6, async wake => {
		seen.push(wake.taskId);
		await Promise.resolve();
		assert.equal(seen.at(-1), wake.taskId);
	});
	assert.deepEqual(seen, ['t1', 't2', 't3']);
	team.tasks.t1.revision += 2;
	assert.equal(canDeliverWake(team, plans[0]), false);
	assert.notEqual(submit('t1').key, plans[0].key);
	assert.equal(resume()[0].key, submit('t1').key);
});

test('PMO review nudge wakes every QA member for a pending Task', () => {
	const reviewState = {
		...state,
		members: { ...state.members, a4: { id: 'a4', name: 'Baiyan', kind: 'agent', status: 'idle', role: 'QA Acceptor' } },
	};
	const plans = planWakes(reviewState, { event: { type: 'pmo/review', payload: { taskId: 't2', bucket: 42 } } }, {});
	assert.deepEqual(plans.map((item) => [item.memberId, item.reason]), [['a4', 'pmo_review']]);
	assert.match(plans[0].prompt, /pending_acceptance/);
});

test('PMO escalates a Task that stays in progress for 60 minutes to its owner', () => {
	const result = { event: { type: 'pmo/escalate', payload: { taskId: 't2', bucket: 42 } } };
	const plans = planWakes(working, result, {});
	assert.deepEqual(plans.map((item) => [item.memberId, item.reason]), [['a1', 'pmo_escalate']]);
	assert.match(plans[0].prompt, /split the Task/);
	assert.deepEqual(planWakes(state, result), [], 'an old submission needing Human review is not a stalled worker');
});

test('escalation also convenes the Project owner when the handoff sits elsewhere', () => {
	const handoff = {
		...state,
		members: { ...state.members, a9: { id: 'a9', name: 'Moyuan', kind: 'agent', status: 'idle', role: 'PMO Lead' } },
		projects: { p1: { id: 'p1', ownerMemberId: 'a9' } },
	};
	const plans = planWakes(handoff, { event: { type: 'pmo/escalate', payload: { taskId: 't2', bucket: 42 } } }, {});
	assert.deepEqual(plans.map((item) => [item.memberId, item.reason]).sort(), [
		['a1', 'pmo_escalate'],
		['a9', 'pmo_escalate'],
	]);
});

test('PMO heartbeat wakes the assignee to post visible progress', () => {
	const working = { ...state, tasks: { t2: { ...state.tasks.t2, status: 'in_progress' } } };
	const plans = planWakes(working, { event: { type: 'pmo/heartbeat', payload: { taskId: 't2', memberId: 'a2', bucket: 42 } } }, {});
	assert.deepEqual(plans.map((item) => [item.memberId, item.reason]), [['a2', 'pmo_heartbeat']]);
	assert.match(plans[0].prompt, /short progress note/);
	assert.equal(canDeliverWake(state, plans[0]), false, 'already submitted for acceptance: no longer nudge the executor');
});

test('while queued, ending work, disabling PMO or leaving only acceptance makes old dispatch and progress reminders invalid (#165)', () => {
	const staffing = { memberId: 'a1', reason: 'pmo_staffing' };
	const heartbeat = { memberId: 'a1', taskId: 't1', reason: 'pmo_heartbeat' };
	const resume = { ...heartbeat, reason: 'startup_resume' };
	const done = { ...state, tasks: { t1: { ...state.tasks.t1, status: 'done' } } };
	const disabled = { ...state, projects: { p1: { ...state.projects.p1, pmoAuto: false } } };
	for (const plan of [staffing, heartbeat, resume]) {
		assert.ok(canDeliverWake(state, plan));
		assert.equal(canDeliverWake(done, plan), false);
	}
	for (const plan of [staffing, heartbeat]) assert.equal(canDeliverWake(disabled, plan), false);
	assert.equal(canDeliverWake({ ...state, tasks: { t2: state.tasks.t2 } }, staffing), false);
});

test('PMO stall detection wakes the task owner and assignee', () => {
	const plans = planWakes(state, { event: { type: 'pmo/stall', payload: { taskId: 't2', bucket: 42 } } }, {});
	assert.deepEqual(plans.map((item) => [item.memberId, item.reason]), [['a1', 'pmo_stall'], ['a2', 'pmo_stall']]);
	assert.match(plans[0].prompt, /no progress for a long time/);
});

test('an empty board wakes the lead only for unhandled new progress; late meetings and duplicate deliveries become invalid', () => {
	const idle = { ...state, tasks: {}, pmoNews: true };
	const result = { event: { type: 'pmo/continue', payload: { bucket: 42 } } };
	const plans = planWakes(idle, result);
	assert.deepEqual(plans.map(item => [item.memberId, item.reason]), [['a1', 'pmo_continue']]);
	assert.match(plans[0].prompt, /next batch of Tasks/);
	assert.equal(canDeliverWake(idle, { ...plans[0], memberId:'a2', reason:'pmo_meeting' }), false);
	for (const updated of [state, { ...idle, pmoNews:false }, { ...idle, goalPlanLocked:true },
		{ ...idle, projects:{ p1:{ ...idle.projects.p1, pmoAuto:false } } }]) {
		assert.deepEqual(planWakes(updated, result), []);
		assert.equal(canDeliverWake(updated, plans[0]), false);
	}
});

test('acceptance schedules a reflection wake for the executor', () => {
	const doneState = {
		...state,
		tasks: { ...state.tasks, t2: { ...state.tasks.t2, status: 'done', assigneeId: 'a2', claimHistory: ['a2'] } },
	};
	const plans = planWakes(doneState, { event: { type: 'task/accepted', seq: 10, payload: { taskId: 't2' } } }, {});
	assert.deepEqual(plans.map((item) => [item.memberId, item.reason]), [['a2', 'reflection_requested']]);
	assert.equal(plans[0].key, 'reflection:t2:a2:');
	assert.match(plans[0].prompt, /evolve/);
});

test('a QA member is preferred as the submitted reviewer', () => {
	const qaState = {
		...state,
		members: {
			...state.members,
			a4: { id: 'a4', name: 'Guanguan', role: 'QA Quality', kind: 'agent', status: 'idle', sessionId: 's4' },
		},
		tasks: {
			...state.tasks,
			t2: { ...state.tasks.t2, assigneeId: 'a2', claimHistory: ['a1', 'a2'] },
		},
	};
	const plans = planWakes(qaState, { event: { type: 'task/submitted', seq: 8, payload: { taskId: 't2' } } }, {});
	assert.deepEqual(plans.map((item) => [item.memberId, item.reason]), [['a4', 'review_requested']]);
	assert.match(plans[0].prompt, /QA/);
});

test('thread reply wakes owner/assignee except the author', () => {
	const plans = planWakes(state, {
		event: {
			type: 'thread/posted', seq: 7,
			payload: { taskId: 't2', entry: { seq: 1, authorId: 'a1' } },
		},
	}, {});
	assert.deepEqual(plans.map((item) => [item.memberId, item.reason]), [['a2', 'thread_reply']]);
	assert.match(plans[0].prompt, /Thread/);
});

test('a Human Main-stream message wakes the Agent Project owner', () => {
	const plans = planWakes(state, {
		event: { type: 'stream/posted', seq: 9, payload: { kind: 'human_message', authorId: 'h1', body: 'Clean up the regressions' } },
	}, {});
	assert.equal(plans.length, 1);
	assert.equal(plans[0].memberId, 'a1');
	assert.equal(plans[0].reason, 'human_message');
	assert.equal(plans[0].streamSeq, 9);
	assert.match(plans[0].prompt, /Clean up the regressions/);
	assert.match(plans[0].prompt, /submit goals in one action=plan call.*steps.*unlocks only after all prerequisites pass acceptance/);
	assert.match(plans[0].prompt, /after.*\[\], \[\], \[1,2\]/);
	const schema=createTeamTool({getState:()=>state}).parameters.properties.goals.items.properties.steps.items;
	assert.equal(schema.properties.after.items.minimum,1);
});

test('slow delivery only holds its own member, other members fill free slots in order', async()=>{
	const a=Promise.withResolvers(), b=Promise.withResolvers();
	const started=[];
	const job=deliverByMember(['A','A','B','C'].map((memberId,i)=>({memberId,i})),2,async ({i})=>{
		started.push(i);
		if(i===0) await a.promise;
		if(i===2) await b.promise;
		if(i===3) return false;
	});
	assert.deepEqual(started,[0,2]);
	b.resolve();
	await new Promise(resolve=>setImmediate(resolve));
	assert.deepEqual(started,[0,2,3]);
	a.resolve();
	assert.equal(await job,false);
	assert.deepEqual(started,[0,2,3,1]);
});

test('a fast preparation cannot cut in line and a free slot immediately admits number seven',async()=>{
	const plans = Array.from({length:7},(_,i)=>({memberId:i+1}));
	const slow = Promise.withResolvers(), others = Promise.withResolvers(), first = Promise.withResolvers();
	const starts = [], preparing = [];
	const job = deliverByMember(plans, 6, async ({memberId}, inOrder)=>{
		preparing.push(memberId);
		if (memberId===1) await slow.promise;
		await inOrder();
		starts.push(memberId);
		await (memberId===1 ? first : others).promise;
	});
	await new Promise(resolve=>setImmediate(resolve));
	assert.deepEqual(preparing,[1,2,3,4,5,6]);
	assert.deepEqual(starts,[]);
	slow.resolve();
	await new Promise(resolve=>setImmediate(resolve));
	assert.deepEqual(starts,[1,2,3,4,5,6]);
	first.resolve();
	await new Promise(resolve=>setImmediate(resolve));
	assert.deepEqual(starts,[1,2,3,4,5,6,7]);
	others.resolve();
	await job;
});

test('skipping the middle of a batch does not bypass its slow predecessor or block the rest',async()=>{
	const slow = Promise.withResolvers(), starts = [];
	const job = deliverByMember(['A','B','C'].map(memberId=>({memberId})),3,async ({memberId}, inOrder)=>{
		if (memberId==='A') await slow.promise;
		if (memberId==='B') return;
		await inOrder();
		starts.push(memberId);
	});
	await new Promise(resolve=>setImmediate(resolve));
	assert.deepEqual(starts,[]);
	slow.resolve();
	await job;
	assert.deepEqual(starts,['A','C']);
});

test('startup and PMO dispatch reach all ready assignees after blocked cards, excluding unfinished joins',()=>{
	const team={...state,members:{...state.members},tasks:{}};
	for(let i=0;i<12;i++){
		const id='m'+i;
		team.members[id]={id,kind:'agent',status:'idle'};
		team.tasks[id]={...state.tasks.t1,id,assigneeId:id,goalPath:{title:'Parallel'},blockedBy:i<5?['m5','m6']:[]};
	}
	for(const event of [{type:'team/startup'},{type:'pmo/dispatch',payload:{taskIds:Object.keys(team.tasks)}}]){
		assert.deepEqual(planWakes(team,{event}).map(wake=>wake.taskId),['m5','m6','m7','m8','m9','m10','m11']);
	}
});

test('wake prompt is a Task delta, not a repeated identity block', () => {
	const customized = {
		...state,
		members: {
			...state.members,
			a1: { ...state.members.a1, name: 'Shenzhou II', role: 'Lead + QA', personality: 'Re-run first, then conclude.' },
		},
	};
	const prompt = describeWake({ memberId: 'a1', taskId: 't1', prompt: 'Team event.' }, customized);
	assert.match(prompt, /\[Shenzhou II\]/);
	assert.match(prompt, /Task boundary/);
	assert.doesNotMatch(prompt, /Re-run first/);
	assert.doesNotMatch(prompt, /You are/);
});

test('the current Task line is always attached, the thread tail only on cold paths', () => {
	// Real background: rebuilding a member session loses the conversation context, and the wake prompt has only one instruction,
	// so the member has to dig through team itself. The cold path (rebuild/no session) must hand over the Task and recent conversation;
	// on the hot path context is already in the session, so attaching it only burns tokens.
	const withThread = {
		...state,
		threads: {
			t1: {
				taskId: 't1',
				headSeq: 2,
				entries: [
					{ seq: 1, authorId: 'a1', body: 'Run the regression suite first' },
					{ seq: 2, authorId: 'a2', body: 'Reproduced: CLI arguments are parsed twice' },
				],
			},
		},
	};
	const hot = describeWake({ memberId: 'a1', taskId: 't1', prompt: 'Continue.' }, withThread);
	assert.match(hot, /\[Current Task\] #1 Fix the regression \[pending\]/);
	assert.doesNotMatch(hot, /\[Recent conversation\]/, 'a live session already holds the conversation');

	const cold = describeWake({ memberId: 'a1', taskId: 't1', prompt: 'Continue.' }, withThread, { includeThread: true });
	assert.match(cold, /\[Recent conversation\]/);
	assert.match(cold, /Shenzhou: Run the regression suite first/);
	assert.match(cold, /Linlan: Reproduced/);

	// With no taskId, add no context at all (a member-only wake).
	const memberOnly = describeWake({ memberId: 'a1', prompt: 'Check the inbox.' }, withThread, { includeThread: true });
	assert.equal(memberOnly.endsWith('Check the inbox.'), true);
	assert.doesNotMatch(memberOnly, /\[Current Task\]/);
});

test('the thread tail is bounded so a long conversation cannot flood the prompt', () => {
	const long = 'word'.repeat(400);
	const flooded = {
		...state,
		threads: {
			t1: {
				taskId: 't1',
				headSeq: 6,
				entries: [1, 2, 3, 4, 5, 6].map((seq) => ({ seq, authorId: 'a1', body: `${seq}:${long}` })),
			},
		},
	};
	const prompt = describeWake({ memberId: 'a1', taskId: 't1', prompt: 'Continue.' }, flooded, { includeThread: true });
	assert.equal(prompt.includes('1:'), false, 'only the last entries survive');
	assert.equal(prompt.includes('4:'), true);
	// Body truncates to 120 characters (including the ellipsis)
	const lines = prompt.split('\n').filter((line) => line.startsWith('- '));
	assert.equal(lines.length, 3);
	assert.ok(lines.every((line) => line.length <= 140), `line too long: ${lines[0].length}`);
});

test('no wake is planned for a member who authored a thread reply', () => {	const plans = planWakes(state, {
		event: { type: 'thread/posted', seq: 8, payload: { taskId: 't1', entry: { seq: 1, authorId: 'a1' } } },
	}, { agentId: 'a1' });
	assert.equal(plans.length, 0);
});

test('PMO review never wakes the assignee or someone who already claimed the Task', () => {
	const reviewState = {
		...state,
		members: {
			...state.members,
			a4: { id: 'a4', name: 'Baiyan', kind: 'agent', status: 'idle', role: 'QA Acceptor' },
			a5: { id: 'a5', name: 'Former QA', kind: 'agent', status: 'idle', role: 'QA Acceptor' },
		},
		tasks: {
			...state.tasks,
			t2: { ...state.tasks.t2, assigneeId: 'a4', claimHistory: ['a5'] },
		},
	};
	const plans = planWakes(reviewState, { event: { type: 'pmo/review', payload: { taskId: 't2', bucket: 42 } } }, {});
	// #18: a pending-acceptance card with qaRequired=false must still be nudged — call the first eligible reviewer (same rule as review_requested on submit).
	assert.deepEqual(plans.map((item) => item.memberId), ['a2'], 'the first eligible reviewer, never the assignee, a past claimer or the lead (a1)');
	const qa = { ...reviewState, tasks: { ...reviewState.tasks, t2: { ...reviewState.tasks.t2, qaRequired: true } } };
	const qaPlans = planWakes(qa, { event: { type: 'pmo/review', payload: { taskId: 't2', bucket: 42 } } }, {});
	assert.deepEqual(qaPlans.map((item) => item.memberId), [], 'QA card: nobody left to review without self-review');
});

test('#18 thread replies on a closed card wake nobody; the flat ledger author is not woken by their own reply', () => {
	const closed = { ...state, tasks: { ...state.tasks, t2: { ...state.tasks.t2, status: 'done' } } };
	assert.deepEqual(planWakes(closed, { event: { type: 'thread/posted', seq: 30, payload: { taskId: 't2', seq: 9, authorId: 'h1' } } }, {}), []);
	const cancelled = { ...state, tasks: { ...state.tasks, t2: { ...state.tasks.t2, status: 'cancelled' } } };
	assert.deepEqual(planWakes(cancelled, { event: { type: 'thread/posted', seq: 31, payload: { taskId: 't2', seq: 9, authorId: 'h1' } } }, {}), []);
	// Ledger shape: flat authorId, with no actor (for example, replayed via the ledger event path).
	const open = planWakes(state, { event: { type: 'thread/posted', seq: 32, payload: { taskId: 't2', seq: 9, authorId: 'a2' } } }, {});
	assert.deepEqual(open.map((item) => [item.memberId, item.reason]), [['a1', 'thread_reply']]);
});

test('an inbox item wakes its member using the flat ledger payload', () => {
	// The ledger actually writes a flat payload (itemId/memberId/ref), not a nested payload.item.
	const plans = planWakes(state, {
		event: { type: 'inbox/item-created', seq: 31, payload: { itemId: 'inb_1', memberId: 'a2', kind: 'decision', ref: { taskId: 't1' } } },
	}, {});
	assert.deepEqual(plans.map((item) => [item.memberId, item.taskId, item.reason]), [['a2', 't1', 'inbox']]);
	assert.equal(plans[0].key, 'inbox:inb_1:a2:');
});

test('a route change wakes the member and rebuilds the session, even when it failed', () => {
	// Real incident: after switching a member's provider/model to qwen it still used deepseek-official (missing key),
	// and failed members were not woken automatically, so "change the model" never took effect.
	const failed = {
		...state,
		members: { ...state.members, a1: { ...state.members.a1, status: 'failed' } },
	};
	const plans = planWakes(failed, {
		event: { type: 'member/config-updated', seq: 30, payload: { memberId: 'a1', routeChanged: true } },
	}, {});
	assert.equal(plans.length, 1);
	assert.equal(plans[0].memberId, 'a1');
	assert.equal(plans[0].reason, 'route_changed');
	assert.match(plans[0].prompt, /Model\/provider switched/);

	// Non-route changes (e.g. only changing the orchestration budget) do not wake: avoid rebuilding the session on every config change.
	const quiet = planWakes(failed, {
		event: { type: 'member/config-updated', seq: 31, payload: { memberId: 'a1', routeChanged: false } },
	}, {});
	assert.equal(quiet.length, 0);

	// Retired members are not revived by a config change.
	const retired = { ...state, members: { ...state.members, a1: { ...state.members.a1, status: 'retired' } } };
	assert.equal(planWakes(retired, {
		event: { type: 'member/config-updated', seq: 32, payload: { memberId: 'a1', routeChanged: true } },
	}, {}).length, 0);
});

test('a route change on an idle member only marks it stale: no wake without unfinished work', () => {
	// r08: after a fresh install, changing the model uniformly activated 6 idle members once each for route_changed, burning sessions doing nothing.
	const idle = { ...state, tasks: {} };
	const plans = planWakes(idle, {
		event: { type: 'member/config-updated', seq: 40, payload: { memberId: 'a1', routeChanged: true } },
	}, {});
	assert.deepEqual(plans, []);
});

test('no PMO meeting without a wakeable owner', () => {
	// r13: after the PMO (owner) failed AUTH, timed advancement still pulled the remaining members into a meeting — nobody to lead it and nobody to close it out.
	const ownerFailed = {
		...state,
		tasks: {},
		members: { ...state.members, a1: { ...state.members.a1, status: 'failed' } },
	};
	const plans = planWakes(ownerFailed, { event: { type: 'pmo/continue', seq: 50, payload: { bucket: 1 } } }, {});
	assert.deepEqual(plans, []);
	const healthy = planWakes({ ...state, tasks: {} }, { event: { type: 'pmo/continue', seq: 51, payload: { bucket: 2 } } }, {});
	assert.equal(healthy.find((plan) => plan.memberId === 'a1')?.reason, 'pmo_continue');
});
