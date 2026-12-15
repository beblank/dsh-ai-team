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
import { taskCard } from './views.js';
import { archivedThreadEntries, isBoardIdle, isTaskBlocked, THREAD_ENTRIES_LIMIT } from '../ledger/fold.js';
import { isQaMember } from '../domain/member-profile.js';
import { reviewPairs } from '../domain/policy.js';
import { unansweredMention } from '../domain/rich-message.js';

import { taskHistory } from './task-history.js';

const BACKGROUND_ACTIONS = {
	followup: 'timer.schedule', cancelFollowup: 'timer.cancel', remember: 'memory.save', forget: 'memory.forget', notify: 'notification.queue', cancelNotification: 'notification.cancel',
};
const ACTIONS = ['tasks', 'history', 'members', 'inbox', 'recall', ...Object.keys(BACKGROUND_ACTIONS), 'plan', 'create', 'askHuman', 'member', 'evolve', 'distill', 'note', 'skill', 'claim', 'submit', 'thread', 'reply', 'accept', 'requestChanges', 'say'];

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
		guidance: '前卡记录只用于定位依据。按本卡交付标准检查实际文件、替换与新增的行和当前门禁。需原文时，以 blockedBy 中的 taskId 调用 team action=tasks 或 thread。',
	};
}

function taskPage(state, projectId, args) {
	if (args.taskId !== undefined) {
		const task = state.tasks?.[args.taskId];
		if (!task || task.tombstone || !Object.hasOwn(state.tasks, args.taskId)) return failure({ code: 'E_NOT_FOUND', message: 'task not found' });
		const card = taskCard(state, task);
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
	const tasks = page.map(task => {
		if (all.length <= TASK_PAGE_SIZE) return taskCard(state, task);
		const { id, number, title, status, ownerId, assigneeId, revision } = task;
		return { id, number, title: String(title ?? '').slice(0, 120), status, ownerId, assigneeId, revision, blocked: isTaskBlocked(state, task),
			...(task.goalPath ? { goalPath: task.goalPath, blockedBy: task.blockedBy } : {}) };
	});
	return { ok: true, projectId, scope, total: matches.length, nextOffset: offset + page.length < matches.length ? offset + page.length : null, tasks };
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
		.join('、');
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
	return {
		name: 'team',
		description: 'AI Team board. The Project owner (PMO) addresses Human in Main with say. A member @-mentioned there by Human may answer once with say. Others use task threads. The owner creates tasks with resultDefinition and ownerId. Give parallel tasks writeScopes that do not overlap and dependencies in blockedBy. Members write only within their task writeScopes and do not git commit/push. The owner commits accepted work. Use members for roster ids/names/roles, tasks for ids/revisions, recall for your notes, skills and past tasks/threads. Use askHuman for every decision question and its options. Claim before work, read the thread before replying, submit evidence before acceptance.',
		parameters: {
			type: 'object',
			properties: {
				action: { type: 'string', enum: ACTIONS, description: 'followup schedules one wake for yourself. remember/forget maintain project memory. notify queues a significant Main update (owner only).' },
				goals: {
					type: 'array', description: 'Owner: start with plan. List all requested goals in order. Each step creates one task, unlocked only after the preceding step passes review.',
					items: {
						type: 'object', required: ['title', 'steps'], properties: {
							title: { type: 'string' },
							steps: { type: 'array', items: {
								type: 'object', required: ['title', 'assigneeId', 'resultDefinition'], properties: {
									title: { type: 'string' }, assigneeId: { type: 'string' }, resultDefinition: { type: 'string' },
									writeScopes: { type: 'array', items: { type: 'string' } },
									qaRequired: { type: 'boolean' }, qaChecklist: { type: 'array', items: { type: 'string' } },
									irreversible: { type: 'boolean' },
								},
							} },
						},
					},
				},
				id: { type: 'string', description: 'Stable record id for followup, remember, notify or cancellation. Reuse on retries.' },
				dueAt: { type: 'string', description: 'ISO date and time including timezone for followup.' },
				category: { type: 'string', enum: ['progress', 'reference'], description: 'Project memory category for remember.' },
				taskId: { type: 'string', description: 'For one card with criteria, dependencies and evidence, pass the exact task id from its wake.' },
				scope: { type: 'string', enum: ['active', 'all'], description: 'Large boards default to active. Search past tasks with all and query.' },
				offset: { type: 'integer', minimum: 0, description: 'tasks: use nextOffset. thread: use returned nextPage for older entries.' },
				expectedRevision: { type: 'integer', description: 'Task revision from tasks/claim; required for claim/submit/accept/requestChanges.' },
				baseSeq: { type: 'integer', description: 'Read headSeq for reply or thread paging. Late replies return missed entries.' },
				afterSeq: { type: 'integer', description: 'Return Thread entries after this seq.' },
				summary: { type: 'string', description: 'Required submit summary (or body).' },
				evidence: { type: 'array', items: { type: 'string' }, description: 'Required for submit: list proof or paths.' },
				artifacts: {type:'array',items:{type:'string'},description:'On submit, include project-relative paths of deliverables to preserve these exact file versions for review.'},
				originRefs: {type:'array',items:{type:'string'},description:'When creating a task from an instruction or discussion, carry its originating ledger event IDs.'},
				verification: { type: 'object', description: 'For code deliveries, declare changed files relative to a full Git base commit and/or named gates from one pwsh/bash run in the project root. Print NAME=PASS or NAME=FAIL. Submit the observed exitCode even when nonzero. QA sees the independent comparison.',
					properties: {
						base: { type: 'string' }, files: { type: 'array', items: { type: 'string' } },
						reports: { type: 'array', items: { type: 'string' }, description: 'Final UTF-8 report paths relative to workspace, including Git-ignored reports. Current HEAD, named gates and exit codes in the report are checked.' },
						gates: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, result: { enum: ['PASS', 'FAIL'], type: 'string' } }, required: ['name', 'result'] } },
						exitCode: { type: 'integer' },
					} },
				note: { type: 'string', description: 'Acceptance or changes-requested note.' },
				body: { type: 'string', description: 'Thread reply body, or the Main stream message for say.' },
				taskIds: { type: 'array', items: { type: 'string' }, description: 'Task ids to show as cards under a say message.' },
				parentEventId: {type:'string',description:'When using say to answer a human message, pass its originating ledger event ID from the wake.'},
				title: { type: 'string', description: 'Task title for create; decision title for askHuman.' },
				resultDefinition: { type: 'string', description: 'Acceptance definition for create.' },
				ownerId: { type: 'string', description: 'Accountable owner id from members for create; defaults to you.' },
				assigneeId: { type: 'string', description: 'Optional assignee id from members for create.' },
				qaRequired: { type: 'boolean', description: 'Require a QA member to accept this task.' },
				qaChecklist: { type: 'array', items: { type: 'string' }, description: 'Required checks. Use an exact item like GATE BUILD=PASS or GATE EXIT=0 for mandatory measured results.' },
				allowDuplicate: { type: 'boolean', description: 'Set true only when an identical active Task is intentionally required.' },
				writeScopes: { type: 'array', items: { type: 'string' }, description: 'Workspace-relative files/directories for create. An overlapping in-progress write scope blocks claim.' },
				blockedBy: { type: 'array', items: { type: 'string' }, description: 'For create: task ids that must be done before this task can be claimed.' },
				checks: {
					type: 'array',
					description: 'Acceptance checks for accept; include every qaChecklist item with passed=true/false.',
					items: {
						type: 'object',
						properties: {
							item: { type: 'string', description: 'Exact qaChecklist item.' },
							passed: { type: 'boolean' },
						},
						required: ['item', 'passed'],
					},
				},
				questions: {
					type: 'array',
					description: 'All decisions requiring Human input.',
					items: {
						type: 'object',
						properties: {
							text: { type: 'string', description: 'The question.' },
							options: { type: 'array', items: { type: 'string' }, description: 'Optional answer choices.' },
							recommendation: { type: 'string', description: 'Optional recommended answer.' },
							blocking: { type: 'string', description: 'What this decision blocks.' },
						},
						required: ['text'],
					},
				},
				decisionType: { type: 'string', enum: ['routine', 'human'], description: 'For pilot askHuman: routine for reversible choices with concrete options; human for facts and approvals.' },
				personality: { type: 'string', description: 'New working personality for evolve/distill. Plain Chinese a newcomer can read: general ways of working, no team code words, coined abbreviations or task-specific numbers.' },
				reason: { type: 'string', description: 'Why the personality changed.' },
				memberId: { type: 'string', description: 'Target member for member/distill/note/skill.' },
				text: { type: 'string', description: 'Note text, in plain Chinese a newcomer can read: say what happened and what to do next; no team code words or coined abbreviations.' },
				query: { type: 'string', description: 'Search recall, tasks, or thread text. For a thread search at an earlier read head, pass baseSeq.' },
				skill: { type: 'string', description: 'Skill name to add.' },
			},
			required: ['action'],
			additionalProperties: false,
		},
		output: {
			schema: { type: 'object', additionalProperties: true },
			render(args, value) {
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
				if (Object.hasOwn(BACKGROUND_ACTIONS, args.action)) {
					const { id, body, dueAt, category, expectedRevision } = args;
					const result = await command(BACKGROUND_ACTIONS[args.action], { id, body, dueAt, category, expectedRevision });
					return { ok: true, record: result.result };
				}
				if (args.action === 'tasks') return taskPage(state, pid, args);
				if (args.action === 'history') {
					const records = taskHistory(options.getEvents?.(exec) ?? [], state, args.taskId);
					if (!records) return failure({code:'E_NOT_FOUND',message:'task not found'});
					const offset = args.offset ?? 0;
					if (!Number.isSafeInteger(offset) || offset<0) return failure({code:'E_INVALID_ARGUMENT',message:'invalid offset'});
					const end = Math.max(0,records.length-offset);
					return {ok:true,taskId:args.taskId,total:records.length,nextOffset:end>10?offset+10:null,
						events:records.slice(Math.max(0,end-10),end).map(e=>({...e,text:excerpt(e.text,1000)}))};
				}
				if (args.action === 'members') {
					// 开发↔验收配对：每位开发的验收搭档（lib/domain/policy.js reviewPairs），派活和验收都按它来。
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
						return failure({ code: 'E_INVALID_STATE', message: '开工先用 action=plan 提交 goals，列明每个目标的 steps、执行人和验收标准。' });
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
						title: typeof args.title === 'string' && args.title.trim() !== '' ? args.title.trim() : '需要你决策',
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
				if (args.action === 'claim' || args.action === 'submit' || args.action === 'accept' || args.action === 'requestChanges') {
					if (typeof args.taskId !== 'string' || args.taskId === '') return failure({ code: 'E_INVALID_ARGUMENT', message: 'taskId is required' });
					if (!Number.isSafeInteger(args.expectedRevision)) return failure({ code: 'E_INVALID_ARGUMENT', message: 'expectedRevision is required; read tasks first' });
					const payload = { taskId: args.taskId, expectedRevision: args.expectedRevision };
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
					const handoff = args.action === 'claim' ? compactHandoff(updated, pid, result.task) : null;
					return {
						...(handoff ? { handoff } : {}),
						ok: true, task: taskCard(updated, result.task), event: result.event?.type ?? null,
						...(result.escalated === true ? { escalated: true, itemId: result.item.id, message: '返工达到上限，请等用户操作当前任务。' } : {}),
					};
				}
				if (args.action === 'thread') return threadPage(state, args, options, exec);
				if (args.action === 'reply') {
					if (typeof args.taskId !== 'string') return failure({ code: 'E_INVALID_ARGUMENT', message: 'taskId is required' });
					if (!Number.isSafeInteger(args.baseSeq)) return failure({ code: 'E_INVALID_ARGUMENT', message: 'baseSeq is required; read thread first' });
					if (typeof args.body !== 'string' || args.body.trim() === '') return failure({ code: 'E_INVALID_ARGUMENT', message: 'body is required' });
					const result = await command('thread.post', { taskId: args.taskId, baseSeq: args.baseSeq, body: args.body });
					const missed = (result.missed ?? []).filter((entry) => entry.authorId !== member.id);
					if (missed.length === 0) return { ok: true, taskId: args.taskId, headSeq: result.thread.headSeq, entry: result.entry };
					// 迟到的回帖照收（会议里并发是常态），把读取之后新增的发言带回去：
					// 只有它们改变了你的结论才再补一条，不要为了「对齐」重复发言。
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
					// 核心模型：只有项目 PMO 面向 Human 说话（主对话）；成员在各自 Task Thread 里协作。
					const ownerId = state.projects?.[pid]?.ownerMemberId ?? state.projects?.[pid]?.ownerId;
					// #65：Human @ 了谁，谁就能在主对话直接回这一次点名（回完即收回）；其余时候只有负责人说话。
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
