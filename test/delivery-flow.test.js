import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openLedger } from '../lib/ledger/writer.js';
import { TeamService } from '../lib/host/service.js';
import { planWakes, canDeliverWake, describeWake } from '../lib/host/waker.js';
import { planIdleStaffing } from '../lib/host/pmo.js';
import { createTeamTool, createDeliveryToolScope } from '../lib/host/member-tools.js';
import { createProgressTracker } from '../lib/host/delivery-progress.js';

const request = { title:'Fix boundary bugs in src/parser.ts, add tests', resultDefinition:'Run npm test', qaRequired:true, qaChecklist:['Keep the API','Run tests'] };
async function setup(t) {
	const dir = await mkdtemp(join(tmpdir(), 'delivery-flow-'));
	const ledger = openLedger({dir:join(dir,'ledger'),projectId:'prj_flow',fsync:false});
	t.after(async () => { await ledger.close(); await rm(dir,{recursive:true,force:true}); });
	const service = new TeamService({ledger});
	const send = (type,payload,memberId='h') => service.dispatch({type,actor:{kind:memberId==='h'?'human':'agent',memberId},projectId:'prj_flow',payload});
	for (const [id,role] of [['h','User'],['lead','PMO Lead'],['dev','Engineer'],['qa','QA Acceptor']]) {
		await send('member.add',{id,name:id,kind:id==='h'?'human':'agent',role});
		if(id!=='h')await send('member.bind',{memberId:id,sessionId:'s'+id});
	}
	await send('project.create',{name:'P',workspacePath:dir,ownerId:'lead'});
	return {service,send,dir,ledger};
}
test('one clear code delivery goes straight to an available engineer with independent QA',async t=>{
	const {service,send,ledger} = await setup(t);
	const {task}=await send('task.create',request);
	assert.equal(task.assigneeId,'dev');
	assert.equal(service.state.tasks[task.id].assigneeId,'dev');
	const startup=()=>planWakes(service.state,{event:{type:'team/startup'}}).filter(w=>w.taskId===task.id);
	assert.deepEqual(startup().map(w=>w.memberId),['dev']);
	assert.deepEqual(planWakes(service.state,{event:ledger.events.at(-1)}).map(p=>p.reason),['task_assigned']);
	const [assignment]=planWakes(service.state,{event:ledger.events.at(-1)});
	assert.match(describeWake(assignment,service.state),/expectedRevision=1/);
	assert.equal(planIdleStaffing(service.state,{now:100000,inTurn:()=>false}),null);
	await send('task.claim',{taskId:task.id,expectedRevision:1},'dev');
	const {task:other}=await send('task.create',{...request,title:'Fix src/other.ts and test'});
	assert.equal(other.assigneeId,null);
	await send('task.submit',{taskId:task.id,expectedRevision:2,summary:'tested',evidence:['code']},'dev');
	assert.deepEqual(planWakes(service.state,{event:ledger.events.at(-1)}).map(p=>p.memberId),['qa']);
	assert.deepEqual(startup().map(w=>[w.memberId,w.reason]),[['qa','review_requested']]);
});
test('only a standalone delivery defers auxiliary schemas and team tools restores just its own mask',async t=>{
	const {service,send}=await setup(t);
	const {task}=await send('task.create',request);
	const deliveryTools=createDeliveryToolScope();
	const masks=new Map();
	const agent=id=>({id:'s'+id,ctx:{tools:{restrict({deny}){
		masks.set(id,deny);
		return ()=>masks.delete(id);
	}}}});
	const tool=createTeamTool({deliveryTools,getState:()=>service.state});
	const begin=id=>deliveryTools.begin(agent(id),service.state,service.state.tasks[task.id],id);
	begin('lead');begin('qa');begin('dev');
	assert.deepEqual([...masks.keys()],['dev']);
	assert.ok(masks.get('dev').includes('plugin_manager'));
	for(const name of ['team','skill','skillopt_status','read','write','apply_patch','pwsh','send_message','web_search'])
		assert.ok(!masks.get('dev').includes(name));
	assert.equal((await tool.execute({action:'tools'},{agent:agent('qa')})).restored,false);
	assert.equal((await tool.execute({action:'tools'},{agent:agent('dev')})).restored,true);
	assert.equal(masks.size,0);
	assert.equal(deliveryTools.expand('sdev'),false);
	begin('dev');
	assert.equal(masks.size,0);
	const observe=(id,type,data)=>deliveryTools.observe('s'+id,{type,data});
	observe('dev','turn/end');
	observe('dev','tool/call',{name:'workflow',step:1});
	begin('dev');
	assert.equal(masks.size,0);
	observe('dev','turn/start');
	await send('task.claim',{taskId:task.id,expectedRevision:1},'dev');
	begin('dev');
	assert.ok(masks.has('dev'));
	observe('dev','agent/inbox/spliced',{inserted:[{role:'user'}]});
	assert.equal(masks.size,0);
	observe('dev','turn/end');
	observe('qa','turn/start');
	await send('task.submit',{taskId:task.id,expectedRevision:2,summary:'tested',evidence:['code']},'dev');
	begin('dev');begin('qa');
	assert.deepEqual([...masks.keys()],['qa']);
	observe('qa','turn/end');
	assert.equal(masks.size,0);
	begin('qa');
	assert.ok(masks.has('qa'));
	deliveryTools.dispose();
	assert.equal(masks.size,0);
	await send('task.create',{...request,title:'Fix other.js and add tests'});
	begin('qa');
	assert.equal(masks.size,0);
});

test('routing respects explicit assignments, ambiguity and review-only work',async t=>{
	const {send}=await setup(t);
	for (const patch of [{title:'Only evaluate the src/parser.ts tests; do not modify'},{title:'Fix src/code.ts and test',irreversible:true},{title:'Fix both a.js and b.js and test'}])
		assert.equal((await send('task.create',{...request,...patch})).task.assigneeId,null);
	assert.equal((await send('task.create',{...request,assigneeId:'lead'})).task.assigneeId,'lead');
	await send('member.add',{id:'dev2',name:'J',kind:'agent',role:'Engineer'});
	assert.equal((await send('task.create',{...request,title:'Fix src/c.ts and test'})).task.assigneeId,null);
});
test('history compaction preserves structured results, separates sessions and refreshes on changes',async t=>{
	const {service,send,ledger}=await setup(t);
	const {task}=await send('task.create',request);
	let turn;
	const tool=createTeamTool({getState:()=>service.state,getEvents:()=>ledger.events,getTurn:()=>turn});
	const args={action:'history',taskId:task.id};
	const read=async (id,params=args)=>{const value=await tool.execute(params,{agent:{id}});assert.ok(value.events.length);return JSON.parse(tool.output.render(params,JSON.parse(JSON.stringify(value)))[0].text);};
	assert.ok((await read('sdev')).events);
	assert.ok((await read('sdev')).events);
	turn=1;
	const board=async scope=>{
		const query={action:'tasks',scope};
		const page=await tool.execute(query,{agent:{id:'sdev'}});
		assert.equal(page.tasks.length,1);
		return JSON.parse(tool.output.render(query,page)[0].text);
	};
	assert.equal((await board('active')).tasks[0].revision,1);
	const same=await board('all');
	assert.equal(same.unchanged,true);
	assert.equal(same.scope,'all');
	assert.equal(same.total,1);
	assert.equal(same.tasks,undefined);
	assert.ok((await read('sdev')).events);
	assert.equal((await read('sdev')).unchanged,true);
	assert.ok((await read('sqa')).events);
	assert.ok((await read('sdev',{...args,refresh:true})).events);
	turn++;
	assert.ok((await read('sdev')).events);
	await send('task.claim',{taskId:task.id,expectedRevision:1},'dev');
	assert.equal((await board('active')).tasks[0].revision,2);
	assert.ok((await read('sdev')).events);
});

test('owner transfers a self-claim on the same card with CAS, never another member’s work',async t=>{
	const {service,send,ledger}=await setup(t);
	service.inTurn=id=>id==='sdev';
	const {task}=await send('task.create',request);
	assert.equal(task.assigneeId,null);
	const taskId=task.id;
	await send('task.claim',{taskId,expectedRevision:1},'lead');
	const assign=(member,expectedRevision,assigneeId='dev')=>send('task.assign',{taskId,assigneeId,expectedRevision},member);
	await assert.rejects(assign('lead',1));
	await assert.rejects(assign('lead',undefined));
	await assert.rejects(assign('qa',2));
	await assign('lead',2);
	const current=service.state.tasks[taskId];
	assert.equal(current.status,'pending');
	assert.equal(current.assigneeId,'dev');
	assert.deepEqual(current.claimHistory,['lead']);
	assert.deepEqual(planWakes(service.state,{event:ledger.events.at(-1)}).map(w=>w.memberId),['dev']);
	await send('task.claim',{taskId,expectedRevision:3},'dev');
	await assert.rejects(assign('lead',4,'qa'));
	assert.deepEqual(service.state.tasks[taskId].claimHistory,['lead','dev']);
});

function trace(service,root,taskId) {
	const tracker=createProgressTracker();
	let seq=0;
	const emit=(id,type,data)=>tracker.observe('s'+id,{type,seq:++seq,data},{task:service.state.tasks[taskId],book:service.delivery,root,memberId:id});
	const call=(id,name,args,text='',exit=0,cwd=root)=>{
		const callId='call'+seq;
		emit(id,'tool/call',{callId,name,arguments:JSON.stringify(args),turn:1});
		if(name==='pwsh') emit(id,'job/settled',{toolCall:{callId},kind:name,owner:'s'+id,detail:'exit code: '+exit});
		emit(id,'tool/result',{meta:{cwd},message:{content:[{type:'text',text}],toolCallId:callId,isError:exit!==0},turn:1});
	};
	for(const id of ['dev','qa'])emit(id,'turn/start',{turn:1});
	return {call,emit,tracker};
}

test('a parse failure points to the local unbalanced edit once, without echoing the log or advising assertion changes',async t=>{
	const {service,send,dir}=await setup(t);
	const file='map.js', path=join(dir,file);
	const source='export function map() {\n  return { privateField: {} } };\n}';
	await writeFile(path,source,'utf8');
	const {task}=await send('task.create',{...request,title:'Fix map.js and add tests'});
	await send('task.claim',{taskId:task.id,expectedRevision:1},'dev');
	const replay=async (location,edit=false)=>{
		const {tracker,call}=trace(service,dir,task.id);
		call('dev','edit',{file_path:file,new_string:source});
		call('dev','pwsh',{command:'node --test'},location+":3\n}\n^\n\nSyntaxError: Unexpected token '}'\nℹ fail 1",1);
		if(edit) call('dev','edit',{file_path:file,new_string:'other'});
		const hint=await tracker.nextHint('sdev',1);
		assert.equal(await tracker.nextHint('sdev',1),undefined);
		return hint;
	};
	const hint=await replay(pathToFileURL(path).href);
	assert.match(hint,/L3.*L2 has 2 \{ and 3 \}/);
	assert.doesNotMatch(hint,/privateField|checkpoint|file:/);
	assert.doesNotMatch(await replay('other/map.js')??'',/L2 has/);
	assert.doesNotMatch(await replay(file,true)??'',/L2 has/);
});

test('paired state guards expose a transition probe to the developer and independent reviewer',async t=>{
	const {service,send,dir}=await setup(t);
	const source=[
		'if (bucket.generation !== requestGeneration) return false;',
		'const seen = state.limits?.[id];',
		'if (!bucket || store[id]?.generation !== requestGeneration) return {};',
		'return { limits: { [id]: { uses, until } } };',
		'export function canWrite(id) {}',
		'export async function record(id) {}',
		'// export function fake(id) {}',
	].join('\n');
	await writeFile(join(dir,'quota.js'),source,'utf8');
	const {task}=await send('task.create',{...request,title:'Fix quota.js, at most 7 times per generation, add tests, keep the API'});
	const taskId=task.id;
	await send('task.claim',{taskId,expectedRevision:1},'dev');
	const {call,tracker}=trace(service,dir,taskId);
	call('dev','read',{file_path:'quota.js'},source);
	const hint=await tracker.nextHint('sdev',1);
	assert.match(hint,/L1 and L3 both check generation \/ requestGeneration.*keep its record.*fresh B.*expired A/);
	assert.match(hint,/call canWrite, record directly and assert return values/);
	assert.doesNotMatch(hint,/fake/);
	assert.equal(await tracker.nextHint('sdev',1),undefined);
	await writeFile(join(dir,'quota.test.js'),'// test','utf8');
	call('dev','write',{file_path:'quota.test.js',content:'// test'});
	call('dev','pwsh',{command:'node --test'},'ℹ pass 0\nℹ fail 1',1);
	assert.equal(await tracker.nextHint('sdev',1),undefined);
	assert.equal(service.delivery.entry(service.state.tasks[taskId],'sdev').first.passed,false);
	call('dev','edit',{file_path:'quota.js',new_string:'const cap = 5;'});
	call('dev','pwsh',{command:'node --test'},'ℹ pass 1');
	assert.match(await tracker.nextHint('sdev',1),/The new implementation lines show no generation \/ requestGeneration.*other identifiers unchanged.*submit/);
	call('dev','pwsh',{command:'node --test'},'ℹ pass 1');
	assert.doesNotMatch(await tracker.nextHint('sdev',1),/The new implementation lines show no/);
	const second=trace(service,dir,taskId);
	second.call('dev','read',{file_path:'quota.js'},source);
	second.call('dev','edit',{file_path:'quota.js',new_string:'entry.generation = generation;'});
	second.call('dev','pwsh',{command:'node --test'},'ℹ pass 1');
	assert.doesNotMatch(await second.tracker.nextHint('sdev',1),/The new implementation lines show no/);
	const early=trace(service,dir,taskId);
	early.call('dev','read',{file_path:'quota.js'},source);
	await early.tracker.nextHint('sdev',1);
	early.call('dev','edit',{file_path:'quota.js',new_string:'const cap = 7;'});
	assert.match(await early.tracker.nextHint('sdev',1),/The new implementation lines show no generation.*at most 7 times.*Cover it in this test list/);
	early.call('dev','write',{file_path:'quota.test.js',content:'x'.repeat(5000)});
	assert.equal(await early.tracker.nextHint('sdev',1),undefined);
	early.call('dev','pwsh',{command:'node --test'},'ℹ pass 1');
	assert.doesNotMatch(await early.tracker.nextHint('sdev',1),/The new implementation lines show no/);
	const batch=trace(service,dir,taskId);
	batch.call('dev','read',{file_path:'quota.js'},source);
	await batch.tracker.nextHint('sdev',1);
	batch.call('dev','edit',{file_path:'quota.js',new_string:'const cap = 7;'});
	batch.call('dev','edit',{file_path:'quota.js',new_string:'entry.generation = generation;'});
	assert.equal(await batch.tracker.nextHint('sdev',1),undefined);
	batch.call('dev','pwsh',{command:'node --test'},'ℹ pass 1');
	assert.match(await batch.tracker.nextHint('sdev',1),/submit/);
	await send('task.submit',{taskId,expectedRevision:2,summary:'Done',evidence:['tested']},'dev');
	const tool=createTeamTool({getState:()=>service.state,getDelivery:()=>service.delivery});
	const args={action:'checkpoint',taskId};
	const again=(extra={},turn=1)=>tool.execute({...args,...extra},{agent:{id:'sqa'},turn});
	const {baseline}=await again();
	assert.ok(hint.includes(baseline.contract));
	call('qa','pwsh',{command:'node --test'},'ℹ fail 1',1);
	assert.equal(await tracker.nextHint('sqa',1),undefined);
	call('qa','pwsh',{command:'node --test'},'ℹ pass 1');
	assert.match(await tracker.nextHint('sqa',1),/generation \/ requestGeneration.*real write.*at most 7 times.*A is then rejected.*both fields to B.*first B, fresh B, expired A.*sample is invalid/);
	call('qa','pwsh',{command:'node --test'},'ℹ pass 1');
	assert.equal(await tracker.nextHint('sqa',1),undefined);
	const ordinary=trace(service,dir);
	ordinary.emit('dev','user/message',{content:[{type:'text',text:'Fix quota.js and add tests'}]});
	const input="if (['privateState','disabled'].includes(bucket.phase)) return false;\nif (packet.kind !== 'internalName') return {};\n"+source;
	ordinary.call('dev','read',{file_path:'quota.js'},input.split('\n').map((l,i)=>(i+1)+': '+l).join('\n'));
	const before=await ordinary.tracker.nextHint('sdev',1);
	assert.match(before,/Also test the phase value rejected by L1/);
	assert.match(before,/If L2 is a write precondition.*kind.*asserts no write/);
	assert.doesNotMatch(before,/privateState|disabled|internalName/);
	ordinary.call('dev','edit',{file_path:'quota.js',new_string:'const cap = 5;'});
	for (let i=0;i<3;i++) ordinary.call('dev','edit',{file_path:'quota.js',new_string:'// edit '+i});
	assert.match(await ordinary.tracker.nextHint('sdev',1),/multiple edits/);
	ordinary.call('dev','write',{file_path:'quota.test.js',content:'x'.repeat(5000)});
	assert.equal(await ordinary.tracker.nextHint('sdev',1),undefined);
	ordinary.call('dev','pwsh',{command:'node --test'},'ℹ pass 1');
	assert.match(await ordinary.tracker.nextHint('sdev',1),/generation \/ requestGeneration.*other identifiers unchanged/);
	const duplicate=await again();
	assert.equal(duplicate.baseline.text,source);
	const compact=JSON.parse(tool.output.render(args,JSON.parse(JSON.stringify(duplicate)))[0].text);
	assert.equal(compact.unchanged,true);
	assert.equal(compact.baseline,undefined);
	assert.equal((await again({refresh:true})).unchanged,undefined);
	assert.equal((await again({},2)).unchanged,undefined);
	for (const changed of [source.replace('uses, until','uses, generation'),source.replace('requestGeneration','other'),
		source.replace('if (bucket','// if (bucket'),source.replace('uses, until','...record')]) {
		await writeFile(join(dir,'quota.js'),changed,'utf8');
		await service.delivery.remember(task,dir,'quota.js');
		assert.equal((await again()).unchanged,undefined);
		assert.doesNotMatch(service.delivery.baseline(task).contract,/fresh B/);
	}
});

test('a serialized claim is never executed as data and only the live assignee gets one correction',async t=>{
	const {service,send,dir}=await setup(t);
	const {task}=await send('task.create',{...request,title:'Fix parser.js and add tests'});
	const scope={task,memberId:task.assigneeId};
	const raw='<x:parameter name="action">claim</x:parameter><x:parameter>'+task.id+'</x:parameter></x:invoke>';
	const correction=(text,called=false)=>{
		const {tracker,emit}=trace(service,dir,task.id);
		emit('dev','assistant/message',{turn:1,step:1,message:{content:[{type:'text',text}]}});
		if(called) emit('dev','tool/call',{name:'team',callId:'x',arguments:'{}'});
		return (s=scope)=>tracker.reviewCorrection('sdev',1,s);
	};
	const resume=correction(raw);
	assert.equal(resume({...scope,memberId:'other'}),undefined);
	assert.equal(resume({...scope,task:{...task,status:'done'}}),undefined);
	assert.match(resume(),/Use the real team tool with action claim.*expectedRevision=1/);
	assert.equal(resume(),undefined);
	assert.equal(correction(raw,true)(),undefined);
	assert.equal(correction('Example '+raw)(),undefined);
	assert.equal(correction(raw.replace(task.id,'tsk_other'))(),undefined);
	assert.equal(service.state.tasks[task.id].status,'pending');
});

test('only an independently tested review uses a bounded default and one truncated-step recovery',async t=>{
	const {service,dir,send}=await setup(t);
	const {task}=await send('task.create',{...request,title:'Fix parser.js and add tests'});
	const taskId=task.id;
	await send('task.claim',{taskId,expectedRevision:1},'dev');
	await send('task.submit',{taskId,expectedRevision:2,summary:'Parsing fix',evidence:['tested']},'dev');
	const current=service.state.tasks[taskId];
	const {call,tracker,emit}=trace(service,dir,taskId);
	const header={config:{model:'test',provider:'p',maxTokens:512000},adapterDefaults:{maxTokens:true}};
	const agent={id:'sqa',session:{requestHeader:()=>header}};
	const ctx={agent,turn:1,step:7};
	const config={model:'test',provider:'p'};
	const scope={task:current,book:service.delivery,memberId:'qa'};
	const get=cfg=>tracker.reviewRequest(ctx,cfg,scope);
	assert.equal(get(config),config);
	call('qa','pwsh',{command:'node --test'},'ℹ pass 9');
	assert.equal(get({...config,maxTokens:65536}).maxTokens,65536);
	header.adapterDefaults.maxTokens=false;
	assert.equal(get(config),config);
	header.adapterDefaults.maxTokens=true;
	header.config.maxTokens=4096;
	assert.equal(get(config),config);
	header.config.maxTokens=512000;
	assert.equal(get({...config,model:'other'}).maxTokens,undefined);
	const first=get(config);
	assert.equal(first.maxTokens,8192);
	const truncate=step=>emit('qa','assistant/message',{turn:1,step,stream:[{chunk:{reason:{kind:'max-tokens'}}}]});
	truncate(7);
	assert.equal(tracker.reviewCorrection('sqa',2,scope),undefined);
	assert.match(tracker.reviewCorrection('sqa',1,scope),/truncated tool call was not executed.*actual result.*only when everything is satisfied/);
	ctx.step++;
	const second=get(first);
	assert.equal(second.maxTokens,16384);
	truncate(8);
	assert.equal(tracker.reviewCorrection('sqa',1,scope),undefined);
	emit('qa','turn/end',{turn:1});
	assert.deepEqual(tracker.reviewRequest({...ctx,turn:2},second,undefined),config);
});

test('checkpoint and QA proof are bound to the workspace, session and revision',async t=>{
	const {service,send,dir,ledger}=await setup(t);
	const file=join(dir,'parser.js');
	await writeFile(file,'original','utf8');
	const {task}=await send('task.create',{...request,title:'Fix parser.js, add tests, run node --test'});
	const taskId=task.id;
	await send('task.claim',{taskId,expectedRevision:1},'dev');
	const {call,tracker}=trace(service,dir,taskId);
	const tool=createTeamTool({getState:()=>service.state,getDelivery:()=>service.delivery});
	const checkpoint=id=>tool.execute({action:'checkpoint',taskId,query:'parser.js'},{agent:{id:'s'+id}});
	const submit=(summary='Done')=>send('task.submit',{taskId,expectedRevision:2,summary,evidence:['code']},'dev');
	const run=(id,text='ℹ pass 8',exit=0,cwd)=>call(id,'pwsh',{command:'node --test'},text,exit,cwd);
	await writeFile(file,'candidate','utf8');
	call('dev','edit',{file_path:file});
	run('dev','ℹ pass 8',0,tmpdir());
	await assert.rejects(submit(),/independently at the project root/);
	run('dev','EXIT=0');
	await assert.rejects(submit(),/without redirection/);
	run('dev','ℹ pass 8\nEXIT=1');
	await assert.rejects(submit(),/did not pass/);
	run('dev','ℹ tests 0');
	await assert.rejects(submit(),/no valid cases/);
	assert.match(await tracker.nextHint('sdev',1),/failed assertion/);
	assert.equal((await checkpoint('dev')).passed,false);
	run('dev');
	assert.match(await tracker.nextHint('sdev',1),/old-format sample.*team submit/);
	assert.equal((await checkpoint('dev')).passed,true);
	assert.equal((await checkpoint('dev')).files[0].text,'candidate');
	assert.equal((await checkpoint('qa')).ok,false);
	call('dev','edit',{file_path:file});
	await assert.rejects(submit(),/further changes after the test/);
	run('dev','failed',1);
	assert.match(await tracker.nextHint('sdev',1),/checkpoint/);
	assert.equal((await checkpoint('dev')).files[0].text,'candidate');
	run('dev');
	await assert.rejects(submit('node --test exit=1'),/declared 1, measured 0/);
	await assert.rejects(submit('node --test passed. build exit=0'),/unconfirmed/);
	await assert.rejects(submit('node --test exit=0, npm run build exit=0'),/unconfirmed/);
	await assert.rejects(submit('node --test exit=0, BUILD=PASS'),/gate run record/);
	await submit('Verification: node --test pass 8/8, fail 0, exit=0.');
	assert.equal((await checkpoint('qa')).baseline.text,'original');
	const checks=request.qaChecklist.map(item=>({item,passed:true}));
	const accept=()=>send('task.accept',{taskId,checks,expectedRevision:3,note:'Passed'},'qa');
	await assert.rejects(accept(),/independently at the project root/);
	run('qa','failed',1);
	await assert.rejects(accept(),/did not pass/);
	call('qa','pwsh',{command:'#'+'.'.repeat(2510)+'\nnode --test'},'ℹ pass 14\nℹ fail 0\nTEST_EXIT=0');
	assert.doesNotThrow(()=>service.delivery.requireTest(service.state.tasks[taskId],'sqa'));
	const reject=proof=>send('task.request_changes',{taskId,expectedRevision:3,note:'Boundary verification',reproduction:proof},'qa');
	const proof={expected:'true',actual:'false',output:'boundary false'};
	await assert.rejects(reject(proof),/reproduction/);
	call('qa','pwsh',{command:'node probe.js'},'boundary false');
	await assert.rejects(reject({...proof,actual:'boundary=false; other=1'}),/reproduction/);
	assert.match(tool.parameters.properties.reproduction.description,/one mismatch/);
	await assert.rejects(reject({...proof,actual:'true',expected:'false'}),/reproduction/);
	await assert.rejects(reject({...proof,expected:'false'}),/reproduction/);
	await reject(proof);
	assert.match(ledger.events.at(-1).payload.note,/QA r3 .*boundary false/);
	assert.throws(()=>service.delivery.review(service.state.tasks[taskId],'sqa',proof),/reproduction/);
});

test('only committed single-card handoffs conclude, including evidenced returns',async t=>{
	const {service,send,dir}=await setup(t);
	const {task}=await send('task.create',request);
	const taskId=task.id;
	const tool=createTeamTool({getState:()=>service.state,dispatch:c=>service.dispatch(c)});
	const stopped=[];
	const act=(id,action,expectedRevision,fields={})=>tool.execute(
		{action,taskId,expectedRevision,...fields},
		{agent:{id:'s'+id},concludeTurn:()=>stopped.push(action)});
	const evidence={summary:'Fix',evidence:['test']};
	assert.ok((await act('dev','claim',1)).ok);
	assert.equal((await act('dev','submit',1,evidence)).ok,false);
	assert.deepEqual(stopped,[]);
	assert.ok((await act('dev','submit',2,evidence)).ok);
	assert.deepEqual(stopped,['submit']);
	assert.equal((await act('qa','requestChanges',3,{note:'No basis'})).ok,false);
	assert.deepEqual(stopped,['submit']);
	const {call}=trace(service,dir,taskId);
	call('qa','pwsh',{command:'node probe.js'},'boundary false');
	const reproduction={expected:'true',actual:'false',output:'boundary false'};
	assert.ok((await act('qa','requestChanges',3,{note:'Re-verify',reproduction})).ok);
	assert.deepEqual(stopped,['submit','requestChanges']);
	await send('task.create',{...request,title:'Fix other.ts and add tests'});
	const next=await act('dev','submit',4,evidence);
	assert.equal(next.ok,true);
	assert.equal(next.deliveryRecorded,undefined);
	assert.deepEqual(stopped,['submit','requestChanges']);
});

test('standalone QA delivery posts one durable milestone, preserves the next human turn and refuses stale reports',async t=>{
	const {service,dir,send,ledger}=await setup(t);
	service.attachmentStore=()=>({saveFile:async ({data,name})=>({attachmentId:'test',name,bytes:data.length})});
	await writeFile(join(dir,'parser.js'),'export const n=2;','utf8');
	const {task}=await send('task.create',{...request,title:'Fix parser.js and add tests'});
	const taskId=task.id;
	await send('task.claim',{taskId,expectedRevision:1},'dev');
	await send('task.submit',{taskId,expectedRevision:2,summary:'Parsing fix',artifacts:['parser.js'],evidence:['tested']},'dev');
	const review=planWakes(service.state,{event:ledger.events.at(-1),task:service.state.tasks[taskId]}).find(w=>w.reason==='review_requested');
	const prompt=describeWake(review,service.state);
	assert.match(prompt,/Call only the listed skills/);
	assert.equal(prompt.match(/team tasks/g).length,1);
	assert.match(prompt,/accept recomputes the SHA-256.*Rerun tests independently at the project root/);
	const packet=JSON.parse(prompt.split('[Acceptance material for this version]')[1].split('\n')[0]);
	assert.equal(packet.expectedRevision,3);
	assert.deepEqual(packet.files,['parser.js']);
	assert.deepEqual(packet.qaChecklist,request.qaChecklist);
	const state=service.state;
	assert.doesNotMatch(describeWake(review,{...state,threads:{[taskId]:{entries:[{body:'New constraint'}]}}}),/Acceptance material for this version/);
	assert.doesNotMatch(describeWake(review,{...state,tasks:{[taskId]:{...state.tasks[taskId],qaChecklist:['x'.repeat(2048)]}}}),/Acceptance material for this version/);
	const tool=createTeamTool({getState:()=>service.state,dispatch:c=>service.dispatch(c)});
	const args={action:'accept',taskId,expectedRevision:3,note:'Independent verification passed',checks:request.qaChecklist.map(item=>({item,passed:true}))};
	let conclusions=0;
	const result=await tool.execute(args,{agent:{id:'sqa'},concludeTurn(){conclusions++;}});
	assert.equal(conclusions,1);
	const accepted=result.task;
	assert.equal(accepted.status,'done');
	const rendered=JSON.parse(tool.output.render(args,JSON.parse(JSON.stringify(result)))[0].text);
	assert.equal(rendered.task.revision,accepted.revision);
	assert.match(rendered.message,/no separate message or repeated query is needed/);
	assert.equal(rendered.task.submission,undefined);
	const report=()=>service.reportDelivery('prj_flow',taskId,accepted.revision);
	assert.deepEqual(await Promise.all([report(),report()]),[true,true]);
	assert.equal(ledger.events.filter(e=>e.payload.deliveryReceipt).length,1);
	assert.equal(service.state.pmoNews,false);
	const last=service.state.stream.at(-1);
	assert.deepEqual(last.taskIds,[taskId]);
	assert.match(last.body,/Parsing fix[\s\S]*parser.js[\s\S]*Independent verification passed/);
	await send('stream.post',{body:'Next step'});
	assert.equal(service.state.pmoNews,true);
	await report();
	assert.equal(service.state.pmoNews,true);
	await send('task.reopen',{taskId,reason:'Add boundary'});
	assert.equal(await report(),false);
});

test('no duplicate progress wake or automatic reflection, reopen returns to the engineer',async t=>{
	const {service,send,ledger,dir}=await setup(t);
	const original='const seen = db.usage?.[id];\nreturn { usage: { [id]: { total, since: data.time } } };';
	await writeFile(join(dir,'parser.ts'),original,'utf8');
	const {task}=await send('task.create',{...request,title:'Fix parser.ts and test'});
	const taskId=task.id;
	const wakes=options=>planWakes(service.state,{event:ledger.events.at(-1)},{},options);
	await send('task.claim',{taskId,expectedRevision:1},'dev');
	await send('thread.post',{taskId,body:'Started verification'},'dev');
	assert.equal(wakes().length,0);
	await send('task.submit',{taskId,expectedRevision:2,summary:'Done',evidence:['code']},'dev');
	await send('task.accept',{taskId,expectedRevision:3,note:'OK',checks:request.qaChecklist.map(item=>({item,passed:true}))},'qa');
	assert.deepEqual(wakes().map(w=>w.reason),['wave_done']);
	const [oldReport]=wakes();
	assert.ok(wakes({reflect:true}).some(w=>w.reason==='reflection_requested'));
	await send('task.reopen',{taskId,reason:'New boundary'});
	assert.equal(canDeliverWake(service.state,oldReport),false);
	assert.deepEqual(wakes().map(w=>w.memberId),['dev']);
	const [retry]=wakes();
	assert.match(describeWake(retry,service.state),/New boundary/);
	await send('thread.post',{taskId,body:'New boundary',requestTeam:true});
	assert.equal(wakes()[0].key,retry.key);
	const later={...ledger.events.at(-1),at:service.state.tasks[taskId].reopenedAt+2000};
	assert.notEqual(planWakes(service.state,{event:later})[0].key,retry.key);
	await send('thread.post',{taskId,body:'Also check another place',requestTeam:true});
	assert.notEqual(wakes()[0].key,retry.key);
	const tool=createTeamTool({getState:()=>service.state,getDelivery:()=>service.delivery});
	const read=action=>tool.execute({action,taskId},{agent:{id:'sdev'}});
	assert.equal((await read('tasks')).tasks[0].reopenReason,'New boundary');
	const {baseline}=await read('checkpoint');
	assert.equal(baseline.text,original);
	assert.match(baseline.contract,/this write has fields total, since/);
	assert.doesNotMatch(baseline.contract,/data.time/);
	const {call,tracker}=trace(service,dir,taskId);
	call('dev','read',{file_path:'parser.ts'},'1: const seen = db.usage?.[id];\n2: return { usage: { [id]: { total, since: data.time, version } } };');
	const hint=await tracker.nextHint('sdev',1);
	assert.match(hint,/File at handoff:.*total, since/);
	assert.doesNotMatch(hint,/version/);
	await send('task.submit',{taskId,expectedRevision:5,summary:'Re-verify',evidence:['code']},'dev');
	assert.equal(canDeliverWake(service.state,retry),false);
	const prompt=describeWake(wakes().find(w=>w.reason==='review_requested'),service.state);
	assert.match(prompt,/New boundary/);
	assert.doesNotMatch(prompt,/recompute/);
});

test('repeat hints join only the same turn, once, and are invalidated by edits',async t=>{
	const {service,dir}=await setup(t);
	const {call,emit,tracker}=trace(service,dir);
	const read=()=>call('dev','read',{file_path:'x'},'same');
	read();read();call('dev','edit',{file_path:'x'});read();
	assert.equal(await tracker.nextHint('sdev',1),undefined);
	read();read();
	assert.equal(await tracker.nextHint('sdev',2),undefined);
	assert.match(await tracker.nextHint('sdev',1),/existing evidence/);
	assert.equal(await tracker.nextHint('sdev',1),undefined);
	emit('dev','turn/end',{turn:1});
	assert.equal(tracker.currentTurn('sdev'),undefined);
});

test('varied probes after a failing test surface unsupported siblings, not requested or existing identifiers',async t=>{
	const {service,dir}=await setup(t);
	const {call,emit,tracker}=trace(service,dir);
	emit('dev','user/message',{content:[{type:'text',text:'implement invoice_paid'}]});
	call('dev','read',{file_path:'billing.py'},'invoice_due invoice_pending');
	call('dev','edit',{file_path:'billing.py',new_string:'invoice_paid invoice_due invoice_accepted'});
	const probes=()=>{for(let i=0;i<6;i++)call('dev','pwsh',{command:'node -e '+i},String(i));};
	probes();
	assert.equal(await tracker.nextHint('sdev',1),undefined);
	call('dev','pwsh',{command:'pytest'},'1 failed',1);
	probes();
	const hint=await tracker.nextHint('sdev',1);
	assert.match(hint,/six probes.*invoice_accepted/);
	assert.doesNotMatch(hint,/invoice_paid|invoice_due/);
	probes();
	assert.equal(await tracker.nextHint('sdev',1),undefined);
});

test('only surface a structural baseline from the requested source, never user-role runtime context or source text',async t=>{
	const {service,dir}=await setup(t);
	const {call,emit,tracker}=trace(service,dir);
	const request={content:[{type:'text',text:'Fix lib/billing.js and run tests'}]};
	const read=file_path=>call('dev','read',{file_path},'2: const seen = db.usage?.[id];\n9: return { usage: { [id]: secretValue } };');
	emit('dev','user/message',{...request,source:{kind:'runtime-context'}});
	read('lib/billing.js');
	emit('dev','user/message',{...request,source:{kind:'user'}});
	read('other.js');
	assert.equal(await tracker.nextHint('sdev',1),undefined);
	read('lib/billing.js');
	const hint=await tracker.nextHint('sdev',1);
	assert.match(hint,/usage.*L2.*L9/);
	assert.match(hint,/real operation.*equivalent new state.*read/);
	assert.doesNotMatch(hint,/secretValue/);
	read('lib/billing.js');
	assert.equal(await tracker.nextHint('sdev',1),undefined);
});

test('a human limit and the actual sibling names precede edits without importing documentation examples',async t=>{
	const {service,dir}=await setup(t);
	const {call,emit,tracker}=trace(service,dir);
	emit('dev','user/message',{source:{kind:'user'},content:[{type:'text',text:'Implement invoice_paid in bills.js, at most 7 times per kind, and add tests'}]});
	call('dev','read',{file_path:'README.md'},'invoice_other at most 100 times');
	call('dev','read',{file_path:'bills.js'},'1: const states = [invoice_sent,invoice_pending]; // at most 500 times');
	const hint=await tracker.nextHint('sdev',1);
	assert.match(hint,/invoice_sent, invoice_pending.*at most 7 times.*next value/);
	assert.doesNotMatch(hint,/invoice_other|100|500/);
});

test('negative fixtures and removed identifiers do not trigger a new interface investigation',async t=>{
	const {service,dir}=await setup(t);
	const {call,tracker}=trace(service,dir);
	call('dev','read',{file_path:'lib/api.js'},'bill_open bill_closed');
	call('dev','write',{file_path:'test/api.js',content:'bill_unsupported'});
	call('dev','apply_patch',{input:'*** Update File: lib/api.js\n-bill_deleted\n+bill_new\n*** Add File: api.spec.js\n+bill_invalid'});
	call('dev','pwsh',{command:'node --test'},'ℹ pass 4');
	const hint=await tracker.nextHint('sdev',1);
	assert.match(hint,/bill_new/);
	assert.doesNotMatch(hint,/bill_deleted|bill_invalid|bill_unsupported/);
});

test('a passing repair with no evidence gap stays quiet, a real regression gets one comparison',async t=>{
	const {service,dir}=await setup(t);
	const {call,emit,tracker}=trace(service,dir);
	emit('dev','user/message',{content:[{type:'text',text:'Re-verification failed, keep fixing'}]});
	const run=ok=>{
		call('dev','edit',{file_path:'foo.js'});
		call('dev','pwsh',{command:'node --test'},ok?'ℹ pass 7':'ℹ pass 5\nℹ fail 2',ok?0:1);
		return tracker.nextHint('sdev',1);
	};
	assert.equal(await run(true),undefined);
	assert.match(await run(false),/Previously passing 7 items failed/);
	assert.equal(await run(true),undefined);
	assert.equal(await run(false),undefined);
});

test('two edited passing rounds get one delivery reminder, a failed round breaks the streak',async t=>{
	const {service,dir}=await setup(t);
	const {call,emit,tracker}=trace(service,dir);
	emit('dev','user/message',{content:[{type:'text',text:'Fix foo.js and test'}]});
	const run=async ok=>{
		call('dev','edit',{file_path:'foo.js'});
		call('dev','pwsh',{command:'node --test'},ok?'ℹ pass 9':'ℹ fail 1',ok?0:1);
		return tracker.nextHint('sdev',1);
	};
	await run(true);
	await run(false);
	assert.equal(await run(true),undefined);
	assert.match(await run(true),/Tests passed 9 items both before and after the change/);
	assert.equal(await run(true),undefined);
});

test('large writes get a single incremental-edit reminder in scoped implementation work',async t=>{
	const {service,dir}=await setup(t);
	const {call,emit,tracker}=trace(service,dir);
	const write=()=>call('dev','write',{file_path:'test/main.test.js',content:'x'.repeat(5000)});
	emit('dev','user/message',{source:{kind:'user'},content:[{type:'text',text:'Implement main.js and add tests'}]});
	write();
	assert.match(await tracker.nextHint('sdev',1),/edit or apply_patch/);
	write();
	assert.equal(await tracker.nextHint('sdev',1),undefined);
	write();
	emit('dev','turn/end',{turn:1});
	assert.equal(await tracker.nextHint('sdev',1),undefined);
});

test('two whole writes to the same file before validation warn once, separate files and tested changes do not',async t=>{
	const {service,dir}=await setup(t);
	const {call,emit,tracker}=trace(service,dir);
	emit('dev','user/message',{content:[{type:'text',text:'Fix order.js and add tests'}]});
	const write=file_path=>call('dev','write',{file_path,content:'short'});
	write('test/order.js');
	write('order.js');
	assert.equal(await tracker.nextHint('sdev',1),undefined);
	call('dev','pwsh',{command:'node --test'},'ℹ pass 1');
	await tracker.nextHint('sdev',1);
	write('order.js');
	assert.equal(await tracker.nextHint('sdev',1),undefined);
	write('order.js');
	assert.match(await tracker.nextHint('sdev',1),/The same path was overwritten in full consecutively/);
	write('order.js');
	assert.equal(await tracker.nextHint('sdev',1),undefined);
});

test('test-only churn surfaces the evidence once, even when the first failing case changes',async t=>{
	const {service,dir}=await setup(t);
	const {call,emit,tracker}=trace(service,dir);
	emit('dev','user/message',{content:[{type:'text',text:'Fix foo.js and test'}]});
	const run=async name=>{
		call('dev','pwsh',{command:'node --test'},'✖ '+name+'\nℹ pass 1\nℹ fail 2',1);
		return tracker.nextHint('sdev',1);
	};
	const edit=()=>call('dev','apply_patch',{input:'*** Update File: test/foo.test.js\n+assert.ok(x)'});
	await run('a');
	edit();edit();
	call('dev','edit',{file_path:'foo.js'});
	edit();
	assert.equal(await run('b'),undefined);
	edit();edit();
	assert.match(await run('c'),/The last 3 edits touched only tests/);
	edit();edit();edit();
	assert.equal(await run('d'),undefined);
});

test('falling failures at equal coverage are progress, filtering tests is not',async t=>{
	const {service,dir}=await setup(t);
	const {call,tracker}=trace(service,dir);
	const run=async (pass,fail,name='regression')=>{
		call('dev','pwsh',{command:'node --test'},'✖ '+name+'\nℹ pass '+pass+'\nℹ fail '+fail,1);
		return tracker.nextHint('sdev',1);
	};
	for (const n of [9,12]) assert.equal(await run(n,16-n,'prior failure'),undefined);
	assert.equal(await run(13,3),undefined);
	assert.equal(await run(1,1),undefined);
	assert.match(await run(1,1),/The same case has failed 3 times in a row/);
});

test('the same failing test survives shell exit zero, varied durations and shifting line numbers',async t=>{
	const {service,dir}=await setup(t);
	const {call,tracker}=trace(service,dir);
	const hints=[];
	for(let i=1;i<=12;i++) {
		call('dev','edit',{file_path:'spec.js'});
		call('dev','pwsh',{command:'node --test | Out-String'},'✖ same test ('+i+'.25ms)\nℹ pass 6\nℹ fail 1\ntest at spec.js:1:1\n  at TestContext (spec.js:'+i+':9)\n actual: false,\n expected: true,');
		const hint=await tracker.nextHint('sdev',1);
		if (hint) hints.push(hint);
	}
	assert.equal(hints.length,2);
	assert.match(hints[0],/spec.js:3/);
	assert.match(hints[0],/measured false, expected true/);
	assert.match(hints[1],/spec.js:6/);
	assert.match(hints[1],/real call chain/);
});
