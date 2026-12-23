/**
 * The member-facing Team tool. It is registered globally and becomes visible
 * once the AI Team runtime booted (see index.js `when`); the tool itself still
 * refuses any session that is not a live Team member (`E_NOT_MEMBER`).
 *
 * Task mutations require `expectedRevision` (CAS). A reply carries `baseSeq`
 * (the head it was written against); a late reply is accepted and the entries it
 * missed come back in the result. Errors are returned as data so the member can re-read.
 */
import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import { taskCard } from './views.js';
import { archivedThreadEntries, isBoardIdle, isTaskBlocked, THREAD_ENTRIES_LIMIT } from '../ledger/fold.js';
import { isQaMember } from '../domain/member-profile.js';
import { pairedReviewer, reviewPairs } from '../domain/policy.js';
import { unansweredMention } from '../domain/rich-message.js';

import { taskHistory } from './task-history.js';

const BACKGROUND_ACTIONS = {
	followup: 'timer.schedule', cancelFollowup: 'timer.cancel', remember: 'memory.save', forget: 'memory.forget', notify: 'notification.queue', cancelNotification: 'notification.cancel',
};
const ACTIONS = ['tasks', 'history', 'members', 'inbox', 'recall', ...Object.keys(BACKGROUND_ACTIONS), 'plan', 'create', 'askHuman', 'member', 'evolve', 'distill', 'note', 'skill', 'claim', 'assign', 'submit', 'checkpoint', 'thread', 'reply', 'accept', 'requestChanges', 'say', 'tools'];

// Keep the native schemas and all host restrictions. Only defer auxiliary
// tools for a single delivery turn. DSH resolves the tool set before pre-step.
const auxiliary = ['plugin_manager','cordis_inspect','workflow','schedule_create','schedule_edit','schedule_list','schedule_view',
	'create_goal','get_goal','update_goal','subagent','subagent_fork','list_subagent_models'];

export function createDeliveryToolScope(diag) {
	const masks=new Map();
	function expand(id,keepOpen=true) {
		const remove=masks.get(id);
		if (remove) remove();
		// A member can request auxiliary tools in step 1, before the first mask.
		if (keepOpen) masks.set(id,null);
		else masks.delete(id);
		return !!remove;
	}
	function observe(id,event) {
		if (!id || !event) return;
		if (event.type==='turn/start' || event.type==='turn/end') expand(id,false);
		else if ((event.type==='agent/inbox/spliced' && event.data?.inserted?.length) ||
			(event.type==='tool/call' && event.data?.step===1 && auxiliary.includes(event.data.name))) expand(id);
	}
	function begin(agent, state, task, memberId) {
		if (!agent?.id || masks.has(agent.id)) return;
		const project=state?.projects?.[projectId(state,task?.projectId)];
		if (!project || project.blueprint || project.ownerMemberId===memberId || !task?.codeDelivery ||
			task.tombstone || !isBoardIdle(state,task.id) || state.members?.[memberId]?.sessionId!==agent.id ||
			!(task.status==='pending_acceptance' ? pairedReviewer(state,task)?.id===memberId :
				['pending','in_progress'].includes(task.status) && task.assigneeId===memberId)) return;
		const tools=agent.ctx?.tools;
		if (typeof tools?.restrict!=='function') return;
		masks.set(agent.id,tools.restrict({deny:[...auxiliary]}));
		diag?.append?.({ev:'tools.scope.delivery',sessionId:agent.id,taskId:task.id});
	}
	return {begin,observe,expand,forget:id=>masks.delete(id),dispose(){for (const id of masks.keys()) expand(id,false);}};
}

function failure(error) {
	return {
		ok: false,
		error: {
			code: error?.code ?? 'E_TOOL',
			message: error?.message ?? String(error),
			details: error?.details ?? null,
		},
	};
}

function echoesSubmission(args, submission) {
	const summary = args.summary === undefined ? args.body : args.summary;
	const evidence = typeof args.evidence === 'string' ? [args.evidence] : args.evidence;
	if (typeof summary !== 'string' || !Array.isArray(evidence) || !submission) return false;
	return isDeepStrictEqual(submission, {
		summary: summary.trim(),
		evidence: evidence.map(label => ({ label, ref: '' })),
	});
}

const TASK_PAGE_SIZE = 20;
// DSH's default tool-result pruner replaces the middle of a long string
// with plain text, invalidating JSON. Bound lists before handing them over.
const TASK_PAGE_CHARS = 8192;

function taskIndexEntry(task, blocked) {
	const { id, number, title, status, ownerId, assigneeId, revision } = task;
	return { id, number, title: String(title ?? '').slice(0, 120), status, ownerId, assigneeId, revision, blocked,
		...(task.goalPath ? { goalPath: task.goalPath, blockedBy: task.blockedBy } : {}) };
}

function excerpt(text, limit) {
	const value = typeof text === 'string' ? text.trim() : '';
	return value.length > limit ? value.slice(0, limit) + '…' : value;
}

// The claim response carries this once. The underlying cards and threads stay intact.
export function compactHandoff(state, projectId, task) {
	if (state.projects?.[projectId]?.compactHandoff !== true || !task?.blockedBy?.length) return null;
	const sources = [];
	for (const id of task.blockedBy.slice(0, 4)) {
		const prior = state.tasks?.[id];
		if (!prior || prior.tombstone || prior.status !== 'done' || (prior.projectId && prior.projectId !== projectId)) continue;
		const { submission } = taskCard(state, prior);
		sources.push({
			taskId: id, number: prior.number, title: excerpt(prior.title, 120),
			conclusion: excerpt(prior.lastReview?.note || submission?.summary, 300),
			head: prior.verification?.head ?? null, resultRef: excerpt(prior.resultRef, 240),
			evidence: (submission?.evidence ?? []).slice(0, 3).map(entry => excerpt(entry.ref || entry.label, 180)),
		});
	}
	if (!sources.length) return null;
	return {
		sources, remaining: task.blockedBy.length - sources.length,
		guidance: 'Previous-card records only locate the basis. Check the actual files, replaced and added lines, and current gates against this card delivery criteria. When original text is needed, call team action=tasks or thread with the taskId in blockedBy.',
	};
}

function taskPage(state, projectId, args) {
	if (args.taskId !== undefined) {
		const task = state.tasks?.[args.taskId];
		if (!task || task.tombstone || !Object.hasOwn(state.tasks, args.taskId)) return failure({ code: 'E_NOT_FOUND', message: 'task not found' });
		const card = taskCard(state, task);
		if (task.reopenReason) card.reopenReason=task.reopenReason;
		if (task.lastReview?.verdict === 'changes_requested' || (task.lastReview && state.projects?.[projectId]?.compactHandoff === true)) {
			card.lastReview = { ...task.lastReview };
		}
		return { ok: true, projectId, tasks: [card] };
	}
	const all = Object.values(state.tasks ?? {}).filter(task => !task.tombstone);
	const scope = args.scope ?? (all.length > TASK_PAGE_SIZE ? 'active' : 'all');
	const offset = args.offset ?? 0;
	if (!['active', 'all'].includes(scope) || !Number.isSafeInteger(offset) || offset < 0) return failure({ code: 'E_INVALID_ARGUMENT', message: 'use scope active/all and a nonnegative integer offset' });
	const query = String(args.query ?? '').trim().toLowerCase();
	const matches = all.filter(task => (scope === 'all' || !['done', 'cancelled', 'deleted'].includes(task.status))
		&& (!query || [task.id, task.number, task.title].some(value => String(value ?? '').toLowerCase().includes(query))));
	const page = matches.slice(offset, offset + TASK_PAGE_SIZE);
	const result = { ok: true, projectId, scope, total: matches.length, nextOffset: offset + page.length < matches.length ? offset + page.length : null };
	if (all.length <= TASK_PAGE_SIZE) {
		const full = { ...result, tasks: page.map(task => taskCard(state, task)) };
		if (JSON.stringify(full).length <= TASK_PAGE_CHARS) return full;
	}
	const tasks = page.map(task => taskIndexEntry(task, isTaskBlocked(state, task)));
	const index = { ...result, tasks, hint: 'Task index. Use action=tasks and taskId to read that card delivery criteria, submission, and evidence; verify before accepting.' };
	// Long dependency lists can overflow even the index. Page by complete
	// records and return the next absolute offset, never split serialized JSON.
	while (tasks.length > 1 && JSON.stringify(index).length > TASK_PAGE_CHARS) {
		tasks.pop();
		index.nextOffset = offset + tasks.length;
	}
	return index;
}

function threadPage(state, args, options, exec) {
	const { taskId } = args;
	if (typeof taskId !== 'string') return failure({ code: 'E_INVALID_ARGUMENT', message: 'taskId is required' });
	const thread = state.threads?.[taskId] ?? { headSeq: 0, entries: [] };
	const after = Number.isSafeInteger(args.afterSeq) ? args.afterSeq : 0;
	const offset = args.offset ?? 0;
	if (!Number.isSafeInteger(offset) || offset < 0) return failure({ code: 'E_INVALID_ARGUMENT', message: 'offset must be a nonnegative integer' });
	const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
	// Old first-page reads can carry an unused reply base. Anchor only continuations or explicit searches.
	const headSeq = offset || (query && args.baseSeq != null) ? args.baseSeq : thread.headSeq;
	if (!Number.isSafeInteger(headSeq) || headSeq < 0 || headSeq > thread.headSeq) return failure({ code: 'E_INVALID_ARGUMENT', message: 'thread baseSeq must identify an existing snapshot' });
	const limit = options.maxThreadEntries ?? 20;
	const matches = entry => !query || entry.body.toLowerCase().includes(query);
	let eligible = thread.entries.filter(entry => entry.seq > after && entry.seq <= headSeq && matches(entry));
	// Read the ledger only when older entries could affect the page or its continuation.
	if (options.getEvents && thread.entries.length === THREAD_ENTRIES_LIMIT && thread.entries[0].seq > after + 1
		&& (limit <= 0 || offset + limit >= eligible.length)) {
		eligible = archivedThreadEntries(options.getEvents(exec), taskId, after, headSeq).filter(matches);
	}
	const end = Math.max(0, eligible.length - offset);
	const start = limit > 0 ? Math.max(0, end - limit) : 0;
	const entries = eligible.slice(start, end);
	const page = { ok: true, taskId, headSeq, entries };
	if (start > 0) page.nextPage = { action: 'thread', taskId, afterSeq: after, baseSeq: headSeq, offset: offset + entries.length, ...(query ? { query } : {}) };
	return page;
}

function memberForSession(state, sessionId) {
	return Object.values(state.members ?? {}).find((member) => member.sessionId === sessionId) ?? null;
}

function projectId(state, requested) {
	if (typeof requested === 'string' && state.projects?.[requested] !== undefined) return requested;
	return Object.keys(state.projects ?? {})[0] ?? null;
}

function resolveMember(state, value) {
	if (typeof value !== 'string' || value === '') return null;
	const exact = state.members?.[value];
	if (exact?.kind === 'agent') return exact;
	return Object.values(state.members ?? {}).find((member) => member.kind === 'agent' && member.name === value) ?? null;
}

function rosterText(state) {
	return Object.values(state.members ?? {})
		.filter((member) => member.kind === 'agent' && member.status !== 'retired')
		.map((member) => `${member.name}=${member.id}`)
		.join(', ');
}

/**
 * @param {{
 *   getState: () => any,
 *   dispatch: (command: any) => Promise<any>,
 *   getEvents?: (exec: any) => readonly any[],
 *   maxThreadEntries?: number
 * }} options
 */
export function createTeamTool(options) {
	// Compact only the model-facing rendering. Typed consumers still receive the full page.
	const pages = new Map();
	function page(exec, args, value) {
		if (!value.ok) return value;
		const id = exec.agent.id;
		const turn = options.getTurn?.(id) ?? exec.turn;
		// Outside a live turn there's no proof that the reader has seen the full page.
		if (turn == null) return value;
		// active/all often describe exactly the same board. Preserve scope and
		// total on the receipt, comparing the entire page including pagination.
		const list=args.action==='tasks' && args.taskId===undefined;
		const key = JSON.stringify([id, turn, args.action, args.taskId, args.offset, args.query, args.baseSeq, args.afterSeq, list?null:args.scope]);
		const digest = createHash('sha256').update(JSON.stringify(list?{...value,scope:undefined}:value)).digest('hex');
		if (!args.refresh && pages.get(key) === digest) {
			// DSH hands render a serialized value, not the original object's identity.
			value.unchanged=true;
			options.diag?.append?.({ev:'team.read.unchanged', sessionId:id, action:args.action, taskId:args.taskId});
		}
		pages.set(key, digest);
		if (pages.size > 256) pages.delete(pages.keys().next().value);
		return value;
	}
	return {
		name: 'team',
		description: 'AI Team board. PMO uses say in Main. Human @mentioned members may answer there once with say. Others use threads. PMO plans, assigns and commits accepted work. Use blockedBy for dependencies. Give parallel tasks writeScopes that do not overlap. Stay within scope and do not git commit/push. Use tasks for revisions, members for IDs, recall for memory, askHuman for decisions. Claim before work, read thread before reply, submit evidence before review.',
		parameters: {
			type: 'object',
			properties: {
				action: { type: 'string', enum: ACTIONS, description: 'followup wakes yourself once. remember/forget manage project memory. notify is owner-only. tools loads deferred plugin, workflow, schedule, goal and subagent tools next step.' },
				goals: {
					type: 'array', description: 'Owner plan only. In one call give independent deliverables to different available members with disjoint writeScopes. Specify after on each step. Keep user-required order and independent QA.',
					items: {
						type: 'object', required: ['title', 'steps'], properties: {
							title: { type: 'string' },
							steps: { type: 'array', items: {
								type: 'object', required: ['title', 'assigneeId', 'resultDefinition'], properties: {
									title: { type: 'string' }, assigneeId: { type: 'string' }, resultDefinition: { type: 'string' },
									after: { type:'array', items:{ type:'integer',minimum:1 }, description:'Earlier step positions, 1-based across all goals. [] starts immediately. [1,2] waits for both to pass. Omitting waits for all previous branches.' },
									writeScopes: { type: 'array', items: { type: 'string' } },
									qaRequired: { type: 'boolean' }, qaChecklist: { type: 'array', items: { type: 'string' } },
									irreversible: { type: 'boolean' },
								},
							} },
						},
					},
				},
				id: { type: 'string', description: 'Stable followup, memory or notice ID. Reuse on retries/cancel.' },
				dueAt: { type: 'string', description: 'ISO timestamp with timezone for followup.' },
				category: { type: 'string', enum: ['progress', 'reference'], description: 'Memory type.' },
				taskId: { type: 'string', description: 'Use task ID from wake for a single task with criteria and evidence.' },
				scope: { type: 'string', enum: ['active', 'all'], description: 'Task list defaults to active. Use all + query for history.' },
				offset: { type: 'integer', minimum: 0, description: 'From nextOffset or thread nextPage.' },
				expectedRevision: { type: 'integer', description: 'From wake/tasks/claim. Required for assign, claim, submit, accept, requestChanges.' },
				baseSeq: { type: 'integer', description: 'Thread headSeq for paging or reply. Late replies return missed entries.' },
				afterSeq: { type: 'integer', description: 'Thread entries after this seq.' },
				refresh: { type:'boolean', description: 'Return unchanged page in full.' },
				summary: { type: 'string', description: 'Required for submit (or body).' },
				evidence: { type: 'array', items: { type: 'string' }, description: 'Required submit proof or paths.' },
				artifacts: {type:'array',items:{type:'string'},description: 'Submit workspace-relative paths to snapshot deliverables.'},
				originRefs: {type:'array',items:{type:'string'},description: 'Source instruction/discussion event IDs for create.'},
				verification: { type: 'object', description: 'Ordinary tests use artifacts + summary instead. For Git files use full base hash. For gates print NAME=PASS or NAME=FAIL in one project-root run. Only send exitCode with gates, required even on failure.',
					properties: {
						base: { type: 'string' }, files: { type: 'array', items: { type: 'string' } },
						reports: { type: 'array', items: { type: 'string' }, description: 'Workspace-relative UTF-8 reports, including ignored files. HEAD, gates and exits are checked.' },
						gates: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, result: { enum: ['PASS', 'FAIL'], type: 'string' } }, required: ['name', 'result'] } },
						exitCode: { type: 'integer' },
					} },
				note: { type: 'string', description: 'Review findings.' },
				body: { type: 'string', description: 'reply or say text.' },
				taskIds: { type: 'array', items: { type: 'string' }, description: 'Cards attached to say.' },
				parentEventId: {type:'string',description: 'For say replies use the human event ID from the wake.'},
				title: { type: 'string', description: 'create or askHuman title.' },
				resultDefinition: { type: 'string', description: 'Required acceptance criteria for create.' },
				ownerId: { type: 'string', description: 'Defaults to you.' },
				assigneeId: { type: 'string', description: 'create or assign. Owner may assign pending or self-claimed tasks. @ does not assign.' },
				reproduction: { type:'object', description: 'Code requestChanges needs one mismatch. Bare values, exact shell output line ending with actual. Other findings in note.',
					properties:{expected:{type:'string'},actual:{type:'string'},output:{type:'string'}},required:['expected','actual','output'] },
				qaRequired: { type: 'boolean', description: 'Require QA reviewer.' },
				qaChecklist: { type: 'array', items: { type: 'string' }, description: 'For measured checks use GATE BUILD=PASS or GATE EXIT=0.' },
				allowDuplicate: { type: 'boolean', description: 'Allow intentional duplicate active task.' },
				writeScopes: { type: 'array', items: { type: 'string' }, description: 'Relative paths. Concurrent overlap blocks claim.' },
				blockedBy: { type: 'array', items: { type: 'string' }, description: 'Prerequisite task IDs.' },
				checks: {
					type: 'array',
					description: 'accept needs all exact qaChecklist items and passed flags.',
					items: {
						type: 'object',
						properties: {
							item: { type: 'string' },
							passed: { type: 'boolean' },
						},
						required: ['item', 'passed'],
					},
				},
				questions: {
					type: 'array',
					description: 'All Human decisions.',
					items: {
						type: 'object',
						properties: {
							text: { type: 'string' },
							options: { type: 'array', items: { type: 'string' } },
							recommendation: { type: 'string' },
							blocking: { type: 'string', description: 'What this decision blocks.' },
						},
						required: ['text'],
					},
				},
				decisionType: { type: 'string', enum: ['routine', 'human'], description: 'Pilot routine for reversible choices with options, human for facts or approval.' },
				personality: { type: 'string', description: 'evolve/distill in plain English. General practices only, no jargon, acronyms or task-specific numbers.' },
				reason: { type: 'string', description: 'Reason for personality update.' },
				memberId: { type: 'string', description: 'Target for member/distill/note/skill.' },
				text: { type: 'string', description: 'Plain English note for newcomers. State what happened and what to do next without jargon.' },
				query: { type: 'string', description: 'Search tasks, recall or thread (baseSeq for earlier head). checkpoint file name for saved text.' },
				skill: { type: 'string', description: 'Skill to add.' },
			},
			required: ['action'],
			additionalProperties: false,
		},
		output: {
			schema: { type: 'object', additionalProperties: true },
			render(args, value) {
				if (value?.ok && value.unchanged) return [{type:'text',text:JSON.stringify({
					ok:true,unchanged:true,taskId:args.taskId,headSeq:value.headSeq,revision:value.task?.revision,
					scope:value.scope,total:value.total,nextOffset:value.nextOffset,nextPage:value.nextPage,
					hint:'The result has not changed. Reuse existing evidence and advance the current task. Pass refresh:true when full content is needed.',
				})}];
				if (value?.ok && value.deliveryRecorded) {
					const {id,status,revision}=value.task;
					return [{type:'text',text:JSON.stringify({ok:true,event:value.event,task:{id,status,revision},
						message:'The operation was recorded and the system handles notifications. End this turn; no separate message or repeated query is needed.'})}];
				}
				// The caller already has its own reply. Keep the stored sequence and any concurrent messages.
				if (args?.action === 'reply' && value?.ok && typeof args.body === 'string' && value.entry?.body === args.body.trim()) {
					const { body, ...entry } = value.entry;
					return [{ type: 'text', text: JSON.stringify({ ...value, entry }) }];
				}
				if (args?.action === 'submit' && value?.ok && echoesSubmission(args, value.task?.submission)) {
					const { submission, ...task } = value.task;
					return [{ type: 'text', text: JSON.stringify({ ...value, task }) }];
				}
				if (value?.ok && value.member && ['note', 'skill', 'evolve', 'distill'].includes(args?.action)) {
					const { id, name, profileVersion, distillVersion } = value.member;
					return [{ type: 'text', text: JSON.stringify({ ok: true, member: { id, name, profileVersion, distillVersion } }) }];
				}
				return [{ type: 'text', text: JSON.stringify(value) }];
			},
		},
		async execute(args, exec) {
			const state = options.getState(exec);
			const member = memberForSession(state, exec?.agent?.id);
			if (member === null) return failure({ code: 'E_NOT_MEMBER', message: 'this session is not a Team member' });
			const actor = { kind: 'agent', memberId: member.id };
			const pid = projectId(state, exec?.projectId);
			if (pid === null) return failure({ code: 'E_NOT_FOUND', message: 'no Project is configured' });
			const command = (type, payload) => options.dispatch({ type, payload, actor, projectId: pid }, exec);
			try {
				if (args.action==='tools') {
					const restored=options.deliveryTools?.expand(exec.agent.id)??false;
					if (restored) options.diag?.append?.({ev:'tools.scope.expanded',sessionId:exec.agent.id});
					return {ok:true,restored,message:restored?'Use available tools next step.':'No deferred delivery tools.'};
				}
				if (Object.hasOwn(BACKGROUND_ACTIONS, args.action)) {
					const { id, body, dueAt, category, expectedRevision } = args;
					const result = await command(BACKGROUND_ACTIONS[args.action], { id, body, dueAt, category, expectedRevision });
					return { ok: true, record: result.result };
				}
				if (args.action === 'tasks') return page(exec, args, taskPage(state, pid, args));
				if (args.action === 'history') {
					const records = taskHistory(options.getEvents?.(exec) ?? [], state, args.taskId);
					if (!records) return failure({code:'E_NOT_FOUND',message:'task not found'});
					const offset = args.offset ?? 0;
					if (!Number.isSafeInteger(offset) || offset<0) return failure({code:'E_INVALID_ARGUMENT',message:'invalid offset'});
					const end = Math.max(0,records.length-offset);
					return page(exec,args,{ok:true,taskId:args.taskId,total:records.length,nextOffset:end>10?offset+10:null,
						events:records.slice(Math.max(0,end-10),end).map(e=>({...e,text:excerpt(e.text,1000)}))});
				}
				if (args.action === 'members') {
					// Developer↔reviewer pairing: each developer's review partner (lib/domain/policy.js reviewPairs); dispatch and acceptance both follow it.
					const pairs = reviewPairs(state);
					const members = Object.values(state.members ?? {})
						.filter((candidate) => candidate.kind === 'agent' && candidate.status !== 'retired')
						.map((candidate) => ({
							id: candidate.id,
							name: candidate.name,
							role: candidate.role,
							status: candidate.status,
							qa: isQaMember(candidate),
							reviewerId: pairs.get(candidate.id) ?? null,
						}));
					return { ok: true, projectId: pid, members };
				}
				if (args.action === 'recall') {
					const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
					if (query === '') return failure({ code: 'E_INVALID_ARGUMENT', message: 'query is required' });
					const own = state.members?.[member.id] ?? {};
					const hits = [];
					for (const note of own.notes ?? []) {
						if (note.toLowerCase().includes(query)) hits.push({ kind: 'note', text: note });
					}
					for (const skill of own.skills ?? []) {
						if (skill.toLowerCase().includes(query)) hits.push({ kind: 'skill', text: skill });
					}
					for (const task of Object.values(state.tasks ?? {})) {
						const ownTask = task.ownerId === member.id || task.assigneeId === member.id;
						if (!ownTask) continue;
						const taskText = `${task.title ?? ''} ${task.resultDefinition ?? ''}`.toLowerCase();
						if (taskText.includes(query)) hits.push({ kind: 'task', ref: task.id, text: task.title });
						const entries = state.threads?.[task.id]?.entries ?? [];
						for (const entry of entries) {
							if (String(entry.body ?? '').toLowerCase().includes(query)) {
								hits.push({ kind: 'thread', ref: task.id, text: `#${entry.seq} ${String(entry.body).slice(0, 200)}` });
							}
						}
					}
					const memory = Object.values(state.memory ?? {}).filter((row) => (row.id + ' ' + row.body).toLowerCase().includes(query));
					const notified = Object.values(state.outbox ?? {}).filter((row) => row.status === 'delivered' && (row.id + ' ' + row.body).toLowerCase().includes(query));
					return { ok: true, query: args.query, hits: hits.slice(-10), memory: memory.slice(-10), notified: notified.slice(-10) };
				}
				if (args.action === 'member') {
					const target = state.members?.[args.memberId ?? member.id];
					if (target === undefined || target.kind !== 'agent') return failure({ code: 'E_NOT_FOUND', message: 'agent not found' });
					const tasks = Object.values(state.tasks ?? {})
						.filter((task) => task.ownerId === target.id || task.assigneeId === target.id)
						.slice(-10)
						.map((task) => ({ id: task.id, number: task.number, title: task.title, status: task.status, ownerId: task.ownerId, assigneeId: task.assigneeId }));
					return {
						ok: true,
						member: {
							id: target.id, name: target.name, role: target.role, personality: target.personality ?? '',
							notes: target.notes ?? [], skills: target.skills ?? [], profileVersion: target.profileVersion ?? 1,
							distillVersion: target.distillVersion ?? 0, status: target.status,
						},
						tasks,
					};
				}
				if (args.action === 'note') {
					const result = await command('member.note', {
						...(typeof args.memberId === 'string' ? { memberId: args.memberId } : {}),
						text: typeof args.text === 'string' ? args.text : '',
					});
					return { ok: true, member: result.member };
				}
				if (args.action === 'skill') {
					const result = await command('member.skill', {
						...(typeof args.memberId === 'string' ? { memberId: args.memberId } : {}),
						name: typeof args.skill === 'string' ? args.skill : '',
					});
					return { ok: true, member: result.member };
				}
				if (args.action === 'distill') {
					const result = await command('member.distill', {
						...(typeof args.memberId === 'string' ? { memberId: args.memberId } : {}),
						personality: typeof args.personality === 'string' ? args.personality : '',
						reason: typeof args.reason === 'string' ? args.reason : 'agent distill',
					});
					return { ok: true, member: result.member };
				}
				if (args.action === 'evolve') {
					if (typeof args.personality !== 'string' || args.personality.trim() === '') {
						return failure({ code: 'E_INVALID_ARGUMENT', message: 'personality is required' });
					}
					const result = await command('member.evolve', {
						personality: args.personality,
						reason: typeof args.reason === 'string' ? args.reason : 'self-evolution',
					});
					return { ok: true, member: result.member };
				}
				if (args.action === 'plan') {
					const result = await command('project.plan', { goals: args.goals, originRefs: args.originRefs });
					return { ok: true, tasks: result.tasks.map(({ id, number, title, goalPath, blockedBy }) =>
						({ id, number, title, goalPath, blockedBy })) };
				}
				if (args.action === 'create') {
					const project = state.projects?.[pid];
					if (project?.ownerMemberId !== member.id && project?.ownerId !== member.id) {
						return failure({ code: 'E_UNAUTHORIZED', message: 'only the Project owner may create tasks' });
					}
					if (isBoardIdle(state) && !state.goalPlanLocked && (project.explicitStart || state.stream?.some(entry => entry.authorKind === 'human'))) {
						return failure({ code: 'E_INVALID_STATE', message: 'For kickoff, first submit goals with action=plan, listing each goal steps, assignee, and acceptance criteria.' });
					}
					if (typeof args.title !== 'string' || args.title.trim() === '') return failure({ code: 'E_INVALID_ARGUMENT', message: 'title is required' });
					if (typeof args.resultDefinition !== 'string' || args.resultDefinition.trim() === '') {
						return failure({ code: 'E_INVALID_ARGUMENT', message: 'resultDefinition is required' });
					}
					const owner = args.ownerId === undefined ? member : resolveMember(state, args.ownerId);
					if (owner === null) {
						return failure({ code: 'E_INVALID_ARGUMENT', message: `ownerId ${String(args.ownerId)} is not a Team member; use members to get ids (${rosterText(state)})` });
					}
					const assignee = args.assigneeId === undefined ? null : resolveMember(state, args.assigneeId);
					if (args.assigneeId !== undefined && assignee === null) {
						return failure({ code: 'E_INVALID_ARGUMENT', message: `assigneeId ${String(args.assigneeId)} is not a Team member; use members to get ids (${rosterText(state)})` });
					}
					const result = await command('task.create', {
						...(Array.isArray(args.originRefs) ? {originRefs:args.originRefs} : {}),
						title: args.title,
						resultDefinition: args.resultDefinition,
						ownerId: owner.id,
						...(assignee === null ? {} : { assigneeId: assignee.id }),
						...(args.allowDuplicate === true ? { allowDuplicate: true } : {}),
						...(args.qaRequired === true ? { qaRequired: true } : {}),
						...(Array.isArray(args.qaChecklist) ? { qaChecklist: args.qaChecklist } : {}),
						...(Array.isArray(args.writeScopes) ? { writeScopes: args.writeScopes.filter((scope) => typeof scope === 'string' && scope.trim() !== '') } : {}),
						...(Array.isArray(args.blockedBy) ? { blockedBy: args.blockedBy } : {}),
					});
					return { ok: true, task: taskCard(options.getState(exec), result.task) };
				}
				if (args.action === 'askHuman') {
					if (!Array.isArray(args.questions) || args.questions.length === 0) {
						return failure({ code: 'E_INVALID_ARGUMENT', message: 'questions is required; list every question Human must answer' });
					}
					const result = await command('decision.request', {
						title: typeof args.title === 'string' && args.title.trim() !== '' ? args.title.trim() : 'Decision needed',
						taskId: typeof args.taskId === 'string' && args.taskId !== '' ? args.taskId : null,
						questions: args.questions,
						decisionType: args.decisionType,
						source: 'team',
					});
					return { ok: true, item: result.item, duplicate: result.duplicate === true };
				}
				if (args.action === 'inbox') {
					const items = Object.values(state.inbox ?? {})
						.filter((item) => item.memberId === member.id && !['resolved', 'dismissed', 'superseded'].includes(item.state));
					return { ok: true, memberId: member.id, items };
				}
				if (args.action === 'checkpoint') {
					const task = state.tasks[args.taskId];
					if (task?.codeDelivery && !task.tombstone && task.status==='pending_acceptance' && pairedReviewer(state,task)?.id===member.id) {
						const base=options.getDelivery?.(exec)?.baseline(task);
						return page(exec,args,{ok:true,baseline:base??null,submitted:task.evidence.filter(e=>e.kind==='artifact').map(({label,ref})=>({label,ref}))});
					}
					if (!task?.codeDelivery || task.tombstone || task.status!=='in_progress' || task.assigneeId!==member.id)
						return failure({code:'E_NOT_ELIGIBLE',message:'Only the current assignee can read its working checkpoint.'});
					const record = options.getDelivery?.(exec)?.entry(task,member.sessionId);
					const saved = record?.saved ?? record?.first;
					if (!saved && task.reopenReason) {
						const base=options.getDelivery?.(exec)?.baseline(task);
						if (base) return page(exec,args,{ok:true,baseline:base,hint:'The original text at first assignment, for comparison only; preserve behavior that already passed and old-format cases.'});
					}
					if (!saved) return failure({code:'E_NOT_FOUND',message:'No checkpoint for this revision.'});
					return page(exec,args,{ok:true,seq:saved.seq,passed:saved.passed,files:saved.files.map(({name,sha256,text})=>({name,sha256,...(args.query===name?{text}:{} )})),
						hint:(saved.passed?'Tests passed previously.':'First test failed; for troubleshooting only.')+' query=<filename> retrieves the text from that time. Compare the diff first and preserve later valid changes.'});
				}
				if (['claim','assign','submit','accept','requestChanges'].includes(args.action)) {
					if (typeof args.taskId !== 'string' || args.taskId === '') return failure({ code: 'E_INVALID_ARGUMENT', message: 'taskId is required' });
					if (!Number.isSafeInteger(args.expectedRevision)) return failure({ code: 'E_INVALID_ARGUMENT', message: 'expectedRevision is required; read tasks first' });
					const payload = { taskId: args.taskId, expectedRevision: args.expectedRevision };
					if (args.action==='assign') {
						if (!Number.isInteger(args.expectedRevision)) return failure({code:'E_INVALID_ARGUMENT',message:'assign requires expectedRevision'});
						payload.assigneeId=args.assigneeId;
					}
					if (args.action==='requestChanges' && args.reproduction) payload.reproduction=args.reproduction;
					if (args.action === 'submit') {
						const entries = typeof args.evidence === 'string' ? [args.evidence] : args.evidence;
						const evidence = Array.isArray(entries) ? entries.filter((item) => typeof item === 'string' && item.trim() !== '') : [];
						if (!evidence.length && !(Array.isArray(args.artifacts) && args.artifacts.length)) return failure({ code: 'E_INVALID_ARGUMENT', message: 'at least one evidence entry is required' });
						payload.summary = args.summary === undefined ? args.body : args.summary;
						if (args.artifacts !== undefined) payload.artifacts = args.artifacts;
						if (args.verification !== undefined) payload.verification = args.verification;
						payload.evidence = evidence.map((value) => ({ kind: 'text', value }));
					}
					if (args.action === 'accept' || args.action === 'requestChanges') payload.note = typeof args.note === 'string' ? args.note : '';
					if (args.action === 'accept') {
						const checks = Array.isArray(args.checks)
							? args.checks.filter((check) => typeof check?.item === 'string' && check.item !== '' && typeof check.passed === 'boolean')
							: [];
						if (checks.length > 0) payload.checks = checks;
					}
					const type = args.action === 'requestChanges' ? 'task.request_changes' : `task.${args.action}`;
					const result = await command(type, payload);
					const updated = options.getState(exec);
					const task=result.task;
					if (task.codeDelivery && ['submit','accept','requestChanges'].includes(args.action) && !result.escalated &&
						updated.projects[pid]?.ownerMemberId !== member.id && !updated.projects[pid]?.blueprint &&
						updated.tasks[task.id]?.revision === task.revision && isBoardIdle(updated,task.id)) {
						const receipt={ok:true,event:result.event?.type,task:taskCard(updated,task),deliveryRecorded:true};
						// The ledger already owns the handoff. DSH drains concurrent steering,
						// but needs no model step just to repeat a successful terminal result.
						if (typeof exec.concludeTurn === 'function') {
							try {
								exec.concludeTurn();
								options.diag?.append?.({ev:'delivery.conclude',sessionId:exec.agent.id,taskId:task.id,action:args.action});
							} catch (error) {
								// A committed transition must never be retried as a failed call.
								options.diag?.append?.({ev:'delivery.conclude.fail',taskId:task.id,message:error.message});
							}
						}
						return receipt;
					}
					const handoff = args.action === 'claim' ? compactHandoff(updated, pid, result.task) : null;
					return {
						...(handoff ? { handoff } : {}),
						ok: true, task: taskCard(updated, result.task), event: result.event?.type ?? null,
						...(result.escalated === true ? { escalated: true, itemId: result.item.id, message: 'The rework limit was reached; wait for the user to act on the current task.' } : {}),
					};
				}
				if (args.action === 'thread') return page(exec, args, threadPage(state, args, options, exec));
				if (args.action === 'reply') {
					if (typeof args.taskId !== 'string') return failure({ code: 'E_INVALID_ARGUMENT', message: 'taskId is required' });
					if (!Number.isSafeInteger(args.baseSeq)) return failure({ code: 'E_INVALID_ARGUMENT', message: 'baseSeq is required; read thread first' });
					if (typeof args.body !== 'string' || args.body.trim() === '') return failure({ code: 'E_INVALID_ARGUMENT', message: 'body is required' });
					const result = await command('thread.post', { taskId: args.taskId, baseSeq: args.baseSeq, body: args.body });
					const missed = (result.missed ?? []).filter((entry) => entry.authorId !== member.id);
					if (missed.length === 0) return { ok: true, taskId: args.taskId, headSeq: result.thread.headSeq, entry: result.entry };
					// Late replies are accepted (concurrency in meetings is normal); bring back entries added after the read:
					// add another only if they change your conclusion; do not repeat just to "align".
					return {
						ok: true,
						taskId: args.taskId,
						headSeq: result.thread.headSeq,
						entry: result.entry,
						missed: missed.map((entry) => ({ seq: entry.seq, authorId: entry.authorId, body: entry.body.slice(0, 2000) })),
						note: `posted; ${missed.length} repl${missed.length === 1 ? 'y' : 'ies'} landed after you read the thread (shown in missed). Reply again only if they change your answer.`,
					};
				}
				if (args.action === 'say') {
					// Core model: only the project PMO speaks to the Human (main stream); members collaborate in their own Task Threads.
					const ownerId = state.projects?.[pid]?.ownerMemberId ?? state.projects?.[pid]?.ownerId;
					// #65: whoever the Human @-mentions may reply directly in the main stream for this one mention (then the right is withdrawn); otherwise only the lead speaks.
					const mentioned = ownerId === member.id ? null : unansweredMention(state.stream, member.id, pid);
					if (ownerId !== member.id && mentioned === null) return failure({ code: 'E_UNAUTHORIZED', message: 'only the Project owner (PMO) speaks in the Main stream, or a member answering the Human message that @-mentioned it; use reply in the Task Thread instead' });
					if (typeof args.body !== 'string' || args.body.trim() === '') return failure({ code: 'E_INVALID_ARGUMENT', message: 'body is required' });
					const taskIds = Array.isArray(args.taskIds) ? args.taskIds.filter((id) => typeof id === 'string' && id !== '') : [];
					const result = await command('stream.post', { body: args.body, taskIds,
						...(args.parentEventId ? {parentEventId:args.parentEventId} : {}) });
					return { ok: true, seq: result.entry?.seq ?? null };
				}
				return failure({ code: 'E_INVALID_ARGUMENT', message: `unknown action: ${String(args.action)}` });
			} catch (error) {
				return failure(error);
			}
		},
	};
}
