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
const item = 'Verify delivery results';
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
	await send('project.create', { name:'Delivery acceptance', ownerId:'lead', workspacePath:dir });
	const task = id => service.state.tasks[id];
	const step = (type, id, memberId, extra) => send('task.' + type, { taskId:id, expectedRevision:task(id).revision, ...extra }, memberId);
	const claim = async (worker, qaRequired = true, previous) => {
		const { task:{id} } = await send('task.create', {
			title:'Verification record ' + worker, resultDefinition:'Provide verification results', ownerId:'lead',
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
		submit: id => step('submit',id,task(id).assigneeId,{summary:'Verified',evidence:[{kind:'text',value:'Item-by-item verification passed'}]}),
		legacySubmit: id => ledger.append({type:'task/submitted',projectId,actor:actor(task(id).assigneeId),at:time,
			payload:{taskId:id,revision:task(id).revision+1,summary:'Historical submission',evidence:[{kind:'text',value:'Historical record'}]}}),
		accept: (id, reviewer) => step('accept',id,reviewer,{note:'Independently verified',checks:task(id).qaRequired ? checks : []}),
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

test('an irreversible delivery goes only to the user for confirmation, does not occupy the only QA, and should not suggest adding staff', async t => {
	const p = await project(t,['a','b']);
	const {task:{id}} = await p.send('task.create', {
		title:'Release delivery', resultDefinition:'Await manual confirmation', ownerId:'lead',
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
	await p.step('accept',id,'h',{note:'Confirm after verification',confirmed:true,checks});
	assert.equal(p.task(id).reviewerId,'h');
});

test('an ordinary delivery with no independent candidate clearly awaits manual acceptance, and is filled in once a qualified colleague exists', async t => {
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

test('after handing off the owner and batch leave takeover, queued old review deliveries become invalid and the new revision is redelivered to the independent QA immediately', async t => {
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
		{type:'member.profile.update',payload:{memberId:'other',name:'Successor'}},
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

test('after the original QA takes over execution it cannot self-review; with no candidate it stays silent; adding a qualified member delivers once more', async t => {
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

test('one QA receiving three submissions at once takes only one; after restart it fills in submission order without duplicate delivery', async t => {
	const p = await project(t,['a','b','c']);
	await p.send('member.bind',{memberId:'qa1',sessionId:'review-session'});
	const a = await p.claim('a'), b = await p.claim('b'), c = await p.claim('c');
	// Submitted in the same millisecond in reverse card-creation order; the queue must not assign by task number or object traversal order.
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
	assert.equal(p.review(b),undefined,'the conclusion of the same turn is recorded but still wrapping up; the next card cannot be inserted');
	p.busy.clear();
	await Promise.all([p.rescan(),p.rescan()]);
	assert.equal(p.review(b),'qa1');
	assert.equal(p.review(a),undefined);
	assert.deepEqual(p.assigned().map(e=>e.payload.taskId),[b]);
	const [event] = p.assigned();
	assert.equal(event.payload.revision,p.task(b).revision);
	const [wake] = p.wakes(event);
	assert.ok(wake,'review/assigned must go through the ordinary review wake');
	assert.deepEqual([wake.reason,wake.memberId,wake.taskId,wake.revision],['review_requested','qa1',b,p.task(b).revision]);
	p.restart();
	assert.deepEqual(startup().map(w=>w.key),[wake.key],'replay and first dispatch share the same delivery key');
	await p.rescan();
	assert.equal(p.assigned().length,1);
	await p.step('request_changes',b,'qa1',{note:'Missing one record'});
	await p.rescan();
	assert.equal(p.review(a),'qa1');
	assert.equal(p.deliverable(wake),false,'no re-delivery after the old revision was returned');
});

test('required QA is split per card; adding a QA does not reassign cards under review, and other QAs cannot overstep to accept or return', async t => {
	const p = await project(t,['a','b','spare']);
	const a = await p.claim('a'), b = await p.claim('b');
	await p.submit(b);
	await p.submit(a);
	assert.equal(p.review(b),'qa1');
	assert.equal(p.task(a).reviewTargetId,null,'even an idle ordinary colleague cannot bypass the QA requirement');
	await p.add('qa2','qa');
	await p.rescan();
	assert.deepEqual([p.review(b),p.review(a)],['qa1','qa2']);
	await assert.rejects(p.accept(a,'qa1'),{code:ERRORS.NOT_ELIGIBLE});
	await assert.rejects(p.step('request_changes',b,'qa2',{note:'Wrong card selected'}),{code:ERRORS.NOT_ELIGIBLE});
	assert.equal(p.task(a).status,'pending_acceptance');
	assert.equal(p.task(b).status,'pending_acceptance');
	await Promise.all([p.accept(a,'qa2'),p.accept(b,'qa1')]);
	assert.deepEqual([p.task(a).reviewerId,p.task(b).reviewerId],['qa2','qa1']);
});

test('two members awaiting acceptance of their own deliveries can still independently review each other; the next card does not consume a review slot', async t => {
	const p = await project(t,['a','b'],[]);
	const a=await p.claim('a',false), b=await p.claim('b',false);
	for (const id of ['a','b']) await p.send('task.create',{title:'Follow-up work '+id,resultDefinition:'Verify results',ownerId:'lead',assigneeId:id});
	await p.submit(a);
	await p.submit(b);
	await p.rescan();
	assert.deepEqual([p.review(a),p.review(b)],['b','a']);
});

test('when a new submission meets a slot-filling dispatch, the task submitted first keeps priority', async t => {
	const p = await project(t,['a','b','c']);
	const a=await p.claim('a'), b=await p.claim('b'), c=await p.claim('c');
	await p.submit(a);
	await p.submit(b);
	await p.accept(a,'qa1');
	// The receipt is written, but the submitter acquired the mutex earlier than the slot-filling scan.
	await p.submit(c);
	assert.equal(p.review(c),undefined);
	await p.rescan();
	assert.equal(p.review(b),'qa1');
	assert.equal(p.review(c),undefined);
	assert.deepEqual(p.assigned().map(e=>e.payload.taskId),[b]);
});

test('ordinary deliveries prefer QA, then go to idle colleagues when busy, excluding those with queued work, in-progress tasks, running turns, or prior claims', async t => {
	const p = await project(t,['a','b','busy','queued','working','touched','free']);
	await p.send('member.bind',{memberId:'busy',sessionId:'busy-session'});
	await p.send('member.bind',{memberId:'a',sessionId:'a-session'});
	p.busy.add('busy-session');
	await p.send('task.create',{title:'Queued work',resultDefinition:'Provide results',ownerId:'lead',assigneeId:'queued'});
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

test('after the QA leaves, another fills in; old deliveries and pre-rework conclusions cannot cross into the new revision', async t => {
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
	await p.step('request_changes',id,'qa2',{note:'Correct the delivery details'});
	await p.submit(id);
	assert.equal(p.review(id),'qa2');
	assert.equal(p.deliverable(replacement),false);
	assert.equal(p.deliverable(nudge),false);
	await assert.rejects(p.send('task.accept',{taskId:id,expectedRevision:replacement.revision,checks},'qa2'),{code:ERRORS.REVISION});
	await p.accept(id,'qa2');
	assert.equal(p.task(id).status,'done');
});

test('the only QA in a turn is not forced to take work; manual takeover still verifies item by item, and afterwards no auto-dispatch occurs', async t => {
	const p = await project(t,['dev']);
	await p.send('member.bind',{memberId:'qa1',sessionId:'review-session'});
	p.busy.add('review-session');
	const id = await p.claim('dev');
	await p.submit(id);
	assert.equal(p.task(id).reviewTargetId,null);
	assert.deepEqual(p.wakes({type:'team/startup'}),[],'queued reviews must not fall back to the executor or lead to start another turn');
	await assert.rejects(p.accept(id,'qa1'),{code:ERRORS.NOT_ELIGIBLE});
	await assert.rejects(p.step('accept',id,'h',{note:'No item-by-item verification'}));
	await p.accept(id,'h');
	p.busy.clear();
	await p.rescan();
	assert.deepEqual(p.assigned(),[]);
	assert.equal(p.task(id).reviewerId,'h');
});

test('the pairing is kept when the historical ledger has no review assignment; a new card for the same person waits; reopen and cancel both release the slot', async t => {
	const p = await project(t,['a','b','c']);
	const a=await p.claim('a'), b=await p.claim('b'), c=await p.claim('c');
	await p.legacySubmit(a);
	p.restart();
	assert.equal(Object.hasOwn(p.task(a),'reviewTargetId'),false);
	assert.equal(p.review(a),'qa1');
	await p.submit(b);
	await p.submit(c);
	assert.deepEqual([p.review(b),p.review(c)],[undefined,undefined]);
	await p.step('reopen',a,'h',{reason:'Add new material'});
	await p.rescan();
	assert.equal(p.review(b),'qa1');
	assert.equal(p.review(c),undefined);
	await p.step('cancel',b,'h',{reason:'No need to continue'});
	await p.rescan();
	assert.equal(p.review(c),'qa1');
	assert.deepEqual(p.assigned().map(e=>e.payload.taskId),[b,c]);
});
