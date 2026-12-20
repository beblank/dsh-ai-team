import { draftChanges } from '../ledger/fold.js';
import { evidenceRef } from './views.js';
import { ACCEPTANCE_ACTIVITY } from './pmo.js';

function eventRefs(payload) {
	const refs = new Set(Array.isArray(payload.refs) ? payload.refs : []);
	for (const id of [payload.parentEventId, payload.submissionId]) if (typeof id === 'string' && id) refs.add(id);
	for (const item of [payload.resultRef,...(Array.isArray(payload.evidence) ? payload.evidence : [])]) {
		const ref = evidenceRef(item).ref;
		if (typeof ref === 'string' && ref.startsWith('evt_')) refs.add(ref);
	}
	return [...refs];
}

function owningTask(payload, state) {
	const itemId = payload.itemId ?? payload.item?.id ?? payload.decisionId;
	const id = payload.taskId ?? payload.task?.id ?? payload.task?.taskId ?? payload.item?.ref?.taskId ?? payload.ref?.taskId
		?? state.inbox?.[itemId]?.ref?.taskId ?? (Object.hasOwn(state.tasks,payload.id) ? payload.id : null);
	return typeof id === 'string' && id !== '' ? id : null;
}

/** Preserve the task and ledger identities even for transactions containing several tasks. */
export function taskHistory(events, state, taskId) {
	const task = state.tasks?.[taskId];
	if (!task || task.tombstone) return null;
	const origins = new Set(task.originRefs ?? []);
	const sharedOrigins = new Map();
	for (const [id, other] of Object.entries(state.tasks)) {
		if (other.tombstone || id === taskId) continue;
		for (const ref of other.originRefs ?? []) {
			if (!origins.has(ref)) continue;
			if (!sharedOrigins.has(ref)) sharedOrigins.set(ref, []);
			sharedOrigins.get(ref).push(id);
		}
	}
	const references = new Map();
	const pending = [...origins];
	const adjacent = new Map();
	const edge = (from,to) => {
		if (!adjacent.has(from)) adjacent.set(from,[]);
		adjacent.get(from).push(to);
	};
	for (const event of events) {
		// Batch changes share one ledger ID. Select each change by task below.
		if (!event.id || draftChanges(event)) continue;
		const p = event.payload ?? {};
		const id = owningTask(p,state);
		if (id===taskId || p.taskIds?.includes(taskId)) pending.push(event.id);
		for (const ref of eventRefs(p)) {
			edge(event.id,ref);
			if (!id && !p.taskIds?.length) edge(ref,event.id);
		}
	}
	const linked = new Set();
	while (pending.length) {
		const id = pending.pop();
		if (linked.has(id)) continue;
		linked.add(id);
		for (const ref of adjacent.get(id) ?? []) pending.push(ref);
	}
	const rows = [];
	let lastSubmission;
	for (const event of events) {
		for (const change of draftChanges(event) ?? [event]) {
			const p = change.payload ?? {};
			const itemId = p.itemId ?? p.item?.id ?? p.decisionId;
			const inboxRef = p.item?.ref ?? p.ref ?? state.inbox?.[itemId]?.ref;
			const id = owningTask(p,state);
			const activity = ACCEPTANCE_ACTIVITY.get(change.type);
			const evidence = (Array.isArray(p.evidence) ? p.evidence : []).map(evidenceRef);
			if (p.resultRef && typeof p.resultRef === 'string') evidence.push({ label: p.resultRef, ref: p.resultRef });
			if(activity === 'submitted' && id) {
				p.evidence?.forEach((item,index)=>{
					if(item?.kind==='artifact' && item.block?.type==='file') evidence[index].url='/ai-team/api/attachments/content?'+new URLSearchParams({project:event.projectId,task:id,seq:event.seq,index});
				});
			}
			if (state.tasks[id] && !state.tasks[id].tombstone) {
				for (const item of evidence) {
					if (!item.ref) continue;
					if (!references.has(item.ref)) references.set(item.ref, new Set());
					references.get(item.ref).add(id);
				}
			}
			const related = new Set(Array.isArray(p.taskIds) ? p.taskIds : []);
			for (const item of evidence) if (Object.hasOwn(state.tasks,item.ref)) related.add(item.ref);
			for (const other of sharedOrigins.get(event.id) ?? []) related.add(other);
			if (state.tasks[id]) related.add(id);
			for (const dep of p.blockedBy ?? []) related.add(dep);
			const refs = eventRefs(p);
			if (id !== taskId && !related.has(taskId) && !linked.has(event.id)) continue;
			if(change.type==='stream/posted') (p.attachments??[]).forEach((block,index)=>evidence.push({
				label:block.attachment?.name??block.type,ref:block.attachment?.attachmentId??'',
				url:'/ai-team/api/attachments/content?'+new URLSearchParams({project:event.projectId,seq:event.seq,index})
			}));
			if (activity === 'submitted' && id === taskId) lastSubmission = event.id;
			const decision = id === taskId && (activity === 'accepted' || activity === 'returned');
			rows.push({ id: event.id, seq: event.seq, type: change.type, taskId: id, ...(activity ? {activity} : {}),
				at: event.at, actor: event.actor,
				author: state.members?.[event.actor?.memberId]?.name ?? null,
				revision: p.revision ?? null, source: origins.has(event.id), submissionId:p.submissionId ?? (decision ? lastSubmission : null) ?? null,
				submissionInferred:Boolean(decision && !p.submissionId && lastSubmission),
				relatedTasks:[...related].filter(id=>id!==taskId && state.tasks[id] && !state.tasks[id].tombstone),
				text: p.note ?? p.summary ?? p.body ?? p.title ?? inboxRef?.title ?? p.error ?? p.reason ?? '',
				...(refs.length ? {refs} : {}),
				...(p.qaChecks?.length ? {qaChecks:p.qaChecks} : {}),
				...(p.verification ? {verification:p.verification} : {}),
				...(inboxRef?.questions ? {questions:inboxRef.questions} : {}),
				...(p.decision ? {decision:p.decision} : {}),
				evidence });
		}
	}
	for (const row of rows) for (const item of row.evidence) {
		item.taskIds = item.ref ? [...(references.get(item.ref) ?? [])] : [];
	}
	return rows;
}
