import {createHash,randomUUID} from 'node:crypto';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';

const hash=value=>createHash('sha256').update(value).digest('hex');
const draftFormat=7;

// DSH stat can expose a revision without an event count. The saved cursor is
// always the number of logical events actually consumed from the handle.
export async function loadDialogue({directory,id,meta,store,initial,ingest,signal,log,draftMode,policy,window}) {
	// The recent window is only for this suggestion; a partial summary must not overwrite the checkpoint of the full retrospection.
	const pageSize=window ? window.cursor-window.from : 512;
	const identity=JSON.stringify([id,meta.header?.cwd,meta.header?.createdAt]);
	let db,previous,state,stamp;
	const empty=()=>({cursor:0,dialogue:initial()});
	try {
		if(directory && !window){
			try {
				await mkdir(directory,{recursive:true,mode:0o700});
				const {DatabaseSync}=await import('node:sqlite');
				db=new DatabaseSync(join(directory,hash(identity)+'.sqlite'));
				db.exec('PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS checkpoint(id INTEGER PRIMARY KEY, stamp TEXT, value TEXT); CREATE TABLE IF NOT EXISTS pairs(position INTEGER PRIMARY KEY,value TEXT)');
				db.exec('BEGIN');
				previous=db.prepare('SELECT stamp,value FROM checkpoint WHERE id=1').get();
				stamp=previous?.stamp;
				if(previous){
					state=JSON.parse(previous.value);
					// Earlier projections did not retain changes of preset, workspace or permissions.
					if(!Object.hasOwn(state.dialogue,'humanGoal') || !Object.hasOwn(state.dialogue,'environment')){
						previous=null;
						state=empty();
					}
					if(state.draftFormat!==draftFormat || state.policy!==policy)delete state.drafts;
					if(meta.revision!=null && state.revision===meta.revision && state.drafts?.[draftMode]){
						db.exec('COMMIT');
						log?.({ev:'next.draft.hit',sessionId:id,mode:draftMode});
						return {draft:state.drafts[draftMode],close:()=>db.close()};
					}
					if(previous)state.dialogue.exchanges=db.prepare('SELECT value FROM pairs ORDER BY position').all().map(row=>JSON.parse(row.value));
				}
				db.exec('COMMIT');
			}catch(error){
				db?.close();db=null;state=null;previous=null;
				log?.({ev:'next.cache.read.fail',sessionId:id,error:error.message});
			}
		}
		if(window?.value){
			state={cursor:window.cursor,dialogue:JSON.parse(window.value)};
			log?.({ev:'next.cache.read',sessionId:id,from:window.from,events:pageSize,pairs:state.dialogue.exchanges.length,recent:true,detached:true});
		}
		state??=empty();
		const unchanged=previous && (meta.revision!=null?state.revision===meta.revision:meta.eventCount!=null&&state.cursor===meta.eventCount);
		if(!window?.value && !unchanged){
			const handle=await store.open(id,'read',{signal});
			try{
				let prior,from=window?.from ?? Math.max(0,state.cursor-1);
				let {events}=await handle.read(from,pageSize,{signal});
				if(state.cursor && (events.length<=1 || hash(JSON.stringify(events[0]))!==state.boundary)){
					prior=state;
					state=empty();
					if(from)({events}=await handle.read(0,pageSize,{signal}));
					from=0;
				}
				if(window)state.cursor=from;
				const firstChanged=Math.max(0,state.dialogue.exchanges.length-1);
				const {anchor,tail,outcome,humanGoal,environment}=state.dialogue;
				const start=state.cursor;
				// Only the first page overlaps the checkpoint. Persist a revision
				// after its entire event range has been folded, never halfway through.
				while(events.length){
					signal?.throwIfAborted();
					const delta=state.cursor>from?events.slice(1):events;
					ingest(state.dialogue,delta);
					state.cursor+=delta.length;
					if(db)state.boundary=hash(JSON.stringify(events.at(-1)));
					if(window || events.length!==pageSize || (meta.eventCount!=null && state.cursor>=meta.eventCount))break;
					from=state.cursor;
					({events}=await handle.read(from,pageSize,{signal}));
				}
				// A storage rewrite can keep the exact same public history. After a
				// rebuild compare the actual pairs, including edits at unchanged seqs.
				if(prior && JSON.stringify(state.dialogue.exchanges)===JSON.stringify(prior.dialogue.exchanges)){
					state.digest=prior.digest;
					if(JSON.stringify(state.dialogue.anchor)===JSON.stringify(prior.dialogue.anchor) &&
						JSON.stringify(state.dialogue.humanGoal)===JSON.stringify(prior.dialogue.humanGoal)){
						state.drafts={...prior.drafts};
						state.draftFormat=prior.draftFormat;
						state.policy=prior.policy;
						if(state.dialogue.outcome!==prior.dialogue.outcome || state.dialogue.lastTurn!==prior.dialogue.lastTurn)delete state.drafts;
						else if(JSON.stringify(state.dialogue.tail)!==JSON.stringify(prior.dialogue.tail))delete state.drafts.turn;
					}
				}else if(state.dialogue.anchor!==anchor || state.dialogue.humanGoal!==humanGoal)delete state.drafts;
				else if(outcome!==state.dialogue.outcome)delete state.drafts;
				else if(state.drafts && tail!==state.dialogue.tail)delete state.drafts.turn;
				if(JSON.stringify(environment)!==JSON.stringify(state.dialogue.environment))delete state.drafts;
				state.revision=meta.revision;
				stamp=write(firstChanged,!start);
				if(directory)log?.({ev:'next.cache.read',sessionId:id,from:start,events:state.cursor-start,pairs:state.dialogue.exchanges.length,recent:Boolean(window)});
			}finally{await handle.close();}
		}else if(unchanged)log?.({ev:'next.cache.hit',sessionId:id,cursor:state.cursor});
		return {state,draft:state.drafts?.[draftMode],saveDraft(result){
			signal?.throwIfAborted();
			state.drafts={...state.drafts,[draftMode]:result};
			state.draftFormat=draftFormat;
			state.policy=policy;
			if(draftMode==='turn')state.drafts.open??=result;
			stamp=write(state.dialogue.exchanges.length,false);
		},saveDigest(digest){
			signal?.throwIfAborted();
			state.digest=digest;
			stamp=write(state.dialogue.exchanges.length,false);
		},close:()=>db?.close()};
	}catch(error){db?.close();throw error;}

	function write(first,reset){
		if(!db)return;
		try{
			db.exec('BEGIN IMMEDIATE');
			if(db.prepare('SELECT stamp FROM checkpoint WHERE id=1').get()?.stamp!==stamp){
				db.exec('ROLLBACK');return stamp;
			}
			const {exchanges,...dialogue}=state.dialogue;
			if(reset)db.exec('DELETE FROM pairs');
			const put=db.prepare('INSERT OR REPLACE INTO pairs VALUES(?,?)');
			for(let i=first;i<exchanges.length;i++)put.run(i,JSON.stringify(exchanges[i]));
			const next=randomUUID();
			db.prepare('INSERT OR REPLACE INTO checkpoint VALUES(1,?,?)').run(next,JSON.stringify({...state,dialogue}));
			db.exec('COMMIT');return next;
		}catch(error){
			if(db.isTransaction)db.exec('ROLLBACK');
			log?.({ev:'next.cache.write.fail',sessionId:id,error:error.message});return stamp;
		}
	}
}
