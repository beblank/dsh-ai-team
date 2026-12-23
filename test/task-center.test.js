import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { captureArtifacts, evidenceFileNames, readAttachment } from '../lib/host/attachment-routes.js';
import { taskHistory } from '../lib/host/task-history.js';
import { predictionAnchor, predictInput, projectRules } from '../lib/host/next-input.js';
import { planWakes } from '../lib/host/waker.js';

test('source, batch-created task, immutable submissions, their reviewers and shared artifacts stay connected', async t => {
	const dir = await mkdtemp(join(tmpdir(),'ai-team-history-'));
	t.after(()=>rm(dir,{recursive:true,force:true}));
	const files = new Map();
	const store = {
		async saveFile({data,name}) {
			const attachmentId = String(files.size+1);
			files.set(attachmentId,data);
			return {attachmentId,name,bytes:data.length};
		},
		readFileStream(ref) { return files.get(ref.attachmentId); },
	};
	await writeFile(join(dir,'report.txt'),'first');
	assert.deepEqual(await evidenceFileNames(['design discussion','https://example.org','../report.txt','report.txt'],dir),['report.txt']);
	assert.deepEqual(await evidenceFileNames([{kind:'text',value:'report.txt'}],dir),['report.txt']);
	const first = await captureArtifacts(['report.txt'],dir,store);
	await writeFile(join(dir,'report.txt'),'second');
	const second = await captureArtifacts(['report.txt'],dir,store);
	await assert.rejects(captureArtifacts(['../missing-file'],dir,store));
	const state = {tasks:{a:{originRefs:['source']},b:{originRefs:['source']}},members:{}};
	const events = [
		{type:'stream/posted',id:'source',payload:{kind:'human_message',body:'Please produce the report'}},
		{type:'project/tasks-confirmed',id:'batch',actor:{kind:'human'},payload:{changes:[{type:'task/created',payload:{taskId:'a',title:'Report'}}]}},
		{type:'task/submitted',id:'v1',payload:{taskId:'a',evidence:first}},
		{type:'task/changes-requested',payload:{taskId:'a',submissionId:'v1',note:'Please revise'}},
		{type:'task/submitted',id:'v2',payload:{taskId:'a',evidence:second}},
		{type:'task/submitted',id:'shared',payload:{taskId:'b',evidence:first}},
	].map((event,i)=>({...event,seq:i+1,projectId:'p'}));
	const history=taskHistory(events,state,'a');
	assert.deepEqual(history.map(e=>e.type),['stream/posted','task/created','task/submitted','task/changes-requested','task/submitted']);
	assert.equal(history[0].source,true);
	assert.equal(history[0].taskId,null);
	assert.deepEqual(history[0].relatedTasks,['b']);
	assert.equal(history[3].submissionId,'v1');
	const oldEvents=events.map(event=>event.type==='task/changes-requested'?{...event,payload:{taskId:'a'}}:event);
	assert.equal(taskHistory(oldEvents,state,'a')[3].submissionInferred,true);
	assert.deepEqual(history[2].evidence[0].taskIds,['a','b']);
	for(const [row,expected] of [[history[2],'first'],[history[4],'second']]){
		const url=new URL(row.evidence[0].url,'http://localhost');
		assert.equal((await readAttachment({store,state,events,url})).bytes.toString(),expected);
		url.searchParams.set('task','unrelated');
		assert.equal((await readAttachment({store,state,events,url})).status,404);
	}
});

test('history keeps the owner of each batch change and never assigns shared messages to one task',()=>{
	const state={tasks:{a:{},b:{},c:{}}};
	const events=[
		{id:'batch',seq:1,type:'project/tasks-confirmed',actor:{kind:'human'},payload:{changes:[
			{type:'task/created',payload:{task:{taskId:'a'}}},
			{type:'task/assigned',payload:{taskId:'a'}},
			{type:'task/created',payload:{taskId:'b',blockedBy:['a']}},
			{type:'task/created',payload:{taskId:'c'}},
		]}},
		{id:'shared',seq:2,type:'stream/posted',payload:{taskIds:['a','b']}},
	];
	const rows=taskHistory(events,state,'a');
	assert.deepEqual(rows.map(row=>[row.id,row.type,row.taskId]),[
		['batch','task/created','a'],['batch','task/assigned','a'],
		['batch','task/created','b'],['shared','stream/posted',null],
	]);
	assert.deepEqual(rows[2].relatedTasks,['b']);
	assert.ok(rows.every(row=>!row.activity));
});

test('historical reviews follow the latest submission of their own task even with a linked delivery in between',()=>{
	const state={tasks:{a:{},b:{}}};
	for (const accepted of ['task/accepted','review/accepted','review/human_self_accept']) {
		const events=[
			['v1','task/submitted',{taskId:'a'}],
			['back','review/changes-requested',{id:'a'}],
			['v2','task/submitted',{taskId:'a'}],
			['other','task/submitted',{taskId:'b',evidence:[{ref:'a'}]}],
			['pass',accepted,{taskId:'a'}],
		].map(([id,type,payload],i)=>({id,type,payload,seq:i+1}));
		const rows=taskHistory(events,state,'a');
		assert.deepEqual(rows.map(row=>[row.taskId,row.activity,row.submissionId]),[
			['a','submitted',null],['a','returned','v1'],['a','submitted',null],
			['b','submitted',null],['a','accepted','v2'],
		]);
		assert.equal(rows[4].submissionInferred,true);
	}
});

test('prediction uses project guidance, a completed agent response and prior user corrections without tool execution',async t=>{
	const dir=await mkdtemp(join(tmpdir(),'ai-team-predict-'));
	t.after(()=>rm(dir,{recursive:true,force:true}));
	await mkdir(join(dir,'.github/workflows'),{recursive:true});
	await writeFile(join(dir,'AGENTS.md'),'Verify two rounds of results before delivery.');
	await writeFile(join(dir,'.github/workflows/test.yml'),'run: npm test');
	assert.ok((await projectRules(dir,'acceptance')).some(r=>r.source==='.github/workflows/test.yml:1'));
	const anchor={id:'answer',authorId:'a',kind:'milestone',body:'The two rounds of results differ',taskIds:[]};
	const state={projects:{p:{goal:'Verify the report',workspacePath:dir}},tasks:{},members:{a:{kind:'agent'}},stream:[anchor]};
	assert.equal(predictionAnchor(state),anchor);
	assert.equal(predictionAnchor({...state,stream:[{...anchor,kind:'human_message'}]}),null);
	let output='Please verify the two rounds of results.';
	const llm={async *stream(request){
		assert.equal(request.tools,undefined);
		assert.match(request.messages[1].content[0].text,/AGENTS.md:1/);
		assert.match(request.messages[1].content[0].text,/From now on, answer in English/);
		const report={state:output?'verification':'complete',done:'Both rounds are complete',gap:'Differences need checking',evidence:anchor.body,planningOnly:false};
		yield {type:'text-delta',text:request.messages[0].content[0].text.startsWith('Assess')?JSON.stringify(report):output};yield {type:'finish',reason:{kind:'stop'}};
	}};
	const options={runtime:{id:'p',service:{state},ledger:{events:[{id:'feedback',type:'stream/posted',payload:{kind:'human_message',body:'From now on, answer in English'}}]}},llm,anchor,selection:{provider:'test',model:'fixture'}};
	assert.equal(await predictInput(options),output);
	output=null;
	assert.equal(await predictInput(options),null);
});

test('only an explicit human question can wake the owner on a closed task',()=>{
	const state={projects:{p:{id:'p',ownerMemberId:'a'}},members:{a:{id:'a',kind:'agent',status:'idle'}},tasks:{t:{id:'t',ownerId:'a',status:'done'}}};
	const event={seq:5,type:'thread/posted',actor:{kind:'human'},projectId:'p',payload:{taskId:'t',authorId:'h',requestTeam:true}};
	assert.deepEqual(planWakes(state,{event},{},{projectId:'p'}).map(w=>w.reason),['task_question']);
	assert.deepEqual(planWakes(state,{event:{...event,actor:{kind:'agent'}}},{},{projectId:'p'}),[]);
});

test('task history follows cited messages in both directions without attaching unrelated activity',()=>{
	const state={tasks:{a:{},b:{}},members:{},inbox:{}};
	const events=[
		['brief','stream/posted',{body:'original attachment',attachments:[{type:'file',attachment:{name:'design.txt',attachmentId:'file'}}]}],
		['clarify','stream/posted',{parentEventId:'brief',body:'clarification'}],
		['review','thread/posted',{taskId:'a',refs:['clarify'],body:'see clarification'}],
		['reply','stream/posted',{parentEventId:'review',body:'follow-up'}],
		['inbox','inbox/item-created',{item:{id:'i',ref:{taskId:'a',title:'Choose a title'}}}],
		['other','thread/posted',{taskId:'b',refs:['brief'],body:'another card'}],
		['free','stream/posted',{body:'project announcement'}],
	].map(([id,type,payload],i)=>({id,type,payload,seq:i+1,projectId:'p'}));
	const rows=taskHistory(events,state,'a');
	assert.deepEqual(rows.map(row=>row.id),['brief','clarify','review','reply','inbox']);
	assert.ok(rows[0].evidence[0].url.includes('seq=1'));
	assert.deepEqual(rows[3].refs,['review']);
	assert.equal(rows.at(-1).text,'Choose a title');
});

test('a scoped follow-up wakes the owner on the existing task and carries its original ledger ID',()=>{
	const state={projects:{p:{id:'p',ownerMemberId:'m'}},members:{m:{id:'m',kind:'agent',status:'idle'}},tasks:{t:{id:'t',status:'pending_acceptance'}}};
	const event={id:'event1',seq:8,type:'stream/posted',projectId:'p',payload:{kind:'human_message',body:'Why was it returned?',taskIds:['t']}};
	const [wake]=planWakes(state,{event},{},{projectId:'p'});
	assert.equal(wake.taskId,'t');
	assert.match(wake.prompt,/on the original card/);
	assert.match(wake.prompt,/event1/);
});

test('retrieves nested project rules and older relevant human corrections with their source',async t=>{
	const dir=await mkdtemp(join(tmpdir(),'ai-team-rules-'));
	t.after(()=>rm(dir,{recursive:true,force:true}));
	await mkdir(join(dir,'pkg'),{recursive:true});
	await writeFile(join(dir,'pkg','AGENTS.md'),'Use cedar for the mosaic checks.');
	const anchor={kind:'milestone',body:'Which mosaic check applies to pkg/demo.py?',taskIds:['t']};
	const state={projects:{p:{workspacePath:dir}},tasks:{t:{title:'mosaic'}},stream:[anchor]};
	const events=Array.from({length:14},(_,i)=>({id:'event'+i,type:'stream/posted',payload:{
		kind:'human_message',body:i?'Use checklist '+i+' from now on':'Always run mosaic offline.'}}));
	const llm={async *stream({messages}){
		const data=JSON.parse(messages[1].content[0].text);
		assert.ok(data.rules.some(rule=>rule.source==='pkg/AGENTS.md:1' && rule.value.includes('cedar')));
		assert.equal(data.corrections[0].source,'event0');
		const report={state:'decision',done:'check identified',gap:'choose the check',evidence:anchor.body,planningOnly:false};
		yield {type:'text-delta',text:data.assessment?'Run cedar offline.':JSON.stringify(report)};yield {type:'finish',reason:{kind:'stop'}};
	}};
	assert.equal(await predictInput({anchor,llm,runtime:{id:'p',service:{state},ledger:{events}}}),'Run cedar offline.');
});

test('project documentation alone cannot turn a generic update into a user instruction',async()=>{
	const anchor={kind:'milestone',body:'Progress update received.'};
	const state={projects:{p:{}},tasks:{},stream:[anchor]};
	const outputs=[JSON.stringify({state:'no_handoff',done:anchor.body,gap:'',evidence:''})];
	const llm={async *stream(){
		yield {type:'text-delta',text:outputs.shift()};yield {type:'finish',reason:{kind:'stop'}};
	}};
	assert.equal(await predictInput({llm,anchor,runtime:{id:'p',service:{state},ledger:{events:[]}}}),null);
	assert.equal(outputs.length,0);
});
