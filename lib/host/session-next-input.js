import {loadDialogue} from './session-intent-cache.js';
import { correctionRule, predictConversation } from './next-input.js';
import { TASK_STATUS } from '../ledger/fold.js';

// Only expose task fields returned by this turn's own team calls. They describe
// the board at the time of the report, not the present state of a reopened task.
function recordTask(state,{type,data}) {
	if(type==='tool/call' && data.name==='team' && data.callId) {
		state.teamCalls.push(data.callId);
		return;
	}
	if(type!=='tool/result' || !state.teamCalls.includes(data.message?.toolCallId))return;
	for(const block of data.message.content??[]) {
		if(block.type!=='text')continue;
		let result;
		try {result=JSON.parse(block.text);} catch {continue;}
		if(result?.ok!==true)continue;
		for(const t of (Array.isArray(result.tasks)?result.tasks:[result.task])){
			if(typeof t?.id!=='string'||!t.id||typeof t.title!=='string'||typeof t.status!=='string')continue;
			const snapshot={id:t.id,number:t.number,title:t.title.slice(0,200),status:t.status.slice(0,64),
				resultDefinition:typeof t.resultDefinition==='string'?t.resultDefinition.slice(0,500):undefined,turn:data.turn};
			state.tasks=state.tasks.filter(row=>row.id!==t.id);
			state.tasks.push(snapshot);
		}
	}
}

function messageBlocks(content){
	const items=typeof content==='string'?[content]:Array.isArray(content)?content:[];
	return items.filter(Boolean).map(item=>typeof item==='string'?{type:'text',text:item}:item);
}

export function isPublicSessionReport(event){
	if(event?.type!=='assistant/message')return false;
	const blocks=messageBlocks(event.data?.message?.content);
	return !blocks.some(block=>block.type==='tool-call') && blocks.some(block=>block.type==='text' && block.text?.trim());
}

function humanText(event) {
	if (event.type!=='user/message' || event.data.source?.kind!=='user') return undefined;
	return messageBlocks(event.data.content).map(block=>{
		if (block.type==='text') return block.text;
		return ['image','file','audio','video','attachment'].includes(block.type)?'['+block.type+']':'';
	}).filter(Boolean).join('\n').trim();
}

function emptyDialogue(){
	return {exchanges:[],teamCalls:[],tasks:[],pending:false,outcome:'unknown',humanGoal:null};
}

function ingest(state,events){
	for(const event of events){
		const {type,data,seq}=event;
		if(type==='command/run' && data.name==='goal'){
			state.goalCommand=data.source?.kind==='user'?data.commandId:null;
			continue;
		}
		if(type==='command/done' && data.commandId===state.goalCommand)delete state.goalCommand;
		// Only the committed objective of a user command is an instruction.
		// The host injects another source:goal message on every automatic round.
		let objective;
		if(type==='goal/change'){
			const goal=data.goal;
			if(state.goalCommand && data.operation==='create' && goal?.objective?.trim()){
				objective=goal.objective.trim();
				state.humanGoal={id:goal.id,objective,phase:goal.phase,seq};
				delete state.goalCommand;
			}else if(!goal || !state.humanGoal || goal.id!==state.humanGoal.id || goal.objective?.trim()!==state.humanGoal.objective){
				state.humanGoal=null;
			}else state.humanGoal={...state.humanGoal,phase:goal.phase};
		}
		if(type==='session/title'){state.title=data.title;continue;}
		if(type==='turn/start'||type==='turn/end'){
			state.activeTurn=type==='turn/start'?data.turn:undefined;
			state.lastTurn=data.turn;
			state.outcome=type==='turn/start'?'in_progress':data.reason?.kind??'unknown';
			const pair=state.exchanges.at(-1);
			state.pending=type==='turn/start' && state.pending && !pair.report && (pair.turn==null||pair.turn===data.turn);
			if(state.pending)pair.turn=data.turn;
			if(type==='turn/start'){state.tasks=[];state.teamCalls=[];}
			continue;
		}
		if(type==='tool/result'||type==='tool/call'){recordTask(state,event);continue;}
		const input=objective??humanText(event);
		const human=input!==undefined;
		if(!human && type!=='assistant/message')continue;
		if(!human && state.activeTurn!=null && data.turn!=null && data.turn!==state.activeTurn)continue;
		if(state.lastTurn!=null && state.activeTurn==null)state.outcome='unconfirmed';
		const blocks=messageBlocks(data.message?.content);
		const tool=blocks.some(b=>b.type==='tool-call');
		const body=input??blocks.filter(b=>b.type==='text').map(b=>b.text).join('\n').trim();
		if(human){
			state.pending=Boolean(body);
			if(body)state.exchanges.push({human:{seq,text:body},report:null,turn:data.turn??state.activeTurn});
		}else{
			const source=data.message?.source;
			state.selection=source && {provider:source.provider,model:source.model};
			const pair=state.exchanges.at(-1);
			if(state.pending && !tool && body && (pair.turn==null||pair.turn===data.turn)){
				pair.turn=data.turn;pair.report={seq,text:body};
			}
		}
		const row={kind:human?'human_message':'milestone',seq,turn:data.turn,body};
		state.tail=tool?{...row,body:''}:row;
		if(body && !tool)state.anchor=row;
	}
}

function dialogueView(state,opening){
	const {exchanges,selection,outcome,title}=state;
	const anchor=opening?state.anchor:state.tail;
	if(!anchor?.body || (!opening && (outcome!=='completed'||anchor.kind!=='milestone'||anchor.turn!==state.lastTurn)))return null;
	const conversation=exchanges.map(({human,turn})=>({kind:'human_message',seq:human.seq,turn,body:human.text}));
	if(anchor.kind==='milestone')conversation.push(anchor);
	const tasks=state.tasks.filter(t=>t.turn===anchor.turn&&(anchor.body.includes(t.id)||(t.title&&anchor.body.includes(t.title))))
		.slice(-8).map(({id,turn,...task})=>task);
	return {exchanges,anchor,conversation,selection,outcome,title,tasks,humanGoal:state.humanGoal};
}

export function sessionDialogue(events,opening=false){
	const state=emptyDialogue();
	ingest(state,events);
	return dialogueView(state,opening);
}

// Offline and first-paint previews have no semantic verdict yet. Keep them
// scoped to the human's own request; never turn a report into permission.
function openingDraft({anchor,exchanges,tasks,title,humanGoal}) {
	const request=exchanges.at(-1)?.human.text;
	const zh=/\p{Script=Han}/u.test(request||title||anchor.body);
	const short=value=>{
		const line=String(value).trim().split(/[\r\n。！？!?]/u,1)[0].trim();
		const chars=Array.from(line||String(value).trim());
		return chars.length>48?chars.slice(0,47).join('')+'…':chars.join('');
	};
	const review=tasks.findLast(t=>t.status===TASK_STATUS.PENDING_ACCEPTANCE);
	if(review && exchanges.length<2){
		const item=(Number.isInteger(review.number)?'#'+review.number+' ':'')+short(review.title);
		return zh?'给我看「'+item+'」待验收的结果。':'Show me the result ready for review for '+item+'.';
	}
	if(humanGoal?.phase==='active' && anchor.kind==='milestone')return zh?
		'按我最新划定的范围，对照目标和原始证据，指出现在能下什么结论、还差哪项关键证据。':
		'Within my latest scope, show what the original evidence establishes and what is still missing for the goal.';
	if(request && anchor.kind==='human_message' && request.trim().length<=80)return request.trim();
	const repeated=request?.startsWith('按我对「') || request?.startsWith('Give me the result you can deliver now for “');
	const topic=short(!repeated && request && request.length<=180?request:title||(!repeated && request)|| (zh?'当前目标':'the current goal'));
	return zh?'按我对「'+topic+'」的要求，把现在能给的结果直接给我。':
		'Give me the result you can deliver now for “'+topic+'”, within my request.';
}

export function createSessionSuggester({persistence,llm,defaultModel,cacheDir,stop,log,now=Date.now}) {
	const recent = new Map();
	const reviewCaches=new Map();
	const jobs=new Map();
	async function request(sessionId,opening,first=false){
		stop?.throwIfAborted();
		const store = persistence();
		const meta = await store?.stat(sessionId);
		if (!meta) return {text:null,retryAfterMs:500};
		const key=(opening?'open:':'turn:')+sessionId;
		const cached=recent.get(key);
		if(meta.revision!=null && cached?.revision===meta.revision && now()<cached.expires)return cached.result;
		const revision=meta.revision??meta.eventCount;
		const running=jobs.get(key);
		if(running && running.revision===revision)return first?running.preview:running.final;
		for(const job of jobs.values())if(job.sessionId===sessionId && job.revision!==revision)job.controller.abort();
		const controller=new AbortController();
		const signal=stop?AbortSignal.any([controller.signal,stop]):controller.signal;
		const preview=Promise.withResolvers();
		// Both callers share the same read and generation. The composer can leave
		// after accepting the preview while generation continues for the next open.
		preview.promise.catch(()=>{});
		const other=jobs.get((opening?'turn:':'open:')+sessionId);
		const final=run({sessionId,opening,key,store,meta,signal,preview:preview.resolve,preceding:other?.final});
		const job={sessionId,revision,controller,preview:preview.promise,final};
		jobs.set(key,job);
		final.then(preview.resolve,preview.reject).finally(()=>{
			if(jobs.get(key)===job)jobs.delete(key);
		});
		return first?preview.promise:final;
	}
	const suggest=(id,opening=false)=>request(id,opening);
	suggest.preview=id=>request(id,true,true);
	suggest.refresh=id=>request(id,true);
	return suggest;
	async function run({sessionId,opening,key,store,meta,signal,preview,preceding}){
		const load=()=>loadDialogue({directory:cacheDir,id:sessionId,meta,store,initial:emptyDialogue,ingest,signal,log,draftMode:opening?'open':'turn'});
		if(preceding){
			// A quiet-turn assessment may already be running in another client.
			// Show the opening draft before joining the serialized model work.
			if(opening){
				const snapshot=await load();
				try{
					signal.throwIfAborted();
					if(snapshot.draft)return snapshot.draft;
					const history=dialogueView(snapshot.state.dialogue,true);
					if(history)preview(firstDraft(history));
				}finally{snapshot.close();}
			}
			await preceding.catch(()=>{});
		}
		signal.throwIfAborted();
		const loaded=await load();
		try {
			signal.throwIfAborted();
			if(loaded.draft)return loaded.draft;
			const history=dialogueView(loaded.state.dialogue,opening);
			if (!history) return loaded.state.dialogue.outcome==='in_progress' ? {text:null,retryAfterMs:500} : {text:null};
			const {anchor,conversation,selection,tasks,outcome} = history;
			const cached=recent.get(key);
			const goalKey=JSON.stringify(history.humanGoal);
			if (meta.revision==null && cached?.seq===anchor.seq && cached.goalKey===goalKey && cached.outcome===outcome && now()<cached.expires) return cached.result;
			if (opening) log({ev:'next.input.open',sessionId,seq:anchor.seq,outcome,humanCount:history.exchanges.length,
				reportCount:history.exchanges.filter(e=>e.report).length});
			const route = selection?.provider && selection.model ? selection : defaultModel?.();
			const hasRoute = route?.provider && route.model;
			const entry={seq:anchor.seq,outcome,goalKey,revision:meta.revision,expires:now()+30000};
			let reason;
			let review;
			if(opening && hasRoute){
				preview(firstDraft(history));
				log?.({ev:'next.draft.preview',sessionId,seq:anchor.seq});
			}
			const cacheKey=JSON.stringify([sessionId,route?.provider,route?.model]);
			if (!reviewCaches.has(cacheKey)) {
				reviewCaches.set(cacheKey,new Map());
				if(reviewCaches.size>32)reviewCaches.delete(reviewCaches.keys().next().value);
			}
			const input={llm:hasRoute ? llm?.() : null,selection:hasRoute ? {provider:route.provider,model:route.model} : null,anchor,conversation,
				exchanges:history.exchanges,humanGoal:history.humanGoal,intentCache:cacheDir?loaded:undefined,reviewCache:reviewCaches.get(cacheKey),onReview:value=>{review=value;},
				onDecision:(value,error)=>{
					reason=value;
					if(error)log?.({ev:value==='goal-extract'?'next.goal.fail':'next.digest.fail',sessionId,seq:anchor.seq,error:error.message});
					else if(value==='goal-grounded')log?.({ev:'next.goal.grounded',sessionId,seq:anchor.seq,goalSeq:history.humanGoal?.seq});
				},opening,tasks,outcome,
				directory:meta.header.cwd,goal:opening?history.title:undefined,signal,corrections:conversation.filter(e=>e.kind==='human_message')
					.map(e=>correctionRule(e.body)).filter(Boolean)};
			const predicted = predictConversation(input).catch(error=>{
				if (signal?.aborted || !/no configured model|unknown model|model not found/i.test(error.message)) throw error;
				const fallback=defaultModel?.();
				if (!fallback?.model || fallback.provider!==route?.provider || fallback.model===route.model) throw error;
				log({ev:'next.input.model-fallback',sessionId,seq:anchor.seq});
				return predictConversation({...input,selection:{provider:fallback.provider,model:fallback.model}});
			});
			const result = await predicted
				.then(async text=>{
					signal.throwIfAborted();
					const retryable=!text && ['invalid-assessment','ungrounded-draft','model-unavailable'].includes(reason);
					entry.expires=now()+(retryable?500:30000);
					log({ev:text?'next.input.ready':opening?'next.input.local':'next.input.silent',sessionId,seq:anchor.seq,reason,opening});
					if (opening && !text) return {text:openingDraft(history),seq:anchor.seq,source:'local',reason,review};
					return retryable ? {text,seq:anchor.seq,retryAfterMs:500} : {text,seq:anchor.seq,review};
				}).catch(async error=>{
					if(signal.aborted)throw error;
					log({ev:'next.input.fail',sessionId,seq:anchor.seq,error:error.message});
					if (opening && !stop?.aborted) return {text:openingDraft(history),seq:anchor.seq,source:'local',review};
					throw error;
				});
			if(cacheDir && result.text){
				loaded.saveDraft(result);
				log?.({ev:'next.draft.saved',sessionId,seq:anchor.seq});
			}
			entry.result=result;
			recent.set(key,entry);
			if (recent.size>128) recent.delete(recent.keys().next().value);
			return result;
		}finally{loaded.close();}
	}
	function firstDraft(history){
		return {text:openingDraft(history),seq:history.anchor.seq,source:'local',refining:true};
	}
}
