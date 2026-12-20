import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { TeamService } from '../lib/host/service.js';
import { openLedger } from '../lib/ledger/writer.js';
import { pairedReviewer } from '../lib/domain/policy.js';
import { ERRORS } from '../lib/domain/errors.js';
import { canDeliverWake, planWakes } from '../lib/host/waker.js';
import { taskCard, quadrantsView } from '../lib/host/views.js';
import { planStaffingAdvice, planTaskNudges } from '../lib/host/pmo.js';

const projectId = 'prj_review';
const item = '核对交付结果';
const checks = [{ item, passed: true }];
const actor = memberId => ({ kind: memberId === 'h' ? 'human' : 'agent', memberId });

async function project(t, workers, reviewers = ['qa1']) {
	const dir = mkdtempSync(join(tmpdir(), 'ai-team-review-'));
	let ledger, service;
	const time = Date.now();
	const busy = new Set();
	const restart = () => {
		ledger?.close();
		ledger = openLedger({ dir, projectId, fsync: false });
		service = new TeamService({ ledger, now: () => time });
		service.inTurn = sessionId => busy.has(sessionId);
	};
	t.after(() => { ledger.close(); rmSync(dir, { recursive: true, force: true }); });
	restart();
	const send = (type, payload, memberId = 'h') => service.dispatch({ type, payload, projectId, actor: actor(memberId) });
	const add = (id, duty) => send('member.add', { id, name:id, kind:actor(id).kind, duty });
	await add('h');
	await add('lead', 'lead');
	for (const id of workers) await add(id, 'executor');
	for (const id of reviewers) await add(id, 'qa');
	await send('project.create', { name:'交付验收', ownerId:'lead', workspacePath:dir });
	const task = id => service.state.tasks[id];
	const step = (type, id, memberId, extra) => send('task.' + type, { taskId:id, expectedRevision:task(id).revision, ...extra }, memberId);
	const claim = async (worker, qaRequired = true, previous) => {
		const { task:{id} } = await send('task.create', {
			title:'核对记录 ' + worker, resultDefinition:'提供核对结果', ownerId:'lead',
			assigneeId:previous ?? worker, qaRequired, qaChecklist:qaRequired ? [item] : [],
		});
		if (previous) {
			await step('claim',id,previous);
			await step('release',id,previous);
		}
		await step('claim',id,worker);
		return id;
	};
	const wakes = event => planWakes(service.state, {event}, event.actor?.kind === 'agent' ? {agentId:event.actor.memberId} : {}, {projectId});
	return {
		add, busy, send, restart, task, claim, step, wakes,
		get state() { return service.state; },
		get lastEvent() { return ledger.events.at(-1); },
		roster: commands => service.dispatchRoster({projectId,actor:actor('h'),verifyDraft(){},commands}),
		submit: id => step('submit',id,task(id).assigneeId,{summary:'已核对',evidence:[{kind:'text',value:'逐项核对通过'}]}),
		legacySubmit: id => ledger.append({type:'task/submitted',projectId,actor:actor(task(id).assigneeId),at:time,
			payload:{taskId:id,revision:task(id).revision+1,summary:'历史交单',evidence:[{kind:'text',value:'历史记录'}]}}),
		accept: (id, reviewer) => step('accept',id,reviewer,{note:'已独立核对',checks:task(id).qaRequired ? checks : []}),
		review: id => pairedReviewer(service.state,task(id))?.id,
		rescan: () => service.assignPendingReviews(projectId),
		assigned: () => ledger.events.filter(e=>e.type==='review/assigned' && e.payload.reviewTargetId),
		deliverable: plan => canDeliverWake(service.state,plan),
	};
}

function checkHumanOnly(p, id, category) {
	const card = p.task(id);
	const now = card.submittedAt + 61 * 60_000;
	const view = taskCard(p.state,card);
	assert.equal(view.needsHumanQa,true);
	assert.equal(view.reviewTargetId,null);
	assert.equal(view.reviewQueued,false);
	assert.equal(quadrantsView(p.state).q1.items.find(item => item.taskId === id)?.category,category);
	assert.deepEqual(planTaskNudges(card,{state:p.state,now}),[]);
	for (const type of ['team/startup','pmo/review','pmo/escalate']) {
		assert.deepEqual(p.wakes({type,payload:{taskId:id}}).filter(wake=>wake.taskId===id),[],type);
	}
}

test('不可逆交付只交给用户确认，不占用唯一的 QA，也不应建议增员', async t => {
	const p = await project(t,['a','b']);
	const {task:{id}} = await p.send('task.create', {
		title:'发布交付', resultDefinition:'等待人工确认', ownerId:'lead',
		assigneeId:'a', qaRequired:true, qaChecklist:[item], irreversible:true,
	});
	await p.step('claim',id,'a');
	const {event} = await p.submit(id);
	assert.deepEqual(p.wakes(event),[]);
	await assert.rejects(p.accept(id,'qa1'),{code:ERRORS.IRREVERSIBLE_CONFIRM});
	await assert.rejects(p.accept(id,'h'),{code:ERRORS.IRREVERSIBLE_CONFIRM});
	p.restart();
	await p.rescan();
	checkHumanOnly(p,id,'irreversible');
	assert.deepEqual(planStaffingAdvice(p.state,{now:p.task(id).submittedAt + 61 * 60_000,inTurn:()=>false}),[]);
	const b = await p.claim('b');
	await p.submit(b);
	assert.equal(p.review(b),'qa1');
	await p.accept(b,'qa1');
	await p.step('accept',id,'h',{note:'核对后确认',confirmed:true,checks});
	assert.equal(p.task(id).reviewerId,'h');
});

test('无独立候选的普通交付明确待人工验收，有合格同事后再补位', async t => {
	const p = await project(t,['dev'],[]);
	const id = await p.claim('dev',false);
	await p.submit(id);
	checkHumanOnly(p,id,'review');
	await p.add('second','executor');
	await p.rescan();
	assert.equal(p.review(id),'second');
	assert.equal(taskCard(p.state,p.task(id)).needsHumanQa,undefined);
	await p.accept(id,'second');
});

test('转交负责人、批量离队接管后，排队中的旧验收投递失效，新版本立即补投给独立验收人', async t => {
	const p = await project(t,['dev','other']);
	const id = await p.claim('dev');
	const initial = await p.submit(id);
	const [first] = p.wakes(initial.event);
	const changed = await p.step('reassign',id,'h',{ownerId:'other'});
	const [second] = p.wakes(changed.event);
	assert.equal(p.deliverable(first),false);
	assert.deepEqual(p.wakes(initial.event),[]);
	assert.equal(second.memberId,'qa1');
	assert.equal(second.revision,p.task(id).revision);
	assert.notEqual(second.key,first.key);
	await p.roster([
		{type:'member.profile.update',payload:{memberId:'other',name:'接任人'}},
		{type:'member.leave',payload:{memberId:'dev',successorId:'other'}},
	]);
	const moves = p.wakes(p.lastEvent);
	assert.equal(moves.length,1);
	assert.equal(p.task(id).assigneeId,'other');
	assert.equal(p.deliverable(second),false);
	assert.deepEqual(p.wakes(changed.event),[]);
	assert.equal(moves[0].memberId,'qa1');
	assert.equal(p.deliverable(moves[0]),true);
	assert.equal(moves[0].key,p.wakes({type:'team/startup'})[0].key);
	await p.rescan();
	assert.deepEqual(p.assigned(),[]);
	await p.accept(id,'qa1');
});

test('原验收人接管执行后不可自审，无候选时静默，增加合格成员只补投一次', async t => {
	const p = await project(t,['dev']);
	const id = await p.claim('dev');
	const {event} = await p.submit(id);
	const [before] = p.wakes(event);
	await p.send('member.takeover',{fromMemberId:'dev',toMemberId:'qa1'});
	assert.deepEqual(p.wakes(p.lastEvent),[]);
	assert.equal(p.deliverable(before),false);
	await assert.rejects(p.accept(id,'qa1'),{code:ERRORS.NOT_ELIGIBLE});
	await p.rescan();
	checkHumanOnly(p,id,'review');
	await p.add('qa2','qa');
	await p.rescan();
	await p.rescan();
	assert.equal(p.assigned().length,1);
	assert.deepEqual(p.wakes(p.assigned()[0]).map(w=>w.memberId),['qa2']);
	await p.accept(id,'qa2');
});

test('一名 QA 同时收到三次交单只接一张，重启后按交单顺序补位，不重复投递', async t => {
	const p = await project(t,['a','b','c']);
	await p.send('member.bind',{memberId:'qa1',sessionId:'review-session'});
	const a = await p.claim('a'), b = await p.claim('b'), c = await p.claim('c');
	// 同一毫秒交单，顺序与建卡相反，队列不能按任务编号或对象遍历顺序分配。
	const results = await Promise.all([c,b,a].map(p.submit));
	assert.equal(p.task(b).submittedAt,p.task(a).submittedAt);
	const targets = () => [c,b,a].map(id=>p.task(id).reviewTargetId);
	assert.deepEqual(targets(), ['qa1',null,null]);
	assert.deepEqual(results.flatMap(({event})=>p.wakes(event)).filter(w=>w.reason==='review_requested').map(w=>w.taskId),[c]);
	assert.equal(p.review(b),undefined);
	assert.deepEqual(p.wakes({type:'pmo/review',payload:{taskId:b,bucket:1}}),[]);
	p.restart();
	assert.deepEqual(targets(), ['qa1',null,null]);
	const startup = () => p.wakes({type:'team/startup'}).filter(w=>w.reason==='review_requested');
	assert.deepEqual(startup().map(w=>w.taskId),[c]);
	p.busy.add('review-session');
	await p.accept(c,'qa1');
	await p.rescan();
	assert.equal(p.review(b),undefined,'同一回合的结论落账后还在收尾，不能塞入下一卡');
	p.busy.clear();
	await Promise.all([p.rescan(),p.rescan()]);
	assert.equal(p.review(b),'qa1');
	assert.equal(p.review(a),undefined);
	assert.deepEqual(p.assigned().map(e=>e.payload.taskId),[b]);
	const [event] = p.assigned();
	assert.equal(event.payload.revision,p.task(b).revision);
	const [wake] = p.wakes(event);
	assert.ok(wake,'review/assigned 必须走普通验收唤醒');
	assert.deepEqual([wake.reason,wake.memberId,wake.taskId,wake.revision],['review_requested','qa1',b,p.task(b).revision]);
	p.restart();
	assert.deepEqual(startup().map(w=>w.key),[wake.key],'重放与首次派发共用同一投递键');
	await p.rescan();
	assert.equal(p.assigned().length,1);
	await p.step('request_changes',b,'qa1',{note:'缺少一条记录'});
	await p.rescan();
	assert.equal(p.review(a),'qa1');
	assert.equal(p.deliverable(wake),false,'旧版退回后不再补投');
});

test('强制 QA 按卡分流，增加 QA 不改派当前在审卡，其他 QA 不能越权验收或打回', async t => {
	const p = await project(t,['a','b','spare']);
	const a = await p.claim('a'), b = await p.claim('b');
	await p.submit(b);
	await p.submit(a);
	assert.equal(p.review(b),'qa1');
	assert.equal(p.task(a).reviewTargetId,null,'有空闲普通同事也不能绕过 QA 要求');
	await p.add('qa2','qa');
	await p.rescan();
	assert.deepEqual([p.review(b),p.review(a)],['qa1','qa2']);
	await assert.rejects(p.accept(a,'qa1'),{code:ERRORS.NOT_ELIGIBLE});
	await assert.rejects(p.step('request_changes',b,'qa2',{note:'误选另一卡'}),{code:ERRORS.NOT_ELIGIBLE});
	assert.equal(p.task(a).status,'pending_acceptance');
	assert.equal(p.task(b).status,'pending_acceptance');
	await Promise.all([p.accept(a,'qa2'),p.accept(b,'qa1')]);
	assert.deepEqual([p.task(a).reviewerId,p.task(b).reviewerId],['qa2','qa1']);
});

test('等待各自交付验收的两位成员仍能独立复核对方，下一卡不占用验收名额', async t => {
	const p = await project(t,['a','b'],[]);
	const a=await p.claim('a',false), b=await p.claim('b',false);
	for (const id of ['a','b']) await p.send('task.create',{title:'后续工作'+id,resultDefinition:'核对结果',ownerId:'lead',assigneeId:id});
	await p.submit(a);
	await p.submit(b);
	await p.rescan();
	assert.deepEqual([p.review(a),p.review(b)],['b','a']);
});

test('新交单与空位补派相遇，先交单的任务保留优先权', async t => {
	const p = await project(t,['a','b','c']);
	const a=await p.claim('a'), b=await p.claim('b'), c=await p.claim('c');
	await p.submit(a);
	await p.submit(b);
	await p.accept(a,'qa1');
	// 回执已写入，但交付者比补位扫描更早拿到互斥锁。
	await p.submit(c);
	assert.equal(p.review(c),undefined);
	await p.rescan();
	assert.equal(p.review(b),'qa1');
	assert.equal(p.review(c),undefined);
	assert.deepEqual(p.assigned().map(e=>e.payload.taskId),[b]);
});

test('普通交付优先 QA，忙时分流给空闲同事，排除已有待办、在做任务、在跑回合和曾认领者', async t => {
	const p = await project(t,['a','b','busy','queued','working','touched','free']);
	await p.send('member.bind',{memberId:'busy',sessionId:'busy-session'});
	await p.send('member.bind',{memberId:'a',sessionId:'a-session'});
	p.busy.add('busy-session');
	await p.send('task.create',{title:'已有待办',resultDefinition:'给出结果',ownerId:'lead',assigneeId:'queued'});
	await p.claim('working',false);
	const a = await p.claim('a',false), b = await p.claim('b',false,'touched');
	await p.submit(a);
	assert.equal(p.review(a),'qa1');
	p.busy.add('a-session');
	await p.submit(b);
	assert.equal(p.review(b),'free');
	await assert.rejects(p.accept(b,'touched'));
	await p.accept(b,'free');
	assert.equal(p.task(b).reviewerId,'free');
});

test('验收人离队后补位，旧投递和返工前的结论都不能穿透新版本', async t => {
	const p = await project(t,['dev'],['qa1','qa2']);
	const id = await p.claim('dev');
	const {event} = await p.submit(id);
	const [original] = p.wakes(event);
	assert.equal(original.memberId,'qa1');
	await p.send('member.retire',{memberId:'qa1'});
	await p.rescan();
	assert.equal(p.review(id),'qa2');
	assert.equal(p.deliverable(original),false);
	const [replacement] = p.wakes(p.assigned().at(-1));
	assert.equal(replacement.memberId,'qa2');
	const [nudge] = p.wakes({type:'pmo/review',payload:{taskId:id,bucket:1}});
	assert.deepEqual([nudge.reason,nudge.memberId,nudge.revision],['pmo_review','qa2',replacement.revision]);
	await p.step('request_changes',id,'qa2',{note:'纠正交付明细'});
	await p.submit(id);
	assert.equal(p.review(id),'qa2');
	assert.equal(p.deliverable(replacement),false);
	assert.equal(p.deliverable(nudge),false);
	await assert.rejects(p.send('task.accept',{taskId:id,expectedRevision:replacement.revision,checks},'qa2'),{code:ERRORS.REVISION});
	await p.accept(id,'qa2');
	assert.equal(p.task(id).status,'done');
});

test('唯一 QA 在回合中时不强塞，人工接管仍须逐项核验，之后不再自动派发', async t => {
	const p = await project(t,['dev']);
	await p.send('member.bind',{memberId:'qa1',sessionId:'review-session'});
	p.busy.add('review-session');
	const id = await p.claim('dev');
	await p.submit(id);
	assert.equal(p.task(id).reviewTargetId,null);
	assert.deepEqual(p.wakes({type:'team/startup'}),[],'验收排队不应退回执行者或主理人另开一轮');
	await assert.rejects(p.accept(id,'qa1'),{code:ERRORS.NOT_ELIGIBLE});
	await assert.rejects(p.step('accept',id,'h',{note:'没有逐项核验'}));
	await p.accept(id,'h');
	p.busy.clear();
	await p.rescan();
	assert.deepEqual(p.assigned(),[]);
	assert.equal(p.task(id).reviewerId,'h');
});

test('历史账本未记录验收指派时保留配对，同人新卡等待，重开和撤销都释放名额', async t => {
	const p = await project(t,['a','b','c']);
	const a=await p.claim('a'), b=await p.claim('b'), c=await p.claim('c');
	await p.legacySubmit(a);
	p.restart();
	assert.equal(Object.hasOwn(p.task(a),'reviewTargetId'),false);
	assert.equal(p.review(a),'qa1');
	await p.submit(b);
	await p.submit(c);
	assert.deepEqual([p.review(b),p.review(c)],[undefined,undefined]);
	await p.step('reopen',a,'h',{reason:'补充新材料'});
	await p.rescan();
	assert.equal(p.review(b),'qa1');
	assert.equal(p.review(c),undefined);
	await p.step('cancel',b,'h',{reason:'无需继续'});
	await p.rescan();
	assert.equal(p.review(c),'qa1');
	assert.deepEqual(p.assigned().map(e=>e.payload.taskId),[b,c]);
});
