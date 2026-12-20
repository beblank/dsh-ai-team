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

const request = { title:'修复 src/parser.ts 的边界错误，补测试', resultDefinition:'跑 npm test', qaRequired:true, qaChecklist:['保持接口','运行测试'] };
async function setup(t) {
	const dir = await mkdtemp(join(tmpdir(), 'delivery-flow-'));
	const ledger = openLedger({dir:join(dir,'ledger'),projectId:'prj_flow',fsync:false});
	t.after(async () => { await ledger.close(); await rm(dir,{recursive:true,force:true}); });
	const service = new TeamService({ledger});
	const send = (type,payload,memberId='h') => service.dispatch({type,actor:{kind:memberId==='h'?'human':'agent',memberId},projectId:'prj_flow',payload});
	for (const [id,role] of [['h','用户'],['lead','主理人'],['dev','编程'],['qa','验收']]) {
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
	const {task:other}=await send('task.create',{...request,title:'修复 src/other.ts 并测试'});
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
	await send('task.create',{...request,title:'修复 other.js 并补测试'});
	begin('qa');
	assert.equal(masks.size,0);
});

test('routing respects explicit assignments, ambiguity and review-only work',async t=>{
	const {send}=await setup(t);
	for (const patch of [{title:'仅评估 src/parser.ts 的测试，禁止修改'},{title:'修复 src/code.ts 并测试',irreversible:true},{title:'修复两个文件 a.js 和 b.js 并测试'}])
		assert.equal((await send('task.create',{...request,...patch})).task.assigneeId,null);
	assert.equal((await send('task.create',{...request,assigneeId:'lead'})).task.assigneeId,'lead');
	await send('member.add',{id:'dev2',name:'J',kind:'agent',role:'编程'});
	assert.equal((await send('task.create',{...request,title:'修复 src/c.ts 并测试'})).task.assigneeId,null);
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
	const {task}=await send('task.create',{...request,title:'修复 map.js 并补测试'});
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
	assert.match(hint,/L3.*L2 有 2 个 \{ 和 3 个 \}/);
	assert.doesNotMatch(hint,/privateField|checkpoint|file:/);
	assert.doesNotMatch(await replay('other/map.js')??'',/L2 有/);
	assert.doesNotMatch(await replay(file,true)??'',/L2 有/);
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
	const {task}=await send('task.create',{...request,title:'修复 quota.js 每代最多写入 7 次并补测试，保留接口'});
	const taskId=task.id;
	await send('task.claim',{taskId,expectedRevision:1},'dev');
	const {call,tracker}=trace(service,dir,taskId);
	call('dev','read',{file_path:'quota.js'},source);
	const hint=await tracker.nextHint('sdev',1);
	assert.match(hint,/L1、L3 都校验 generation \/ requestGeneration.*保留其记录.*全新 B.*过期 A/);
	assert.match(hint,/直接调用 canWrite、record.*分别断言/);
	assert.doesNotMatch(hint,/fake/);
	assert.equal(await tracker.nextHint('sdev',1),undefined);
	await writeFile(join(dir,'quota.test.js'),'// test','utf8');
	call('dev','write',{file_path:'quota.test.js',content:'// test'});
	call('dev','pwsh',{command:'node --test'},'ℹ pass 0\nℹ fail 1',1);
	assert.equal(await tracker.nextHint('sdev',1),undefined);
	assert.equal(service.delivery.entry(service.state.tasks[taskId],'sdev').first.passed,false);
	call('dev','edit',{file_path:'quota.js',new_string:'const cap = 5;'});
	call('dev','pwsh',{command:'node --test'},'ℹ pass 1');
	assert.match(await tracker.nextHint('sdev',1),/新增行未见 generation \/ requestGeneration.*其他标识不变.*submit/);
	call('dev','pwsh',{command:'node --test'},'ℹ pass 1');
	assert.doesNotMatch(await tracker.nextHint('sdev',1),/新增行未见/);
	const second=trace(service,dir,taskId);
	second.call('dev','read',{file_path:'quota.js'},source);
	second.call('dev','edit',{file_path:'quota.js',new_string:'entry.generation = generation;'});
	second.call('dev','pwsh',{command:'node --test'},'ℹ pass 1');
	assert.doesNotMatch(await second.tracker.nextHint('sdev',1),/新增行未见/);
	const early=trace(service,dir,taskId);
	early.call('dev','read',{file_path:'quota.js'},source);
	await early.tracker.nextHint('sdev',1);
	early.call('dev','edit',{file_path:'quota.js',new_string:'const cap = 7;'});
	assert.match(await early.tracker.nextHint('sdev',1),/新增行未见 generation.*最多写入 7 次.*本次测试/);
	early.call('dev','write',{file_path:'quota.test.js',content:'x'.repeat(5000)});
	assert.equal(await early.tracker.nextHint('sdev',1),undefined);
	early.call('dev','pwsh',{command:'node --test'},'ℹ pass 1');
	assert.doesNotMatch(await early.tracker.nextHint('sdev',1),/新增行未见/);
	const batch=trace(service,dir,taskId);
	batch.call('dev','read',{file_path:'quota.js'},source);
	await batch.tracker.nextHint('sdev',1);
	batch.call('dev','edit',{file_path:'quota.js',new_string:'const cap = 7;'});
	batch.call('dev','edit',{file_path:'quota.js',new_string:'entry.generation = generation;'});
	assert.equal(await batch.tracker.nextHint('sdev',1),undefined);
	batch.call('dev','pwsh',{command:'node --test'},'ℹ pass 1');
	assert.match(await batch.tracker.nextHint('sdev',1),/submit/);
	await send('task.submit',{taskId,expectedRevision:2,summary:'完成',evidence:['tested']},'dev');
	const tool=createTeamTool({getState:()=>service.state,getDelivery:()=>service.delivery});
	const args={action:'checkpoint',taskId};
	const again=(extra={},turn=1)=>tool.execute({...args,...extra},{agent:{id:'sqa'},turn});
	const {baseline}=await again();
	assert.ok(hint.includes(baseline.contract));
	call('qa','pwsh',{command:'node --test'},'ℹ fail 1',1);
	assert.equal(await tracker.nextHint('sqa',1),undefined);
	call('qa','pwsh',{command:'node --test'},'ℹ pass 1');
	assert.match(await tracker.nextHint('sqa',1),/generation \/ requestGeneration.*真实写入.*最多写入 7 次.*A 再操作被拒.*同时改为 B.*空白 B.*过期 A.*样本无效/);
	call('qa','pwsh',{command:'node --test'},'ℹ pass 1');
	assert.equal(await tracker.nextHint('sqa',1),undefined);
	const ordinary=trace(service,dir);
	ordinary.emit('dev','user/message',{content:[{type:'text',text:'修复 quota.js 并补测试'}]});
	const input="if (['privateState','disabled'].includes(bucket.phase)) return false;\nif (packet.kind !== 'internalName') return {};\n"+source;
	ordinary.call('dev','read',{file_path:'quota.js'},input.split('\n').map((l,i)=>(i+1)+': '+l).join('\n'));
	const before=await ordinary.tracker.nextHint('sdev',1);
	assert.match(before,/L1 拒绝的 phase/);
	assert.match(before,/L2 是写入前提.*kind.*不会写入/);
	assert.doesNotMatch(before,/privateState|disabled|internalName/);
	ordinary.call('dev','edit',{file_path:'quota.js',new_string:'const cap = 5;'});
	for (let i=0;i<3;i++) ordinary.call('dev','edit',{file_path:'quota.js',new_string:'// edit '+i});
	assert.match(await ordinary.tracker.nextHint('sdev',1),/多次编辑/);
	ordinary.call('dev','write',{file_path:'quota.test.js',content:'x'.repeat(5000)});
	assert.equal(await ordinary.tracker.nextHint('sdev',1),undefined);
	ordinary.call('dev','pwsh',{command:'node --test'},'ℹ pass 1');
	assert.match(await ordinary.tracker.nextHint('sdev',1),/generation \/ requestGeneration.*其他标识不变/);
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
		assert.doesNotMatch(service.delivery.baseline(task).contract,/全新 B/);
	}
});

test('a serialized claim is never executed as data and only the live assignee gets one correction',async t=>{
	const {service,send,dir}=await setup(t);
	const {task}=await send('task.create',{...request,title:'修复 parser.js 并补测试'});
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
	assert.match(resume(),/真实 team.*expectedRevision=1/);
	assert.equal(resume(),undefined);
	assert.equal(correction(raw,true)(),undefined);
	assert.equal(correction('示例 '+raw)(),undefined);
	assert.equal(correction(raw.replace(task.id,'tsk_other'))(),undefined);
	assert.equal(service.state.tasks[task.id].status,'pending');
});

test('only an independently tested review uses a bounded default and one truncated-step recovery',async t=>{
	const {service,dir,send}=await setup(t);
	const {task}=await send('task.create',{...request,title:'修复 parser.js 并补测试'});
	const taskId=task.id;
	await send('task.claim',{taskId,expectedRevision:1},'dev');
	await send('task.submit',{taskId,expectedRevision:2,summary:'修复解析',evidence:['tested']},'dev');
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
	assert.match(tracker.reviewCorrection('sqa',1,scope),/截断.*实测.*全部满足/);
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
	const {task}=await send('task.create',{...request,title:'修复 parser.js，补测试，运行 node --test'});
	const taskId=task.id;
	await send('task.claim',{taskId,expectedRevision:1},'dev');
	const {call,tracker}=trace(service,dir,taskId);
	const tool=createTeamTool({getState:()=>service.state,getDelivery:()=>service.delivery});
	const checkpoint=id=>tool.execute({action:'checkpoint',taskId,query:'parser.js'},{agent:{id:'s'+id}});
	const submit=(summary='完成')=>send('task.submit',{taskId,expectedRevision:2,summary,evidence:['code']},'dev');
	const run=(id,text='ℹ pass 8',exit=0,cwd)=>call(id,'pwsh',{command:'node --test'},text,exit,cwd);
	await writeFile(file,'candidate','utf8');
	call('dev','edit',{file_path:file});
	run('dev','ℹ pass 8',0,tmpdir());
	await assert.rejects(submit(),/独立执行/);
	run('dev','EXIT=0');
	await assert.rejects(submit(),/重定向/);
	run('dev','ℹ pass 8\nEXIT=1');
	await assert.rejects(submit(),/未通过/);
	run('dev','ℹ tests 0');
	await assert.rejects(submit(),/无有效/);
	assert.match(await tracker.nextHint('sdev',1),/未通过/);
	assert.equal((await checkpoint('dev')).passed,false);
	run('dev');
	assert.match(await tracker.nextHint('sdev',1),/旧格式.*submit/);
	assert.equal((await checkpoint('dev')).passed,true);
	assert.equal((await checkpoint('dev')).files[0].text,'candidate');
	assert.equal((await checkpoint('qa')).ok,false);
	call('dev','edit',{file_path:file});
	await assert.rejects(submit(),/改动/);
	run('dev','failed',1);
	assert.match(await tracker.nextHint('sdev',1),/checkpoint/);
	assert.equal((await checkpoint('dev')).files[0].text,'candidate');
	run('dev');
	await assert.rejects(submit('node --test exit=1'),/声明 1，实测 0/);
	await assert.rejects(submit('node --test 通过。打包 exit=0'),/未能确认/);
	await assert.rejects(submit('node --test exit=0，npm run build exit=0'),/未能确认/);
	await assert.rejects(submit('node --test exit=0，BUILD=PASS'),/门禁/);
	await submit('验证：node --test 实跑 8/8 pass、fail 0、exit=0。');
	assert.equal((await checkpoint('qa')).baseline.text,'original');
	const checks=request.qaChecklist.map(item=>({item,passed:true}));
	const accept=()=>send('task.accept',{taskId,checks,expectedRevision:3,note:'通过'},'qa');
	await assert.rejects(accept(),/独立执行/);
	run('qa','failed',1);
	await assert.rejects(accept(),/未通过/);
	call('qa','pwsh',{command:'#'+'.'.repeat(2510)+'\nnode --test'},'ℹ pass 14\nℹ fail 0\nTEST_EXIT=0');
	assert.doesNotThrow(()=>service.delivery.requireTest(service.state.tasks[taskId],'sqa'));
	const reject=proof=>send('task.request_changes',{taskId,expectedRevision:3,note:'边界验证',reproduction:proof},'qa');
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
	const evidence={summary:'修复',evidence:['test']};
	assert.ok((await act('dev','claim',1)).ok);
	assert.equal((await act('dev','submit',1,evidence)).ok,false);
	assert.deepEqual(stopped,[]);
	assert.ok((await act('dev','submit',2,evidence)).ok);
	assert.deepEqual(stopped,['submit']);
	assert.equal((await act('qa','requestChanges',3,{note:'没有依据'})).ok,false);
	assert.deepEqual(stopped,['submit']);
	const {call}=trace(service,dir,taskId);
	call('qa','pwsh',{command:'node probe.js'},'boundary false');
	const reproduction={expected:'true',actual:'false',output:'boundary false'};
	assert.ok((await act('qa','requestChanges',3,{note:'复验',reproduction})).ok);
	assert.deepEqual(stopped,['submit','requestChanges']);
	await send('task.create',{...request,title:'修复 other.ts 并补测试'});
	const next=await act('dev','submit',4,evidence);
	assert.equal(next.ok,true);
	assert.equal(next.deliveryRecorded,undefined);
	assert.deepEqual(stopped,['submit','requestChanges']);
});

test('standalone QA delivery posts one durable milestone, preserves the next human turn and refuses stale reports',async t=>{
	const {service,dir,send,ledger}=await setup(t);
	service.attachmentStore=()=>({saveFile:async ({data,name})=>({attachmentId:'test',name,bytes:data.length})});
	await writeFile(join(dir,'parser.js'),'export const n=2;','utf8');
	const {task}=await send('task.create',{...request,title:'修复 parser.js 并补测试'});
	const taskId=task.id;
	await send('task.claim',{taskId,expectedRevision:1},'dev');
	await send('task.submit',{taskId,expectedRevision:2,summary:'修复解析',artifacts:['parser.js'],evidence:['tested']},'dev');
	const review=planWakes(service.state,{event:ledger.events.at(-1),task:service.state.tasks[taskId]}).find(w=>w.reason==='review_requested');
	const prompt=describeWake(review,service.state);
	assert.match(prompt,/只调用已列出的技能/);
	assert.equal(prompt.match(/team tasks/g).length,1);
	assert.match(prompt,/accept 会逐个复算.*SHA-256.*独立复跑测试/);
	const packet=JSON.parse(prompt.split('【本版验收资料】')[1].split('\n')[0]);
	assert.equal(packet.expectedRevision,3);
	assert.deepEqual(packet.files,['parser.js']);
	assert.deepEqual(packet.qaChecklist,request.qaChecklist);
	const state=service.state;
	assert.doesNotMatch(describeWake(review,{...state,threads:{[taskId]:{entries:[{body:'新增约束'}]}}}),/本版验收资料/);
	assert.doesNotMatch(describeWake(review,{...state,tasks:{[taskId]:{...state.tasks[taskId],qaChecklist:['x'.repeat(2048)]}}}),/本版验收资料/);
	const tool=createTeamTool({getState:()=>service.state,dispatch:c=>service.dispatch(c)});
	const args={action:'accept',taskId,expectedRevision:3,note:'独立验证通过',checks:request.qaChecklist.map(item=>({item,passed:true}))};
	let conclusions=0;
	const result=await tool.execute(args,{agent:{id:'sqa'},concludeTurn(){conclusions++;}});
	assert.equal(conclusions,1);
	const accepted=result.task;
	assert.equal(accepted.status,'done');
	const rendered=JSON.parse(tool.output.render(args,JSON.parse(JSON.stringify(result)))[0].text);
	assert.equal(rendered.task.revision,accepted.revision);
	assert.match(rendered.message,/无需另发/);
	assert.equal(rendered.task.submission,undefined);
	const report=()=>service.reportDelivery('prj_flow',taskId,accepted.revision);
	assert.deepEqual(await Promise.all([report(),report()]),[true,true]);
	assert.equal(ledger.events.filter(e=>e.payload.deliveryReceipt).length,1);
	assert.equal(service.state.pmoNews,false);
	const last=service.state.stream.at(-1);
	assert.deepEqual(last.taskIds,[taskId]);
	assert.match(last.body,/修复解析[\s\S]*parser.js[\s\S]*独立验证通过/);
	await send('stream.post',{body:'下一步'});
	assert.equal(service.state.pmoNews,true);
	await report();
	assert.equal(service.state.pmoNews,true);
	await send('task.reopen',{taskId,reason:'增加边界'});
	assert.equal(await report(),false);
});

test('no duplicate progress wake or automatic reflection, reopen returns to the engineer',async t=>{
	const {service,send,ledger,dir}=await setup(t);
	const original='const seen = db.usage?.[id];\nreturn { usage: { [id]: { total, since: data.time } } };';
	await writeFile(join(dir,'parser.ts'),original,'utf8');
	const {task}=await send('task.create',{...request,title:'修复 parser.ts 并测试'});
	const taskId=task.id;
	const wakes=options=>planWakes(service.state,{event:ledger.events.at(-1)},{},options);
	await send('task.claim',{taskId,expectedRevision:1},'dev');
	await send('thread.post',{taskId,body:'已开始验证'},'dev');
	assert.equal(wakes().length,0);
	await send('task.submit',{taskId,expectedRevision:2,summary:'完成',evidence:['code']},'dev');
	await send('task.accept',{taskId,expectedRevision:3,note:'OK',checks:request.qaChecklist.map(item=>({item,passed:true}))},'qa');
	assert.deepEqual(wakes().map(w=>w.reason),['wave_done']);
	const [oldReport]=wakes();
	assert.ok(wakes({reflect:true}).some(w=>w.reason==='reflection_requested'));
	await send('task.reopen',{taskId,reason:'新边界'});
	assert.equal(canDeliverWake(service.state,oldReport),false);
	assert.deepEqual(wakes().map(w=>w.memberId),['dev']);
	const [retry]=wakes();
	assert.match(describeWake(retry,service.state),/新边界/);
	await send('thread.post',{taskId,body:'新边界',requestTeam:true});
	assert.equal(wakes()[0].key,retry.key);
	const later={...ledger.events.at(-1),at:service.state.tasks[taskId].reopenedAt+2000};
	assert.notEqual(planWakes(service.state,{event:later})[0].key,retry.key);
	await send('thread.post',{taskId,body:'还要检查另一处',requestTeam:true});
	assert.notEqual(wakes()[0].key,retry.key);
	const tool=createTeamTool({getState:()=>service.state,getDelivery:()=>service.delivery});
	const read=action=>tool.execute({action,taskId},{agent:{id:'sdev'}});
	assert.equal((await read('tasks')).tasks[0].reopenReason,'新边界');
	const {baseline}=await read('checkpoint');
	assert.equal(baseline.text,original);
	assert.match(baseline.contract,/写入字段为 total、since/);
	assert.doesNotMatch(baseline.contract,/data.time/);
	const {call,tracker}=trace(service,dir,taskId);
	call('dev','read',{file_path:'parser.ts'},'1: const seen = db.usage?.[id];\n2: return { usage: { [id]: { total, since: data.time, version } } };');
	const hint=await tracker.nextHint('sdev',1);
	assert.match(hint,/交办时文件.*total、since/);
	assert.doesNotMatch(hint,/version/);
	await send('task.submit',{taskId,expectedRevision:5,summary:'复验',evidence:['code']},'dev');
	assert.equal(canDeliverWake(service.state,retry),false);
	const prompt=describeWake(wakes().find(w=>w.reason==='review_requested'),service.state);
	assert.match(prompt,/新边界/);
	assert.doesNotMatch(prompt,/复算/);
});

test('repeat hints join only the same turn, once, and are invalidated by edits',async t=>{
	const {service,dir}=await setup(t);
	const {call,emit,tracker}=trace(service,dir);
	const read=()=>call('dev','read',{file_path:'x'},'same');
	read();read();call('dev','edit',{file_path:'x'});read();
	assert.equal(await tracker.nextHint('sdev',1),undefined);
	read();read();
	assert.equal(await tracker.nextHint('sdev',2),undefined);
	assert.match(await tracker.nextHint('sdev',1),/已有证据/);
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
	assert.match(hint,/六次探查.*invoice_accepted/);
	assert.doesNotMatch(hint,/invoice_paid|invoice_due/);
	probes();
	assert.equal(await tracker.nextHint('sdev',1),undefined);
});

test('only surface a structural baseline from the requested source, never user-role runtime context or source text',async t=>{
	const {service,dir}=await setup(t);
	const {call,emit,tracker}=trace(service,dir);
	const request={content:[{type:'text',text:'修复 lib/billing.js 并运行测试'}]};
	const read=file_path=>call('dev','read',{file_path},'2: const seen = db.usage?.[id];\n9: return { usage: { [id]: secretValue } };');
	emit('dev','user/message',{...request,source:{kind:'runtime-context'}});
	read('lib/billing.js');
	emit('dev','user/message',{...request,source:{kind:'user'}});
	read('other.js');
	assert.equal(await tracker.nextHint('sdev',1),undefined);
	read('lib/billing.js');
	const hint=await tracker.nextHint('sdev',1);
	assert.match(hint,/usage.*L2.*L9/);
	assert.match(hint,/等价新状态.*真实操作.*再读/);
	assert.doesNotMatch(hint,/secretValue/);
	read('lib/billing.js');
	assert.equal(await tracker.nextHint('sdev',1),undefined);
});

test('a human limit and the actual sibling names precede edits without importing documentation examples',async t=>{
	const {service,dir}=await setup(t);
	const {call,emit,tracker}=trace(service,dir);
	emit('dev','user/message',{source:{kind:'user'},content:[{type:'text',text:'实现 bills.js 的 invoice_paid，每种最多通知 7 次，并补测试'}]});
	call('dev','read',{file_path:'README.md'},'invoice_other 最多 100 次');
	call('dev','read',{file_path:'bills.js'},'1: const states = [invoice_sent,invoice_pending]; // 最多 500 次');
	const hint=await tracker.nextHint('sdev',1);
	assert.match(hint,/invoice_sent、invoice_pending.*最多通知 7 次.*下一次/);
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
	emit('dev','user/message',{content:[{type:'text',text:'复验失败，请继续修复'}]});
	const run=ok=>{
		call('dev','edit',{file_path:'foo.js'});
		call('dev','pwsh',{command:'node --test'},ok?'ℹ pass 7':'ℹ pass 5\nℹ fail 2',ok?0:1);
		return tracker.nextHint('sdev',1);
	};
	assert.equal(await run(true),undefined);
	assert.match(await run(false),/改动前通过 7 项/);
	assert.equal(await run(true),undefined);
	assert.equal(await run(false),undefined);
});

test('two edited passing rounds get one delivery reminder, a failed round breaks the streak',async t=>{
	const {service,dir}=await setup(t);
	const {call,emit,tracker}=trace(service,dir);
	emit('dev','user/message',{content:[{type:'text',text:'修复 foo.js 并测试'}]});
	const run=async ok=>{
		call('dev','edit',{file_path:'foo.js'});
		call('dev','pwsh',{command:'node --test'},ok?'ℹ pass 9':'ℹ fail 1',ok?0:1);
		return tracker.nextHint('sdev',1);
	};
	await run(true);
	await run(false);
	assert.equal(await run(true),undefined);
	assert.match(await run(true),/均通过 9 项/);
	assert.equal(await run(true),undefined);
});

test('large writes get a single incremental-edit reminder in scoped implementation work',async t=>{
	const {service,dir}=await setup(t);
	const {call,emit,tracker}=trace(service,dir);
	const write=()=>call('dev','write',{file_path:'test/main.test.js',content:'x'.repeat(5000)});
	emit('dev','user/message',{source:{kind:'user'},content:[{type:'text',text:'实现 main.js 并补测试'}]});
	write();
	assert.match(await tracker.nextHint('sdev',1),/edit 或 apply_patch/);
	write();
	assert.equal(await tracker.nextHint('sdev',1),undefined);
	write();
	emit('dev','turn/end',{turn:1});
	assert.equal(await tracker.nextHint('sdev',1),undefined);
});

test('two whole writes to the same file before validation warn once, separate files and tested changes do not',async t=>{
	const {service,dir}=await setup(t);
	const {call,emit,tracker}=trace(service,dir);
	emit('dev','user/message',{content:[{type:'text',text:'修复 order.js 并补测试'}]});
	const write=file_path=>call('dev','write',{file_path,content:'short'});
	write('test/order.js');
	write('order.js');
	assert.equal(await tracker.nextHint('sdev',1),undefined);
	call('dev','pwsh',{command:'node --test'},'ℹ pass 1');
	await tracker.nextHint('sdev',1);
	write('order.js');
	assert.equal(await tracker.nextHint('sdev',1),undefined);
	write('order.js');
	assert.match(await tracker.nextHint('sdev',1),/覆盖同一路径/);
	write('order.js');
	assert.equal(await tracker.nextHint('sdev',1),undefined);
});

test('test-only churn surfaces the evidence once, even when the first failing case changes',async t=>{
	const {service,dir}=await setup(t);
	const {call,emit,tracker}=trace(service,dir);
	emit('dev','user/message',{content:[{type:'text',text:'修复 foo.js 并测试'}]});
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
	assert.match(await run('c'),/3 次只编辑测试/);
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
	assert.match(await run(1,1),/连续失败 3 次/);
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
	assert.match(hints[0],/实测 false，期望 true/);
	assert.match(hints[1],/spec.js:6/);
	assert.match(hints[1],/真实调用链/);
});
