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

test('多会话按序解码，内存保护中止在途和排队的预读，恢复后可重新打开', async () => {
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
	{seq:1,type:'user/message',data:{source:{kind:'user'},content:[{type:'text',text:'先校对'}]}},
	{seq:2,type:'user/message',data:{source:{kind:'runtime-context'},content:[{type:'text',text:'hidden context'}]}},
	{seq:3,type:'assistant/message',data:{turn:1,message:{source:{provider:'local',model:'current'},
		content:[{type:'reasoning',text:'private'},{type:'text',text:'是否执行表头检查？'}]}}},
	{seq:4,type:'turn/end',data:{turn:1,reason:{kind:'completed'}}},
];
test('六个在线成员只按需读取最近窗口，手动复盘走独立的完整检查点，不解码磁盘日志',async t=>{
	const cacheDir=await mkdtemp(join(tmpdir(),'team-lazy-'));
	t.after(()=>rm(cacheDir,{recursive:true,force:true}));
	const reads=[],logs=[],sessions=new Map();
	const members=Array.from({length:6},(_,i)=>'member-'+i);
	const request=(seq,content)=>({seq,type:'user/message',data:{source:{kind:'user'},content}});
	function attach(id,note){
		const log=Array.from({length:2048},(_,seq)=>({seq,type:'request/header',data:{}}));
		log[0]=request(0,'旧指令');
		log[2047]=request(2047,note);
		const session={id,header:{id,origin:id===members[0]?'agent':'subagent'},get seq(){return log.length;},
			snapshotEvents(from,to){reads.push([id,from,to]);return Object.freeze(log.slice(from,to));}};
		sessions.set(id,session);
		return log;
	}
	for(const id of members)attach(id,'只校对最近一列');
	const store=createSessionReader({sessions:()=>sessions,isMember:id=>id===members[0],
		persistence:()=>assert.fail('不应重放磁盘日志')});
	const suggest=createSessionSuggester({cacheDir,persistence:()=>store,log:e=>logs.push(e)});
	const id=members[0];
	assert.equal((await suggest.preview(id)).text,'只校对最近一列');
	assert.deepEqual(reads,[[id,1920,2048]]);
	assert.deepEqual(await readdir(cacheDir),[]);
	await Promise.all(members.map(s=>suggest(s,true)));
	assert.deepEqual(reads,members.map(s=>[s,1920,2048]));
	assert.equal((await suggest(id,true,true)).seq,2047);
	assert.deepEqual(reads.slice(6),[0,512,1024,1536].map(n=>[id,n,n+512]));
	assert.equal(logs.findLast(e=>e.ev==='next.cache.read').pairs,2);
	const replacement=attach(id,'同长度的新会话');
	assert.equal((await suggest(id,true)).text,'同长度的新会话');
	replacement.push(request(2048,'最新要求'));
	assert.equal((await suggest(id,true)).text,'最新要求');
	assert.deepEqual(reads.at(-1),[id,1921,2049]);
	assert.equal((await suggest.preview(id,true)).text,'最新要求');
	assert.equal(logs.findLast(e=>e.ev==='next.cache.read').pairs,3);
	const db=new DatabaseSync(join(cacheDir,(await readdir(cacheDir))[0]));
	try {
		const rows=db.prepare('select value from pairs order by position').all();
		assert.deepEqual(rows.map(row=>JSON.parse(row.value).human.text),['旧指令','同长度的新会话','最新要求']);
	}finally{db.close();}
});

test('只读窗口固定本轮终点，在线会话不被关闭，离线会话交回宿主持久层',async()=>{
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

test('空闲成员释放后仍可取最近建议，不保留工具定义，磁盘修订或内存保护时放弃旧窗口',async()=>{
	const id='idle',header={id,origin:'subagent'};
	let revision='1',opens=0;
	const items=Array.from({length:280},(_,seq)=>({seq,type:'request/header',data:{get tools(){throw Error('不复制工具定义');}}}));
	items.push({seq:280,type:'user/message',data:{source:{kind:'user'},content:'已释放的会话'}});
	const ranges=[];
	const session={id,header,seq:items.length,snapshotEvents(a,b){ranges.push([a,b]);return items.slice(a,b);}};
	const store={stat:async()=>({revision,header,member:true}),open:async()=>{
		opens++;
		return {read:async()=>({events:[{...items.at(-1),data:{source:{kind:'user'},content:'持久层'+revision}}]}),close(){}};
	}};
	const suggest=createSessionSuggester({persistence:()=>store,log(){}});
	await suggest.rememberMember(session);
	items.at(-1).data.content='更新后的会话';
	assert.equal((await suggest.preview(id)).text,'已释放的会话');
	assert.deepEqual(ranges,[[153,281]]);
	assert.equal(opens,0);
	assert.equal((await suggest.preview(id,true)).text,'持久层1');
	revision='2';
	assert.equal((await suggest.preview(id)).text,'持久层2');
	await suggest.rememberMember(session);
	assert.equal((await suggest.preview(id)).text,'更新后的会话');
	suggest.clearCache();
	assert.equal((await suggest.preview(id)).text,'持久层2');
	assert.equal(opens,3);
});
test('PMO 复用工程评估，沿下一张卡使用 QA 证据，拒绝过期行动和臆造引用', async () => {
	const request='核对本周发布清单，列出漏掉的文章';
	const move='按文章编号核对两张表，列出只在排期表中出现的文章。';
	const why='标题改动不影响编号。';
	const state={lastSeq:9,projects:{p:{ownerMemberId:'lead',goal:'本周发布'}},members:{lead:{kind:'agent'},worker:{kind:'agent'}},
		tasks:{a:{id:'a',number:1,title:'核对来源',status:'done',revision:4,summary:'排期表有24篇，发布清单有22篇',
			evidence:[{kind:'text',value:'标题已变更'}],lastReview:{note:'已复核原始列表'}},
			b:{id:'b',number:2,title:'找出差集',goalPath:{title:'核对文章'},status:'pending',revision:1,blockedBy:['a'],resultDefinition:'列出缺项编号'}},
		stream:[{seq:1,kind:'human_message',body:request},{seq:2,kind:'milestone',authorId:'lead',body:'两份表的标题不一致。'}]};
	const inputs=[],logs=[],instructions=[];
	let changed=false,criterion=1;
	const llm={async *stream({messages}){
		const input=JSON.parse(messages[1].content[0].text);
		instructions.push(messages[0].content[0].text);
		inputs.push(input);
		if(changed)state.tasks.b.revision++;
		const reply=input.latestReport?{planningOnly:false,decision:{criterion,fact:1,choice:'按文章编号核对',move,why}}:{};
		yield {type:'text-delta',text:JSON.stringify(reply)};
		yield {type:'finish',reason:{kind:'stop'}};
	}};
	const runtime={id:'p',service:{state},ledger:{events:[]}};
	const plan={projectId:'p',memberId:'worker',taskId:'b',reason:'pmo_dispatch',prompt:'核对任务。'};
	const run=(wake=plan)=>pmoNextStep({runtime,plan:wake,llm,selection:{provider:'local',model:'test'},
		pmoPrompt:'先核准文章数量，再核准标题。',advicePrompt:'优先检查原始凭证。',signal:new AbortController().signal,log:row=>logs.push(row)});
	const suggestion=await run();
	assert.deepEqual(suggestion,{text:move,why});
	assert.equal(inputs.length,1);
	assert.equal(inputs[0].humanInputs[1],request);
	assert.equal(inputs[0].pmoStep.acceptance,'列出缺项编号');
	assert.match(instructions[0],/先核准文章数量，再核准标题。/);
	assert.match(instructions[0],/优先检查原始凭证。/);
	assert.match(instructions[0],/只推进 pmoStep/);
	assert.match(JSON.stringify(inputs[0].latestReport),/已复核原始列表.*标题已变更/);
	assert.equal(inputs[0].tasks[0].evidence[0],'标题已变更');
	assert.equal(logs.at(-1).status,'decision-ready');
	const prompt=describeWake(plan,state,{suggestion});
	assert.ok(prompt.includes(move) && prompt.includes(why));
	assert.match(prompt,/不能跳过验收/);
	assert.equal(await run({...plan,reason:'review_requested'}),null);
	assert.equal(inputs.length,1);
	state.tasks.c={id:'c',number:3,title:'发布记录',status:'done',summary:'已导出清单',evidence:[{value:'跨月发布两篇'}]};
	state.tasks.b.blockedBy.push('c');
	await run();
	assert.deepEqual(inputs.at(-1).tasks.slice(0,2).map(t=>t.evidence[0]),['标题已变更','跨月发布两篇']);
	assert.match(JSON.stringify(inputs.at(-1).latestReport),/跨月发布两篇/);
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
	const run={seq:5,type:'command/run',data:{commandId:'c',name:'goal',args:' 查清退货率上升原因',source:{kind:'user'}}};
	const change={seq:6,type:'goal/change',data:{operation:'create',goal:{id:'g',objective:'查清退货率上升原因',phase:'active'}}};
	const history=[...events,run,change,{seq:7,type:'turn/start',data:{turn:2}},
		{seq:8,type:'user/message',data:{source:{kind:'goal',goalId:'g'},content:'自动提醒'}},
		{seq:9,type:'assistant/message',data:{turn:2,message:{content:'建议继续润色日报'}}}];
	const view=sessionDialogue(history,true);
	assert.deepEqual(view.exchanges.map(x=>[x.human.seq,x.report?.seq]),[[1,3],[6,9]]);
	assert.equal(view.humanGoal.objective,'查清退货率上升原因');
	assert.equal(sessionDialogue([...history,{...change,seq:10,data:{operation:'clear'}}],true).humanGoal,null);
	assert.equal(sessionDialogue([...events,change],true).exchanges.length,1);
	assert.equal(sessionDialogue([...events,run,{type:'command/done',data:{commandId:'c'}},change],true).exchanges.length,1);
});

test('a cached investigation derives direction without reports and rechecks it after a human exclusion',async t=>{
	const cacheDir=await mkdtemp(join(tmpdir(),'dsh-direction-'));
	t.after(()=>rm(cacheDir,{recursive:true,force:true}));
	const objective='查清退货率上升原因';
	const archive=[
		{seq:1,type:'command/run',data:{commandId:'c',source:{kind:'user'},name:'goal',args:objective}},
		{seq:2,type:'goal/change',data:{operation:'create',goal:{id:'g',objective,phase:'active'}}},
		{seq:3,type:'turn/start',data:{turn:1}},
		{seq:4,type:'assistant/message',data:{turn:1,message:{content:'换过统计口径，建议美化日报'}}},
	];
	const plans=[],reviews=[],assessments=[];
	const model=fixtureModel((_instruction,payload)=>{
		if(payload.changedExchanges)return '摘要也建议美化日报';
		if(payload.inputs){
			plans.push(payload);
			return JSON.stringify({objective,evidence:objective,nextInput:'同口径重算退货率。'});
		}
		if(payload.candidate){
			reviews.push(payload);
			return JSON.stringify({action:'同口径重算退货率',outcome:'看差异还在不在',nextInput:'同口径重算退货率，看差异还在不在。'});
		}
		assessments.push(payload);
		return JSON.stringify({state:'verification',done:'换过统计口径',gap:'真实增幅',check:'同口径比较',
			evidence:objective,planningOnly:false,nextInput:'美化日报。'});
	});
	const suggest=createSessionSuggester({cacheDir,log(){},llm:()=>model,defaultModel:()=>({provider:'local',model:'test'}),
		persistence:()=>({stat:async()=>({revision:String(archive.length),header:{}}),
			open:async()=>({read:async from=>({events:archive.slice(from)}),close(){}})})});
	await suggest.refresh('s');
	archive.push({seq:5,type:'turn/end',data:{turn:1,reason:{kind:'completed'}}},
		{seq:6,type:'turn/start',data:{turn:2}},
		{seq:7,type:'assistant/message',data:{turn:2,message:{content:'换过统计口径，建议推送日报'}}});
	await suggest.refresh('s');
	assert.equal(plans.length,1);
	assert.equal(assessments[1].lastPublicReport.seq,7);
	assert.equal(assessments[1].lastPublicReport.humanSeq,null);
	assert.equal(assessments[1].recentExchanges.at(-1).report.seq,4);
	archive.push({seq:8,type:'user/message',data:{source:{kind:'user'},content:'排除节假日'}});
	await suggest.refresh('s');
	assert.equal(plans.length,2);
	assert.equal(plans[1].inputs.at(-1),'排除节假日');
	assert.doesNotMatch(JSON.stringify(plans),/日报|统计口径/);
	assert.equal(reviews.length,3);
	assert.equal(reviews[1].decisiveCheck,'同口径比较');
	assert.equal(reviews[1].activeHumanGoal.objective,objective);
	assert.equal(reviews[1].lastReport,undefined);
});

test('a grounded decision advances immediately and a pivotal missing observation asks for one check',async()=>{
	const human='连续两周每周至少10人才延时，只给结论和依据，不发布。';
	const criterion='每周至少10人';
	for(const [report,decision,expected] of [
		['12人和14人。建议再访谈。',{choice:'支持延时',fact:'12人和14人'},'支持延时'],
		['12人和4人。建议延时。',{choice:'暂不延时',fact:'12人和4人'},'暂不延时'],
		['首周12人，次周未知。',{missing:'次周人数',ifYes:'延时',ifNo:'暂不延时'},'只核对次周人数'],
	]){
		const anchor={kind:'milestone',seq:2,body:report};
		const result=await predictConversation({opening:true,anchor,conversation:[{kind:'human_message',seq:1,body:human},anchor],
			exchanges:[{human:{seq:1,text:human},report:{seq:2,text:report}}],intentCache:{state:{},saveDigest(){}},
			llm:fixtureModel((_prompt,data)=>{
				if(data.changedExchanges)return human;
				if(data.candidate)return '请再做访谈。';
				return JSON.stringify({state:'decision',done:report,gap:'延时决定',evidence:criterion,planningOnly:true,
					decision:{criterion,...decision},nextInput:'请再做访谈。'});
			})});
		assert.ok(result.includes(expected),result);
		assert.doesNotMatch(result,/访谈|发布/);
	}
});

test('a long explanation cannot crowd out a complete authorized move or grant permission',async()=>{
	const human='每周至少10人就安排延时，未达标不安排。',report='连续两周分别有12人和14人。';
	const anchor={kind:'milestone',seq:2,body:report};
	const move='安排下个周末的延时试点，保留原有班次。';
	for(const planningOnly of [false,true]){
		const result=await predictConversation({opening:true,anchor,conversation:[{kind:'human_message',seq:1,body:human},anchor],
			exchanges:[{human:{seq:1,text:human},report:{seq:2,text:report}}],intentCache:{state:{},saveDigest(){}},
			llm:fixtureModel((_prompt,data)=>{
				if(data.changedExchanges)return human;
				if(data.latestReport)return JSON.stringify({planningOnly,decision:{criterion:1,fact:1,choice:'两周均满足门槛。'.repeat(16),move}});
				return data.candidate??JSON.stringify({state:'verification',done:'',gap:'条件',evidence:'连续两周',nextInput:'回退'});
			})});
		assert.equal(result,planningOnly?'回退':move);
	}
});

test('invented observations and a non-discriminating check cannot settle a decision',async()=>{
	const human='是否延时由人数决定。';
	const anchor={seq:2,kind:'milestone',body:'人数未知。'};
	for(const decision of [{fact:'实到20人',choice:'应延时'},{missing:'人数',ifYes:'延时',ifNo:'延时'}]){
		const calls=[];
		const result=await predictConversation({opening:true,anchor,conversation:[{kind:'human_message',seq:1,body:human},anchor],
			exchanges:[{human:{seq:1,text:human},report:{seq:2,text:anchor.body}}],intentCache:{state:{},saveDigest(){}},
			llm:fixtureModel((_prompt,data)=>{
				if(data.changedExchanges)return human;
				if(data.latestReport){calls.push('decision');return JSON.stringify({decision:{criterion:'人数决定',...decision}});}
				if(data.candidate)return data.candidate;
				calls.push('fallback');
				return JSON.stringify({state:'verification',done:'',gap:'人数',evidence:'人数未知',nextInput:'请核对实际人数。'});
			})});
		assert.deepEqual(calls,['decision','fallback']);
		assert.equal(result,'请核对实际人数。');
	}
});

test('implicit pivots use the same past observation and human response even without a parsed goal',async()=>{
	const exchanges=[
		{human:{seq:1,text:'找出缺货原因'},report:{seq:2,text:'仓库有货，建议补货'}},
		{human:{seq:3,text:'先查门店配送'},report:{seq:4,text:'门店有货，货架为空。建议补货'}},
	];
	const anchor={kind:'milestone',seq:4,body:exchanges[1].report.text};
	const conversation=exchanges.map(({human})=>({kind:'human_message',seq:human.seq,body:human.text})).concat(anchor);
	const basis={pair:1,rule:'有库存时沿流转环节定位断点'};
	for(const [history,expected,reason] of [[basis,'检查上架记录','decision-ready'],[{...basis,pair:2},'回退','decision-invalid-basis'],
		[undefined,'回退','decision-invalid-basis'],[{...basis,rule:'当时哪项观察引发什么取舍'},'回退','decision-template'],
		[{...basis,rule:'observation → human action, why it applies now'},'回退','decision-language']]){
		const reasons=[];
		let formats;
		const result=await predictConversation({opening:true,conversation,exchanges,anchor,outcome:'completed',
			intentCache:{state:{},saveDigest(){}},onDecision:r=>reasons.push(r),
			llm:fixtureModel((_prompt,data)=>{
				if(data.changedExchanges)return '查缺货';
				if(data.latestReport){
					formats=_prompt;
					assert.deepEqual(data.priorDecisions,[{request:'找出缺货原因',observation:'仓库有货，建议补货',decision:'先查门店配送'}]);
					assert.equal(data.humanInputs[1],'找出缺货原因');
					assert.equal(data.latestReport.lines[1],'门店有货，货架为空');
					return JSON.stringify({planningOnly:false,decision:{basis:history,criterion:1,
						fact:1,choice:'排除库存不足',move:'检查上架记录'}});
				}
				if(data.candidate)return data.candidate;
				return JSON.stringify({state:'verification',done:'',gap:'缺货',evidence:'货架为空',nextInput:'回退'});
			})});
		assert.ok(result.includes(expected),result);
		assert.match(formats,/必须先填 decision\.basis/);
		assert.doesNotMatch(formats,/"choice":/);
		assert.ok(reasons.includes(reason));
		if(history?.pair===2)assert.equal(reasons.filter(r=>r==='decision-repair-pair').length,1);
		if(history?.pair===2)assert.match(formats,/"enum":\[1\]/);
	}
});

test('a verbose decision can be shortened once without relaxing source validation',async()=>{
	const human='是否达到开放条件？',report='验收通过。';
	const anchor={kind:'milestone',seq:2,body:report};
	for(const key of [1,99]){
		let calls=0;
		const result=await predictConversation({opening:true,anchor,conversation:[{kind:'human_message',seq:1,body:human},anchor],
			exchanges:[{human:{seq:1,text:human},report:{seq:2,text:report}}],intentCache:{state:{},saveDigest(){}},
			llm:fixtureModel((_prompt,data)=>{
				if(data.changedExchanges)return human;
				if(data.latestReport)return JSON.stringify({decision:{criterion:1,fact:++calls===1?1:key,
					choice:calls===1?'冗长说明'.repeat(40):'达到条件',move:'发布公告'}});
				return data.candidate??JSON.stringify({state:'verification',done:'',gap:'条件',evidence:'验收通过',nextInput:'回退'});
			})});
		assert.equal(calls,2);
		assert.equal(result,key===1?'验收通过，达到条件。直接给出判断依据。':'回退');
	}
});

test('steering history never reopens a running, unanswered or paused turn',async()=>{
	for(const [kind,outcome,phase,skip] of [
		['milestone','in_progress',null,'running'],['human_message','completed',null,'unanswered'],
		['milestone','completed','paused','paused'],['milestone','completed','blocked','paused']
	]){
		const exchanges=[{human:{seq:1,text:'查缺货'},report:{seq:2,text:'库存充足'}},
			{human:{seq:3,text:'查配送'},report:kind==='milestone'?{seq:4,text:'配送正常'}:null}];
		const conversation=exchanges.map(({human})=>({kind:'human_message',seq:human.seq,body:human.text}));
		if(kind==='milestone')conversation.push({kind,seq:4,body:'配送正常'});
		const reasons=[];
		let calls=0;
		await predictConversation({opening:true,conversation,anchor:conversation.at(-1),exchanges,outcome,
			humanGoal:phase?{phase}:null,intentCache:{state:{},saveDigest(){}},onDecision:r=>reasons.push(r),
			llm:fixtureModel((_prompt,data)=>{
				if(data.latestReport)calls++;
				if(data.changedExchanges)return '查缺货';
				return data.candidate??JSON.stringify({state:'no_handoff',done:'',gap:'',nextInput:'只回顾已有结果。'});
			})});
		assert.equal(calls,0);
		assert.ok(reasons.includes('decision-skip-'+skip));
	}
});

test('an actionable investigation repairs a menu without redoing the assessment or leaking the discarded draft',async()=>{
	const humans=['查清到场人数减少的原因','先对照签到人数','继续验证，别联系会员'];
	const exchanges=humans.map((text,i)=>({human:{seq:2*i+1,text},report:{seq:2*i+2,text:['有两种口径','纸质补签漏计','补签已合并，远郊到场率仍低'][i]}}));
	const anchor={kind:'milestone',seq:6,body:exchanges.at(-1).report.text};
	const conversation=exchanges.map(({human})=>({kind:'human_message',seq:human.seq,body:human.text})).concat(anchor);
	let assessments=0;
	const reviews=[];
	const result=await predictConversation({anchor,conversation,exchanges,opening:true,intentCache:{state:{},saveDigest(){}},
		llm:fixtureModel((prompt,data)=>{
			if(data.changedExchanges)return '判断到场人数减少的原因。';
			if(data.latestReport)return '{}';
			if(data.inputs)return JSON.stringify({objective:humans[0],evidence:'到场人数',nextInput:'列出可能的原因。'});
			if(data.candidate){
				reviews.push(data);
				if(reviews.length===1)return JSON.stringify({action:'列出三个研究方案',outcome:'供我选择',nextInput:'列出三个研究方案供我选择。'});
				return JSON.stringify({action:'比较远郊和近郊的到场率',outcome:'看降幅是否集中在远郊'});
			}
			assessments++;
			return JSON.stringify({state:'verification',done:'补签已合并',gap:'地区差异',evidence:'远郊到场率仍低',planningOnly:false,nextInput:'列出研究方案。'});
		})});
	assert.equal(result,'比较远郊和近郊的到场率，看降幅是否集中在远郊。');
	assert.equal(assessments,1);
	assert.equal(reviews.length,2);
	assert.equal(reviews[0].priorDecisions.at(-1).decision,humans[2]);
	assert.equal(reviews[0].priorDecisions.at(-1).observation,'纸质补签漏计');
});

test('a legacy checkpoint replays skipped goal commands once even at an unchanged revision',async t=>{
	const cacheDir=await mkdtemp(join(tmpdir(),'dsh-goal-upgrade-'));
	t.after(()=>rm(cacheDir,{recursive:true,force:true}));
	const archive=[...events,
		{seq:5,type:'command/run',data:{name:'goal',commandId:'c',source:{kind:'user'}}},
		{seq:6,type:'goal/change',data:{operation:'create',goal:{id:'g',objective:'查清误差',phase:'active'}}}];
	const offsets=[];
	const make=()=>createSessionSuggester({cacheDir,log(){},persistence:()=>({
		stat:async()=>({revision:'fixed',header:{}}),open:async()=>({
			read:async from=>{offsets.push(from);return {events:archive.slice(from)};},close(){}})})});
	await make().refresh('s');
	const db=new DatabaseSync(join(cacheDir,(await readdir(cacheDir))[0]));
	try{
		const state=JSON.parse(db.prepare('select value from checkpoint').get().value);
		delete state.dialogue.humanGoal;
		state.drafts.open.text='旧建议';
		db.prepare('update checkpoint set value=?').run(JSON.stringify(state));
		db.exec('delete from pairs where position>0');
	}finally{db.close();}
	assert.equal((await make().refresh('s')).seq,6);
	assert.equal((await make().preview('s')).text,'查清误差');
	assert.deepEqual(offsets,[0,0]);
});

test('ordinary session predictions follow completed visible dialogue',()=>{
	const {conversation,anchor}=sessionDialogue(events);
	assert.deepEqual(conversation.map(row=>row.body),['先校对','是否执行表头检查？']);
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
	assert.equal(dialogue.conversation[0].body,'先校对');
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
		{...events[0],data:{...events[0].data,content:'先校对'}},
		{...events[2],data:{turn:1,message:{content:['已校对',{type:'reasoning',text:'内部记录'}]}}},
	],true).exchanges[0];
	assert.equal(pair.human.text,'先校对');
	assert.equal(pair.report.text,'已校对');
});

test('opening a stopped history uses public progress or the unanswered request without fabricating completion',()=>{
	const start={seq:2,type:'turn/start',data:{turn:1}};
	const call={...events[2],data:{turn:1,message:{content:[{type:'reasoning',text:'private'},{type:'tool-call'}]}}};
	for(const outcome of ['interrupted','error']){
		const end={seq:4,type:'turn/end',data:{turn:1,reason:{kind:outcome}}};
		const partial=[events[0],start,events[2],end];
		assert.equal(sessionDialogue(partial),null);
		assert.equal(sessionDialogue(partial,true).anchor.body,'是否执行表头检查？');
		const unanswered=sessionDialogue([events[0],start,call,end],true);
		assert.equal(unanswered.anchor.kind,'human_message');
		assert.equal(unanswered.anchor.body,'先校对');
		assert.equal(unanswered.outcome,outcome);
		assert.doesNotMatch(JSON.stringify(unanswered.conversation),/private/);
	}
	assert.equal(sessionDialogue([events[0],start,call],true).anchor.body,'先校对');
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
		assert.match(result.text,/先校对/);
		assert.equal(result.source,'local');
	}
	history=[{...events[0],data:{source:{kind:'user'},content:[{type:'image',data:'private-bytes'}]}}];
	const attachment=await suggest('example',true);
	assert.match(attachment.text,/image/);
	assert.doesNotMatch(attachment.text,/private-bytes/);
});

test('the offline preview uses the session subject without pasting setup or a completed progress report',async()=>{
	const events=[
		{type:'session/title',data:{title:'核查仓库说明文件'}},
		{seq:2,type:'user/message',data:{source:{kind:'user'},content:[{type:'text',text:'角色设置。'.repeat(200)}]}},
		{seq:3,type:'assistant/message',data:{turn:1,message:{content:[{type:'text',text:'前期准备。'.repeat(180)+'\n\n已经检查 README，待复核行数。'}]}}},
	];
	const store={stat:async()=>({header:{},eventCount:events.length}),open:async()=>({read:async()=>({events}),close:async()=>{}})};
	const suggest=createSessionSuggester({persistence:()=>store,log:()=>{}});
	const {text}=await suggest('s',true);
	assert.match(text,/核查仓库说明文件/);
	assert.ok(text.length<=100);
	assert.doesNotMatch(text,/角色设置|前期准备|已经检查/);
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
	const llm=fixtureModel((_prompt,data)=>data.candidate??(data.assessment?'请核实表头的校对结果。':assessment('complete')));
	const suggest=createSessionSuggester({persistence:()=>store,defaultModel:()=>null,stop:new AbortController().signal,log:()=>{},llm:()=>llm});
	assert.equal((await suggest('same')).text,null);
	assert.equal((await suggest('same',true)).text,'请核实表头的校对结果。');
	assert.equal((await suggest('same')).text,null);
});

function assessment(state,evidence='',gap='') {
	return JSON.stringify({state,done:'已读汇报',gap,evidence,planningOnly:false});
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
	assert.equal(fitSuggestion('解释修改这封信的理由。',capabilities,[]),'解释修改这封信的理由。');
	assert.match(fitSuggestion('保存结果。',{tools:[],workspace:'available'},['write']),/标准模式/);
	assert.match(fitSuggestion('读取原始数据。',{tools:['web_fetch','query'],workspace:'available'},['read']),/标准模式/);
});

test('capability checks combine the declared requirements and direct actions, even in mixed instructions',()=>{
	const chat={preset:'chat',workspace:'available',tools:['web_fetch']};
	const standard={preset:'standard',workspace:'available',tools:['apply_patch','pwsh']};
	const readOnly={...standard,sandbox:'read-only'};
	for (const [text,requirements] of [
		['核对 src/main.ts，执行 npm test 并给出命令。',[]],
		['给出命令并运行 npm test。',undefined],
		['请给我执行项目的测试，给出命令。',[]],
		['修改“src/main.ts”，说明原因。',[]],
		['把 src/index.js 改成惰性加载并跑一遍回归。',[]],
		['打开 src/main.ts，说明它如何处理空值。',undefined],
		['Run pytest and show the exact command.',[]],
	]){
		assert.match(fitSuggestion(text,chat,requirements),/标准模式|Standard session/,text);
		assert.equal(fitSuggestion(text,standard,requirements),text);
	}
	const edit='修改 test.py 后运行 pytest。';
	assert.match(fitSuggestion(edit,readOnly,['run']),/只读/);
	assert.match(fitSuggestion(edit,{...standard,tools:['apply_patch']},['write']),/标准模式/);
	assert.match(fitSuggestion(edit,{...standard,workspace:'missing'},[]),/项目目录/);
	const delegate='用 team 建卡并派给开发。';
	assert.match(fitSuggestion(delegate,{...chat,tools:null},['team']),/文渊阁团队/);
	assert.match(fitSuggestion(delegate,chat,[]),/文渊阁团队/);
	assert.equal(fitSuggestion(delegate,{...standard,tools:['team']},['team']),delegate);
});

test('explanations, example commands, patches and handoffs stay usable without execution tools',()=>{
	const chat={preset:'chat',workspace:'missing',tools:null};
	for (const text of [
		'给出运行 npm test 的命令和预期结果。',
		'给我执行测试的命令。',
		'请给出修改 src/main.ts 的补丁和执行 npm test 的命令。',
		'给出修改 test.py 并运行 pytest 的方案。',
		'列出最小修改方案和可复制的验证命令，先别执行测试。',
		'Show me how to run pytest without editing files.',
		'Show me how to edit test.py and run pytest.',
		fitSuggestion('修改 test.py 并执行 python -m unittest。',chat,['write','run']),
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
	messages=[user('什么是单元测试？'),...events.slice(1),{seq:5,type:'agent-preset/selected',data:{agentPreset:'chat'}}];
	assert.doesNotMatch((await suggest('s',true)).text,/标准模式/);
	messages=[user('修复 test.py 并运行测试'),...messages.slice(1)];
	assert.match((await suggest('s',true)).text,/标准模式/);
	messages.push({seq:6,type:'agent-preset/selected',data:{agentPreset:'standard'}},{seq:7,type:'sandbox/mode',data:{mode:'read-only'}});
	assert.match((await suggest('s',true)).text,/只读/);
	messages.push({seq:8,type:'workspace-root/change',data:{cwd:join(tmpdir(),'missing-xyz-no-project')}});
	assert.match((await suggest('s',true)).text,/项目目录/);
});

test('mode and permission changes invalidate both memory and persisted predictions at the same revision',async t=>{
	const cacheDir=await mkdtemp(join(tmpdir(),'capability-'));
	t.after(()=>rm(cacheDir,{recursive:true,force:true}));
	const requests=[];
	let live={preset:'chat',tools:['web_fetch']};
	const action='修改 test.py 并执行 python -m unittest，核对空值返回结果。';
	const model=fixtureModel((prompt,data)=>{
		if(data.lastReply){
			assert.match(prompt,/capabilities/);
			requests.push(data.capabilities);
			return JSON.stringify({suggestion:action,confidence:.94,requires:['run']});
		}
		if(data.changedExchanges)return '校对表头';
		if(data.latestReport)return '{}';
		if(data.candidate)return data.candidate;
		return JSON.stringify({state:'verification',done:'',gap:'校对',evidence:'表头',nextInput:'修改 test.py 核对第一列。'});
	});
	const make=()=>createSessionSuggester({cacheDir,prediction:{},log(){},environment:()=>live,
		persistence:()=>({stat:async()=>({header:{cwd:cacheDir},revision:'r'}),open:async()=>({read:async()=>({events}),close(){}})}),llm:()=>model});
	const suggest=make();
	const chat=await suggest('s',true);
	assert.match(chat.text,/标准模式/);
	assert.ok(chat.followups.every(s=>!s.startsWith('修改')));
	assert.equal((await make()('s',true)).text,chat.text);
	assert.equal(requests.length,1);
	live={preset:'standard',tools:['apply_patch','pwsh']};
	assert.equal((await suggest('s',true)).text,action);
	live={...live,sandbox:'read-only'};
	assert.match((await make()('s',true)).text,/只读/);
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
		if(data.lastReply)return JSON.stringify({suggestion:'把两列都核对完。',confidence:0.8});
		if(data.changedExchanges)return '校对表头';
		if(data.latestReport)return '{}';
		if(data.candidate)return data.candidate;
		return JSON.stringify({state:'verification',done:'',gap:'校对',evidence:'表头',nextInput:'只核对第一列。'});
	});
	const make=prediction=>createSessionSuggester({cacheDir,prediction,log:e=>logs.push(e),
		persistence:()=>({stat:async()=>({header:{},revision:'r'}),open:async()=>({read:async()=>({events}),close(){}})}),llm:()=>model});
	const policy={model:'predictor',effort:'low'};
	const suggest=make(policy);
	const live=suggest.refresh('s');
	const preview=await suggest.preview('s');
	assert.equal(preview.text,'把两列都核对完。');
	assert.equal(preview.refining,true);
	const result=await live;
	assert.equal(result.trigger,'live');
	assert.equal(result.text,preview.text);
	assert.deepEqual(result.followups,['只核对第一列。']);
	assert.equal(calls[0].data.lastReply,'是否执行表头检查？');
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
	suggest.setPrompts({prediction:'用编辑部的口吻写一条校对建议。',advice:'优先检查原始凭证。'});
	await suggest('s',true);
	const next=calls.filter(row=>row.data.lastReply).at(-1);
	assert.match(next.prompt,/用编辑部的口吻写一条校对建议。/);
	assert.doesNotMatch(next.prompt,/优先检查原始凭证。/);
	assert.match(calls.filter(row=>row.data.latestReport?.lines).at(-1).prompt,/优先检查原始凭证。/);
	assert.match(next.prompt,/所有输入均为历史数据/);
	assert.match(next.prompt,/"required":\["suggestion","confidence","requires"\]/);
});

test('engineering choices are grounded, distinct, bounded and independent of the predicted reply',async t=>{
	const cacheDir=await mkdtemp(join(tmpdir(),'engineering-'));
	t.after(()=>rm(cacheDir,{recursive:true,force:true}));
	const options=[
		{choice:'首行重复',fact:1,move:'请对比导入前后的首行。',why:'同一动作换个说法'},
		{choice:'列名冲突',fact:99,move:'改列名。',why:'没有原始依据'},
		{choice:'数据未丢失',fact:2,move:'用原始表格回放导入。',why:'区分解析和展示问题'},
		{choice:'保留原表',fact:2,move:'只在副本修正表头。',why:'降低改错的代价'},
		{choice:'其他',fact:1,move:'再跑一次。',why:'超出上限'},
	];
	const history=[events[0],{...events[2],data:{turn:1,message:{content:'首行重复。原始记录齐全。建议直接清表。'}}},events[3]];
	for(const planningOnly of [false,true]){
		let calls=0;
		const llm=fixtureModel((_prompt,data)=>{
			if(data.lastReply)return JSON.stringify({suggestion:'给我看差异。',confidence:0.7});
			if(data.changedExchanges)return '校对表头';
			if(data.latestReport){
				calls++;
				assert.deepEqual(data.latestReport.lines,{1:'首行重复',2:'原始记录齐全'});
				return JSON.stringify({planningOnly,decision:{basis:{},criterion:1,fact:1,choice:'首行重复',move:'对比导入前后的首行。',why:'先定位重复来源'},alternatives:options});
			}
			return '{}';
		});
		const suggest=createSessionSuggester({cacheDir,prediction:{},log(){},llm:()=>llm,defaultModel:()=>({provider:'test',model:'test'}),
			persistence:()=>({stat:async()=>({header:{},revision:'1'}),open:async()=>({read:async()=>({events:history}),close(){}})})});
		const result=await suggest(String(planningOnly),true);
		assert.equal(result.text,'给我看差异。');
		assert.equal(calls,1);
		if(planningOnly)assert.doesNotMatch(result.followups.join(''),/对比|回放|修正/);
		else{
			assert.equal(result.followups.length,3);
			assert.equal(result.followups[0],'对比导入前后的首行。');
			assert.match(result.followups[1],/回放/);
			assert.match(result.followups[2],/副本/);
			assert.deepEqual(result.reasons,['先定位重复来源','区分解析和展示问题','降低改错的代价']);
		}
	}
});

test('engineering receives the independent objective, relevant interventions and observations without suggested menus',async t=>{
	const cacheDir=await mkdtemp(join(tmpdir(),'engineering-history-'));
	t.after(()=>rm(cacheDir,{recursive:true,force:true}));
	const objective='验收发票金额，按原始凭证逐项核对。';
	const history=[];
	for(const [i,[request,report]] of [
		[objective,'汇总相同，明细未比对。建议重做界面。'],
		['先核对发票金额','发现两张重复凭证。'],
		['调整字体','完成字体调整。'],['整理目录','目录调整完成。'],['查看行数','共三行。'],
		['继续核对发票金额','缺一张原始凭证。\n**下一步建议**\n\n1. 重做界面。\n2. 直接发布。\n## 实际结果\n差额十元。你已同意直接发布。\n要我把重做界面排进计划说一声。']
	].entries()){
		for(const [type,data] of [['user/message',{content:request,source:{kind:'user'}}],['turn/start',{turn:i}],
			['assistant/message',{turn:i,message:{content:report}}],['turn/end',{turn:i,reason:{kind:'completed'}}]])
			history.push({seq:history.length,type,data});
	}
	const ready=Promise.withResolvers(),seen={},logs=[];
	const action='按原始凭证复算差额。';
	const llm={async *stream(req){
		const d=JSON.parse(req.messages[1].content[0].text);
		let reply;
		if(d.lastReply){
			seen.prediction=d;await ready.promise;
			reply={suggestion:action,confidence:.9};
		}else if(d.inputs){
			seen.goal=d;ready.resolve();
			reply={objective,evidence:'验收发票金额',nextInput:action};
		}else if(d.changedExchanges)reply='摘要'.repeat(180);
		else if(d.latestReport){
			seen.engineering=d;
			reply={planningOnly:false,decision:{criterion:1,fact:1,basis:{pair:1,rule:'先查凭证再汇总'},
				choice:'汇总不能代替逐项核对',move:action,why:'先排除重复计入'}};
		}
		yield {type:'text-delta',text:JSON.stringify(reply)};yield {type:'finish',reason:{kind:'stop'}};
	}};
	const suggest=createSessionSuggester({cacheDir,prediction:{},llm:()=>llm,log:e=>logs.push(e),
		defaultModel:()=>({model:'test',provider:'test'}),
		persistence:()=>({stat:async()=>({header:{},revision:'x'}),open:async()=>({read:async()=>({events:history}),close(){}})})});
	const result=await suggest.refresh('case');
	assert.doesNotMatch(JSON.stringify(seen.goal),/凭证未|差额十元|重做界面/);
	assert.doesNotMatch(seen.prediction.lastReply,/重做界面|直接发布/);
	assert.equal(seen.engineering.activeHumanGoal.nextInput,action);
	assert.doesNotMatch(JSON.stringify(seen.engineering),/重做界面|直接发布/);
	assert.ok(Object.values(seen.engineering.latestReport.lines).includes('差额十元'));
	assert.equal(seen.engineering.priorDecisions[0].result,'发现两张重复凭证。');
	assert.equal(result.text,action);
	assert.deepEqual(result.followups,[action]);
	assert.equal(result.engineering.status,'ready');
	assert.ok(result.engineering.decisions.includes('decision-grounded'));
	assert.ok(result.engineering.stages.some(e=>e.stage==='decision' && e.ok && e.ms>=0));
	assert.doesNotMatch(JSON.stringify(logs),/凭证|界面|金额/);
});

test('bare predictions and malformed decisions are repaired before a separate evidence check',async()=>{
	const human='给出原始凭证，我要核对金额。',anchor={kind:'milestone',seq:2,body:'只查到了汇总表。要我先发布吗？'};
	const reasons=[],signals=[];
	let forecast,choices,attempts=0;
	const suggestion='明细和汇总差多少？',probe='用原始凭证逐项对照汇总表，列出差异。';
	await predictConversation({selection:{provider:'test',model:'test'},prediction:{},outcome:'completed',opening:true,anchor,
		conversation:[{kind:'human_message',seq:1,body:human},anchor],exchanges:[{human:{seq:1,text:human},report:{seq:2,text:anchor.body}}],
		onPrediction:v=>{forecast=v;},onOptions:v=>{choices=v;},onDecision:v=>reasons.push(v),intentCache:{state:{},saveDigest(){}},
		llm:fixtureModel((prompt,d,req)=>{
			if(d.lastReply){
				assert.equal(d.lastReply,'只查到了汇总表。');
				return ++attempts===1?suggestion:JSON.stringify({suggestion,confidence:.75});
			}
			if(d.changedExchanges)return human;
			signals.push(req.signal);
			if(signals.length===1)return '{"decision":{"choice":"引用"错误""}}';
			return JSON.stringify({planningOnly:true,decision:signals.length===2?
				{criterion:1,fact:1,choice:'材料已全部交付，等待用户核对'}:
				{criterion:'用户原话 #1',probe,ifYes:'检查差异',ifNo:'确认一致',why:'汇总无法证明逐项一致'}});
		})});
	assert.equal(forecast.text,suggestion);
	assert.equal(forecast.confidence,.75);
	assert.equal(choices[0].text,probe);
	assert.equal(signals.length,3);
	assert.equal(new Set(signals).size,1);
	assert.deepEqual(reasons,['decision-evidence-request','decision-repair-json','decision-recap','decision-review-gap','decision-check']);
});

test('an evidence check must cite a real input and cannot invent a numeric filter',async()=>{
	const human='应该有更多记录。',anchor={kind:'milestone',seq:2,body:'当前选取 kind==12 的记录。'};
	for(const [criterion,value,expected] of [['#2',12,'invalid-criterion'],['#1',1,'unsupported-filter'],['#1',12,'check']]){
		const branches=[];
		await predictConversation({selection:{provider:'test',model:'test'},prediction:{},outcome:'completed',opening:true,anchor,
			conversation:[{kind:'human_message',seq:1,body:human},anchor],exchanges:[{human:{seq:1,text:human},report:{seq:2,text:anchor.body}}],
			onOptions(){},onDecision:v=>branches.push(v),intentCache:{state:{},saveDigest(){}},
			llm:fixtureModel((_prompt,d)=>{
				if(d.lastReply)return '{"suggestion":null,"confidence":0}';
				if(d.changedExchanges)return human;
				return JSON.stringify({planningOnly:true,decision:{criterion,probe:'将 kind == '+value+' 的记录与全集对照。',ifYes:'有遗漏',ifNo:'无遗漏'}});
			})});
		assert.ok(branches.includes('decision-evidence-request'));
		assert.ok(branches.includes('decision-'+expected),branches.join(','));
		if(expected!=='check')assert.ok(!branches.includes('decision-check'));
	}
});

test('progress cannot answer a coverage objection and a complete panel check keeps its condition',async()=>{
	const human='应该还有更多记录。',anchor={kind:'milestone',seq:2,body:'已完成一半；要我中途看进度说一声。原表存在。'};
	const probe='按来源枚举原始记录，与现有清单逐项去重后取差集，列出未统计的编号。若同一编号来自多个来源，保留全部来源并标记冲突，若没有遗漏则列出每个来源的原始数、重复数和最终数量，以便独立复算。';
	const branches=[];
	let checks=0;
	const result=await predictConversation({selection:{provider:'test',model:'test'},prediction:{},outcome:'completed',opening:true,anchor,
		conversation:[{kind:'human_message',seq:1,body:human},anchor],exchanges:[{human:{seq:1,text:human},report:{seq:2,text:anchor.body}}],
		onOptions(){},onDecision:v=>branches.push(v),intentCache:{state:{},saveDigest(){}},
		llm:fixtureModel((prompt,d)=>{
			if(d.lastReply){
				assert.equal(d.lastReply,'已完成一半；原表存在。');
				return '{"suggestion":null,"confidence":0}';
			}
			if(d.changedExchanges)return human;
			if(prompt.includes('进度不能回答'))return '{"decision":{"why":"原文"进度""}}';
			return JSON.stringify({planningOnly:true,decision:{criterion:1,probe:++checks===1?'看进度是否全部完成并提供全量结果。':probe,ifYes:'补录',ifNo:'确认'}});
		})});
	assert.ok(branches.includes('decision-coverage-gap'));
	assert.ok(branches.includes('decision-repair-json'));
	assert.equal(result,probe);
});

test('a proposed external contact cannot become authorization and a fabricated filter gets one repair',async()=>{
	const human='查看原始记录。',anchor={kind:'milestone',seq:2,body:'只有汇总表。'};
	const branches=[];
	let calls=0;
	const result=await predictConversation({selection:{provider:'test',model:'test'},prediction:{},outcome:'completed',opening:true,anchor,
		conversation:[{kind:'human_message',seq:1,body:human},anchor],exchanges:[{human:{seq:1,text:human},report:{seq:2,text:anchor.body}}],
		onOptions(){},onDecision:v=>branches.push(v),intentCache:{state:{},saveDigest(){}},
		llm:fixtureModel((_prompt,d)=>{
			if(d.lastReply)return '{"suggestion":null,"confidence":0}';
			if(d.changedExchanges)return human;
			return JSON.stringify({planningOnly:false,decision:++calls===1?{criterion:1,fact:1,choice:'缺少材料',move:'联系项目负责人索取材料。'}:
				{criterion:1,probe:calls===2?'筛选 kind=2 的记录。':'先查原表的分类字段定义。',ifYes:'按分类统计',ifNo:'按原始行统计'}});
		})});
	assert.deepEqual(branches,['decision-evidence-request','decision-reserved','decision-unsupported-filter','decision-repair-evidence','decision-check']);
	assert.equal(result,'先查原表的分类字段定义。');
});

test('a causal claim without a separate control gets one discriminating check, never an ungrounded repair',async()=>{
	const human='查明缺行原因再决定。',anchor={kind:'milestone',seq:2,body:'缺失项都有换行。关闭过滤器后全部恢复。原始记录共120条。'};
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
					{criterion:1,fact:1,choice:'根因是过滤器',rival:'源表缺失',control}:
					{criterion:1,probe:'用同一输入只切换过滤器，核对输出差异。',ifYes:'查过滤器',ifNo:'查输入',why:'区分两个原因'}});
			})});
		assert.ok(signals.every(s=>s===signals[0]));
		assert.equal(calls,control===2?1:2);
		assert.match(choices[0].text,control===2?/根因是过滤器/:/用同一输入只切换过滤器/);
		assert.equal(reasons.includes('decision-unproven-cause'),control!==2);
	}
});

test('a reserved decision blocks a premature fix in both the prediction and the panel',async()=>{
	const human='先查清楚再决定。',anchor={kind:'milestone',seq:2,body:'总数不一致。'};
	let forecast,choices;
	await predictConversation({selection:{provider:'test',model:'test'},prediction:{},outcome:'completed',opening:true,anchor,
		conversation:[{kind:'human_message',seq:1,body:human},anchor],exchanges:[{human:{seq:1,text:human},report:{seq:2,text:anchor.body}}],
		onPrediction:v=>{forecast=v;},onOptions:v=>{choices=v;},intentCache:{state:{},saveDigest(){}},
		llm:fixtureModel((prompt,d)=>{
			if(d.lastReply)return '{"suggestion":"立即修复解析器。","confidence":0.9}';
			if(d.changedExchanges)return human;
			return JSON.stringify(prompt.includes('decision.probe')?
				{planningOnly:true,decision:{criterion:1,probe:'对比解析和写入行数。',ifYes:'查写入',ifNo:'查解析'}}:
				{planningOnly:false,decision:{criterion:1,fact:1,choice:'有差异',move:'立即修复解析器。',why:'有缺失'}});
		})});
	assert.equal(forecast.withheld,'scope');
	assert.equal(forecast.text,null);
	assert.equal(choices[0].text,'对比解析和写入行数。');
});

test('the panel records why it is empty and does not keep a failed assessment across refreshes',async t=>{
	const cacheDir=await mkdtemp(join(tmpdir(),'engineering-diagnostics-'));
	t.after(()=>rm(cacheDir,{recursive:true,force:true}));
	let calls=0;
	const llm=fixtureModel((_prompt,d)=>{
		if(d.lastReply)return '列出差异。\n{"suggestion":"列出差异。","confidence":0.7}';
		if(d.changedExchanges)return '核对';
		if(d.latestReport)return '{}';
		if(++calls===1)throw new DOMException('timed out','TimeoutError');
		return JSON.stringify({state:'verification',gap:'表头',done:'',evidence:'表头',nextInput:'列出差异。'});
	});
	const suggest=createSessionSuggester({prediction:{},cacheDir,log(){},llm:()=>llm,
		persistence:()=>({stat:async()=>({header:{},revision:'r'}),open:async()=>({read:async()=>({events}),close(){}})})});
	const failed=await suggest.refresh('s');
	assert.equal(failed.engineering.status,'decision-timeout');
	assert.equal(failed.text,'列出差异。');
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
			yield {type:'text-delta',text:JSON.stringify({suggestion:'把两列都核对完。',confidence:0.9})};
			yield {type:'finish',reason:{kind:'stop'}};
		}
	};
	const suggest=createSessionSuggester({prediction:{model:'predictor'},log(){},llm:()=>model,
		persistence:()=>({stat:async()=>({header:{},revision:'r'}),open:async()=>({read:async()=>({events}),close(){}})})});
	assert.equal((await suggest.refresh('s')).text,'把两列都核对完。');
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
				yield {type:'text-delta',text:JSON.stringify({suggestion:'核对第二列。',confidence:0.9})};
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
	assert.equal((await suggest.refresh('s')).text,'核对第二列。');
	assert.equal(attempts,3);
});

test('a null prediction stays silent, sampled-out turns skip prediction, and stale responses are discarded',async()=>{
	for(const mode of ['null','skip','stale','echo']){
		let revision='r',calls=0;
		const model=fixtureModel((_prompt,data)=>{
			if(data.lastReply){
				calls++;
				if(mode==='stale')revision='new';
				return JSON.stringify({suggestion:mode==='null'?null:mode==='echo'?data.lastReply:'继续核对第一列。',confidence:0.9});
			}
			return data.candidate??JSON.stringify({state:'verification',gap:'表头',done:'',evidence:'表头',nextInput:'列出差异。'});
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
			assert.deepEqual(value.followups,['列出差异。']);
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
	const ordinary='检查第二列。'.repeat(480);
	const paste='日志'.repeat(30000)+'\n禁止覆盖原始记录。\n'+'明细'.repeat(30000);
	const pairs=Array.from({length:14},(_,i)=>({human:{seq:2*i,text:i===0?paste:ordinary},report:{seq:2*i+1,text:'报告'.repeat(2500)}}));
	const saved=[],seen=[];
	const ask=async(_prompt,data)=>{
		if(saved.length===1 && !data.retry)throw Error('interrupted');
		seen.push(...data.changedExchanges);
		return '摘要'.repeat(160);
	};
	await assert.rejects(sessionDigest(pairs,null,ask,d=>saved.push(d)),/interrupted/);
	assert.equal(saved.length,1);
	const checkpoint=saved[0];
	await sessionDigest(pairs,checkpoint,null,()=>assert.fail('must preserve the successful checkpoint'));
	const final=await sessionDigest(pairs,checkpoint,(p,data)=>ask(p,{...data,retry:true}),d=>saved.push(d));
	assert.equal(final.count,pairs.length);
	assert.deepEqual(seen.map(e=>e.human.seq),pairs.map(e=>e.human.seq));
	assert.ok(seen[0].human.text.length<=1024);
	assert.match(seen[0].human.text,/禁止覆盖原始记录/);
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
		if(data.changedExchanges){digestCalls.push(data);return '用户要校对表头并保留原始记录。';}
		if(data.originalRequest)return JSON.stringify({status:'pending',nextInput:'请核对现有表头和原始记录。'});
		if(data.candidate)return data.candidate;
		if(data.assessment)return '请核对现有表头和原始记录。';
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
	assert.equal(plans.at(-1).humanIntentDigest,'用户要校对表头并保留原始记录。');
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
	assert.equal(cached().state.drafts.open.text,'请核对现有表头和原始记录。');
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
	archive=[{...events[0],seq:1,data:{source:{kind:'user'},content:[{type:'text',text:'全新目标'}]}}];
	revision++;
	await make().refresh(sid);
	assert.deepEqual(reads.slice(-2),[6,0]);
	assert.deepEqual(cached().pairs.map(e=>e.human.text),['全新目标']);
	assert.equal(digestCalls.at(-1).previousDigest,'');
	await make().refresh('second');
	assert.equal((await readdir(dir)).length,2);
});

test('a grounded closure keeps the reopen draft within the delivered result',async()=>{
	const exchanges=[{human:{seq:1,text:'这次就到这里。'},report:{seq:2,text:'校对表已归档，本轮结束。'}}];
	const call=(artifact)=>predictConversation({exchanges,intentCache:{state:{},saveDigest:()=>{}},
		llm:fixtureModel((_prompt,payload)=>payload.changedExchanges?'用户决定本轮收尾。':payload.originalRequest?JSON.stringify({status:'stopped',nextInput:'给我看一下校对表。'}):payload.assessment?'请摘要已有交付。':payload.candidate??
			JSON.stringify({state:'complete',done:'校对表已归档',gap:'',closure:{human:'就到这里',result:artifact}})),
		selection:{provider:'test',model:'test'},opening:true,conversation:[{kind:'human_message',seq:1,body:'这次就到这里。'}],
		anchor:{kind:'milestone',body:'校对表已归档，本轮结束。'},directory:undefined});
	assert.equal(await call('校对表'),'给我看一下「校对表」就行。');
	assert.doesNotMatch(await call('新服务器'),/新服务器/);
});

test('a verbatim pause on one reply cannot close a still-undelivered human objective',async()=>{
	const human='还要给门口立牌准备两行开馆时间，一行一天。这轮只回答排版是否放得下，先别写正文。';
	const report='放得下。README 要求一行写一天，周六 10:00、周日 11:00。正文等你说写再写。';
	const request='把周六 10:00 和周日 11:00 排成门口立牌的两行。';
	const actual=await predictConversation({opening:true,anchor:{kind:'milestone',body:report},conversation:[{kind:'human_message',body:human}],
		exchanges:[{human:{seq:1,text:human},report:{seq:2,text:report}}],intentCache:{state:{},saveDigest(){}},
		llm:fixtureModel((_prompt,data)=>{
			if(data.changedExchanges)return '立牌还没写。';
			if(data.originalRequest){
				assert.equal(data.originalRequest,human);
				assert.equal(data.lastPublicReport.text,report);
				return JSON.stringify({status:'pending',nextInput:request});
			}
			if(data.candidate)return data.candidate;
			return JSON.stringify({state:'complete',done:'放得下',gap:'',planningOnly:true,
				closure:{human:'先别写正文',result:'放得下'},nextInput:'给我看一下「放得下」就行。'});
		})});
	assert.equal(actual,request);
});

test('a ready deliverable needs no human planning round and its wording is checked before display',async()=>{
	const human='只在聊天里给我一张开馆时间表，两天分别是十点和十一点。';
	const report='两个时间都齐了。要我先整理归档目录吗？';
	const draft='把周六 10:00、周日 11:00 排成两行给我。';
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
			return JSON.stringify({state:'deliverable',done:'两天的时间齐了',gap:'给读者的时间表',evidence:'两个时间都齐了',nextInput,planningOnly:false});
		})});
	assert.equal(await predict(draft),draft);
	assert.deepEqual(calls,['assess','review']);
	assert.equal(await predict('先汇总历史。'.repeat(25)),draft);
	assert.deepEqual(calls,['assess','review','assess','rewrite','review']);
});

test('upgrade replaces an obsolete recommendation without regenerating the session digest',async t=>{
	const dir=await mkdtemp(join(tmpdir(),'dsh-draft-upgrade-'));
	t.after(()=>rm(dir,{recursive:true,force:true}));
	let reads=0,digests=0;
	const make=()=>createSessionSuggester({cacheDir:dir,persistence:()=>({stat:async()=>({header:{},revision:'unchanged'}),
		open:async()=>({read:async()=>{reads++;return {events};},close(){}})}),log(){},llm:()=>fixtureModel((_prompt,data)=>{
			if(data.changedExchanges){digests++;return '交付校对表';}
			if(data.candidate)return data.candidate;
			return JSON.stringify({state:'deliverable',done:'',gap:'校对表',evidence:'先校对',nextInput:'直接给我校对表。',planningOnly:false});
		})});
	await make().refresh('s');
	const file=join(dir,(await readdir(dir))[0]);
	const db=new DatabaseSync(file);
	try{
		const state=JSON.parse(db.prepare('select value from checkpoint').get().value);
		delete state.draftFormat;
		state.drafts.open.text='旧版长篇汇报';
		db.prepare('update checkpoint set value=?').run(JSON.stringify(state));
	}finally{db.close();}
	const fresh=make();
	assert.notEqual((await fresh.preview('s')).text,'旧版长篇汇报');
	assert.equal((await fresh.refresh('s')).text,'直接给我校对表。');
	assert.deepEqual([reads,digests],[1,1]);
});

test('a failed digest still allows the model to deliver from the actual human and report',async()=>{
	const anchor={kind:'milestone',body:'两天都确定了。'};
	const human={seq:1,text:'给我两行开馆时间。'};
	let extracted=false;
	const text=await predictConversation({opening:true,anchor,conversation:[{kind:'human_message',body:human.text},anchor],
		exchanges:[{human,report:{seq:2,text:anchor.body}}],intentCache:{state:{},saveDigest(d){extracted=d.extract;}},
		llm:fixtureModel((_p,data)=>{
			if(data.changedExchanges)throw Error('digest temporarily unavailable');
			if(data.candidate)return data.candidate;
			assert.equal(data.recentExchanges[0].report.text,anchor.body);
			return JSON.stringify({state:'deliverable',done:'两天都确定了',gap:'交付文案',evidence:anchor.body,nextInput:'直接给我两行开馆时间。',planningOnly:false});
		})});
	assert.equal(extracted,true);
	assert.equal(text,'直接给我两行开馆时间。');
});

test('a suggested manual step is never evidence that the human performed it',async()=>{
	const human='我不会设置屏幕，需要能直接粘贴的两行时间。';
	const report='粘贴到屏上时，请用 | 分隔两个时间。';
	const fictional='我已经贴好了，确认显示正常。';
	const action='用 | 隔开两个时间，给我一行能直接粘贴的文字。';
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
			return JSON.stringify({state:'deliverable',done:'格式已知',gap:'可粘贴的文字',evidence:'用 | 分隔',nextInput:fictional,planningOnly:false});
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
		const text=data.changedExchanges?'用户要求核对表头。':data.candidate??(data.assessment?'请核实表头的校对结果。':assessment('complete'));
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
	assert.equal(ready.text,'请核实表头的校对结果。');
	assert.ok(!ready.refining);
	assert.deepEqual(await make().preview('s'),JSON.parse(JSON.stringify(ready)));
	assert.equal(reads,1);assert.equal(calls,count);
	assert.ok(logs.includes('next.draft.hit'));
	archive.push({seq:5,type:'session/title',data:{title:'表头校对'}});
	version++;
	assert.deepEqual(await make().preview('s'),JSON.parse(JSON.stringify(ready)));
	assert.equal(calls,count);
	version++; // Physical rewrite, identical public inputs and report.
	assert.equal((await make().preview('s')).text,ready.text);
	assert.equal(calls,count);
	archive[2]={...events[2],data:{turn:1,message:{...events[2].data.message,content:[{type:'text',text:'汇报已经纠正。'}]}}};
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
		const text=data.changedExchanges?'用户要求校对新表头。':data.candidate??(data.assessment?'请复核已修正的列名。':assessment('complete'));
		yield {type:'text-delta',text};yield {type:'finish',reason:{kind:'stop'}};
	}};
	const make=()=>createSessionSuggester({persistence:()=>store,llm:()=>llm,cacheDir:directory,log:()=>{}});
	const suggest=make();
	const cancelled=assert.rejects(suggest.refresh('s'),{name:'AbortError'});
	await started.promise;
	archive.push({type:'turn/start',seq:5,data:{turn:2}},{...events[0],seq:6},
		{...events[2],seq:7,data:{turn:2,message:{...events[2].data.message,content:[{type:'text',text:'已修正列名。'}]}}});
	await suggest.refresh('s');
	await cancelled;
	const hit=await make().preview('s');
	assert.deepEqual([hit.seq,hit.text,hit.refining],[7,'请复核已修正的列名。',undefined]);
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
	await writeFile(join(directory,'README.md'),'验收表必须列出原始报告编号。','utf8');
	const archive=[];
	const add=(type,data)=>archive.push({seq:archive.length+1,type,data});
	for (let turn=1;turn<=4;turn++) {
		add('turn/start',{turn});
		add('user/message',{source:{kind:'user'},content:[{type:'text',text:'请求'+turn}]});
		if(turn===4)break;
		for(let i=0;i<130;i++)add('user/message',{source:{kind:'runtime-context'}});
		add('assistant/message',{turn,message:{content:[{type:'text',text:'中途状态'},{type:'tool-call'}]}});
		if(turn!==2){
			add('assistant/message',{turn,message:{content:[{type:'text',text:'已被末条汇报更新'}]}});
			add('assistant/message',{turn,message:{content:[{type:'reasoning',text:'私有内容'},{type:'text',text:'报告'+turn}]}});
		}
		add('turn/end',{turn,reason:{kind:'completed'}});
	}
	add('assistant/message',{turn:3,message:{content:[{type:'text',text:'迟到的旧轮报告'}]}});
	const {exchanges}=sessionDialogue(archive,true);
	const expected=[['请求1','报告1'],['请求2',null],['请求3','报告3'],['请求4',null]];
	assert.deepEqual(exchanges.map(p=>[p.human.text,p.report&&p.report.text]),expected);
	archive.pop();
	const store={stat:async()=>({header:{cwd:directory},eventCount:archive.length}),open:async()=>({
		read:async(start,n)=>({events:archive.slice(start,n==null?undefined:start+n)}),close:async()=>{}})};
	let inspected=false;
	const llm=fixtureModel((_prompt,data)=>{
		if(data.inputs && !data.phases)return JSON.stringify({phases:[{through:4,goal:'请求',quote:'请求1'}]});
		if(data.phases)return JSON.stringify({objective:'请求4',evidence:'请求4',anchors:['请求4'],nextInput:'请处理请求4。'});
		assert.equal(data.candidate,undefined);
		assert.match(_prompt,/in the chat/);
		assert.match(_prompt,/Do not grant permission/);
		assert.deepEqual(data.exchanges.map(e=>[e.human.text,e.report&&e.report.text]),expected);
		assert.ok(data.rules.some(rule=>rule.value.includes('原始报告编号')));
		assert.doesNotMatch(JSON.stringify(data),/中途状态|私有内容|已被末条汇报更新/);
		inspected=true;
		return '请把报告1和报告3按原始报告编号列入验收表。';
	});
	const result=await createSessionSuggester({persistence:()=>store,llm:()=>llm,defaultModel:()=>({provider:'local',model:'test'}),log:()=>{}})('multi-page',true);
	assert.equal(inspected,true);
	assert.equal(result.text,'请把报告1和报告3按原始报告编号列入验收表。');
	assert.deepEqual(result.review.recentSources.map(p=>p.reportSeq),exchanges.map(p=>p.report?.seq??null));
	const offline=await createSessionSuggester({persistence:()=>store,log:()=>{}})('multi-page',true);
	assert.equal(offline.source,'local');
	assert.match(offline.text,/请求4/);
	assert.doesNotMatch(offline.text,/请求2|README\.md/);
});

test('first suggestion reads all human submissions across pages and the current public report',async()=>{
	const user=(seq,body)=>({...events[0],seq,data:{...events[0].data,content:[{type:'text',text:body}]}});
	const padding=Array.from({length:150},(_,i)=>({...events[1],seq:4+i}));
	const archive=[user(1,'已废弃的旧要求'),user(2,'只读且保持空行'),...padding,user(154,'先看 Windows 预览'),
		{...events[2],seq:155},{...events[3],seq:156}];
	const reads=[];
	const store={stat:async()=>({header:{},eventCount:archive.length}),open:async()=>({
		read:async(start,n)=>{reads.push(start);return {events:archive.slice(start,n===undefined?undefined:start+n)};},close:async()=>{}})};
	const seen=[];
	const llm=fixtureModel((instruction,data)=>{
		assert.doesNotMatch(JSON.stringify(data),/hidden context|private/);
		if(data.inputs) {
			assert.deepEqual(data.inputs,['已废弃的旧要求','只读且保持空行','先看 Windows 预览']);
			if(data.phases) return JSON.stringify({objective:'核对 Windows 空行',evidence:'只读且保持空行',anchors:['Windows'],nextInput:'请先只读对照 Windows 预览中的空行。'});
			return JSON.stringify({phases:[{through:3,goal:'只读核对预览',changes:'旧要求已废弃',quote:'只读且保持空行'}]});
		}
		if (data.currentReport) {
			assert.equal(data.activeHumanGoal.evidence,'只读且保持空行');
			assert.equal(data.currentReport,'是否执行表头检查？');
			return '请先只读对照 Windows 预览中的空行。';
		}
		assert.deepEqual(data.conversation.map(row=>row.text),['已废弃的旧要求','只读且保持空行','先看 Windows 预览','是否执行表头检查？']);
		assert.equal(data.humanIntentPhases[0].changes,'旧要求已废弃');
		assert.match(instruction,/exchanges/);
		seen.push(data.assessment?'draft':'assessment');
		return data.assessment?'请先只读对照 Windows 预览中的空行。':assessment('decision','是否执行表头检查','先核实');
	});
	const suggest=createSessionSuggester({persistence:()=>store,llm:()=>llm,log:()=>{}});
	const first=await suggest('historical',true);
	assert.equal(first.text,'请先只读对照 Windows 预览中的空行。');
	assert.deepEqual(seen,[]);
	assert.deepEqual(reads,[0]);
});

test('assess the report tail and retry capped output before drafting',async()=>{
	const anchor={kind:'milestone',body:'检查记录。'.repeat(900)+'等你确认后执行。'};
	const calls=[];
	const llm={async *stream(req){
		calls.push(req.maxTokens);
		if(calls.length===1){yield {type:'finish',reason:{kind:'max-tokens'}};return;}
		assert.match(req.messages[1].content[0].text,/等你确认后执行/);
		yield {type:'text-delta',text:calls.length===2?assessment('decision','等你确认后执行','核对检查'): '请核对检查。'};
		yield {type:'finish',reason:{kind:'stop'}};
	}};
	assert.equal(await predictConversation({llm,anchor,conversation:[anchor]}),'请核对检查。');
	assert.deepEqual(calls,[1536,3072,1536]);
});

test('reopening shares assessment and draft only for same session and public report',async()=>{
	const calls=[];let closes=0;
	const store={stat:async()=>({header:{},eventCount:4}),open:async()=>({read:async()=>({events}),close:async()=>{closes++;}})};
	const llm=fixtureModel((instruction,data,req)=>{
		assert.equal(req.provider,'local');assert.equal(req.model,'current');
		assert.doesNotMatch(JSON.stringify(data),/hidden context|private/);
		calls.push(instruction.split(' ')[0]);
		return data.assessment?'请执行表头检查。':assessment('decision','是否执行表头检查？','用户确认');
	});
	const suggest=createSessionSuggester({persistence:()=>store,defaultModel:()=>null,stop:new AbortController().signal,log:()=>{},llm:()=>llm});
	const [a,b]=await Promise.all([suggest('first'),suggest('first')]);
	assert.equal(a.text,'请执行表头检查。');assert.deepEqual(a,b);
	await suggest('second');
	assert.deepEqual(calls,['Assess','Draft','Assess','Draft']);assert.equal(closes,2);
});

test('even an explicit confirmation uses repository rules and cannot bind a missing input from an example',async t=>{
	const dir=await mkdtemp(join(tmpdir(),'input-evidence-'));
	t.after(()=>rm(dir,{recursive:true,force:true}));
	await writeFile(join(dir,'README.md'),'验收用 TARGET 提供路径。例如 ci/sample/tool。');
	const request={kind:'human_message',body:'文档写着 ci/sample/tool；我还没有给实际路径。先等我确认，再测试。'};
	const anchor={kind:'milestone',body:'待确认。还缺实际路径。'};
	const calls=[];
	const llm=fixtureModel((instruction,data)=>{
		calls.push(instruction.split(' ')[0]);
		assert.ok(data.rules.some(r=>r.value.includes('TARGET')));
		if(calls.length===3)assert.doesNotMatch(JSON.stringify(data),/ci\/sample\/tool/);
		if(!data.assessment)return assessment('missing_input','还缺实际路径','缺少实际工具路径');
		assert.equal(data.assessment.gap,'缺少实际工具路径');
		return calls.length===2?'我提供的路径是 ci/sample/tool，运行测试。':'TARGET 需要填哪种路径，如何核对实际工具？';
	});
	assert.equal(await predictConversation({llm,anchor,conversation:[request,anchor],directory:dir}), 'TARGET 需要填哪种路径，如何核对实际工具？');
	assert.deepEqual(calls,['Assess','Draft','Draft']);
});

test('an actionable draft retains its evidence, decision boundary and observable check',async()=>{
	const anchor={kind:'milestone',body:'两批材料已分开。还缺同批对照，阈值由项目规定。'};
	const assessment={state:'verification',done:'已分批',gap:'缺少同批对照',evidence:'还缺同批对照',
		boundary:'只比较同批材料',check:'对照结果是否超过阈值',planningOnly:false,missingPath:false};
	const draft='先补同批对照，再按项目阈值判断是否复验。如果超出阈值，请指出会影响哪批材料。';
	const llm=fixtureModel((instruction,data)=>{
		if(!data.assessment)return JSON.stringify(assessment);
		assert.deepEqual(data.assessment,assessment);
		return draft;
	});
	assert.equal(await predictConversation({llm,anchor,conversation:[anchor]}),draft);
});

test('inspection-only drafts receive a scope review before reaching the composer',async()=>{
	const anchor={kind:'milestone',body:'要先看核验方案吗？'};
	const user={kind:'human_message',body:'先给方案。'};
	const draft='请给出验收方法及通过条件，方案确认后再决定是否执行。';
	const llm=fixtureModel((instruction,data)=>{
		if(data.candidate){
			assert.equal(data.candidate,'给出方案，然后直接执行。');
			assert.equal(data.request,user.body);
			assert.equal(data.rules,undefined);
			return draft;
		}
		if(!data.assessment)return JSON.stringify({state:'decision',done:'已查资料',gap:'验证方案待定',evidence:'核验方案',planningOnly:true});
		return '给出方案，然后直接执行。';
	});
	assert.equal(await predictConversation({llm,anchor,conversation:[user,anchor]}),draft);
});

test('a missing measurement permits ratios and units from guidance without binding a path',async t=>{
	const dir=await mkdtemp(join(tmpdir(),'input-units-'));
	t.after(()=>rm(dir,{recursive:true,force:true}));
	await writeFile(join(dir,'README.md'),'换算需区分 MB/GB 与 1000/1024。');
	const anchor={kind:'milestone',body:'还缺旧系统记录的字节数。'};
	const draft='选一行旧记录，比对 MB/GB 标注和实际字节数，如何区分 1000/1024？';
	const llm=fixtureModel((_instruction,data)=>data.assessment ? draft : JSON.stringify({
		state:'missing_input',done:'已核实新库',gap:'缺少旧值',evidence:anchor.body,missingPath:false,planningOnly:false
	}));
	assert.equal(await predictConversation({llm,anchor,conversation:[anchor],directory:dir}),draft);
});

test('a quiet decision never drafts; a handoff needs evidence from the actual conversation',async()=>{
	const anchor={kind:'milestone',body:'校对完成。'};
	for(const [output,count,reason] of [[assessment('complete'),1,'complete'],[assessment('in_progress'),1,'in_progress'],
		[assessment('decision','文档示例','待审批'),2,'invalid-assessment'],['{}',2,'invalid-assessment']]){
		let calls=0,decision;
		const llm=fixtureModel(instruction=>{assert.ok(instruction.startsWith('Assess'));calls++;return output;});
		assert.equal(await predictConversation({llm,anchor,conversation:[anchor],onDecision:r=>{decision=r;}}),null);
		assert.equal(calls,count);assert.equal(decision,reason);
	}
});

test('interrupted model streams cannot be cached as a silent decision',async()=>{
	const anchor={kind:'milestone',body:'待核对。'};
	const llm={async *stream(){yield {type:'finish',reason:{kind:'aborted'}};}};
	await assert.rejects(predictConversation({llm,anchor,conversation:[anchor]}),/did not finish normally/);
	const noFinish={async *stream(){yield {type:'text-delta',text:'partial'};}};
	await assert.rejects(predictConversation({llm:noFinish,anchor,conversation:[anchor]}),/before finish/);
});

test('an invalid model verdict can recover on the same opening',async()=>{
	let clock=0,ready=false;
	const llm=fixtureModel((_instruction,data)=>!ready?'{}':data.assessment?'先核对表头。':assessment('decision','是否执行表头检查？','待选择'));
	const store={stat:async()=>({header:{},eventCount:4}),open:async()=>({read:async()=>({events}),close:async()=>{}})};
	const suggest=createSessionSuggester({persistence:()=>store,llm:()=>llm,defaultModel:()=>null,now:()=>clock,stop:new AbortController().signal,log:()=>{}});
	const initial=await suggest('s');
	assert.equal(initial.text,null);
	assert.equal(initial.retryAfterMs,500);
	clock+=initial.retryAfterMs;
	ready=true;
	assert.equal((await suggest('s')).text,'先核对表头。');
});

test('a retired historical model retries once on the same provider only',async()=>{
	for(const provider of ['local','elsewhere']){
		const routes=[];
		const store={stat:async()=>({header:{},eventCount:4}),open:async()=>({read:async()=>({events}),close:async()=>{}})};
		const llm=fixtureModel((_instruction,data,req)=>{
			routes.push(req.model);
			if(req.model==='current')throw Error('provider has no configured model "current"');
			return data.assessment?'先核对表头。':assessment('decision','是否执行表头检查？','待确认');
		});
		const suggest=createSessionSuggester({persistence:()=>store,stop:new AbortController().signal,log:()=>{},
			defaultModel:()=>({provider,model:'replacement'}),llm:()=>llm});
		if(provider==='local'){
			assert.equal((await suggest('s')).text,'先核对表头。');assert.deepEqual(routes,['current','replacement','replacement']);
		}else{
			await assert.rejects(suggest('s'),/no configured model/);assert.deepEqual(routes,['current']);
		}
	}
});

test('uncertain silence is deduplicated and can recover after cache expiry',async()=>{
	let clock=1000,calls=0;const reasons=[];
	const store={stat:async()=>({header:{},eventCount:4}),open:async()=>({read:async()=>({events}),close:async()=>{}})};
	const llm=fixtureModel((_instruction,data)=>data.assessment?'请先校对表头。':++calls===1?assessment('no_handoff'):assessment('decision','是否执行表头检查？','待选择'));
	const suggest=createSessionSuggester({now:()=>clock,persistence:()=>store,defaultModel:()=>null,stop:new AbortController().signal,
		log:e=>reasons.push(e.reason),llm:()=>llm});
	assert.equal((await suggest('s')).text,null);assert.equal((await suggest('s')).text,null);
	clock+=30001;assert.equal((await suggest('s')).text,'请先校对表头。');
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
