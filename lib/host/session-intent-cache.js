import {createHash,randomUUID} from 'node:crypto';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';

const hash=value=>createHash('sha256').update(value).digest('hex');

// DSH stat can expose a revision without an event count. The saved cursor is
// always the number of logical events actually consumed from the handle.
export async function loadDialogue({directory,id,meta,store,initial,ingest,signal,log}) {
	const identity=JSON.stringify([id,meta.header?.cwd,meta.header?.createdAt]);
	let db,previous,state,stamp;
	const empty=()=>({cursor:0,dialogue:initial()});
	try {
		if(directory){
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
					state.dialogue.exchanges=db.prepare('SELECT value FROM pairs ORDER BY position').all().map(row=>JSON.parse(row.value));
				}
				db.exec('COMMIT');
			}catch(error){
				db?.close();db=null;state=null;previous=null;
				log?.({ev:'next.cache.read.fail',sessionId:id,error:error.message});
			}
		}
		state??=empty();
		const unchanged=previous && (meta.revision!=null?state.revision===meta.revision:meta.eventCount!=null&&state.cursor===meta.eventCount);
		if(!unchanged){
			const handle=await store.open(id,'read');
			try{
				let from=Math.max(0,state.cursor-1);
				let {events}=await handle.read(from,undefined,{signal});
				const boundary=events[0]&&hash(JSON.stringify(events[0]));
				if(state.cursor && (boundary!==state.boundary || events.length<=1)){
					state=empty();
					if(from)({events}=await handle.read(0,undefined,{signal}));
					from=0;
				}
				const firstChanged=Math.max(0,state.dialogue.exchanges.length-1);
				const delta=state.cursor?events.slice(1):events;
				ingest(state.dialogue,delta);
				state.cursor+=delta.length;
				state.boundary=events.length?hash(JSON.stringify(events.at(-1))):undefined;
				state.revision=meta.revision;
				stamp=write(firstChanged,!from && !firstChanged);
				if(directory)log?.({ev:'next.cache.read',sessionId:id,from,events:delta.length,pairs:state.dialogue.exchanges.length});
			}finally{await handle.close();}
		}else log?.({ev:'next.cache.hit',sessionId:id,cursor:state.cursor});
		return {state,saveDigest(digest){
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
