import { ERRORS, fail } from '../domain/errors.js';

const invalid = (message) => fail(ERRORS.INVALID_ARGUMENT, message);
const denied = () => fail(ERRORS.UNAUTHORIZED, 'The current member is not authorized to perform this action');

function bounded(value, max, field) {
	if (typeof value !== 'string' || !value.trim() || value.trim().length > max) invalid(`${field} must be 1 to ${max} characters`);
	return value.trim();
}

function keyOf(id) {
	if (typeof id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(id) || id in Object.prototype) invalid('id must be 1 to 80 letters, digits, dots, hyphens, or underscores');
	return id;
}

function own(row, actor) {
	if (actor.kind !== 'human' && row.authorId !== actor.memberId) denied();
}

function same(row, fields) {
	return Object.entries(fields).every(([key, value]) => row[key] === value);
}

export const ALWAYS_ON_COMMANDS = new Set(['timer.schedule', 'timer.cancel', 'memory.save', 'memory.forget', 'notification.queue', 'notification.cancel']);

export function alwaysOnCommand(service, command, payload) {
	const { state } = service;
	const { actor, projectId, type } = command;
	const project = state.projects[projectId];
	if (!project) fail(ERRORS.NOT_FOUND, 'Project not found');
	if (project.status === 'archived') fail(ERRORS.INVALID_STATE, 'The project is archived');
	const id = keyOf(payload.id);
	const authorId = actor.memberId ?? service.humanId();
	const human = actor.kind === 'human';
	if (!human && project.runState === 'stopped' && ['timer.schedule', 'notification.queue'].includes(type)) fail(ERRORS.INVALID_STATE, 'The project is stopped');
	const write = (event, row) => service.append(command, event, row);
	const existing = (row) => ({ result: row });
	const missing = () => fail(ERRORS.NOT_FOUND, 'Record not found');
	const conflict = () => fail(ERRORS.CONFLICT, 'That id is already used for other content');
	if (type.startsWith('timer.')) {
		const row = state.timers?.[id];
		if (type === 'timer.cancel') {
			if (!row) missing();
			own(row, actor);
			if (row.status === 'cancelled' || row.status === 'done') return existing(row);
			return write('timer/saved', { ...row, status: 'cancelled', pendingKey: null, nextDueAt: null });
		}
		const memberId = payload.memberId ?? authorId;
		if (!human && (memberId !== authorId || payload.intervalMinutes != null)) denied();
		const target = state.members[memberId];
		if (target?.kind !== 'agent' || ['retired', 'failed'].includes(target.status)) invalid('A follow-up requires an available team member');
		const dueAt = Date.parse(payload.dueAt);
		if (typeof payload.dueAt !== 'string' || !/(Z|[+-]\d\d:\d\d)$/i.test(payload.dueAt) || !Number.isFinite(dueAt)) invalid('dueAt must be an ISO time with a time zone');
		const intervalMinutes = payload.intervalMinutes ?? null;
		if (intervalMinutes !== null && (!Number.isSafeInteger(intervalMinutes) || intervalMinutes < 1 || intervalMinutes > 525600)) invalid('The recurring interval must be 1 to 525600 minutes');
		const fields = { id, memberId, authorId, body: bounded(payload.body, 2000, 'body'), dueAt, intervalMinutes };
		if (row) return same(row, fields) ? existing(row) : conflict();
		return write('timer/saved', { ...fields, nextDueAt: dueAt, pendingKey: null, status: 'scheduled' });
	}
	if (type.startsWith('memory.')) {
		const row = state.memory?.[id];
		if (row) own(row, actor);
		if (type === 'memory.forget' && !row) missing();
		const revision = row?.revision ?? 0;
		if ((payload.expectedRevision ?? 0) !== revision) fail(ERRORS.REVISION, 'Memory was updated; read it again');
		if (type === 'memory.forget') return write('memory/forgotten', { id, revision });
		const category = payload.category ?? 'progress';
		if (!['instruction', 'preference', 'progress', 'reference'].includes(category)) invalid('Unknown memory type');
		if (!human && (['instruction', 'preference'].includes(category) || row?.authorKind === 'human')) denied();
		const body = bounded(payload.body, category === 'instruction' ? 500 : 2000, 'body');
		if (category === 'instruction' && row?.category !== category && Object.values(state.memory ?? {}).filter((m) => m.category === category).length >= 8) fail(ERRORS.LIMIT, 'At most 8 standing instructions; consolidate existing instructions first');
		const previousRevision = row?.revision ?? state.forgottenMemoryRevisions?.[id] ?? 0;
		return write('memory/saved', { id, category, body, authorId, authorKind: actor.kind, revision: previousRevision + 1, updatedAt: service.now() });
	}
	const row = state.outbox?.[id];
	if (type === 'notification.cancel') {
		if (!row) missing();
		own(row, actor);
		if (row.status !== 'pending') return existing(row);
		return write('notification/saved', { ...row, status: 'cancelled' });
	}
	if (!human && project.ownerMemberId !== authorId) denied();
	const fields = { id, authorId, body: bounded(payload.body, 2000, 'body') };
	if (row) return same(row, fields) ? existing(row) : conflict();
	return write('notification/saved', { ...fields, status: 'pending', queuedAt: service.now() });
}

// A linked task already notifies its owner and assignee through thread/posted.
export function decisionReplyFields(state, item, projectId) {
	const requester = item.ref?.memberId;
	if (state.projects[projectId]?.blueprint || state.members[requester]?.kind !== 'agent') return {};
	const task = state.tasks[item.ref.taskId];
	if (task && [task.ownerId, task.assigneeId].includes(requester) && !task.tombstone && !['done', 'cancelled'].includes(task.status)) return {};
	return { answerWakeKey: `decision_answer:${projectId}:${item.id}` };
}

export function decisionReplyPlan(state, item, projectId) {
	const key = state.pendingDecisionReplies?.[item?.id];
	if (!key || item?.state !== 'resolved' || !item.decision?.body) return null;
	const memberId = item.ref?.memberId;
	const member = state.members[memberId];
	if (member?.kind !== 'agent' || ['failed', 'retired'].includes(member.status)) return null;
	const task = state.tasks[item.ref.taskId];
	const taskId = task && !task.tombstone && !['done', 'cancelled'].includes(task.status) ? task.id : null;
	return { memberId, projectId, taskId, decisionId: item.id, key, reason: 'decision_answer' };
}

// Each append commits both sides of its transition. Transport runs after the ledger lock is released.
export function collectDueWork(service, projectId) {
	return service.runExclusive(async () => {
		const project = service.state.projects[projectId];
		if (!project || project.status === 'archived' || project.runState === 'stopped') return [];
		const now = service.now();
		const command = { actor: { kind: 'system' }, projectId };
		const plans = [];
		for (const id of Object.keys(service.state.pendingDecisionReplies ?? {})) {
			const plan = decisionReplyPlan(service.state, service.state.inbox[id], projectId);
			if (plan) plans.push(plan);
		}
		for (let timer of Object.values(service.state.timers ?? {})) {
			if (timer.status !== 'scheduled') continue;
			const target = service.state.members[timer.memberId];
			if (!target || target.status === 'retired') {
				await service.append(command, 'timer/saved', { ...timer, status: 'cancelled', nextDueAt: null, pendingKey: null });
				continue;
			}
			if (target.status === 'failed') continue;
			if (!timer.pendingKey) {
				if (timer.nextDueAt === null || timer.nextDueAt > now) continue;
				const period = timer.intervalMinutes * 60000;
				const due = period ? timer.nextDueAt + Math.floor((now - timer.nextDueAt) / period) * period : timer.nextDueAt;
				timer = { ...timer, pendingKey: `timer:${projectId}:${timer.id}:${due}`, nextDueAt: period ? due + period : null };
				await service.append(command, 'timer/saved', timer);
			}
			plans.push({
				key: timer.pendingKey, timerId: timer.id, projectId, memberId: timer.memberId, reason: 'scheduled_followup',
				prompt: `Scheduled follow-up ${timer.pendingKey}. First read current progress and delivered results, then decide what this round needs to do.\n${timer.body}`,
			});
		}
		// Limit the number of messages the project posts on a single tick.
		const pending = Object.values(service.state.outbox ?? {})
			.filter((row) => row.status === 'pending')
			.sort((left, right) => left.queuedSeq - right.queuedSeq);
		for (const row of pending.slice(0, 3)) {
			if (row.authorId !== service.humanId() && (row.authorId !== project.ownerMemberId || service.state.members[row.authorId]?.status === 'retired')) {
				await service.append(command, 'notification/saved', { ...row, status: 'cancelled' });
				continue;
			}
			await service.append(command, 'stream/posted', { kind: 'milestone', authorId: row.authorId, body: row.body, notificationId: row.id });
		}
		return plans;
	});
}

export function memoryContext(state) {
	const rows = Object.values(state.memory ?? {});
	if (!rows.length) return '';
	const instructions = rows.filter((r) => r.category === 'instruction').map((r) => r.body);
	const index = rows.filter((r) => r.category !== 'instruction').sort((a,b) => b.updatedAt - a.updatedAt).slice(0, 12).map((r) => r.id);
	return [instructions.length && 'Project standing instructions\n' + instructions.join('\n'), index.length && 'Project memory (look up by id or keyword with team recall) ' + index.join(', ')].filter(Boolean).join('\n') + '\n';
}
