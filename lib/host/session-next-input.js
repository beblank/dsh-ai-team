import {loadDialogue} from './session-intent-cache.js';
import {sessionDigest} from './intent-digest.js';
import { correctionRule, predictConversation, projectRules } from './next-input.js';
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
	return {exchanges:[],teamCalls:[],tasks:[],pending:false,outcome:'unknown'};
}

function ingest(state,events){
	for(const event of events){
		const {type,data,seq}=event;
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
		const input=humanText(event);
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
	return {exchanges,anchor,conversation,selection,outcome,title,tasks};
}

export function sessionDialogue(events,opening=false){
	const state=emptyDialogue();
	ingest(state,events);
	return dialogueView(state,opening);
}

async function openingDraft({anchor,conversation,exchanges,tasks,title},historyReview,directory,immediate=false) {
	const humans=conversation.filter(e=>e.kind==='human_message');
	const request=humans.at(-1)?.body;
	const zh=/\p{Script=Han}/u.test([request,title,anchor.body].filter(Boolean).join(' '));
	const review=tasks.findLast(t=>t.status===TASK_STATUS.PENDING_ACCEPTANCE);
	if(immediate && exchanges.length>1){
		const last=exchanges.at(-1);
		const snippet=(s,n)=>Array.from(s.replace(/\s+/gu,' ').trim()).slice(0,n).join('');
		if(!last.report)return zh?'接着处理我最后提出的「'+snippet(last.human.text,110)+'」，先给出已有记录能支持的答复。':
			'Follow up on my last request, “'+snippet(last.human.text,110)+'”, using the evidence already available.';
		const lines=last.report.text.split(/\n+/u).map(s=>s.trim()).filter(s=>s.length>=12);
		const detail=snippet(lines.at(-1)??last.report.text,140);
		return zh?'把上次汇报里「'+detail+'」对应的结果和已有证据列给我，按我最后的要求「'+snippet(last.human.text,70)+'」说明到哪一步了。':
			'Show the recorded result and evidence behind “'+detail+'”, in light of my latest request, “'+snippet(last.human.text,70)+'”.';
	}
	if(exchanges.length>1) {
		const answered=exchanges.findLast(e=>e.report);
		const unanswered=exchanges.find(e=>!e.report);
		const short=s=>Array.from(s).slice(0,90).join('');
		const target=short(historyReview?.objective||historyReview?.phases?.[0]?.goal||humans[0].body);
		const rules=await projectRules(directory,[target,request,answered?.report.text].filter(Boolean).join('\n'));
		const guide=rules.find(r=>r.matches.length && /\.(md|rst):\d+$/i.test(r.source));
		const progress=answered?(zh?`「${short(answered.human.text)}」的汇报写到「${short(answered.report.text)}」。`:
			`The report for “${short(answered.human.text)}” says “${short(answered.report.text)}”. `):'';
		const gap=unanswered?(zh?`请先核对「${short(unanswered.human.text)}」是否已由后续进展解决。`:
			`Check whether later work resolved “${short(unanswered.human.text)}”. `):'';
		return zh?`接着推进「${target}」。${progress}${gap}结合我最新的要求「${short(request)}」${guide?'和 '+guide.source+' 的项目约定':''}，给出下一项可以核对的结果。`:
			`Continue toward “${target}”. ${progress}${gap}Use my latest request “${short(request)}”${guide?' and the project guidance at '+guide.source:''} to give me the next result I can verify.`;
	}
	if (review && humans.length<2) {
		const item=Number.isInteger(review.number)?'#'+review.number:review.title;
		return zh?`先核对任务 ${item}「${review.title}」现在是否仍待验收，再把提交证据和验收要求逐项对照，列出还需要我确认的部分。`:
			`Check whether task ${item} (“${review.title}”) is still awaiting review. Compare its submission with the acceptance criteria and show what needs my decision.`;
	}
	const subject=String(title || (request?.length<=220 ? request : '') || anchor.body).replace(/\s+/gu,' ').trim();
	const topic=Array.from(subject).slice(0,72).join('')+(Array.from(subject).length>72?'…':'');
	if (anchor.kind==='human_message') {
		const requests=[...new Set([historyReview?.phases[0]?.goal||humans[0]?.body,request])].filter(Boolean)
			.map(s=>Array.from(s.trim()).slice(0,140).join('')).join(zh?'」随后「':'”, then “');
		return zh?`请接着处理我的请求「${requests}」。从已有信息能确定什么，还需要核实哪一点？`:
			`Follow up on my request “${requests}”. What can you establish so far, and what still needs checking?`;
	}
	const lastParagraph=anchor.body.trim().split(/\n\s*\n/u).at(-1).replace(/\s+/gu,' ').trim();
	const chars=Array.from(lastParagraph);
	const progress=chars.length>140?'…'+chars.slice(-140).join(''):lastParagraph;
	return zh?`接着看「${topic}」。上次的记录提到「${progress}」。先核对这项进展有哪些证据，再指出哪一步还需要我决定。`:
		`Revisit “${topic}”. The last update said “${progress}”. Which evidence supports that update, and what, if anything, still needs my decision?`;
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
					if(history)preview(await firstDraft(history));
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
			if (meta.revision==null && cached?.seq===anchor.seq && cached.outcome===outcome && now()<cached.expires) return cached.result;
			if (opening) log({ev:'next.input.open',sessionId,seq:anchor.seq,outcome,humanCount:history.exchanges.length,
				reportCount:history.exchanges.filter(e=>e.report).length});
			const route = selection?.provider && selection.model ? selection : defaultModel?.();
			const hasRoute = route?.provider && route.model;
			const entry={seq:anchor.seq,outcome,revision:meta.revision,expires:now()+30000};
			let reason;
			let review;
			if(opening && hasRoute){
				preview(await firstDraft(history));
				log?.({ev:'next.draft.preview',sessionId,seq:anchor.seq});
			}
			const cacheKey=JSON.stringify([sessionId,route?.provider,route?.model]);
			if (!reviewCaches.has(cacheKey)) {
				reviewCaches.set(cacheKey,new Map());
				if(reviewCaches.size>32)reviewCaches.delete(reviewCaches.keys().next().value);
			}
			const input={llm:hasRoute ? llm?.() : null,selection:hasRoute ? {provider:route.provider,model:route.model} : null,anchor,conversation,
				exchanges:history.exchanges,intentCache:cacheDir?loaded:undefined,reviewCache:reviewCaches.get(cacheKey),onReview:value=>{review=value;},
				onDecision:value=>{reason=value;},opening,tasks,outcome,
				directory:meta.header.cwd,goal:opening?history.title:undefined,signal,corrections:conversation.filter(e=>e.kind==='human_message')
					.map(e=>correctionRule(e.body)).filter(Boolean)};
			const predicted = predictConversation(input).catch(error=>{
				if (signal?.aborted || !/no configured model|unknown model|model not found/i.test(error.message)) throw error;
				const fallback=defaultModel?.();
				if (!fallback?.model || fallback.provider!==route?.provider || fallback.model===route.model) throw error;
				log({ev:'next.input.model-fallback',sessionId,seq:anchor.seq});
				return predictConversation({...input,selection:{provider:fallback.provider,model:fallback.model}});
			}).catch(async error=>{
				if(!signal?.aborted && input.intentCache && !loaded.state.digest)
					await sessionDigest(history.exchanges,null,null,loaded.saveDigest);
				throw error;
			});
			const result = await predicted
				.then(async text=>{
					signal.throwIfAborted();
					const retryable=!text && ['invalid-assessment','ungrounded-draft','model-unavailable'].includes(reason);
					entry.expires=now()+(retryable?500:30000);
					log({ev:text?'next.input.ready':opening?'next.input.local':'next.input.silent',sessionId,seq:anchor.seq,reason,opening});
					if (opening && !text) return {text:await openingDraft(history,review,meta.header.cwd),seq:anchor.seq,source:'local',reason,review};
					return retryable ? {text,seq:anchor.seq,retryAfterMs:500} : {text,seq:anchor.seq,review};
				}).catch(async error=>{
					if(signal.aborted)throw error;
					log({ev:'next.input.fail',sessionId,seq:anchor.seq,error:error.message});
					if (opening && !stop?.aborted) return {text:await openingDraft(history,review,meta.header.cwd),seq:anchor.seq,source:'local',review};
					throw error;
				});
			if(cacheDir && result.text && result.source!=='local'){
				loaded.saveDraft(result);
				log?.({ev:'next.draft.saved',sessionId,seq:anchor.seq});
			}
			entry.result=result;
			recent.set(key,entry);
			if (recent.size>128) recent.delete(recent.keys().next().value);
			return result;
		}finally{loaded.close();}
	}
	async function firstDraft(history){
		return {text:await openingDraft(history,undefined,undefined,true),seq:history.anchor.seq,source:'local',refining:true};
	}
}
