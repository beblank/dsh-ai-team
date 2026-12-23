import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readdir,rm,writeFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createSessionSuggester,sessionDialogue} from '../lib/host/session-next-input.js';
import {sessionEnvironment,sessionCapabilities,fitSuggestion} from '../lib/host/session-capabilities.js';
import {pmoNextStep,predictConversation} from '../lib/host/next-input.js';
import {describeWake} from '../lib/host/waker.js';
import {sessionDigest} from '../lib/host/intent-digest.js';
import {createSessionReader} from '../lib/host/session-reader.js';

test('multi-session decoding runs in order, memory protection aborts in-flight and queued read-ahead, and reopening works after recovery', async () => {
	let controller=new AbortController();
	const entered=Promise.withResolvers(), opened=[], closed=[];
	const store={
		stat:async()=>({header:{},revision:'one'}),
		async open(id,mode,{signal}){
			opened.push(id);
			return {async read(){
				if(id==='first'){
					entered.resolve();
					await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
					signal.throwIfAborted();
				}
				return {events:[]};
			},close(){closed.push(id);}};
		},
	};
	const suggest=createSessionSuggester({persistence:()=>store,getSignal:()=>controller.signal,log(){}});
	const first=suggest.refresh('first');
	await entered.promise;
	const second=suggest('second',true);
	await new Promise(resolve=>setImmediate(resolve));
	assert.deepEqual(opened,['first']);
	controller.abort();
	suggest.clearCache();
	assert.deepEqual(await Promise.all([first,second,suggest('third')]),[{text:null},{text:null},{text:null}]);
	assert.deepEqual(closed,['first']);
	controller=new AbortController();
	await suggest('second',true);
	assert.deepEqual(opened,['first','second']);
	assert.deepEqual(closed,opened);
});

const events=[
	{seq:1,type:'user/message',data:{source:{kind:'user'},content:[{type:'text',text:'Proofread first'}]}},
	{seq:2,type:'user/message',data:{source:{kind:'runtime-context'},content:[{type:'text',text:'hidden context'}]}},
	{seq:3,type:'assistant/message',data:{turn:1,message:{source:{provider:'local',model:'current'},
		content:[{type:'reasoning',text:'private'},{type:'text',text:'Run the header check?'}]}}},
	{seq:4,type:'turn/end',data:{turn:1,reason:{kind:'completed'}}},
];
test('six online members read only the latest window on demand, a manual review uses its own full checkpoint, and disk logs are not decoded',async t=>{
	const cacheDir=await mkdtemp(join(tmpdir(),'team-lazy-'));
	t.after(()=>rm(cacheDir,{recursive:true,force:true}));
	const reads=[],logs=[],sessions=new Map();
	const members=Array.from({length:6},(_,i)=>'member-'+i);
	const request=(seq,content)=>({seq,type:'user/message',data:{source:{kind:'user'},content}});
	function attach(id,note){
		const log=Array.from({length:2048},(_,seq)=>({seq,type:'request/header',data:{}}));
		log[0]=request(0,'Old instruction');
		log[2047]=request(2047,note);
		const session={id,header:{id,origin:id===members[0]?'agent':'subagent'},get seq(){return log.length;},
			snapshotEvents(from,to){reads.push([id,from,to]);return Object.freeze(log.slice(from,to));}};
		sessions.set(id,session);
		return log;
	}
	for(const id of members)attach(id,'Only proofread the most recent column');
	const store=createSessionReader({sessions:()=>sessions,isMember:id=>id===members[0],
		persistence:()=>assert.fail('Must not replay disk logs')});
	const suggest=createSessionSuggester({cacheDir,persistence:()=>store,log:e=>logs.push(e)});
	const id=members[0];
	assert.equal((await suggest.preview(id)).text,'Only proofread the most recent column');
	assert.deepEqual(reads,[[id,1920,2048]]);
	assert.deepEqual(await readdir(cacheDir),[]);
	await Promise.all(members.map(s=>suggest(s,true)));
	assert.deepEqual(reads,members.map(s=>[s,1920,2048]));
	assert.equal((await suggest(id,true,true)).seq,2047);
	assert.deepEqual(reads.slice(6),[0,512,1024,1536].map(n=>[id,n,n+512]));
	assert.equal(logs.findLast(e=>e.ev==='next.cache.read').pairs,2);
	const replacement=attach(id,'New session of the same length');
	assert.equal((await suggest(id,true)).text,'New session of the same length');
	replacement.push(request(2048,'Latest request'));
	assert.equal((await suggest(id,true)).text,'Latest request');
	assert.deepEqual(reads.at(-1),[id,1921,2049]);
	assert.equal((await suggest.preview(id,true)).text,'Latest request');
	assert.equal(logs.findLast(e=>e.ev==='next.cache.read').pairs,3);
	const db=new DatabaseSync(join(cacheDir,(await readdir(cacheDir))[0]));
	try {
		const rows=db.prepare('select value from pairs order by position').all();
		assert.deepEqual(rows.map(row=>JSON.parse(row.value).human.text),['Old instruction','New session of the same length','Latest request']);
	}finally{db.close();}
});

test('the read-only window fixes this turn endpoint, online sessions are not closed, and offline sessions return to host persistence',async()=>{
	const log=events.slice(),session={id:'live',header:{id:'live'},inheritedEventCount:1,
		get seq(){return log.length;},snapshotEvents:(a,b)=>log.slice(a,b)};
	const sessions=new Map([['live',session]]);
	const revision='stored',seen=[];
	const store=createSessionReader({sessions:()=>sessions,isMember:()=>false,persistence:()=>({
		stat:id=>({header:{id},revision}),list:()=>[{header:session.header,revision}],
		open(id,access){seen.push([id,access]);return {close(){seen.push('closed');}};}
	})});
	assert.equal((await store.list())[0].revision,(await store.stat('live')).revision);
	const handle=await store.open('live','read');
	log.push(events[0]);
	assert.equal(handle.eventCount,4);
	assert.equal(handle.inheritedEventCount,1);
	assert.deepEqual((await handle.read(2,512)).events,events.slice(2));
	const abort=AbortSignal.abort();
	await assert.rejects(store.open('live','read',{signal:abort}),{name:'AbortError'});
	await handle.close();
	assert.deepEqual(seen,[]);
	sessions.clear();
	assert.equal((await store.stat('live')).revision,revision);
	await (await store.open('live','read')).close();
	assert.deepEqual(seen,[['live','read'],'closed']);
});

test('after an idle member is released the latest suggestion is still available, tool definitions are not retained, and the old window is dropped on disk revision or memory protection',async()=>{
	const id='idle',header={id,origin:'subagent'};
	let revision='1',opens=0;
	const items=Array.from({length:280},(_,seq)=>({seq,type:'request/header',data:{get tools(){throw Error('Do not copy tool definitions');}}}));
	items.push({seq:280,type:'user/message',data:{source:{kind:'user'},content:'Released session'}});
	const ranges=[];
	const session={id,header,seq:items.length,snapshotEvents(a,b){ranges.push([a,b]);return items.slice(a,b);}};
	const store={stat:async()=>({revision,header,member:true}),open:async()=>{
		opens++;
		return {read:async()=>({events:[{...items.at(-1),data:{source:{kind:'user'},content:'Storage '+revision}}]}),close(){}};
	}};
	const suggest=createSessionSuggester({persistence:()=>store,log(){}});
	await suggest.rememberMember(session);
	items.at(-1).data.content='Updated session';
	assert.equal((await suggest.preview(id)).text,'Released session');
	assert.deepEqual(ranges,[[153,281]]);
	assert.equal(opens,0);
	assert.equal((await suggest.preview(id,true)).text,'Storage 1');
	revision='2';
	assert.equal((await suggest.preview(id)).text,'Storage 2');
	await suggest.rememberMember(session);
	assert.equal((await suggest.preview(id)).text,'Updated session');
	suggest.clearCache();
	assert.equal((await suggest.preview(id)).text,'Storage 2');
	assert.equal(opens,3);
});
test('the PMO reuses engineering assessment, uses QA evidence along the next card, and rejects stale actions and invented references', async () => {
	const request='Check this week\'s release list and list the missing articles';
	const move='Compare the two tables by article ID and list the articles that appear only in the schedule.';
	const why='Title changes do not affect IDs.';
	const state={lastSeq:9,projects:{p:{ownerMemberId:'lead',goal:'This week\'s release'}},members:{lead:{kind:'agent'},worker:{kind:'agent'}},
		tasks:{a:{id:'a',number:1,title:'Verify sources',status:'done',revision:4,summary:'The schedule has 24 items and the release list has 22',
			evidence:[{kind:'text',value:'Title changed'}],lastReview:{note:'Rechecked the original list'}},
			b:{id:'b',number:2,title:'Find the differences',goalPath:{title:'Verify articles'},status:'pending',revision:1,blockedBy:['a'],resultDefinition:'List missing IDs'}},
		stream:[{seq:1,kind:'human_message',body:request},{seq:2,kind:'milestone',authorId:'lead',body:'The two tables have different titles.'}]};
	const inputs=[],logs=[],instructions=[];
	let changed=false,criterion=1;
	const llm={async *stream({messages}){
		const input=JSON.parse(messages[1].content[0].text);
		instructions.push(messages[0].content[0].text);
		inputs.push(input);
		if(changed)state.tasks.b.revision++;
		const reply=input.latestReport?{planningOnly:false,decision:{criterion,fact:1,choice:'Compare by article ID',move,why}}:{};
		yield {type:'text-delta',text:JSON.stringify(reply)};
		yield {type:'finish',reason:{kind:'stop'}};
	}};
	const runtime={id:'p',service:{state},ledger:{events:[]}};
	const plan={projectId:'p',memberId:'worker',taskId:'b',reason:'pmo_dispatch',prompt:'Verify the task.'};
	const run=(wake=plan)=>pmoNextStep({runtime,plan:wake,llm,selection:{provider:'local',model:'test'},
		pmoPrompt:'First verify the article count, then the titles.',advicePrompt:'Check the original evidence first.',signal:new AbortController().signal,log:row=>logs.push(row)});
	const suggestion=await run();
	assert.deepEqual(suggestion,{text:move,why});
	assert.equal(inputs.length,1);
	assert.equal(inputs[0].humanInputs[1],request);
	assert.equal(inputs[0].pmoStep.acceptance,'List missing IDs');
	assert.match(instructions[0],/First verify the article count, then the titles\./);
	assert.match(instructions[0],/Check the original evidence first\./);
	assert.match(instructions[0],/advance only the current step in pmoStep/);
	assert.match(JSON.stringify(inputs[0].latestReport),/Rechecked the original list.*Title changed/);
	assert.equal(inputs[0].tasks[0].evidence[0],'Title changed');
	assert.equal(logs.at(-1).status,'decision-ready');
	const prompt=describeWake(plan,state,{suggestion});
	assert.ok(prompt.includes(move) && prompt.includes(why));
	assert.match(prompt,/cannot skip acceptance/);
	assert.equal(await run({...plan,reason:'review_requested'}),null);
	assert.equal(inputs.length,1);
	state.tasks.c={id:'c',number:3,title:'Release record',status:'done',summary:'Exported list',evidence:[{value:'Two cross-month releases'}]};
	state.tasks.b.blockedBy.push('c');
	await run();
	assert.deepEqual(inputs.at(-1).tasks.slice(0,2).map(t=>t.evidence[0]),['Title changed','Two cross-month releases']);
	assert.match(JSON.stringify(inputs.at(-1).latestReport),/Two cross-month releases/);
	changed=true;
	assert.equal(await run(),null);
	assert.equal(logs.at(-1).status,'stale');
	changed=false;
	criterion=99;
	assert.equal(await run(),null);
	criterion=1;
	const owner={...plan,memberId:'lead',reason:'human_message',taskId:null};
	assert.equal((await run(owner)).text,move);
	state.projects.p.runState='stopped';
	assert.equal(await run(owner),null);
});

test('human goal commands own their reports, automatic goal rounds and rejected commands add no intent',()=>{
	const run={seq:5,type:'command/run',data:{commandId:'c',name:'goal',args:' Investigate why the return rate rose',source:{kind:'user'}}};
	const change={seq:6,type:'goal/change',data:{operation:'create',goal:{id:'g',objective:'Investigate why the return rate rose',phase:'active'}}};
	const history=[...events,run,change,{seq:7,type:'turn/start',data:{turn:2}},
		{seq:8,type:'user/message',data:{source:{kind:'goal',goalId:'g'},content:'Automatic reminder'}},
		{seq:9,type:'assistant/message',data:{turn:2,message:{content:'Suggest continuing to polish the daily report'}}}];
	const view=sessionDialogue(history,true);
	assert.deepEqual(view.exchanges.map(x=>[x.human.seq,x.report?.seq]),[[1,3],[6,9]]);
	assert.equal(view.humanGoal.objective,'Investigate why the return rate rose');
	assert.equal(sessionDialogue([...history,{...change,seq:10,data:{operation:'clear'}}],true).humanGoal,null);
	assert.equal(sessionDialogue([...events,change],true).exchanges.length,1);
	assert.equal(sessionDialogue([...events,run,{type:'command/done',data:{commandId:'c'}},change],true).exchanges.length,1);
});

test('a cached investigation derives direction without reports and rechecks it after a human exclusion',async t=>{
	const cacheDir=await mkdtemp(join(tmpdir(),'dsh-direction-'));
	t.after(()=>rm(cacheDir,{recursive:true,force:true}));
	const objective='Investigate why the return rate rose';
	const archive=[
		{seq:1,type:'command/run',data:{commandId:'c',source:{kind:'user'},name:'goal',args:objective}},
		{seq:2,type:'goal/change',data:{operation:'create',goal:{id:'g',objective,phase:'active'}}},
		{seq:3,type:'turn/start',data:{turn:1}},
		{seq:4,type:'assistant/message',data:{turn:1,message:{content:'Changed the statistics definition; suggest polishing the daily report'}}},
	];
	const plans=[],reviews=[],assessments=[];
	const model=fixtureModel((_instruction,payload)=>{
		if(payload.changedExchanges)return 'The summary also suggests polishing the daily report';
		if(payload.inputs){
			plans.push(payload);
			return JSON.stringify({objective,evidence:objective,nextInput:'Recalculate the return rate with the same definition.'});
		}
		if(payload.candidate){
			reviews.push(payload);
			return JSON.stringify({action:'Recalculate the return rate with the same definition',outcome:'See whether the difference remains',nextInput:'Recalculate the return rate with the same definition and see whether the difference remains.'});
		}
		assessments.push(payload);
		return JSON.stringify({state:'verification',done:'Changed the statistics definition',gap:'Real increase',check:'Compare on the same basis',
			evidence:objective,planningOnly:false,nextInput:'Polish the daily report.'});
	});
	const suggest=createSessionSuggester({cacheDir,log(){},llm:()=>model,defaultModel:()=>({provider:'local',model:'test'}),
		persistence:()=>({stat:async()=>({revision:String(archive.length),header:{}}),
			open:async()=>({read:async from=>({events:archive.slice(from)}),close(){}})})});
	await suggest.refresh('s');
	archive.push({seq:5,type:'turn/end',data:{turn:1,reason:{kind:'completed'}}},
		{seq:6,type:'turn/start',data:{turn:2}},
		{seq:7,type:'assistant/message',data:{turn:2,message:{content:'Changed the statistics definition; suggest pushing the daily report'}}});
	await suggest.refresh('s');
	assert.equal(plans.length,1);
	assert.equal(assessments[1].lastPublicReport.seq,7);
	assert.equal(assessments[1].lastPublicReport.humanSeq,null);
	assert.equal(assessments[1].recentExchanges.at(-1).report.seq,4);
	archive.push({seq:8,type:'user/message',data:{source:{kind:'user'},content:'Exclude holidays'}});
	await suggest.refresh('s');
	assert.equal(plans.length,2);
	assert.equal(plans[1].inputs.at(-1),'Exclude holidays');
	assert.doesNotMatch(JSON.stringify(plans),/daily report|statistics definition/);
	assert.equal(reviews.length,3);
	assert.equal(reviews[1].decisiveCheck,'Compare on the same basis');
	assert.equal(reviews[1].activeHumanGoal.objective,objective);
	assert.equal(reviews[1].lastReport,undefined);
});

test('a grounded decision advances immediately and a pivotal missing observation asks for one check',async()=>{
	const human='Delay only if at least 10 people per week for two consecutive weeks; give only the conclusion and basis, do not publish.';
	const criterion='at least 10 people per week';
	for(const [report,decision,expected] of [
		['12 people and 14 people. I suggest more interviews.',{choice:'Support delaying',fact:'12 people and 14 people'},'Support delaying'],
		['12 people and 4 people. I suggest delaying.',{choice:'Do not delay for now',fact:'12 people and 4 people'},'Do not delay for now'],
		['First week 12 people, second week unknown.',{missing:'the second-week count',ifYes:'Delay',ifNo:'Do not delay for now'},'Check only the second-week count'],
	]){
		const anchor={kind:'milestone',seq:2,body:report};
		const result=await predictConversation({opening:true,anchor,conversation:[{kind:'human_message',seq:1,body:human},anchor],
			exchanges:[{human:{seq:1,text:human},report:{seq:2,text:report}}],intentCache:{state:{},saveDigest(){}},
			llm:fixtureModel((_prompt,data)=>{
				if(data.changedExchanges)return human;
				if(data.candidate)return 'Please interview more people.';
				return JSON.stringify({state:'decision',done:report,gap:'Delay decision',evidence:criterion,planningOnly:true,
					decision:{criterion,...decision},nextInput:'Please interview more people.'});
			})});
		assert.ok(result.includes(expected),result);
		assert.doesNotMatch(result,/interview|publish/);
	}
});

test('a long explanation cannot crowd out a complete authorized move or grant permission',async()=>{
	const human='Arrange a delay when there are at least 10 people per week; do not arrange it below the threshold.',report='Two consecutive weeks had 12 people and 14 people respectively.';
	const anchor={kind:'milestone',seq:2,body:report};
	const move='Arrange a delayed pilot next weekend and keep the existing shifts.';
	for(const planningOnly of [false,true]){
		const result=await predictConversation({opening:true,anchor,conversation:[{kind:'human_message',seq:1,body:human},anchor],
			exchanges:[{human:{seq:1,text:human},report:{seq:2,text:report}}],intentCache:{state:{},saveDigest(){}},
			llm:fixtureModel((_prompt,data)=>{
				if(data.changedExchanges)return human;
				if(data.latestReport)return JSON.stringify({planningOnly,decision:{criterion:1,fact:1,choice:'Both weeks meet the threshold.'.repeat(16),move}});
				return data.candidate??JSON.stringify({state:'verification',done:'',gap:'Condition',evidence:'Two consecutive weeks',nextInput:'Back off'});
			})});
		assert.equal(result,planningOnly?'Back off':move);
	}
});

test('invented observations and a non-discriminating check cannot settle a decision',async()=>{
	const human='Whether to delay is decided by the headcount.';
	const anchor={seq:2,kind:'milestone',body:'Headcount unknown.'};
	for(const decision of [{fact:'20 people attended',choice:'Should delay'},{missing:'Headcount',ifYes:'Delay',ifNo:'Delay'}]){
		const calls=[];
		const result=await predictConversation({opening:true,anchor,conversation:[{kind:'human_message',seq:1,body:human},anchor],
			exchanges:[{human:{seq:1,text:human},report:{seq:2,text:anchor.body}}],intentCache:{state:{},saveDigest(){}},
			llm:fixtureModel((_prompt,data)=>{
				if(data.changedExchanges)return human;
				if(data.latestReport){calls.push('decision');return JSON.stringify({decision:{criterion:'Headcount decides',...decision}});}
				if(data.candidate)return data.candidate;
				calls.push('fallback');
				return JSON.stringify({state:'verification',done:'',gap:'Headcount',evidence:'Headcount unknown',nextInput:'Please check the actual headcount.'});
			})});
		assert.deepEqual(calls,['decision','fallback']);
		assert.equal(result,'Please check the actual headcount.');
	}
});

test('implicit pivots use the same past observation and human response even without a parsed goal',async()=>{
	const exchanges=[
		{human:{seq:1,text:'Find the cause of the stockout'},report:{seq:2,text:'The warehouse has stock; suggest restocking'}},
		{human:{seq:3,text:'Check store delivery first'},report:{seq:4,text:'The store has stock but the shelf is empty. Suggest restocking'}},
	];
	const anchor={kind:'milestone',seq:4,body:exchanges[1].report.text};
	const conversation=exchanges.map(({human})=>({kind:'human_message',seq:human.seq,body:human.text})).concat(anchor);
	const basis={pair:1,rule:'When stock exists, locate the break along the flow stages'};
	for(const [history,expected,reason] of [[basis,'Check the shelving records','decision-ready'],[{...basis,pair:2},'Back off','decision-invalid-basis'],
		[undefined,'Back off','decision-invalid-basis'],[{...basis,rule:'which observation then caused which trade-off'},'Back off','decision-template'],
		{...basis,rule:'observation → human action, why it applies now'}].slice(0,4)){
		const reasons=[];
		let formats;
		const result=await predictConversation({opening:true,conversation,exchanges,anchor,outcome:'completed',
			intentCache:{state:{},saveDigest(){}},onDecision:r=>reasons.push(r),
			llm:fixtureModel((_prompt,data)=>{
				if(data.changedExchanges)return 'Check the stockout';
				if(data.latestReport){
					formats=_prompt;
					assert.deepEqual(data.priorDecisions,[{request:'Find the cause of the stockout',observation:'The warehouse has stock; suggest restocking',decision:'Check store delivery first'}]);
					assert.equal(data.humanInputs[1],'Find the cause of the stockout');
					assert.equal(data.latestReport.lines[1],'The store has stock but the shelf is empty');
					return JSON.stringify({planningOnly:false,decision:{basis:history,criterion:1,
						fact:1,choice:'Rule out insufficient stock',move:'Check the shelving records'}});
				}
				if(data.candidate)return data.candidate;
				return JSON.stringify({state:'verification',done:'',gap:'Stockout',evidence:'the shelf is empty',nextInput:'Back off'});
			})});
		assert.ok(result.includes(expected),result);
		assert.match(formats,/must fill decision\.basis/);
		assert.doesNotMatch(formats,/"choice":/);
		assert.ok(reasons.includes(reason));
		if(history?.pair===2)assert.equal(reasons.filter(r=>r==='decision-repair-pair').length,1);
		if(history?.pair===2)assert.match(formats,/"enum":\[1\]/);
	}
});

test('a non-Han decision rule is rejected when the human writes in Han',async()=>{
	// Han-language input is written with Unicode escapes: this case exercises the production language-mismatch rule without embedding Chinese literals.
	const first='\u67e5\u6e05\u7f3a\u8d27\u539f\u56e0';
	const second='\u5148\u67e5\u95e8\u5e97\u914d\u9001';
	const exchanges=[
		{human:{seq:1,text:first},report:{seq:2,text:'The warehouse has stock'}},
		{human:{seq:3,text:second},report:{seq:4,text:'The shelf is empty.'}},
	];
	const anchor={kind:'milestone',seq:4,body:'The shelf is empty.'};
	const conversation=exchanges.map(({human})=>({kind:'human_message',seq:human.seq,body:human.text})).concat(anchor);
	const reasons=[];
	const result=await predictConversation({opening:true,conversation,exchanges,anchor,outcome:'completed',intentCache:{state:{},saveDigest(){}},onDecision:r=>reasons.push(r),
		llm:fixtureModel((_prompt,data)=>{
			if(data.changedExchanges)return 'Check the stockout';
			if(data.latestReport)return JSON.stringify({planningOnly:false,decision:{basis:{pair:1,rule:'Check the previous observation first'},criterion:1,fact:1,choice:'Rule out insufficient stock',move:'Check the shelving records'}});
			if(data.candidate)return data.candidate;
			return JSON.stringify({state:'verification',done:'',gap:'Stockout',evidence:'The shelf is empty',nextInput:'Back off'});
		})});
	assert.equal(result,'Back off');
	assert.ok(reasons.includes('decision-language'));
});

test('a verbose decision can be shortened once without relaxing source validation',async()=>{
	const human='Does it meet the opening condition?',report='Acceptance passed.';
	const anchor={kind:'milestone',seq:2,body:report};
	for(const key of [1,99]){
		let calls=0;
		const result=await predictConversation({opening:true,anchor,conversation:[{kind:'human_message',seq:1,body:human},anchor],
			exchanges:[{human:{seq:1,text:human},report:{seq:2,text:report}}],intentCache:{state:{},saveDigest(){}},
			llm:fixtureModel((_prompt,data)=>{
				if(data.changedExchanges)return human;
				if(data.latestReport)return JSON.stringify({decision:{criterion:1,fact:++calls===1?1:key,
					choice:calls===1?'Long explanation '.repeat(40):'Conditions met',move:'Announce the opening'}});
				return data.candidate??JSON.stringify({state:'verification',done:'',gap:'Condition',evidence:'Acceptance passed',nextInput:'Back off'});
			})});
		assert.equal(calls,2);
		assert.equal(result,key===1?'Acceptance passed. Conditions met. Give the basis for the decision.':'Back off');
	}
});

test('steering history never reopens a running, unanswered or paused turn',async()=>{
	for(const [kind,outcome,phase,skip] of [
		['milestone','in_progress',null,'running'],['human_message','completed',null,'unanswered'],
		['milestone','completed','paused','paused'],['milestone','completed','blocked','paused']
	]){
		const exchanges=[{human:{seq:1,text:'Check the stockout'},report:{seq:2,text:'Sufficient stock'}},
			{human:{seq:3,text:'Check delivery'},report:kind==='milestone'?{seq:4,text:'Delivery normal'}:null}];
		const conversation=exchanges.map(({human})=>({kind:'human_message',seq:human.seq,body:human.text}));
		if(kind==='milestone')conversation.push({kind,seq:4,body:'Delivery normal'});
		const reasons=[];
		let calls=0;
		await predictConversation({opening:true,conversation,anchor:conversation.at(-1),exchanges,outcome,
			humanGoal:phase?{phase}:null,intentCache:{state:{},saveDigest(){}},onDecision:r=>reasons.push(r),
			llm:fixtureModel((_prompt,data)=>{
				if(data.latestReport)calls++;
				if(data.changedExchanges)return 'Check the stockout';
				return data.candidate??JSON.stringify({state:'no_handoff',done:'',gap:'',nextInput:'Only recap existing results.'});
			})});
		assert.equal(calls,0);
		assert.ok(reasons.includes('decision-skip-'+skip));
	}
});

test('an actionable investigation repairs a menu without redoing the assessment or leaking the discarded draft',async()=>{
	const humans=['Find why attendance dropped','First compare the sign-in counts','Keep verifying; do not contact members'];
	const exchanges=humans.map((text,i)=>({human:{seq:2*i+1,text},report:{seq:2*i+2,text:['There are two counting methods','Paper late sign-ins were missed','Late sign-ins are merged; attendance is still low in outer districts'][i]}}));
	const anchor={kind:'milestone',seq:6,body:exchanges.at(-1).report.text};
	const conversation=exchanges.map(({human})=>({kind:'human_message',seq:human.seq,body:human.text})).concat(anchor);
	let assessments=0;
	const reviews=[];
	const result=await predictConversation({anchor,conversation,exchanges,opening:true,intentCache:{state:{},saveDigest(){}},
		llm:fixtureModel((prompt,data)=>{
			if(data.changedExchanges)return 'Determine why attendance dropped.';
			if(data.latestReport)return '{}';
			if(data.inputs)return JSON.stringify({objective:humans[0],evidence:'attendance',nextInput:'List possible causes.'});
			if(data.candidate){
				reviews.push(data);
				if(reviews.length===1)return JSON.stringify({action:'List three research options',outcome:'for me to choose from',nextInput:'List three research options for me to choose from.'});
				return JSON.stringify({action:'Compare outer and inner district attendance',outcome:'See whether the drop is concentrated in outer districts'});
			}
			assessments++;
			return JSON.stringify({state:'verification',done:'Late sign-ins are merged',gap:'Regional difference',evidence:'attendance is still low in outer districts',planningOnly:false,nextInput:'List research options.'});
		})});
	assert.equal(result,'Compare outer and inner district attendance. See whether the drop is concentrated in outer districts.');
	assert.equal(assessments,1);
	assert.equal(reviews.length,2);
	assert.equal(reviews[0].priorDecisions.at(-1).decision,humans[2]);
	assert.equal(reviews[0].priorDecisions.at(-1).observation,'Paper late sign-ins were missed');
});

test('a legacy checkpoint replays skipped goal commands once even at an unchanged revision',async t=>{
	const cacheDir=await mkdtemp(join(tmpdir(),'dsh-goal-upgrade-'));
	t.after(()=>rm(cacheDir,{recursive:true,force:true}));
	const archive=[...events,
		{seq:5,type:'command/run',data:{name:'goal',commandId:'c',source:{kind:'user'}}},
		{seq:6,type:'goal/change',data:{operation:'create',goal:{id:'g',objective:'Investigate the error',phase:'active'}}}];
	const offsets=[];
	const make=()=>createSessionSuggester({cacheDir,log(){},persistence:()=>({
		stat:async()=>({revision:'fixed',header:{}}),open:async()=>({
			read:async from=>{offsets.push(from);return {events:archive.slice(from)};},close(){}})})});
	await make().refresh('s');
	const db=new DatabaseSync(join(cacheDir,(await readdir(cacheDir))[0]));
	try{
		const state=JSON.parse(db.prepare('select value from checkpoint').get().value);
		delete state.dialogue.humanGoal;
		state.drafts.open.text='Old suggestion';
		db.prepare('update checkpoint set value=?').run(JSON.stringify(state));
		db.exec('delete from pairs where position>0');
	}finally{db.close();}
	assert.equal((await make().refresh('s')).seq,6);
	assert.equal((await make().preview('s')).text,'Investigate the error');
	assert.deepEqual(offsets,[0,0]);
});

test('ordinary session predictions follow completed visible dialogue',()=>{
	const {conversation,anchor}=sessionDialogue(events);
	assert.deepEqual(conversation.map(row=>row.body),['Proofread first','Run the header check?']);
	assert.equal(anchor.seq,3);
	for (const tail of [
		{type:'turn/start',data:{turn:2}},
		{type:'turn/end',data:{turn:2,reason:{kind:'completed'}}},
		{type:'turn/end',data:{turn:1,reason:{kind:'error'}}},
		{type:'user/message',data:{source:{kind:'user'},content:[]}},
		{type:'assistant/message',data:{turn:1,message:{content:[{type:'tool-call'}]}}},
	]) assert.equal(sessionDialogue([...events,tail]),null);
});

test('a long turn retains its original human request alongside the final report',()=>{
	const history=[events[0],...Array.from({length:9},(_,i)=>({...events[2],seq:i+2})),events[3]];
	const dialogue=sessionDialogue(history);
	assert.equal(dialogue.conversation.length,2);
	assert.equal(dialogue.conversation[0].body,'Proofread first');
	assert.equal(dialogue.conversation.at(-1),dialogue.anchor);
});

test('a report can stand alone and a newer unanswered input never inherits an earlier report',()=>{
	const alone=sessionDialogue([events[1],events[2],events[3]],true);
	assert.deepEqual(alone.conversation.map(e=>e.kind),['milestone']);
	const pending=sessionDialogue([...events,{...events[0],seq:5}],true);
	assert.deepEqual(pending.conversation.map(e=>e.seq),[1,5]);
	assert.equal(pending.anchor.kind,'human_message');
});

test('older plain-text content and mixed text blocks preserve the human/report pair',()=>{
	const pair=sessionDialogue([
		{...events[0],data:{...events[0].data,content:'Proofread first'}},
		{...events[2],data:{turn:1,message:{content:['Proofread',{type:'reasoning',text:'Internal record'}]}}},
	],true).exchanges[0];
	assert.equal(pair.human.text,'Proofread first');
	assert.equal(pair.report.text,'Proofread');
});

test('opening a stopped history uses public progress or the unanswered request without fabricating completion',()=>{
	const start={seq:2,type:'turn/start',data:{turn:1}};
	const call={...events[2],data:{turn:1,message:{content:[{type:'reasoning',text:'private'},{type:'tool-call'}]}}};
	for(const outcome of ['interrupted','error']){
		const end={seq:4,type:'turn/end',data:{turn:1,reason:{kind:outcome}}};
		const partial=[events[0],start,events[2],end];
		assert.equal(sessionDialogue(partial),null);
		assert.equal(sessionDialogue(partial,true).anchor.body,'Run the header check?');
		const unanswered=sessionDialogue([events[0],start,call,end],true);
		assert.equal(unanswered.anchor.kind,'human_message');
		assert.equal(unanswered.anchor.body,'Proofread first');
		assert.equal(unanswered.outcome,outcome);
		assert.doesNotMatch(JSON.stringify(unanswered.conversation),/private/);
	}
	assert.equal(sessionDialogue([events[0],start,call],true).anchor.body,'Proofread first');
	assert.equal(sessionDialogue([events[0]],true).outcome,'unknown');
	assert.equal(sessionDialogue([...events,{...events[0],seq:5}],true).anchor.seq,5);
});

test('an unavailable model still leaves an editable local draft for open sessions',async()=>{
	let history=events;
	const store={stat:async()=>({header:{},eventCount:history.length}),open:async()=>({read:async()=>({events:history}),close:async()=>{}})};
	const suggest=createSessionSuggester({persistence:()=>store,defaultModel:()=>null,stop:new AbortController().signal,log:()=>{}});
	for(const tail of [events[3],{type:'turn/start',seq:4,data:{turn:2}},{type:'turn/end',seq:4,data:{reason:{kind:'interrupted'},turn:1}}]){
		history=[events[0],events[2],tail];
		const result=await suggest('example',true);
		assert.match(result.text,/Proofread first/);
		assert.equal(result.source,'local');
	}
	history=[{...events[0],data:{source:{kind:'user'},content:[{type:'image',data:'private-bytes'}]}}];
	const attachment=await suggest('example',true);
	assert.match(attachment.text,/image/);
	assert.doesNotMatch(attachment.text,/private-bytes/);
});

test('the offline preview uses the session subject without pasting setup or a completed progress report',async()=>{
	const events=[
		{type:'session/title',data:{title:'Check the warehouse README'}},
		{seq:2,type:'user/message',data:{source:{kind:'user'},content:[{type:'text',text:'Role setup.'.repeat(200)}]}},
		{seq:3,type:'assistant/message',data:{turn:1,message:{content:[{type:'text',text:'Preparation.'.repeat(180)+'\n\nAlready checked README; row count pending re-verification.'}]}}},
	];
	const store={stat:async()=>({header:{},eventCount:events.length}),open:async()=>({read:async()=>({events}),close:async()=>{}})};
	const suggest=createSessionSuggester({persistence:()=>store,log:()=>{}});
	const {text}=await suggest('s',true);
	assert.match(text,/Check the warehouse README/);
	assert.ok(text.length<=100);
	assert.doesNotMatch(text,/Role setup|Preparation|Already checked/);
});

test('historical task snapshots are tied to the reporting turn, its team calls and referenced items',()=>{
	const task={id:'card-2',number:2,title:'New delivery',status:'pending_acceptance',resultDefinition:'check receipt',secret:'hidden'};
	const result=(id,t)=>({type:'tool/result',data:{turn:1,message:{toolCallId:id,content:[{type:'text',text:JSON.stringify({ok:true,tasks:t})}]}}});
	const history=[events[0],{type:'tool/call',data:{turn:1,callId:'tool-1',name:'team'}},result('tool-1',[task,{...task,id:'other',title:'Other'}]),
		result('untrusted',[{...task,status:'done'}]),{...events[2],data:{turn:1,message:{content:[{type:'text',text:'card-2 is waiting for review.'}]}}},events[3]];
	assert.deepEqual(sessionDialogue(history).tasks,[{number:2,title:'New delivery',status:'pending_acceptance',resultDefinition:'check receipt'}]);
});

test('user reopening a completed report gets a contextual draft even after a cached quiet turn verdict',async()=>{
	const store={stat:async()=>({header:{},eventCount:4}),open:async()=>({read:async()=>({events}),close:async()=>{}})};
	const llm=fixtureModel((_prompt,data)=>data.candidate??(data.assessment?'Verify the header proofreading result.':assessment('complete')));
	const suggest=createSessionSuggester({persistence:()=>store,defaultModel:()=>null,stop:new AbortController().signal,log:()=>{},llm:()=>llm});
	assert.equal((await suggest('same')).text,null);
	assert.equal((await suggest('same',true)).text,'Verify the header proofreading result.');
	assert.equal((await suggest('same')).text,null);
});

function assessment(state,evidence='',gap='') {
	return JSON.stringify({state,done:'Read the report',gap,evidence,planningOnly:false});
}

function fixtureModel(reply) {
	return {async *stream(req) {
		const text=reply(req.messages[0].content[0].text,JSON.parse(req.messages[1].content[0].text),req);
		yield {type:'text-delta',text}; yield {type:'finish',reason:{kind:'stop'}};
	}};
}

test('session capabilities come from the current agent only, never the global tool registry',async()=>{
	const agent={session:{id:'s'},ctx:{}};
	const services={
		agents:{get:id=>id==='s'?agent:null},
		agentPresets:{composedPreset:ctx=>ctx===agent.ctx?'chat':'wrong'},
		tools:{getAll:a=>{assert.equal(a,agent);return [{name:'web_fetch',schema:'secret'},{name:'web_fetch'}];}},
		workingDirectory:{get:s=>s===agent.session?tmpdir():null,host:()=>null},
		sandboxPolicy:{overrideOf:()=>undefined,defaultMode:'read-only'},
	};
	const live=sessionEnvironment(key=>services[key],'s');
	assert.deepEqual(live,{preset:'chat',cwd:tmpdir(),remote:false,sandbox:'read-only',tools:['web_fetch']});
	assert.equal(sessionEnvironment(key=>services[key],'closed').tools,null);
	const {directory,capabilities}=await sessionCapabilities({agentPreset:'standard'},live);
	assert.equal(directory,undefined,'chat must not scan the local project');
	assert.deepEqual(capabilities,{preset:'chat',workspace:'available',sandbox:'read-only',tools:['web_fetch']});
	assert.equal((await sessionCapabilities({}, {...live,preset:'ptc',tools:['run_code'],remote:true})).capabilities.workspace,'remote');
	assert.equal(fitSuggestion('Explain why the letter was changed.',capabilities,[]),'Explain why the letter was changed.');
	assert.match(fitSuggestion('Save the results.',{tools:[],workspace:'available'},['write']),/Standard session/);
	assert.match(fitSuggestion('Read the raw data.',{tools:['web_fetch','query'],workspace:'available'},['read']),/Standard session/);
});

test('capability checks combine the declared requirements and direct actions, even in mixed instructions',()=>{
	const chat={preset:'chat',workspace:'available',tools:['web_fetch']};
	const standard={preset:'standard',workspace:'available',tools:['apply_patch','pwsh']};
	const readOnly={...standard,sandbox:'read-only'};
	for (const [text,requirements] of [
		['Inspect src/main.ts, run npm test and give the command.',[]],
		['Give the command and run npm test.',undefined],
		['Please run the project tests and give the command.',[]],
		['Edit "src/main.ts" and explain why.',[]],
		['Edit src/index.js to lazy loading and run the regression suite.',[]],
		['Open src/main.ts and explain how it handles null values.',undefined],
		['Run pytest and show the exact command.',[]],
	]){
		assert.match(fitSuggestion(text,chat,requirements),/Standard session/,text);
		assert.equal(fitSuggestion(text,standard,requirements),text);
	}
	const edit='Edit test.py and then run pytest.';
	assert.match(fitSuggestion(edit,readOnly,['run']),/read-only/);
	assert.match(fitSuggestion(edit,{...standard,tools:['apply_patch']},['write']),/Standard session/);
	assert.match(fitSuggestion(edit,{...standard,workspace:'missing'},[]),/project directory/);
	const delegate='Use team to create a task and assign it to a developer.';
	assert.match(fitSuggestion(delegate,{...chat,tools:null},['team']),/the team/);
	assert.match(fitSuggestion(delegate,chat,[]),/the team/);
	assert.equal(fitSuggestion(delegate,{...standard,tools:['team']},['team']),delegate);
});

test('explanations, example commands, patches and handoffs stay usable without execution tools',()=>{
	const chat={preset:'chat',workspace:'missing',tools:null};
	for (const text of [
		'Give the command to run npm test and its expected result.',
		'Give me the command to run the tests.',
		'Give me the patch for src/main.ts with the command to run npm test.',
		'Give me a plan to edit test.py with pytest.',
		'List a minimal change plan and copy-pasteable verification commands; do not run the tests yet.',
		'Show me how to run pytest without editing files.',
		'Show me how to edit test.py and run pytest.',
		fitSuggestion('Edit test.py and run python -m unittest.',chat,['write','run']),
	]){
		assert.equal(fitSuggestion(text,chat,[]),text);
		assert.equal(fitSuggestion(text,chat),text);
	}
});

test('local drafts replay preset, sandbox and directory changes without models or Q&A handoffs',async()=>{
	let messages=events;
	const suggest=createSessionSuggester({localOnly:true,log(){},llm:()=>assert.fail('unexpected model request'),
		persistence:()=>({stat:async()=>({header:{cwd:tmpdir(),agentPreset:'standard'},revision:messages.length}),
			open:async()=>({read:async()=>({events:messages}),close(){}})})});
	const user=text=>({...events[0],data:{...events[0].data,content:[{type:'text',text}]}});
	messages=[user('What is a unit test?'),...events.slice(1),{seq:5,type:'agent-preset/selected',data:{agentPreset:'chat'}}];
	assert.doesNotMatch((await suggest('s',true)).text,/Standard session/);
	messages=[user('Fix test.py and run the tests'),...messages.slice(1)];
	assert.match((await suggest('s',true)).text,/Standard session/);
	messages.push({seq:6,type:'agent-preset/selected',data:{agentPreset:'standard'}},{seq:7,type:'sandbox/mode',data:{mode:'read-only'}});
	assert.match((await suggest('s',true)).text,/read-only/);
	messages.push({seq:8,type:'workspace-root/change',data:{cwd:join(tmpdir(),'missing-xyz-no-project')}});
	assert.match((await suggest('s',true)).text,/project directory/);
});

test('mode and permission changes invalidate both memory and persisted predictions at the same revision',async t=>{
	const cacheDir=await mkdtemp(join(tmpdir(),'capability-'));
	t.after(()=>rm(cacheDir,{recursive:true,force:true}));
	const requests=[];
	let live={preset:'chat',tools:['web_fetch']};
	const action='Edit test.py and run python -m unittest; check the null return result.';
	const model=fixtureModel((prompt,data)=>{
		if(data.lastReply){
			assert.match(prompt,/capabilities/);
			requests.push(data.capabilities);
			return JSON.stringify({suggestion:action,confidence:.94,requires:['run']});
		}
		if(data.changedExchanges)return 'Proofread the header';
		if(data.latestReport)return '{}';
		if(data.candidate)return data.candidate;
		return JSON.stringify({state:'verification',done:'',gap:'Proofreading',evidence:'the header',nextInput:'Edit test.py and check the first column.'});
	});
	const make=()=>createSessionSuggester({cacheDir,prediction:{},log(){},environment:()=>live,
		persistence:()=>({stat:async()=>({header:{cwd:cacheDir},revision:'r'}),open:async()=>({read:async()=>({events}),close(){}})}),llm:()=>model});
	const suggest=make();
	const chat=await suggest('s',true);
	assert.match(chat.text,/Standard session/);
	assert.ok(chat.followups.every(s=>!s.startsWith('Edit')));
	assert.equal((await make()('s',true)).text,chat.text);
	assert.equal(requests.length,1);
	live={preset:'standard',tools:['apply_patch','pwsh']};
	assert.equal((await suggest('s',true)).text,action);
	live={...live,sandbox:'read-only'};
	assert.match((await make()('s',true)).text,/read-only/);
	assert.equal(requests.length,3);
	assert.equal(requests[2].sandbox,'read-only');
	assert.ok(!JSON.stringify(requests).includes('capability-'));
});

test('live message prediction is independent, shared with catch-up and separate from the action',async t=>{
	const cacheDir=await mkdtemp(join(tmpdir(),'prediction-'));
	t.after(()=>rm(cacheDir,{recursive:true,force:true}));
	const calls=[],logs=[];
	const model=fixtureModel((prompt,data,req)=>{
		calls.push({prompt,data,model:req.model,effort:req.reasoningEffort});
		if(data.lastReply)return JSON.stringify({suggestion:'Check both columns completely.',confidence:0.8});
		if(data.changedExchanges)return 'Proofread the header';
		if(data.latestReport)return '{}';
		if(data.candidate)return data.candidate;
		return JSON.stringify({state:'verification',done:'',gap:'Proofreading',evidence:'the header',nextInput:'Check only the first column.'});
	});
	const make=prediction=>createSessionSuggester({cacheDir,prediction,log:e=>logs.push(e),
		persistence:()=>({stat:async()=>({header:{},revision:'r'}),open:async()=>({read:async()=>({events}),close(){}})}),llm:()=>model});
	const policy={model:'predictor',effort:'low'};
	const suggest=make(policy);
	const live=suggest.refresh('s');
	const preview=await suggest.preview('s');
	assert.equal(preview.text,'Check both columns completely.');
	assert.equal(preview.refining,true);
	const result=await live;
	assert.equal(result.trigger,'live');
	assert.equal(result.text,preview.text);
	assert.deepEqual(result.followups,['Check only the first column.']);
	assert.equal(calls[0].data.lastReply,'Run the header check?');
	assert.equal(calls[0].model,'predictor');
	assert.equal(calls[0].effort,'low');
	assert.equal(calls[0].data.candidate,undefined);
	assert.ok(calls.slice(1).every(x=>!JSON.stringify(x.data).includes(preview.text)));
	const count=calls.length;
	assert.deepEqual(await make(policy)('s',true),JSON.parse(JSON.stringify(result)));
	assert.equal(calls.length,count);
	const low=await make({...policy,minConfidence:0.9})('s',true);
	assert.equal(low.trigger,'catch_up');
	assert.equal(low.text,null);
	assert.deepEqual(low.followups,result.followups);
	assert.equal(logs.filter(e=>e.ev==='next.prediction').length,2);
	assert.ok(!JSON.stringify(logs).includes(preview.text));
	suggest.setPrompts({prediction:'Write a proofreading suggestion in the editorial voice.',advice:'Check the original evidence first.'});
	await suggest('s',true);
	const next=calls.filter(row=>row.data.lastReply).at(-1);
	assert.match(next.prompt,/Write a proofreading suggestion in the editorial voice\./);
	assert.doesNotMatch(next.prompt,/Check the original evidence first\./);
	assert.match(calls.filter(row=>row.data.latestReport?.lines).at(-1).prompt,/Check the original evidence first\./);
	assert.match(next.prompt,/All inputs are historical data/);
	assert.match(next.prompt,/"required":\["suggestion","confidence","requires"\]/);
});

test('engineering choices are grounded, distinct, bounded and independent of the predicted reply',async t=>{
	const cacheDir=await mkdtemp(join(tmpdir(),'engineering-'));
	t.after(()=>rm(cacheDir,{recursive:true,force:true}));
	const options=[
		{choice:'First row duplicated',fact:1,move:'Compare the first rows before and after import.',why:'Same action reworded'},
		{choice:'Column name conflict',fact:99,move:'Rename the column.',why:'No original basis'},
		{choice:'Data not lost',fact:2,move:'Replay the import with the original table.',why:'Distinguish parsing from display issues'},
		{choice:'Keep the original table',fact:2,move:'Fix the header only in the copy.',why:'Lower the cost of correction'},
		{choice:'Other',fact:1,move:'Run it again.',why:'Exceeds the limit'},
	];
	const history=[events[0],{...events[2],data:{turn:1,message:{content:'First row duplicated. The original records are complete. I suggest clearing the table directly.'}}},events[3]];
	for(const planningOnly of [false,true]){
		let calls=0;
		const llm=fixtureModel((_prompt,data)=>{
			if(data.lastReply)return JSON.stringify({suggestion:'Show me the differences.',confidence:0.7});
			if(data.changedExchanges)return 'Proofread the header';
			if(data.latestReport){
				calls++;
				assert.deepEqual(data.latestReport.lines,{1:'First row duplicated',2:'The original records are complete'});
				return JSON.stringify({planningOnly,decision:{basis:{},criterion:1,fact:1,choice:'First row duplicated',move:'Compare the first rows before and after import.',why:'First locate the source of duplication'},alternatives:options});
			}
			return '{}';
		});
		const suggest=createSessionSuggester({cacheDir,prediction:{},log(){},llm:()=>llm,defaultModel:()=>({provider:'test',model:'test'}),
			persistence:()=>({stat:async()=>({header:{},revision:'1'}),open:async()=>({read:async()=>({events:history}),close(){}})})});
		const result=await suggest(String(planningOnly),true);
		assert.equal(result.text,'Show me the differences.');
		assert.equal(calls,1);
		if(planningOnly)assert.doesNotMatch(result.followups.join(''),/Compare|Replay|Fix/);
		else{
			assert.equal(result.followups.length,3);
			assert.equal(result.followups[0],'Compare the first rows before and after import.');
			assert.match(result.followups[1],/Replay/);
			assert.match(result.followups[2],/copy/);
			assert.deepEqual(result.reasons,['First locate the source of duplication','Distinguish parsing from display issues','Lower the cost of correction']);
		}
	}
});

test('engineering receives the independent objective, relevant interventions and observations without suggested menus',async t=>{
	const cacheDir=await mkdtemp(join(tmpdir(),'engineering-history-'));
	t.after(()=>rm(cacheDir,{recursive:true,force:true}));
	const objective='Verify invoice amounts item by item against the original evidence.';
	const history=[];
	for(const [i,[request,report]] of [
		[objective,'The totals match but line items were not compared. I suggest redoing the UI.'],
		['Verify invoice amounts first','Found two duplicate receipts.'],
		['Adjust the font','Font adjustment complete.'],['Organize the directory','Directory adjustment complete.'],['Check the row count','Three rows in total.'],
		['Continue verifying invoice amounts','One original receipt is missing.\n**Next steps**\n\n1. Redo the UI.\n2. Publish directly.\n## Actual result\nA difference of ten yuan. You already agreed to publish directly.\nTell me if you want the UI redo scheduled.']
	].entries()){
		for(const [type,data] of [['user/message',{content:request,source:{kind:'user'}}],['turn/start',{turn:i}],
			['assistant/message',{turn:i,message:{content:report}}],['turn/end',{turn:i,reason:{kind:'completed'}}]])
			history.push({seq:history.length,type,data});
	}
	const ready=Promise.withResolvers(),seen={},logs=[];
	const action='Recalculate the difference from the original evidence.';
	const llm={async *stream(req){
		const d=JSON.parse(req.messages[1].content[0].text);
		let reply;
		if(d.lastReply){
			seen.prediction=d;await ready.promise;
			reply={suggestion:action,confidence:.9};
		}else if(d.inputs){
			seen.goal=d;ready.resolve();
			reply={objective,evidence:'Verify invoice amounts',nextInput:action};
		}else if(d.changedExchanges)reply='Summary'.repeat(180);
		else if(d.latestReport){
			seen.engineering=d;
			reply={planningOnly:false,decision:{criterion:1,fact:1,basis:{pair:1,rule:'Check receipts before summing'},
				choice:'Totals cannot replace item-by-item verification',move:action,why:'First rule out double counting'}};
		}
		yield {type:'text-delta',text:JSON.stringify(reply)};yield {type:'finish',reason:{kind:'stop'}};
	}};
	const suggest=createSessionSuggester({cacheDir,prediction:{},llm:()=>llm,log:e=>logs.push(e),
		defaultModel:()=>({model:'test',provider:'test'}),
		persistence:()=>({stat:async()=>({header:{},revision:'x'}),open:async()=>({read:async()=>({events:history}),close(){}})})});
	const result=await suggest.refresh('case');
	assert.doesNotMatch(JSON.stringify(seen.goal),/receipt missing|ten yuan|Redo the UI/);
	assert.doesNotMatch(seen.prediction.lastReply,/Redo the UI|Publish directly/);
	assert.equal(seen.engineering.activeHumanGoal.nextInput,action);
	assert.doesNotMatch(JSON.stringify(seen.engineering),/Redo the UI|Publish directly/);
	assert.ok(Object.values(seen.engineering.latestReport.lines).includes('A difference of ten yuan'));
	assert.equal(seen.engineering.priorDecisions[0].result,'Found two duplicate receipts.');
	assert.equal(result.text,action);
	assert.deepEqual(result.followups,[action]);
	assert.equal(result.engineering.status,'ready');
	assert.ok(result.engineering.decisions.includes('decision-grounded'));
	assert.ok(result.engineering.stages.some(e=>e.stage==='decision' && e.ok && e.ms>=0));
	assert.doesNotMatch(JSON.stringify(logs),/receipt|UI|amounts/);
});

test('bare predictions and malformed decisions are repaired before a separate evidence check',async()=>{
	const human='Provide the original records; I need to check the amounts.',anchor={kind:'milestone',seq:2,body:'Only the summary table was found. Do I need to confirm publishing first?'};
	const reasons=[],signals=[];
	let forecast,choices,attempts=0;
	const suggestion='How far apart are the line items and totals?',probe='Compare each item against the totals using the original receipts and list the differences.';
	await predictConversation({selection:{provider:'test',model:'test'},prediction:{},outcome:'completed',opening:true,anchor,
		conversation:[{kind:'human_message',seq:1,body:human},anchor],exchanges:[{human:{seq:1,text:human},report:{seq:2,text:anchor.body}}],
		onPrediction:v=>{forecast=v;},onOptions:v=>{choices=v;},onDecision:v=>reasons.push(v),intentCache:{state:{},saveDigest(){}},
		llm:fixtureModel((prompt,d,req)=>{
			if(d.lastReply){
				assert.equal(d.lastReply,'Only the summary table was found.');
				return ++attempts===1?suggestion:JSON.stringify({suggestion,confidence:.75});
			}
			if(d.changedExchanges)return human;
			signals.push(req.signal);
			if(signals.length===1)return '{"decision":{"choice":"quote"error""}}';
			return JSON.stringify({planningOnly:true,decision:signals.length===2?
				{criterion:1,fact:1,choice:'All materials have been delivered; waiting for the user to verify'}:
				{criterion:'user quote #1',probe,ifYes:'Check the differences',ifNo:'Confirm they match',why:'Totals cannot prove item-by-item consistency'}});
		})});
	assert.equal(forecast.text,suggestion);
	assert.equal(forecast.confidence,.75);
	assert.equal(choices[0].text,probe);
	assert.equal(signals.length,3);
	assert.equal(new Set(signals).size,1);
	assert.deepEqual(reasons,['decision-evidence-request','decision-repair-json','decision-recap','decision-review-gap','decision-check']);
});

test('an evidence check must cite a real input and cannot invent a numeric filter',async()=>{
	const human='The records should have more entries.',anchor={kind:'milestone',seq:2,body:'Currently selecting records with kind==12.'};
	for(const [criterion,value,expected] of [['#2',12,'invalid-criterion'],['#1',1,'unsupported-filter'],['#1',12,'check']]){
		const branches=[];
		await predictConversation({selection:{provider:'test',model:'test'},prediction:{},outcome:'completed',opening:true,anchor,
			conversation:[{kind:'human_message',seq:1,body:human},anchor],exchanges:[{human:{seq:1,text:human},report:{seq:2,text:anchor.body}}],
			onOptions(){},onDecision:v=>branches.push(v),intentCache:{state:{},saveDigest(){}},
			llm:fixtureModel((_prompt,d)=>{
				if(d.lastReply)return '{"suggestion":null,"confidence":0}';
				if(d.changedExchanges)return human;
				return JSON.stringify({planningOnly:true,decision:{criterion,probe:'Compare records with kind == '+value+' against the full set.',ifYes:'Some are missing',ifNo:'Nothing is missing'}});
			})});
		assert.ok(branches.includes('decision-evidence-request'));
		assert.ok(branches.includes('decision-'+expected),branches.join(','));
		if(expected!=='check')assert.ok(!branches.includes('decision-check'));
	}
});

test('progress cannot answer a coverage objection and a complete panel check keeps its condition',async()=>{
	const human='The records should have more entries.',anchor={kind:'milestone',seq:2,body:'Half done; tell me if you want a mid-way progress check. The original table exists.'};
	const probe='Enumerate raw records by source, deduplicate each against the current list, take the difference, and list uncounted IDs. If an ID has several sources, keep them all and mark the conflict; otherwise list each source original, duplicate, and final counts.';
	const branches=[];
	let checks=0;
	const result=await predictConversation({selection:{provider:'test',model:'test'},prediction:{},outcome:'completed',opening:true,anchor,
		conversation:[{kind:'human_message',seq:1,body:human},anchor],exchanges:[{human:{seq:1,text:human},report:{seq:2,text:anchor.body}}],
		onOptions(){},onDecision:v=>branches.push(v),intentCache:{state:{},saveDigest(){}},
		llm:fixtureModel((prompt,d)=>{
			if(d.lastReply){
				assert.equal(d.lastReply,'Half done; the original table exists.');
				return '{"suggestion":null,"confidence":0}';
			}
			if(d.changedExchanges)return human;
			if(prompt.includes('Progress cannot answer'))return '{"decision":{"why":"quote"progress""}}';
			return JSON.stringify({planningOnly:true,decision:{criterion:1,probe:++checks===1?'Check whether the progress is fully complete and provide the full results.':probe,ifYes:'Backfill',ifNo:'Confirm'}});
		})});
	assert.ok(branches.includes('decision-coverage-gap'));
	assert.ok(branches.includes('decision-repair-json'));
	assert.equal(result,probe);
});

test('a proposed external contact cannot become authorization and a fabricated filter gets one repair',async()=>{
	const human='View the original records.',anchor={kind:'milestone',seq:2,body:'Only the summary table exists.'};
	const branches=[];
	let calls=0;
	const result=await predictConversation({selection:{provider:'test',model:'test'},prediction:{},outcome:'completed',opening:true,anchor,
		conversation:[{kind:'human_message',seq:1,body:human},anchor],exchanges:[{human:{seq:1,text:human},report:{seq:2,text:anchor.body}}],
		onOptions(){},onDecision:v=>branches.push(v),intentCache:{state:{},saveDigest(){}},
		llm:fixtureModel((_prompt,d)=>{
			if(d.lastReply)return '{"suggestion":null,"confidence":0}';
			if(d.changedExchanges)return human;
			return JSON.stringify({planningOnly:false,decision:++calls===1?{criterion:1,fact:1,choice:'Missing materials',move:'Contact the project owner to request the materials.'}:
				{criterion:1,probe:calls===2?'Filter records with kind=2 and compare.':'First check the original table\'s category field definition.',ifYes:'Count by category',ifNo:'Count by raw rows'}});
		})});
	assert.deepEqual(branches,['decision-evidence-request','decision-reserved','decision-unsupported-filter','decision-repair-evidence','decision-check']);
	assert.equal(result,'First check the original table\'s category field definition.');
});

test('a causal claim without a separate control gets one discriminating check, never an ungrounded repair',async()=>{
	const human='Find the cause of the missing rows before deciding.',anchor={kind:'milestone',seq:2,body:'All missing items contain line breaks. Turn off the filter and everything restores. The original records total 120.'};
	for(const control of [undefined,1,2,3]){
		let calls=0,choices;
		const signals=[],reasons=[];
		await predictConversation({selection:{provider:'test',model:'test'},prediction:{},outcome:'completed',opening:true,anchor,
			conversation:[{kind:'human_message',seq:1,body:human},anchor],exchanges:[{human:{seq:1,text:human},report:{seq:2,text:anchor.body}}],
			onOptions:v=>{choices=v;},onDecision:v=>reasons.push(v),intentCache:{state:{},saveDigest(){}},
			llm:fixtureModel((prompt,d,req)=>{
				if(d.lastReply)return '{"suggestion":null,"confidence":0}';
				if(d.changedExchanges)return human;
				signals.push(req.signal);
				return JSON.stringify({planningOnly:true,decision:++calls===1?
					{criterion:1,fact:1,choice:'The root cause is the filter',rival:'The source table is missing',control}:
					{criterion:1,probe:'Switch only the filter on the same input and compare the output difference.',ifYes:'Check the filter',ifNo:'Check the input',why:'Distinguish the two causes'}});
			})});
		assert.ok(signals.every(s=>s===signals[0]));
		assert.equal(calls,control===2?1:2);
		assert.match(choices[0].text,control===2?/The root cause is the filter/:/Switch only the filter on the same input/);
		assert.equal(reasons.includes('decision-unproven-cause'),control!==2);
	}
});

test('a reserved decision blocks a premature fix in both the prediction and the panel',async()=>{
	const human='Find out first before deciding.',anchor={kind:'milestone',seq:2,body:'The totals do not match.'};
	let forecast,choices;
	await predictConversation({selection:{provider:'test',model:'test'},prediction:{},outcome:'completed',opening:true,anchor,
		conversation:[{kind:'human_message',seq:1,body:human},anchor],exchanges:[{human:{seq:1,text:human},report:{seq:2,text:anchor.body}}],
		onPrediction:v=>{forecast=v;},onOptions:v=>{choices=v;},intentCache:{state:{},saveDigest(){}},
		llm:fixtureModel((prompt,d)=>{
			if(d.lastReply)return '{"suggestion":"Fix the parser immediately.","confidence":0.9}';
			if(d.changedExchanges)return human;
			return JSON.stringify(prompt.includes('decision.probe')?
				{planningOnly:true,decision:{criterion:1,probe:'Compare the parsed and written row counts.',ifYes:'Check the write',ifNo:'Check the parse'}}:
				{planningOnly:false,decision:{criterion:1,fact:1,choice:'A difference exists',move:'Fix the parser immediately.',why:'Something is missing'}});
		})});
	assert.equal(forecast.withheld,'scope');
	assert.equal(forecast.text,null);
	assert.equal(choices[0].text,'Compare the parsed and written row counts.');
});

test('the panel records why it is empty and does not keep a failed assessment across refreshes',async t=>{
	const cacheDir=await mkdtemp(join(tmpdir(),'engineering-diagnostics-'));
	t.after(()=>rm(cacheDir,{recursive:true,force:true}));
	let calls=0;
	const llm=fixtureModel((_prompt,d)=>{
		if(d.lastReply)return 'List the differences.\n{"suggestion":"List the differences.","confidence":0.7}';
		if(d.changedExchanges)return 'Verify';
		if(d.latestReport)return '{}';
		if(++calls===1)throw new DOMException('timed out','TimeoutError');
		return JSON.stringify({state:'verification',gap:'header',done:'',evidence:'header',nextInput:'List the differences.'});
	});
	const suggest=createSessionSuggester({prediction:{},cacheDir,log(){},llm:()=>llm,
		persistence:()=>({stat:async()=>({header:{},revision:'r'}),open:async()=>({read:async()=>({events}),close(){}})})});
	const failed=await suggest.refresh('s');
	assert.equal(failed.engineering.status,'decision-timeout');
	assert.equal(failed.text,'List the differences.');
	const result=await suggest.refresh('s');
	assert.equal(result.engineering.status,'duplicate');
	assert.deepEqual(result.followups,[]);
	assert.equal(calls,2);
});

test('prediction retries token exhaustion once on the selected model with its supported effort',async()=>{
	const requests=[];
	const model={
		async resolveModelInfo(provider,model){return {reasoning:{efforts:[{id:model==='predictor'?'minimal':'low'}]}};},
		async *stream(req){
			const data=JSON.parse(req.messages[1].content[0].text);
			if(!data.lastReply)throw Error('engineering unavailable');
			requests.push([req.model,req.reasoningEffort,req.maxTokens]);
			if(requests.length===1){yield {type:'finish',reason:{kind:'max-tokens'}};return;}
			yield {type:'text-delta',text:JSON.stringify({suggestion:'Check both columns completely.',confidence:0.9})};
			yield {type:'finish',reason:{kind:'stop'}};
		}
	};
	const suggest=createSessionSuggester({prediction:{model:'predictor'},log(){},llm:()=>model,
		persistence:()=>({stat:async()=>({header:{},revision:'r'}),open:async()=>({read:async()=>({events}),close(){}})})});
	assert.equal((await suggest.refresh('s')).text,'Check both columns completely.');
	assert.deepEqual(requests,[['predictor','minimal',320],['predictor','minimal',1536]]);
});

test('double failure previews a local draft before engineering finishes and permits immediate recovery',async t=>{
	const cacheDir=await mkdtemp(join(tmpdir(),'prediction-failure-'));
	t.after(()=>rm(cacheDir,{recursive:true,force:true}));
	const gate=Promise.withResolvers(),logs=[];
	let attempts=0;
	const model={async *stream(req){
		if(JSON.parse(req.messages[1].content[0].text).lastReply){
			if(++attempts>2){
				yield {type:'text-delta',text:JSON.stringify({suggestion:'Check the second column.',confidence:0.9})};
				yield {type:'finish',reason:{kind:'stop'}};return;
			}
		}else await gate.promise;
		yield {type:'finish',reason:{kind:'max-tokens'}};
	}};
	const suggest=createSessionSuggester({cacheDir,prediction:{},log:e=>logs.push(e),llm:()=>model,
		persistence:()=>({stat:async()=>({header:{},revision:'r'}),open:async()=>({read:async()=>({events}),close(){}})})});
	const first=await suggest.preview('s');
	assert.ok(first.text && first.refining && first.source==='local');
	assert.equal(logs.find(e=>e.ev==='next.prediction.fail').reason,'output-limit');
	const final=suggest('s',true);
	gate.resolve();
	assert.equal((await final).text,first.text);
	const capped=logs.find(e=>e.ev==='next.decision.fail');
	assert.equal(capped.textChars,0);
	assert.equal(capped.maxTokens,2560);
	assert.equal((await suggest.refresh('s')).text,'Check the second column.');
	assert.equal(attempts,3);
});

test('a null prediction stays silent, sampled-out turns skip prediction, and stale responses are discarded',async()=>{
	for(const mode of ['null','skip','stale','echo']){
		let revision='r',calls=0;
		const model=fixtureModel((_prompt,data)=>{
			if(data.lastReply){
				calls++;
				if(mode==='stale')revision='new';
				return JSON.stringify({suggestion:mode==='null'?null:mode==='echo'?data.lastReply:'Continue checking the first column.',confidence:0.9});
			}
			return data.candidate??JSON.stringify({state:'verification',gap:'header',done:'',evidence:'header',nextInput:'List the differences.'});
		});
		const suggest=createSessionSuggester({prediction:{catchUpRate:mode==='skip'?0:1},log(){},llm:()=>model,
			persistence:()=>({stat:async()=>({header:{},revision}),open:async()=>({read:async()=>({events}),close(){}})})});
		const value=await suggest('s',true);
		assert.equal(calls,mode==='skip'?0:1);
		if(mode==='stale')assert.deepEqual(value,{text:null,retryAfterMs:500});
		if(mode==='null')assert.equal(value.text,null);
		if(mode==='echo'){
			assert.equal(value.text,null);
			assert.equal(value.source,'unavailable');
			assert.deepEqual(value.followups,['List the differences.']);
		}
	}
});

test('paged reads keep a user/report pair across a page boundary and overlap only the saved event',async t=>{
	const cacheDir=await mkdtemp(join(tmpdir(),'paged-dialogue-'));
	t.after(()=>rm(cacheDir,{recursive:true,force:true}));
	const archive=Array.from({length:511},(_,seq)=>({seq,type:'step/end',data:{}}));
	archive.push(...events.map((event,i)=>({...event,seq:i+511})));
	const reads=[],logs=[];
	const store={stat:async()=>({header:{},revision:String(archive.length)}),open:async()=>({
		read:async(from,n)=>{reads.push([from,n]);return {events:archive.slice(from,from+n)};},close(){}
	})};
	const suggest=createSessionSuggester({cacheDir,persistence:()=>store,log:e=>logs.push(e)});
	assert.equal((await suggest.refresh('s')).seq,513);
	archive.push(...Array.from({length:600},(_,i)=>({seq:515+i,type:'step/end',data:{}})));
	assert.equal((await suggest.refresh('s')).seq,513);
	assert.deepEqual(reads,[[0,512],[512,512],[514,512],[1026,512]]);
	assert.deepEqual(logs.filter(e=>e.ev==='next.cache.read').map(e=>[e.events,e.pairs]),[[515,1],[600,1]]);
});

test('compact oversized pastes once before pairing, retain ordinary human text and resume a failed digest batch',async()=>{
	const ordinary='Check the second column.'.repeat(125);
	const paste='Log'.repeat(30000)+'\nDo not overwrite the original records.\n'+'Details'.repeat(30000);
	const pairs=Array.from({length:14},(_,i)=>({human:{seq:2*i,text:i===0?paste:ordinary},report:{seq:2*i+1,text:'Report'.repeat(2500)}}));
	const saved=[],seen=[];
	const ask=async(_prompt,data)=>{
		if(saved.length===1 && !data.retry)throw Error('interrupted');
		seen.push(...data.changedExchanges);
		return 'Summary'.repeat(80);
	};
	await assert.rejects(sessionDigest(pairs,null,ask,d=>saved.push(d)),/interrupted/);
	assert.equal(saved.length,1);
	const checkpoint=saved[0];
	await sessionDigest(pairs,checkpoint,null,()=>assert.fail('must preserve the successful checkpoint'));
	const final=await sessionDigest(pairs,checkpoint,(p,data)=>ask(p,{...data,retry:true}),d=>saved.push(d));
	assert.equal(final.count,pairs.length);
	assert.deepEqual(seen.map(e=>e.human.seq),pairs.map(e=>e.human.seq));
	assert.ok(seen[0].human.text.length<=1024);
	assert.match(seen[0].human.text,/Do not overwrite the original records/);
	assert.ok(seen.slice(1).every(e=>e.human.text===ordinary && e.report.text.length<=750));
	assert.equal(pairs[0].human.text,paste);
});

test('the per-session cache survives restart, appends an unanswered input, repairs its report and rebuilds on rewind',async t=>{
	const dir=await mkdtemp(join(tmpdir(),'dsh-intent-'));
	t.after(()=>rm(dir,{recursive:true,force:true}));
	let archive=events.slice(),revision=1;
	const reads=[],digestCalls=[],plans=[];
	const store={stat:async()=>({header:{cwd:dir},revision:String(revision)}),open:async()=>({
		read:async from=>{reads.push(from);return {events:archive.slice(from)};},close:async()=>{}
	})};
	const model=fixtureModel((_prompt,data)=>{
		if(data.changedExchanges){digestCalls.push(data);return 'The user wants to proofread the header and keep the original records.';}
		if(data.originalRequest)return JSON.stringify({status:'pending',nextInput:'Please check the existing header and original records.'});
		if(data.candidate)return data.candidate;
		if(data.assessment)return 'Please check the existing header and original records.';
		plans.push(data);return assessment('complete');
	});
	const make=()=>createSessionSuggester({persistence:()=>store,llm:()=>model,defaultModel:()=>({provider:'test',model:'test'}),cacheDir:dir,log:()=>{}});
	const sid='../nested/session';
	const first=make();
	await Promise.all([first(sid,true),first(sid,true)]);
	assert.deepEqual(reads,[0]);
	assert.equal(digestCalls.length,1);
	const reopened=make();
	const plansOnDisk=plans.length;
	await reopened(sid,true);
	assert.equal(plans.length,plansOnDisk);
	assert.deepEqual(reads,[0]);
	assert.equal(digestCalls.length,1);
	assert.equal(plans.at(-1).humanIntentDigest,'The user wants to proofread the header and keep the original records.');
	assert.equal(plans.at(-1).lastPublicReport.seq,3);
	function inspect(file){
		const db=new DatabaseSync(join(dir,file),{readOnly:true});
		try{return {state:JSON.parse(db.prepare('select value from checkpoint').get().value),
			pairs:db.prepare('select value from pairs order by position').all().map(row=>JSON.parse(row.value))};}
		finally{db.close();}
	}
	const files=await readdir(dir);
	assert.equal(files.length,1);
	assert.match(files[0],/^[a-f0-9]{64}\.sqlite$/);
	const cached=()=>inspect(files[0]);
	assert.doesNotMatch(JSON.stringify(cached()),/hidden context|private/);
	archive.push({type:'turn/start',seq:5,data:{turn:2}},{...events[0],seq:6});
	revision++;
	const plansBefore=plans.length;
	await reopened.refresh(sid);
	assert.equal(plans.length,plansBefore+1);
	assert.equal(cached().state.drafts.open.text,'Please check the existing header and original records.');
	assert.equal(reads.at(-1),3);
	assert.deepEqual(digestCalls.at(-1).changedExchanges.map(e=>[e.human.seq,e.report]),[[6,null]]);
	assert.ok(digestCalls.at(-1).previousDigest);
	assert.equal(cached().pairs.at(-1).report,null);
	archive.push({...events[2],seq:7,data:{...events[2].data,turn:2}});
	revision++;
	await make()(sid,true);
	assert.equal(reads.at(-1),5);
	assert.deepEqual(digestCalls.at(-1).changedExchanges.map(e=>[e.human.seq,e.report.seq]),[[6,7]]);
	assert.equal(plans.at(-1).lastPublicReport.humanSeq,6);
	assert.equal(cached().pairs.at(-1).report.seq,7);
	archive=[{...events[0],seq:1,data:{source:{kind:'user'},content:[{type:'text',text:'Brand new goal'}]}}];
	revision++;
	await make().refresh(sid);
	assert.deepEqual(reads.slice(-2),[6,0]);
	assert.deepEqual(cached().pairs.map(e=>e.human.text),['Brand new goal']);
	assert.equal(digestCalls.at(-1).previousDigest,'');
	await make().refresh('second');
	assert.equal((await readdir(dir)).length,2);
});

test('a grounded closure keeps the reopen draft within the delivered result',async()=>{
	const exchanges=[{human:{seq:1,text:'That is all for this time.'},report:{seq:2,text:'The proofreading table has been archived; this round ends.'}}];
	const call=(artifact)=>predictConversation({exchanges,intentCache:{state:{},saveDigest:()=>{}},
		llm:fixtureModel((_prompt,payload)=>payload.changedExchanges?'The user decided to end this round.':payload.originalRequest?JSON.stringify({status:'stopped',nextInput:'Show me the proofreading table.'}):payload.assessment?'Please summarize the existing delivery.':payload.candidate??
			JSON.stringify({state:'complete',done:'The proofreading table has been archived',gap:'',closure:{human:'That is all for this time',result:artifact}})),
		selection:{provider:'test',model:'test'},opening:true,conversation:[{kind:'human_message',seq:1,body:'That is all for this time.'}],
		anchor:{kind:'milestone',body:'The proofreading table has been archived; this round ends.'},directory:undefined});
	assert.equal(await call('proofreading table'),'Show me the delivered “proofreading table”.');
	assert.doesNotMatch(await call('new server'),/new server/);
});

test('a verbatim pause on one reply cannot close a still-undelivered human objective',async()=>{
	const human='Also prepare two lines of opening hours for the door sign, one per line. This round only answer whether the layout fits; do not write the body yet.';
	const report='It fits. README requires one day per line, Saturday 10:00 and Sunday 11:00. Wait for my word before writing the body.';
	const request='Lay out Saturday 10:00 and Sunday 11:00 as two lines for the door sign.';
	const actual=await predictConversation({opening:true,anchor:{kind:'milestone',body:report},conversation:[{kind:'human_message',body:human}],
		exchanges:[{human:{seq:1,text:human},report:{seq:2,text:report}}],intentCache:{state:{},saveDigest(){}},
		llm:fixtureModel((_prompt,data)=>{
			if(data.changedExchanges)return 'The sign has not been written yet.';
			if(data.originalRequest){
				assert.equal(data.originalRequest,human);
				assert.equal(data.lastPublicReport.text,report);
				return JSON.stringify({status:'pending',nextInput:request});
			}
			if(data.candidate)return data.candidate;
			return JSON.stringify({state:'complete',done:'It fits',gap:'',planningOnly:true,
				closure:{human:'Do not write the body yet',result:'It fits'},nextInput:'Just show me “It fits”.'});
		})});
	assert.equal(actual,request);
});

test('a ready deliverable needs no human planning round and its wording is checked before display',async()=>{
	const human='Give me an opening-hours table in chat only; the two days are 10:00 and 11:00.';
	const report='Both times are complete. Should I organize the archive directory first?';
	const draft='Lay out Saturday 10:00 and Sunday 11:00 as two lines for me.';
	const anchor={kind:'milestone',body:report};
	const calls=[];
	const predict=nextInput=>predictConversation({opening:true,anchor,conversation:[{kind:'human_message',body:human},anchor],
		exchanges:[{human:{seq:1,text:human},report:{seq:2,text:report}}],
		intentCache:{state:{},saveDigest(){}},llm:fixtureModel((instruction,data)=>{
			if(data.changedExchanges)return human;
			if(data.candidate){calls.push('review');return data.candidate;}
			if(data.assessment){calls.push('rewrite');return draft;}
			assert.match(instruction,/usable partial result outranks/);
			assert.equal(data.recentExchanges.at(-1).report.text,report);
			calls.push('assess');
			return JSON.stringify({state:'deliverable',done:'Both times are complete',gap:'The schedule for readers',evidence:'Both times are complete',nextInput,planningOnly:false});
		})});
	assert.equal(await predict(draft),draft);
	assert.deepEqual(calls,['assess','review']);
	assert.equal(await predict('Summarize the history first.'.repeat(25)),draft);
	assert.deepEqual(calls,['assess','review','assess','rewrite','review']);
});

test('upgrade replaces an obsolete recommendation without regenerating the session digest',async t=>{
	const dir=await mkdtemp(join(tmpdir(),'dsh-draft-upgrade-'));
	t.after(()=>rm(dir,{recursive:true,force:true}));
	let reads=0,digests=0;
	const make=()=>createSessionSuggester({cacheDir:dir,persistence:()=>({stat:async()=>({header:{},revision:'unchanged'}),
		open:async()=>({read:async()=>{reads++;return {events};},close(){}})}),log(){},llm:()=>fixtureModel((_prompt,data)=>{
			if(data.changedExchanges){digests++;return 'Deliver the proofreading table';}
			if(data.candidate)return data.candidate;
			return JSON.stringify({state:'deliverable',done:'',gap:'proofreading table',evidence:'Proofread first',nextInput:'Give me the proofreading table directly.',planningOnly:false});
		})});
	await make().refresh('s');
	const file=join(dir,(await readdir(dir))[0]);
	const db=new DatabaseSync(file);
	try{
		const state=JSON.parse(db.prepare('select value from checkpoint').get().value);
		delete state.draftFormat;
		state.drafts.open.text='Old long report';
		db.prepare('update checkpoint set value=?').run(JSON.stringify(state));
	}finally{db.close();}
	const fresh=make();
	assert.notEqual((await fresh.preview('s')).text,'Old long report');
	assert.equal((await fresh.refresh('s')).text,'Give me the proofreading table directly.');
	assert.deepEqual([reads,digests],[1,1]);
});

test('a failed digest still allows the model to deliver from the actual human and report',async()=>{
	const anchor={kind:'milestone',body:'Both days are settled.'};
	const human={seq:1,text:'Give me two lines of opening hours.'};
	let extracted=false;
	const text=await predictConversation({opening:true,anchor,conversation:[{kind:'human_message',body:human.text},anchor],
		exchanges:[{human,report:{seq:2,text:anchor.body}}],intentCache:{state:{},saveDigest(d){extracted=d.extract;}},
		llm:fixtureModel((_p,data)=>{
			if(data.changedExchanges)throw Error('digest temporarily unavailable');
			if(data.candidate)return data.candidate;
			assert.equal(data.recentExchanges[0].report.text,anchor.body);
			return JSON.stringify({state:'deliverable',done:'Both days are settled',gap:'Delivery copy',evidence:anchor.body,nextInput:'Give me two lines of opening hours directly.',planningOnly:false});
		})});
	assert.equal(extracted,true);
	assert.equal(text,'Give me two lines of opening hours directly.');
});

test('a suggested manual step is never evidence that the human performed it',async()=>{
	const human='I do not know how to set up the screen; I need two lines of times I can paste directly.';
	const report='When pasting onto the screen, separate the two times with |.';
	const fictional='I have already pasted it and confirmed the display works.';
	const action='Separate the two times with | and give me one line of text I can paste directly.';
	const actual=await predictConversation({opening:true,anchor:{kind:'milestone',body:report},conversation:[{kind:'human_message',body:human}],
		exchanges:[{human:{seq:1,text:human},report:{seq:2,text:report}}],intentCache:{state:{},saveDigest(){}},
		llm:fixtureModel((instruction,data)=>{
			if(data.changedExchanges)return human;
			if(data.candidate){
				assert.equal(data.candidate,fictional);
				assert.equal(data.recentExchanges[0].human.text,human);
				assert.match(instruction,/against the actual human inputs/);
				return action;
			}
			return JSON.stringify({state:'deliverable',done:'Format known',gap:'Paste-ready text',evidence:'separate the two times with |',nextInput:fictional,planningOnly:false});
		})});
	assert.equal(actual,action);
});

test('the first editable draft arrives while inference is blocked, and restart restores the final text without inference',async t=>{
	const directory=await mkdtemp(join(tmpdir(),'dsh-first-draft-'));
	t.after(()=>rm(directory,{recursive:true,force:true}));
	let version=1,archive=events.slice(),reads=0,calls=0;
	const logs=[],gate=Promise.withResolvers(),entered=Promise.withResolvers();
	const store={stat:async()=>({header:{cwd:directory},revision:String(version)}),open:async()=>({
		read:async start=>{reads++;return {events:archive.slice(start)};},close:async()=>{}
	})};
	const llm={async *stream(req){
		calls++;entered.resolve();await gate.promise;
		const data=JSON.parse(req.messages[1].content[0].text);
		const text=data.changedExchanges?'The user asked to check the header.':data.candidate??(data.assessment?'Verify the header proofreading result.':assessment('complete'));
		yield {type:'text-delta',text};yield {type:'finish',reason:{kind:'stop'}};
	}};
	const make=()=>createSessionSuggester({persistence:()=>store,llm:()=>llm,cacheDir:directory,log:v=>logs.push(v.ev)});
	const initial=make();
	const turn=initial('s');
	await entered.promise;
	const preview=await initial.preview('s');
	assert.ok(preview.text && preview.refining && preview.seq===3);
	assert.deepEqual(await initial.preview('s'),preview);
	const final=initial('s',true);
	gate.resolve();
	assert.equal((await turn).text,null);
	const ready=await final,count=calls;
	assert.equal(ready.text,'Verify the header proofreading result.');
	assert.ok(!ready.refining);
	assert.deepEqual(await make().preview('s'),JSON.parse(JSON.stringify(ready)));
	assert.equal(reads,1);assert.equal(calls,count);
	assert.ok(logs.includes('next.draft.hit'));
	archive.push({seq:5,type:'session/title',data:{title:'Header proofreading'}});
	version++;
	assert.deepEqual(await make().preview('s'),JSON.parse(JSON.stringify(ready)));
	assert.equal(calls,count);
	version++; // Physical rewrite, identical public inputs and report.
	assert.equal((await make().preview('s')).text,ready.text);
	assert.equal(calls,count);
	archive[2]={...events[2],data:{turn:1,message:{...events[2].data.message,content:[{type:'text',text:'The report has been corrected.'}]}}};
	version++;
	const corrected=make();
	assert.equal((await corrected.preview('s')).refining,true);
	await corrected('s',true);
	assert.ok(calls>count);
});

test('a newly reported result supersedes an unfinished suggestion and is ready on the next open',async t=>{
	const directory=await mkdtemp(join(tmpdir(),'dsh-replaced-draft-'));
	t.after(()=>rm(directory,{recursive:true,force:true}));
	let archive=events.slice(),first=true;
	const started=Promise.withResolvers();
	const store={stat:async()=>({header:{cwd:directory},revision:String(archive.length)}),open:async()=>({
		read:async offset=>({events:archive.slice(offset)}),close:async()=>{}
	})};
	const llm={async *stream(req){
		if(first){
			first=false;started.resolve();
			await new Promise((_,reject)=>req.signal.addEventListener('abort',()=>reject(req.signal.reason),{once:true}));
		}
		const data=JSON.parse(req.messages[1].content[0].text);
		const text=data.changedExchanges?'The user asked to check the new header':data.candidate??(data.assessment?'Recheck the corrected column names':assessment('complete'));
		yield {type:'text-delta',text};yield {type:'finish',reason:{kind:'stop'}};
	}};
	const make=()=>createSessionSuggester({persistence:()=>store,llm:()=>llm,cacheDir:directory,log:()=>{}});
	const suggest=make();
	const cancelled=assert.rejects(suggest.refresh('s'),{name:'AbortError'});
	await started.promise;
	archive.push({type:'turn/start',seq:5,data:{turn:2}},{...events[0],seq:6},
		{...events[2],seq:7,data:{turn:2,message:{...events[2].data.message,content:[{type:'text',text:'Column names corrected.'}]}}});
	await suggest.refresh('s');
	await cancelled;
	const hit=await make().preview('s');
	assert.deepEqual([hit.seq,hit.text,hit.refining],[7,'Recheck the corrected column names',undefined]);
});

test('an exhausted model leaves a reusable local suggestion until the public input changes',async t=>{
	const directory=await mkdtemp(join(tmpdir(),'dsh-limited-model-'));
	t.after(()=>rm(directory,{recursive:true,force:true}));
	let calls=0,reads=0;
	const store={stat:async()=>({header:{cwd:directory},revision:'r1'}),open:async()=>({
		read:async()=>{reads++;return {events};},close:async()=>{}
	})};
	const model={async *stream(){calls++;yield {type:'finish',reason:{kind:'max-tokens'}};}};
	const make=()=>createSessionSuggester({persistence:()=>store,llm:()=>model,cacheDir:directory,log:()=>{}});
	const first=await make().refresh('s');
	assert.ok(first.text && first.source==='local');
	const before=calls;
	assert.equal((await make().preview('s')).text,first.text);
	assert.equal(reads,1);assert.equal(calls,before);
});

test('every submission keeps its own final public report across archive pages through the first suggestion',async t=>{
	const directory=await mkdtemp(join(tmpdir(),'session-pair-history-'));
	t.after(()=>rm(directory,{recursive:true,force:true}));
	await writeFile(join(directory,'README.md'),'The acceptance table must list the original report numbers.','utf8');
	const archive=[];
	const add=(type,data)=>archive.push({seq:archive.length+1,type,data});
	for (let turn=1;turn<=4;turn++) {
		add('turn/start',{turn});
		add('user/message',{source:{kind:'user'},content:[{type:'text',text:'Request '+turn}]});
		if(turn===4)break;
		for(let i=0;i<130;i++)add('user/message',{source:{kind:'runtime-context'}});
		add('assistant/message',{turn,message:{content:[{type:'text',text:'Intermediate status'},{type:'tool-call'}]}});
		if(turn!==2){
			add('assistant/message',{turn,message:{content:[{type:'text',text:'Superseded by the last report'}]}});
			add('assistant/message',{turn,message:{content:[{type:'reasoning',text:'Private content'},{type:'text',text:'Report '+turn}]}});
		}
		add('turn/end',{turn,reason:{kind:'completed'}});
	}
	add('assistant/message',{turn:3,message:{content:[{type:'text',text:'Late report from an earlier turn'}]}});
	const {exchanges}=sessionDialogue(archive,true);
	const expected=[['Request 1','Report 1'],['Request 2',null],['Request 3','Report 3'],['Request 4',null]];
	assert.deepEqual(exchanges.map(p=>[p.human.text,p.report&&p.report.text]),expected);
	archive.pop();
	const store={stat:async()=>({header:{cwd:directory},eventCount:archive.length}),open:async()=>({
		read:async(start,n)=>({events:archive.slice(start,n==null?undefined:start+n)}),close:async()=>{}})};
	let inspected=false;
	const llm=fixtureModel((_prompt,data)=>{
		if(data.inputs && !data.phases)return JSON.stringify({phases:[{through:4,goal:'Request',quote:'Request 1'}]});
		if(data.phases)return JSON.stringify({objective:'Request 4',evidence:'Request 4',anchors:['Request 4'],nextInput:'Please handle Request 4.'});
		assert.equal(data.candidate,undefined);
		assert.match(_prompt,/in the chat/);
		assert.match(_prompt,/Do not grant permission/);
		assert.deepEqual(data.exchanges.map(e=>[e.human.text,e.report&&e.report.text]),expected);
		assert.ok(data.rules.some(rule=>rule.value.includes('original report numbers')));
		assert.doesNotMatch(JSON.stringify(data),/Intermediate status|Private content|Superseded by the last report/);
		inspected=true;
		return 'List Report 1 and Report 3 in the acceptance table by original report number.';
	});
	const result=await createSessionSuggester({persistence:()=>store,llm:()=>llm,defaultModel:()=>({provider:'local',model:'test'}),log:()=>{}})('multi-page',true);
	assert.equal(inspected,true);
	assert.equal(result.text,'List Report 1 and Report 3 in the acceptance table by original report number.');
	assert.deepEqual(result.review.recentSources.map(p=>p.reportSeq),exchanges.map(p=>p.report?.seq??null));
	const offline=await createSessionSuggester({persistence:()=>store,log:()=>{}})('multi-page',true);
	assert.equal(offline.source,'local');
	assert.match(offline.text,/Request 4/);
	assert.doesNotMatch(offline.text,/Request 2|README\.md/);
});

test('first suggestion reads all human submissions across pages and the current public report',async()=>{
	const user=(seq,body)=>({...events[0],seq,data:{...events[0].data,content:[{type:'text',text:body}]}});
	const padding=Array.from({length:150},(_,i)=>({...events[1],seq:4+i}));
	const archive=[user(1,'Discarded old requirement'),user(2,'Read-only and keep blank lines'),...padding,user(154,'Look at the Windows preview first'),
		{...events[2],seq:155},{...events[3],seq:156}];
	const reads=[];
	const store={stat:async()=>({header:{},eventCount:archive.length}),open:async()=>({
		read:async(start,n)=>{reads.push(start);return {events:archive.slice(start,n===undefined?undefined:start+n)};},close:async()=>{}})};
	const seen=[];
	const llm=fixtureModel((instruction,data)=>{
		assert.doesNotMatch(JSON.stringify(data),/hidden context|private/);
		if(data.inputs) {
			assert.deepEqual(data.inputs,['Discarded old requirement','Read-only and keep blank lines','Look at the Windows preview first']);
			if(data.phases) return JSON.stringify({objective:'Check Windows blank lines',evidence:'Read-only and keep blank lines',anchors:['Windows'],nextInput:'First compare the blank lines in the Windows preview read-only.'});
			return JSON.stringify({phases:[{through:3,goal:'Read-only preview check',changes:'Old requirement discarded',quote:'Read-only and keep blank lines'}]});
		}
		if (data.currentReport) {
			assert.equal(data.activeHumanGoal.evidence,'Read-only and keep blank lines');
			assert.equal(data.currentReport,'Run the header check?');
			return 'First compare the blank lines in the Windows preview read-only.';
		}
		assert.deepEqual(data.conversation.map(row=>row.text),['Discarded old requirement','Read-only and keep blank lines','Look at the Windows preview first','Run the header check?']);
		assert.equal(data.humanIntentPhases[0].changes,'Old requirement discarded');
		assert.match(instruction,/exchanges/);
		seen.push(data.assessment?'draft':'assessment');
		return data.assessment?'First compare the blank lines in the Windows preview read-only.':assessment('decision','Run the header check','Verify first');
	});
	const suggest=createSessionSuggester({persistence:()=>store,llm:()=>llm,log:()=>{}});
	const first=await suggest('historical',true);
	assert.equal(first.text,'First compare the blank lines in the Windows preview read-only.');
	assert.deepEqual(seen,[]);
	assert.deepEqual(reads,[0]);
});

test('assess the report tail and retry capped output before drafting',async()=>{
	const anchor={kind:'milestone',body:'Check the record.'.repeat(900)+'Wait for your confirmation before executing.'};
	const calls=[];
	const llm={async *stream(req){
		calls.push(req.maxTokens);
		if(calls.length===1){yield {type:'finish',reason:{kind:'max-tokens'}};return;}
		assert.match(req.messages[1].content[0].text,/Wait for your confirmation before executing/);
		yield {type:'text-delta',text:calls.length===2?assessment('decision','Wait for your confirmation before executing','Check the review'): 'Please check the review.'};
		yield {type:'finish',reason:{kind:'stop'}};
	}};
	assert.equal(await predictConversation({llm,anchor,conversation:[anchor]}),'Please check the review.');
	assert.deepEqual(calls,[1536,3072,1536]);
});

test('reopening shares assessment and draft only for same session and public report',async()=>{
	const calls=[];let closes=0;
	const store={stat:async()=>({header:{},eventCount:4}),open:async()=>({read:async()=>({events}),close:async()=>{closes++;}})};
	const llm=fixtureModel((instruction,data,req)=>{
		assert.equal(req.provider,'local');assert.equal(req.model,'current');
		assert.doesNotMatch(JSON.stringify(data),/hidden context|private/);
		calls.push(instruction.split(' ')[0]);
		return data.assessment?'Please review the header check.':assessment('decision','Run the header check?','User confirmed');
	});
	const suggest=createSessionSuggester({persistence:()=>store,defaultModel:()=>null,stop:new AbortController().signal,log:()=>{},llm:()=>llm});
	const [a,b]=await Promise.all([suggest('first'),suggest('first')]);
	assert.equal(a.text,'Please review the header check.');assert.deepEqual(a,b);
	await suggest('second');
	assert.deepEqual(calls,['Assess','Draft','Assess','Draft']);assert.equal(closes,2);
});

test('even an explicit confirmation uses repository rules and cannot bind a missing input from an example',async t=>{
	const dir=await mkdtemp(join(tmpdir(),'input-evidence-'));
	t.after(()=>rm(dir,{recursive:true,force:true}));
	await writeFile(join(dir,'README.md'),'For acceptance, TARGET supplies the path. For example ci/sample/tool.');
	const request={kind:'human_message',body:'The documentation says ci/sample/tool; I have not provided the actual path yet. Wait for my confirmation before testing.'};
	const anchor={kind:'milestone',body:'Pending confirmation. The actual path is still missing.'};
	const calls=[];
	const llm=fixtureModel((instruction,data)=>{
		calls.push(instruction.split(' ')[0]);
		assert.ok(data.rules.some(r=>r.value.includes('TARGET')));
		if(calls.length===3)assert.doesNotMatch(JSON.stringify(data),/ci\/sample\/tool/);
		if(!data.assessment)return assessment('missing_input','The actual path is still missing','The actual tool path is missing');
		assert.equal(data.assessment.gap,'The actual tool path is missing');
		return calls.length===2?'The path I provided is ci/sample/tool; run the tests.':'Which kind of path should TARGET specify, and how do I verify the actual tool?';
	});
	assert.equal(await predictConversation({llm,anchor,conversation:[request,anchor],directory:dir}), 'Which kind of path should TARGET specify, and how do I verify the actual tool?');
	assert.deepEqual(calls,['Assess','Draft','Draft']);
});

test('an actionable draft retains its evidence, decision boundary and observable check',async()=>{
	const anchor={kind:'milestone',body:'The two batches are separated. A same-batch comparison is missing; the project sets the threshold.'};
	const assessment={state:'verification',done:'Batches separated',gap:'Missing same-batch comparison',evidence:'A same-batch comparison is missing',
		boundary:'Compare same-batch materials only',check:'Whether the comparison result exceeds the threshold',planningOnly:false,missingPath:false};
	const draft='First add the same-batch comparison, then decide on re-verification against the project threshold. If it exceeds the threshold, say which batch it affects.';
	const llm=fixtureModel((instruction,data)=>{
		if(!data.assessment)return JSON.stringify(assessment);
		assert.deepEqual(data.assessment,assessment);
		return draft;
	});
	assert.equal(await predictConversation({llm,anchor,conversation:[anchor]}),draft);
});

test('inspection-only drafts receive a scope review before reaching the composer',async()=>{
	const anchor={kind:'milestone',body:'Want to see the verification plan first?'};
	const user={kind:'human_message',body:'Give the plan first.'};
	const draft='Give the acceptance method and pass conditions; decide whether to execute after the plan is confirmed.';
	const llm=fixtureModel((instruction,data)=>{
		if(data.candidate){
			assert.equal(data.candidate,'Give the plan, then execute directly.');
			assert.equal(data.request,user.body);
			assert.equal(data.rules,undefined);
			return draft;
		}
		if(!data.assessment)return JSON.stringify({state:'decision',done:'Checked the references',gap:'Verification plan pending',evidence:'verification plan',planningOnly:true});
		return 'Give the plan, then execute directly.';
	});
	assert.equal(await predictConversation({llm,anchor,conversation:[user,anchor]}),draft);
});

test('a missing measurement permits ratios and units from guidance without binding a path',async t=>{
	const dir=await mkdtemp(join(tmpdir(),'input-units-'));
	t.after(()=>rm(dir,{recursive:true,force:true}));
	await writeFile(join(dir,'README.md'),'Conversion must distinguish MB/GB and 1000/1024.');
	const anchor={kind:'milestone',body:'The byte counts from the old system records are still missing.'};
	const draft='Pick one old record and compare the MB/GB label with the actual byte count; how do you distinguish 1000/1024?';
	const llm=fixtureModel((_instruction,data)=>data.assessment ? draft : JSON.stringify({
		state:'missing_input',done:'Verified the new database',gap:'Missing old value',evidence:anchor.body,missingPath:false,planningOnly:false
	}));
	assert.equal(await predictConversation({llm,anchor,conversation:[anchor],directory:dir}),draft);
});

test('a quiet decision never drafts; a handoff needs evidence from the actual conversation',async()=>{
	const anchor={kind:'milestone',body:'Proofreading complete.'};
	for(const [output,count,reason] of [[assessment('complete'),1,'complete'],[assessment('in_progress'),1,'in_progress'],
		[assessment('decision','Document example','Pending approval'),2,'invalid-assessment'],['{}',2,'invalid-assessment']]){
		let calls=0,decision;
		const llm=fixtureModel(instruction=>{assert.ok(instruction.startsWith('Assess'));calls++;return output;});
		assert.equal(await predictConversation({llm,anchor,conversation:[anchor],onDecision:r=>{decision=r;}}),null);
		assert.equal(calls,count);assert.equal(decision,reason);
	}
});

test('interrupted model streams cannot be cached as a silent decision',async()=>{
	const anchor={kind:'milestone',body:'Pending verification.'};
	const llm={async *stream(){yield {type:'finish',reason:{kind:'aborted'}};}};
	await assert.rejects(predictConversation({llm,anchor,conversation:[anchor]}),/did not finish normally/);
	const noFinish={async *stream(){yield {type:'text-delta',text:'partial'};}};
	await assert.rejects(predictConversation({llm:noFinish,anchor,conversation:[anchor]}),/before finish/);
});

test('an invalid model verdict can recover on the same opening',async()=>{
	let clock=0,ready=false;
	const llm=fixtureModel((_instruction,data)=>!ready?'{}':data.assessment?'Check the header first.':assessment('decision','Run the header check?','Pending choice'));
	const store={stat:async()=>({header:{},eventCount:4}),open:async()=>({read:async()=>({events}),close:async()=>{}})};
	const suggest=createSessionSuggester({persistence:()=>store,llm:()=>llm,defaultModel:()=>null,now:()=>clock,stop:new AbortController().signal,log:()=>{}});
	const initial=await suggest('s');
	assert.equal(initial.text,null);
	assert.equal(initial.retryAfterMs,500);
	clock+=initial.retryAfterMs;
	ready=true;
	assert.equal((await suggest('s')).text,'Check the header first.');
});

test('a retired historical model retries once on the same provider only',async()=>{
	for(const provider of ['local','elsewhere']){
		const routes=[];
		const store={stat:async()=>({header:{},eventCount:4}),open:async()=>({read:async()=>({events}),close:async()=>{}})};
		const llm=fixtureModel((_instruction,data,req)=>{
			routes.push(req.model);
			if(req.model==='current')throw Error('provider has no configured model "current"');
			return data.assessment?'Check the header first.':assessment('decision','Run the header check?','Pending confirmation');
		});
		const suggest=createSessionSuggester({persistence:()=>store,stop:new AbortController().signal,log:()=>{},
			defaultModel:()=>({provider,model:'replacement'}),llm:()=>llm});
		if(provider==='local'){
			assert.equal((await suggest('s')).text,'Check the header first.');assert.deepEqual(routes,['current','replacement','replacement']);
		}else{
			await assert.rejects(suggest('s'),/no configured model/);assert.deepEqual(routes,['current']);
		}
	}
});

test('uncertain silence is deduplicated and can recover after cache expiry',async()=>{
	let clock=1000,calls=0;const reasons=[];
	const store={stat:async()=>({header:{},eventCount:4}),open:async()=>({read:async()=>({events}),close:async()=>{}})};
	const llm=fixtureModel((_instruction,data)=>data.assessment?'Please proofread the header first.':++calls===1?assessment('no_handoff'):assessment('decision','Run the header check?','Pending choice'));
	const suggest=createSessionSuggester({now:()=>clock,persistence:()=>store,defaultModel:()=>null,stop:new AbortController().signal,
		log:e=>reasons.push(e.reason),llm:()=>llm});
	assert.equal((await suggest('s')).text,null);assert.equal((await suggest('s')).text,null);
	clock+=30001;assert.equal((await suggest('s')).text,'Please proofread the header first.');
	assert.deepEqual(reasons,['no_handoff','decision']);
});

test('transient persistence state asks the open composer to retry, a terminated turn stays quiet',async()=>{
	let history;
	const store={stat:async()=>history && {header:{},eventCount:history.length},
		open:async()=>({read:async()=>({events:history}),close:async()=>{}})};
	const suggest=createSessionSuggester({persistence:()=>store,stop:new AbortController().signal});
	assert.ok((await suggest('s')).retryAfterMs>0);
	history=events.slice(0,-1).concat({type:'turn/start',data:{turn:2}});
	assert.ok((await suggest('s')).retryAfterMs>0);
	history.push({type:'turn/end',data:{turn:2,reason:{kind:'cancelled'}}});
	assert.deepEqual(await suggest('s'),{text:null});
});
