import {loadDialogue} from './session-intent-cache.js';
import {humanInput,reportExcerpt} from './intent-digest.js';
import { correctionRule, predictConversation, predictionVersion } from './next-input.js';
import {createHash} from 'node:crypto';
import { TASK_STATUS } from '../ledger/fold.js';
import { capabilityDraft, capabilityEvent, fitSuggestion, sessionCapabilities } from './session-capabilities.js';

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

export function publicReportText(event){
	if(event?.type!=='assistant/message')return;
	const blocks=messageBlocks(event.data?.message?.content);
	if(!blocks.some(block=>block.type==='tool-call'))return reportText(blocks);
}

export function isPublicSessionReport(event){
	return Boolean(publicReportText(event));
}

export function humanText(event) {
	if (event.type!=='user/message' || event.data?.source?.kind!=='user') return undefined;
	return messageBlocks(event.data.content).map(block=>{
		if (block.type==='text' && typeof block.text==='string') return block.text;
		return ['image','file','audio','video','attachment'].includes(block.type)?'['+block.type+']':'';
	}).filter(Boolean).join('\n').trim();
}

function reportText(blocks) {
	return blocks.filter(block=>block.type==='text' && typeof block.text==='string')
		.map(block=>block.text).join('\n').trim();
}

function emptyDialogue(){
	return {exchanges:[],teamCalls:[],tasks:[],pending:false,outcome:'unknown',humanGoal:null,environment:null};
}

const memberWindow=128;

function ingest(state,events){
	for(const event of events){
		const {type,data,seq}=event;
		const change=capabilityEvent(event);
		if(change){
			state.environment={...state.environment,...change};
			continue;
		}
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
		const body=input??reportText(blocks);
		if(human){
			state.pending=Boolean(body);
			if(body)state.exchanges.push({human:{seq,text:humanInput(body)},report:null,turn:data.turn??state.activeTurn});
		}else{
			const source=data.message?.source;
			state.selection=source && {provider:source.provider,model:source.model};
			const pair=state.exchanges.at(-1);
			if(state.pending && !tool && body && (pair.turn==null||pair.turn===data.turn)){
				pair.turn=data.turn;pair.report={seq,text:reportExcerpt(body)};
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
function openingDraft({anchor,exchanges,tasks,title,humanGoal,capabilities}) {
	const request=exchanges.at(-1)?.human.text;
	const zh=/\p{Script=Han}/u.test(request||title||anchor.body);
	const short=value=>{
		const line=String(value).trim().split(/[\r\n.!?]/u,1)[0].trim();
		const chars=Array.from(line||String(value).trim());
		return chars.length>48?chars.slice(0,47).join('')+'…':chars.join('');
	};
	const review=tasks.findLast(t=>t.status===TASK_STATUS.PENDING_ACCEPTANCE);
	if(review && exchanges.length<2){
		const item=(Number.isInteger(review.number)?'#'+review.number+' ':'')+short(review.title);
		return 'Show me the result ready for review for '+item+'.';
	}
	if(humanGoal?.phase==='active' && anchor.kind==='milestone')return zh?
		'Within my latest scope, show what the original evidence establishes and what is still missing for the goal.':
		'Within my latest scope, show what the original evidence establishes and what is still missing for the goal.';
	const repeated=request?.startsWith('Give me the result you can deliver now for “');
	const topic=short(!repeated && request && request.length<=180?request:title||(!repeated && request)|| 'the current goal');
	const needsProject=/(?:\b[\w.-]+\.(?:js|ts|jsx|tsx|py|go|rs|java|cs|cpp|json|ya?ml|md|sql|css|html)\b|\b(?:git|npm|pnpm|pytest|make|cargo|build|patch|repository|repo|tests?|code|source|script|file|compile|project directory)\b)/iu.test(request);
	const explanation=/^(?:what is\b|explain\b)/iu.test(request?.trim());
	const constrained=capabilityDraft(capabilities,topic,zh,needsProject && !explanation);
	if(constrained)return constrained;
	if(request && anchor.kind==='human_message' && request.trim().length<=80)return request.trim();
	return 'Give me the result you can deliver now for “'+topic+'”, within my request.';
}

export function createSessionSuggester({persistence,environment,llm,defaultModel,cacheDir,stop,getSignal=()=>stop,log,now=Date.now,prediction,advicePrompt,random=Math.random,localOnly=false}) {
	const policyKey=()=>createHash('sha256').update(JSON.stringify([predictionVersion,prediction,advicePrompt])).digest('hex');
	let policy=policyKey();
	const recent = new Map();
	const detached = new Map();
	const reviewCaches=new Map();
	const jobs=new Map();
	let reading=Promise.resolve();
	async function request(sessionId,opening,first=false,trigger=opening?'catch_up':'live',full=false){
		if(full)trigger='manual';
		const stop=getSignal();
		if(stop?.aborted)return {text:null};
		const store = persistence();
		const meta = await store?.stat(sessionId);
		if(stop?.aborted)return {text:null};
		if (!meta) return {text:null,retryAfterMs:500};
		const live=environment?.(sessionId);
		const snapshot=await sessionCapabilities(meta.header,live);
		const currentPolicy=createHash('sha256').update(policy+JSON.stringify(snapshot)).digest('hex');
		// The first paint reads only the tail of a member session. A manual refresh reads the full history on demand; the two must not hit each other's drafts.
		const saved=detached.get(sessionId);
		let window;
		if(!full && meta.member){
			if(saved?.revision!=null && saved.revision===meta.revision)window=saved;
			else if(Number.isSafeInteger(meta.eventCount) && meta.eventCount>0){
				window={from:Math.max(0,meta.eventCount-memberWindow),cursor:meta.eventCount};
			}
		}
		const scope=(window?'recent:':'all:')+sessionId;
		const passive=localOnly && !full;
		const key=(passive?'local:':opening?'open:':'turn:')+scope;
		const cached=recent.get(key);
		if(meta.revision!=null && cached?.revision===meta.revision && cached.policy===currentPolicy && now()<cached.expires)return cached.result;
		const revision=JSON.stringify([meta.revision??meta.eventCount,currentPolicy]);
		const running=jobs.get(key);
		if(running && running.revision===revision)return first?running.preview:running.final;
		for(const job of jobs.values())if(job.sessionId===sessionId && job.revision!==revision)job.controller.abort();
		const controller=new AbortController();
		const signal=stop?AbortSignal.any([controller.signal,stop]):controller.signal;
		const preview=Promise.withResolvers();
		// Both callers share the same read and generation. The composer can leave
		// after accepting the preview while generation continues for the next open.
		preview.promise.catch(()=>{});
		const other=jobs.get((opening?'turn:':'open:')+scope);
		const final=run({sessionId,opening,key,store,meta,window,signal,trigger,passive,preview:preview.resolve,preceding:other?.final,live,snapshot,policy:currentPolicy}).catch(error=>{
			if(stop?.aborted)return {text:null};
			throw error;
		});
		const job={sessionId,revision,controller,preview:preview.promise,final};
		jobs.set(key,job);
		final.then(preview.resolve,preview.reject).finally(()=>{
			if(jobs.get(key)===job)jobs.delete(key);
		});
		return first?preview.promise:final;
	}
	const suggest=(id,opening=false,full=false)=>request(id,opening,false,undefined,full);
	suggest.preview=(id,full=false,live=false)=>request(id,true,true,live?'live':'catch_up',full);
	suggest.refresh=id=>request(id,true,false,'live');
	// DSH 0.2.2 releases a session as soon as the member is idle. Only fold the tail from existing memory at release time,
	// without opening files or retaining Session/event references. Any on-disk revision change discards this projection.
	suggest.rememberMember=session=>{
		const id=session.id,cursor=session.seq;
		if(!Number.isSafeInteger(cursor) || cursor<=0 || typeof session.snapshotEvents!=='function' || getSignal()?.aborted)return;
		detached.delete(id);
		const from=Math.max(0,cursor-memberWindow);
		const dialogue=emptyDialogue();
		ingest(dialogue,session.snapshotEvents(from,cursor));
		dialogue.teamCalls=[];
		// Also drop the strings' underlying references. Oversized fragments fall back to the persistent layer on demand.
		if(dialogue.anchor?.body?.length>16000 || dialogue.tail?.body?.length>16000)return;
		const value=JSON.stringify(dialogue);
		if(Buffer.byteLength(value)>65536)return;
		const row={from,cursor,value};
		detached.set(id,row);
		if(detached.size>32)detached.delete(detached.keys().next().value);
		return persistence()?.stat(id).then(meta=>{
			if(detached.get(id)!==row)return;
			if(meta?.revision!=null && meta.member && (meta.eventCount==null || meta.eventCount===cursor))row.revision=meta.revision;
			else detached.delete(id);
		});
	};
	suggest.clearCache=()=>{ recent.clear(); reviewCaches.clear(); detached.clear(); };
	suggest.setPrompts=values=>{
		advicePrompt=values.advice;
		if(prediction)prediction={...prediction,prompt:values.prediction};
		policy=policyKey();
		for(const job of jobs.values()) job.controller.abort();
		jobs.clear();
		suggest.clearCache();
	};
	return suggest;
	async function run({sessionId,opening,key,store,meta,window,signal,trigger,passive,preview,preceding,live,snapshot,policy}){
		// DSH may decode all requests/headers on open. Serialize disk reads only; model calls can still run concurrently.
		const load=()=>{
			const next=reading.then(()=>{
				signal.throwIfAborted();
				return loadDialogue({directory:cacheDir,id:sessionId,meta,store,window,initial:emptyDialogue,ingest,signal,log,policy,draftMode:opening?'open':'turn'});
			});
			reading=next.then(()=>{},()=>{});
			return next;
		};
		if(preceding){
			// A quiet-turn assessment may already be running in another client.
			// Show the opening draft before joining the serialized model work.
			if(opening){
				const prior=await load();
				try{
					signal.throwIfAborted();
					if(prior.draft)return prior.draft;
					const history=dialogueView(prior.state.dialogue,true);
					if(history && !prediction)preview(firstDraft({...history,capabilities:snapshot.capabilities}));
				}finally{prior.close();}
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
			const recorded=loaded.state.dialogue.environment;
			const {directory,capabilities}=recorded?await sessionCapabilities(meta.header,live,recorded):snapshot;
			history.capabilities=capabilities;
			if(environment)log?.({ev:'next.capabilities',sessionId,preset:capabilities.preset,workspace:capabilities.workspace,
				sandbox:capabilities.sandbox,toolCount:capabilities.tools?.length??null});
			// Never persist a local preview as a finished model result. An explicit
			// refresh must still be able to refine the exact same conversation.
			if(passive) return opening ? {text:openingDraft(history),seq:anchor.seq,source:'local'} : {text:null};
			const cached=recent.get(key);
			const goalKey=JSON.stringify(history.humanGoal);
			if (meta.revision==null && cached?.seq===anchor.seq && cached.policy===policy && cached.goalKey===goalKey && cached.outcome===outcome && now()<cached.expires) return cached.result;
			if (opening) log({ev:'next.input.open',sessionId,seq:anchor.seq,outcome,humanCount:history.exchanges.length,
				reportCount:history.exchanges.filter(e=>e.report).length});
			const route = selection?.provider && selection.model ? selection : defaultModel?.();
			const hasRoute = route?.provider && route.model;
			const entry={seq:anchor.seq,outcome,goalKey,policy,revision:meta.revision,expires:now()+30000};
			let reason;
			let review;
			let forecast;
			let options;
			const started=now(),stages=[],decisions=[];
			const limitInfo=error=>error?.maxTokens?{maxTokens:error.maxTokens,textChars:error.textChars}:{};
			const rate=trigger==='live'?prediction?.liveRate:prediction?.catchUpRate;
			const enabled=prediction && (rate==null || rate>=1 || random()<rate);
			const isCurrent=async()=>{
				if(environment && JSON.stringify(environment(sessionId))!==JSON.stringify(live))return false;
				if(!prediction || (meta.revision??meta.eventCount)==null)return true;
				const latest=await store.stat(sessionId);
				signal.throwIfAborted();
				return !!latest && (latest.revision??latest.eventCount)===(meta.revision??meta.eventCount);
			};
			if(prediction && (outcome==='in_progress'||(anchor.turn!=null && loaded.state.dialogue.lastTurn!=null && anchor.turn!==loaded.state.dialogue.lastTurn))){
				return {text:null};
			}
			if(opening && hasRoute && !enabled){
				preview(firstDraft(history));
				log?.({ev:'next.draft.preview',sessionId,seq:anchor.seq});
			}
			const cacheKey=JSON.stringify([sessionId,Boolean(window),route?.provider,route?.model]);
			if (!reviewCaches.has(cacheKey)) {
				reviewCaches.set(cacheKey,new Map());
				if(reviewCaches.size>32)reviewCaches.delete(reviewCaches.keys().next().value);
			}
			const input={llm:hasRoute ? llm?.(sessionId,trigger) : null,selection:hasRoute ? {provider:route.provider,model:route.model} : null,anchor,conversation,
				exchanges:history.exchanges,humanGoal:history.humanGoal,intentCache:cacheDir?loaded:undefined,reviewCache:reviewCaches.get(cacheKey),onReview:value=>{review=value;},
				onStage:enabled?stage=>{
					stages.push(stage);
					log?.({ev:'next.stage',sessionId,seq:anchor.seq,...stage});
				}:undefined,
				advicePrompt,onOptions:choices=>{options=choices;},
				prediction:enabled?prediction:null,onPrediction:async value=>{
					if(!await isCurrent())return;
					forecast=value;
					if(opening && value.text)preview({...value,seq:anchor.seq,source:'prediction',refining:true});
					log?.({ev:'next.prediction',trigger,version:predictionVersion,seq:anchor.seq,sessionId,confidence:value.confidence,visible:!!value.text,withheld:value.withheld});
				},onDecision:(value,error)=>{
					reason=value;
					if(value.startsWith('decision-') || value==='goal-grounded')decisions.push(value);
					if(value==='prediction-failed'){
						forecast={text:null,failed:true};
						log?.({ev:'next.prediction.fail',sessionId,seq:anchor.seq,trigger,reason:error});
						if(opening)return isCurrent().then(current=>{if(current)preview(firstDraft(history));});
						return;
					}
					if(error)log?.({ev:value==='decision-fallback'?'next.decision.fail':value==='goal-extract'?'next.goal.fail':'next.digest.fail',sessionId,seq:anchor.seq,error:error.message,...limitInfo(error)});
					else if(value.startsWith('decision-'))log?.({ev:'next.decision',sessionId,seq:anchor.seq,reason:value});
					else if(value==='goal-grounded')log?.({ev:'next.goal.grounded',sessionId,seq:anchor.seq,goalSeq:history.humanGoal?.seq});
					else if(value==='action-repair')log?.({ev:'next.action.repair',sessionId,seq:anchor.seq});
				},opening,tasks,outcome,
				directory,capabilities,goal:opening?history.title:undefined,signal,corrections:conversation.filter(e=>e.kind==='human_message')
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
					return retryable ? {text,seq:anchor.seq,retryAfterMs:500} : {text:fitSuggestion(text,capabilities),seq:anchor.seq,review};
				}).catch(async error=>{
					if(signal.aborted)throw error;
					reason=error?.name==='TimeoutError'?'decision-timeout':'decision-error';
					log({ev:'next.input.fail',sessionId,seq:anchor.seq,error:error.message,...limitInfo(error)});
					if (opening && !stop?.aborted) return {text:openingDraft(history),seq:anchor.seq,source:'local',review};
					throw error;
				});
			if(!await isCurrent()){
				log?.({ev:'next.prediction.stale',sessionId,seq:anchor.seq,trigger});
				return {text:null,retryAfterMs:500};
			}
			if(forecast || options){
				const actions=options?.map(a=>({...a,text:fitSuggestion(a.text,capabilities)}))??(result.source!=='local' && result.text?[{text:result.text,why:''}]:[]);
				// An independently grounded rationale is useful even if the predicted
				// wording happens to be identical. Only drop a bare echo.
				const visible=forecast?actions.filter(a=>a.text!==forecast.text || a.why):actions.slice(1);
				if(visible.length){
					result.followups=visible.map(a=>a.text);
					result.reasons=visible.map(a=>a.why);
				}
				const status=visible.length?'ready':actions.length?'duplicate':reason??'no-action';
				result.engineering={status,ms:now()-started,stages,decisions,withheld:forecast?.withheld};
				log?.({ev:'next.engineering',sessionId,seq:anchor.seq,count:visible.length,trigger,status,ms:result.engineering.ms});
			}
			// Keep the editable fallback only on failure. A deliberate null prediction stays silent.
			const fallback=forecast?.failed && result.source==='local' && !result.followups?.length;
			if(forecast && !fallback){
				Object.assign(result,{text:forecast.text,source:forecast.failed?'unavailable':'prediction',confidence:forecast.confidence,
					seq:anchor.seq,followups:result.followups??[],trigger,version:predictionVersion});
				delete result.retryAfterMs;
			}
			// A model-free fallback is reusable in legacy mode. Only retry a
			// failed prediction or a timed-out decision, never a known token limit.
			const transient=forecast?.failed || reason==='decision-timeout' || ['decision-timeout','decision-error'].includes(result.engineering?.status);
			if(cacheDir && !window && !transient && (result.text || forecast)){
				loaded.saveDraft(result);
				log?.({ev:'next.draft.saved',sessionId,seq:anchor.seq});
			}
			entry.result=result;
			if(!transient)recent.set(key,entry);
			if (recent.size>128) recent.delete(recent.keys().next().value);
			return result;
		}finally{loaded.close();}
	}
	function firstDraft(history){
		return {text:openingDraft(history),seq:history.anchor.seq,source:'local',refining:true};
	}
}
