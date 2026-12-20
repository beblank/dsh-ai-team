import test from 'node:test';
import assert from 'node:assert/strict';
import { canDeliverWake, deliverByMember, describeWake, planWakes } from '../lib/host/waker.js';
import { TASK_BATCH_EVENT, applyEvent } from '../lib/ledger/fold.js';
import { createTeamTool } from '../lib/host/member-tools.js';

const state = {
	members: {
		h1: { id: 'h1', name: 'Human', kind: 'human', status: 'idle' },
		a1: { id: 'a1', name: '沈舟', kind: 'agent', status: 'running', sessionId: 's1' },
		a2: { id: 'a2', name: '林岚', kind: 'agent', status: 'idle', sessionId: 's2' },
		a3: { id: 'a3', name: '旧成员', kind: 'agent', status: 'retired', sessionId: 's3' },
	},
	tasks: {
		t1: { id: 't1', number: 1, title: '修回归', status: 'pending', ownerId: 'a1', assigneeId: null },
		t2: { id: 't2', number: 2, title: '验收', status: 'pending_acceptance', ownerId: 'a1', assigneeId: 'a2' },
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
	// a1 是主理人：只调度、不看产出，提交后不叫它验收；队里没有别的合格验收人就留给 Human。
	assert.deepEqual(submitted.map((item) => [item.memberId, item.reason]), []);
	const event = { type: 'task/changes-requested', seq: 6, at: 500, payload: { taskId: 't2', note: '还缺复跑结果' } };
	const returned = applyEvent(state, event);
	const changes = planWakes(returned, { event }, {});
	assert.deepEqual(changes.map((item) => [item.memberId, item.reason]), [['a2', 'changes_requested']]);
});

test('a queued rework handoff uses the current verdict, assignee and review round', async () => {
	const note = '复跑后附失败用例。'.repeat(90);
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
	assert.match(describeWake(plan,code),/expectedRevision=4.*无讨论记录/);
	assert.ok(describeWake(plan,code).includes(note.slice(0,800)));
	assert.match(describeWake(plan,code),/完整意见见单卡/);
	assert.doesNotMatch(describeWake(plan,{...code,threads:{t2:{entries:[{body:'新约束'}]}}}),/无讨论记录/);
	assert.equal(canDeliverWake(changed({ status: 'pending_acceptance' }), plan), false);
	assert.equal(canDeliverWake(changed({ assigneeId: 'a1' }), plan), false);
	assert.equal(canDeliverWake(changed({ lastReview: { round: 3, verdict: 'changes_requested', note: 'new' } }), plan), false);
});

test('a confirmed task batch folds every card and plans the usual assignment wake once per card', () => {
	const initial = { ...state, tasks: {}, lastSeq: 1 };
	const changes = ['new-1', 'new-2'].map((taskId, index) => ({
		type: 'task/created', payload: { taskId, number: index + 1, title: '整理文档', ownerId: 'h1', assigneeId: 'a2' },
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
		event: { type: 'member/message', seq: 11, payload: { memberId: 'a2', authorId: 'h1', body: '看一下 #2' } },
	}, {});
	assert.deepEqual(plans.map((item) => [item.memberId, item.reason]), [['a2', 'member_message']]);
	assert.match(plans[0].prompt, /看一下 #2/);
	assert.equal(plans[0].key, 'member_message:11:a2:');
});

const working = { ...state, tasks: { ...state.tasks, t2: { ...state.tasks.t2, status: 'in_progress' } } };

test('restart resumes unfinished Tasks once without timers', () => {
	const plans = planWakes(working, { event: { type: 'team/startup' } }, {});
	assert.deepEqual(plans.map((item) => [item.memberId, item.taskId, item.reason]), [
		['a1', 't1', 'startup_resume'],
		['a2', 't2', 'startup_resume'],
	]);
	assert.match(plans[0].prompt, /DSH 已重启/);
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
			t1: { ...submitted, id: 't1', number: 1, goalPath: { title: '并行' } },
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
		members: { ...state.members, a4: { id: 'a4', name: '白砚', kind: 'agent', status: 'idle', role: '验收' } },
	};
	const plans = planWakes(reviewState, { event: { type: 'pmo/review', payload: { taskId: 't2', bucket: 42 } } }, {});
	assert.deepEqual(plans.map((item) => [item.memberId, item.reason]), [['a4', 'pmo_review']]);
	assert.match(plans[0].prompt, /pending_acceptance/);
});

test('PMO escalates a Task that stays in progress for 60 minutes to its owner', () => {
	const result = { event: { type: 'pmo/escalate', payload: { taskId: 't2', bucket: 42 } } };
	const plans = planWakes(working, result, {});
	assert.deepEqual(plans.map((item) => [item.memberId, item.reason]), [['a1', 'pmo_escalate']]);
	assert.match(plans[0].prompt, /拆分 Task/);
	assert.deepEqual(planWakes(state, result), [], 'an old submission needing Human review is not a stalled worker');
});

test('escalation also convenes the Project owner when the handoff sits elsewhere', () => {
	const handoff = {
		...state,
		members: { ...state.members, a9: { id: 'a9', name: '墨渊', kind: 'agent', status: 'idle', role: '主理人' } },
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
	assert.match(plans[0].prompt, /简短进度/);
	assert.equal(canDeliverWake(state, plans[0]), false, '已交验，不再催执行人');
});

test('排队期间收尾、停用 PMO 或只剩验收时，旧派活与进度提醒失效（#165）', () => {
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
	assert.match(plans[0].prompt, /长时间没有新进展/);
});

test('空看板只为尚未处理的新进展唤醒主理人，迟到的会议和重复投递失效', () => {
	const idle = { ...state, tasks: {}, pmoNews: true };
	const result = { event: { type: 'pmo/continue', payload: { bucket: 42 } } };
	const plans = planWakes(idle, result);
	assert.deepEqual(plans.map(item => [item.memberId, item.reason]), [['a1', 'pmo_continue']]);
	assert.match(plans[0].prompt, /下一批 Task/);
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
			a4: { id: 'a4', name: '关关', role: 'QA 质量', kind: 'agent', status: 'idle', sessionId: 's4' },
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
		event: { type: 'stream/posted', seq: 9, payload: { kind: 'human_message', authorId: 'h1', body: '把回归清干净' } },
	}, {});
	assert.equal(plans.length, 1);
	assert.equal(plans[0].memberId, 'a1');
	assert.equal(plans[0].reason, 'human_message');
	assert.equal(plans[0].streamSeq, 9);
	assert.match(plans[0].prompt, /把回归清干净/);
	assert.match(plans[0].prompt, /action=plan.*goals.*steps.*验收后才解锁/);
	assert.match(plans[0].prompt, /after.*\[\]、\[\]、\[1,2\]/);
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
		team.tasks[id]={...state.tasks.t1,id,assigneeId:id,goalPath:{title:'并行'},blockedBy:i<5?['m5','m6']:[]};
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
			a1: { ...state.members.a1, name: '沈舟·二', role: 'Lead + QA', personality: '先复跑，再下结论。' },
		},
	};
	const prompt = describeWake({ memberId: 'a1', taskId: 't1', prompt: 'Team event.' }, customized);
	assert.match(prompt, /\[沈舟·二\]/);
	assert.match(prompt, /Task 边界/);
	assert.doesNotMatch(prompt, /先复跑/);
	assert.doesNotMatch(prompt, /你是/);
});

test('the current Task line is always attached, the thread tail only on cold paths', () => {
	// 实机背景：成员会话每次重建都会丢对话上下文，唤醒提示词里只有一句指令，
	// 成员只能自己去 team 里翻。冷路径（重建/无会话）必须把 Task 与最近对话递到手上；
	// 热路径上下文已在会话里，附上去只是白烧 token。
	const withThread = {
		...state,
		threads: {
			t1: {
				taskId: 't1',
				headSeq: 2,
				entries: [
					{ seq: 1, authorId: 'a1', body: '先把回归跑一遍' },
					{ seq: 2, authorId: 'a2', body: '已复现：CLI 参数被二次解析' },
				],
			},
		},
	};
	const hot = describeWake({ memberId: 'a1', taskId: 't1', prompt: '继续。' }, withThread);
	assert.match(hot, /【当前 Task】#1 修回归 \[pending\]/);
	assert.doesNotMatch(hot, /【最近对话】/, 'a live session already holds the conversation');

	const cold = describeWake({ memberId: 'a1', taskId: 't1', prompt: '继续。' }, withThread, { includeThread: true });
	assert.match(cold, /【最近对话】/);
	assert.match(cold, /沈舟：先把回归跑一遍/);
	assert.match(cold, /林岚：已复现/);

	// 没有 taskId 时不加任何上下文（纯成员级唤醒）。
	const memberOnly = describeWake({ memberId: 'a1', prompt: '看一下收件箱。' }, withThread, { includeThread: true });
	assert.equal(memberOnly.endsWith('看一下收件箱。'), true);
	assert.doesNotMatch(memberOnly, /【当前 Task】/);
});

test('the thread tail is bounded so a long conversation cannot flood the prompt', () => {
	const long = '词'.repeat(400);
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
	const prompt = describeWake({ memberId: 'a1', taskId: 't1', prompt: '继续。' }, flooded, { includeThread: true });
	assert.equal(prompt.includes('1:'), false, 'only the last entries survive');
	assert.equal(prompt.includes('4:'), true);
	// 正文截断到 120 字（含省略号）
	const lines = prompt.split('\n').filter((line) => line.startsWith('- '));
	assert.equal(lines.length, 3);
	assert.ok(lines.every((line) => line.length <= 130), `line too long: ${lines[0].length}`);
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
			a4: { id: 'a4', name: '白砚', kind: 'agent', status: 'idle', role: '验收' },
			a5: { id: 'a5', name: '旧验收', kind: 'agent', status: 'idle', role: '验收' },
		},
		tasks: {
			...state.tasks,
			t2: { ...state.tasks.t2, assigneeId: 'a4', claimHistory: ['a5'] },
		},
	};
	const plans = planWakes(reviewState, { event: { type: 'pmo/review', payload: { taskId: 't2', bucket: 42 } } }, {});
	// #18：qaRequired=false 的待验收卡也要催——叫排名第一的合格验收人（与提交时 review_requested 同口径）。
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
	// 账本形状：扁平 authorId，且没有 actor（例如由 ledger 事件路径回放）。
	const open = planWakes(state, { event: { type: 'thread/posted', seq: 32, payload: { taskId: 't2', seq: 9, authorId: 'a2' } } }, {});
	assert.deepEqual(open.map((item) => [item.memberId, item.reason]), [['a1', 'thread_reply']]);
});

test('an inbox item wakes its member using the flat ledger payload', () => {
	// 账本实际写的是扁平载荷（itemId/memberId/ref），不是嵌套的 payload.item。
	const plans = planWakes(state, {
		event: { type: 'inbox/item-created', seq: 31, payload: { itemId: 'inb_1', memberId: 'a2', kind: 'decision', ref: { taskId: 't1' } } },
	}, {});
	assert.deepEqual(plans.map((item) => [item.memberId, item.taskId, item.reason]), [['a2', 't1', 'inbox']]);
	assert.equal(plans[0].key, 'inbox:inb_1:a2:');
});

test('a route change wakes the member and rebuilds the session, even when it failed', () => {
	// 实机事故：成员 provider/model 改到 qwen 后仍在用 deepseek-official（缺 key），
	// 而且失败成员不会被自动唤醒，于是「改完模型」永远不生效。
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
	assert.match(plans[0].prompt, /模型\/提供方已切换/);

	// 非路由变更（例如只改编排预算）不唤醒：避免每次改配置都重建会话。
	const quiet = planWakes(failed, {
		event: { type: 'member/config-updated', seq: 31, payload: { memberId: 'a1', routeChanged: false } },
	}, {});
	assert.equal(quiet.length, 0);

	// 退役成员不因配置变更被复活。
	const retired = { ...state, members: { ...state.members, a1: { ...state.members.a1, status: 'retired' } } };
	assert.equal(planWakes(retired, {
		event: { type: 'member/config-updated', seq: 32, payload: { memberId: 'a1', routeChanged: true } },
	}, {}).length, 0);
});

test('a route change on an idle member only marks it stale: no wake without unfinished work', () => {
	// r08：初装后统一改模型，6 个空闲成员各被 route_changed 激活一次，空转烧会话。
	const idle = { ...state, tasks: {} };
	const plans = planWakes(idle, {
		event: { type: 'member/config-updated', seq: 40, payload: { memberId: 'a1', routeChanged: true } },
	}, {});
	assert.deepEqual(plans, []);
});

test('no PMO meeting without a wakeable owner', () => {
	// r13：PMO（owner）AUTH 失败后，定时推进仍把其余成员拉进会议——没人主持、没人收口。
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
