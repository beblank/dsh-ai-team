/**
 * Pure fold: fold ledger events into the minimal projection state.
 *
 * Constraints (03 §5.1 / §6.4):
 * - Pure functions: no I/O, no business errors; unknown events return the original reference.
 * - Replaying the same event is idempotent: state.lastSeq is monotonic; events with seq <= lastSeq are ignored.
 * - Task changes stack a revision CAS: stale events with payload.revision <= task.revision do not change state.
 * - Task fields align with 02 §8; claimHistory is append-only and only claims enter (INV-07).
 *
 * Both payload shapes are supported:
 * 1. Flat fields (03 §6.3 command layer): `{taskId, revision, ...}`.
 * 2. Snapshot fields (lib/host/service.js and lib/domain/*): `{task}` / `{entry}` / `{item}`
 *    / `{project}` / `{member}`. Snapshot shape takes priority, so events written by the host service can be
 *    replayed directly by this fold into UI-readable state.
 *
 * State shape (pure JSON, writable as a whole into checkpoint.state):
 * {
 *   lastSeq, lastHash,
 *   projects: { [projectId]: Project },
 *   members:  { [memberId]: Member },
 *   tasks:    { [taskId]: Task },
 *   threads:  { [taskId]: Thread },
 *   inbox:    { [itemId]: InboxItem },
 *   stream:   StreamEntry[],
 *   followers:{ [taskId]: memberId[] },
 *   humanMemberId: string|null
 * }
 *
 * Task keeps both `accountableOwnerId` (03 terminology) and `ownerId` (domain-layer consumption alias),
 * kept in sync by this file.
 */

import { GENESIS_HASH, isPlainObject } from './events.js';
import { isReviewCandidate } from '../domain/policy.js';
import { normalizeAttachments } from '../domain/rich-message.js';
import { reminderReceiptPatch } from '../domain/task-reminder.js';

/**
 * Projection state version; must increment when fold semantics change (03 §6.4).
 *
 * v3: `task/taken-over` no longer writes claimHistory (INV-07), and `project/owner-changed`
 * also updates ownerId. Old checkpoints (v2) with the old semantics must be discarded and refolded,
 * otherwise after upgrade "the previous owner still passes isLead" and "the takeover successor is still excluded from reviewer candidates" are
 * kept permanently by zero-tail acceptance.
 *
 * v4: added bounded-autonomy projection `pmoFreeWave` / `pmoRoundsUsed` / `pmoCapped` (see applyEvent);
 * old checkpoints lack these fields, so discard and refold.
 *
 * v5: `team/host-bound` marks existing-session members routeStale when switching the PMO session (one PMO per project).
 *
 * v6: added `pmoNews` (see applyEvent): after the PMO has seen an empty board, no timed advancement without new progress.
 *
 * v7: bookkeeping events the plugin records internally with Human identity (session bind / activation failure / personality distill) no longer count as
 * Human intent — they previously reset the PMO budget on every restart and triggered an advancement.
 *
 * v8: Human settings changes (member profile / member model / PMO settings) do not count as Human intent (#18: in real il2c ledgers
 * such edits were 1/4 of Human-intent events, zeroing the autonomous continuation budget each time).
 *
 * v9: multiple changes in the same roster draft replay from one event. Old checkpoints do not recognize that event.
 * v10: card creation in the same task draft replays from one event.
 */
// v14 replays old projects: when unconfigured, compact handoff is on; explicit disable is restored from the original ledger event.
// v16 member-directed conversation does not reset the PMO budget; startup receipts keep in-flight model switching.
export const FOLD_STATE_VERSION = 16;

export const ROSTER_BATCH_EVENT = 'project/roster-adjusted';
export const TASK_BATCH_EVENT = 'project/tasks-confirmed';
export const GOAL_PLAN_EVENT = 'project/goals-planned';
const DRAFT_CHANGE_TYPES = new Map([
	[GOAL_PLAN_EVENT, new Set(['task/created'])],
	[ROSTER_BATCH_EVENT, new Set(['project/member-added', 'member/profile-updated', 'task/taken-over', 'member/left-team'])],
	[TASK_BATCH_EVENT, new Set(['task/created', 'task/assigned'])],
]);

export function isDraftChange(batchType, change) {
	return isPlainObject(change) && DRAFT_CHANGE_TYPES.get(batchType)?.has(change.type) === true && isPlainObject(change.payload);
}

export function draftChanges(event) {
	const changes = event.payload?.changes;
	const authorized = event.actor?.kind === 'human' || (event.type === GOAL_PLAN_EVENT && event.actor?.kind === 'agent');
	return authorized && Array.isArray(changes) && changes.length > 0 && changes.every((change) => isDraftChange(event.type, change))
		? changes : null;
}

/**
 * Projection caps: under large/long-iteration ledgers, stream and each Thread's entries do not grow unbounded with events
 * (they are display projections only; full history is in ledger events and can be replayed on demand).
 * Monotonic headSeq/seq counts are unaffected; reply baselines and deduplication still hold.
 */
export const STREAM_TAIL_LIMIT = 500;
export const THREAD_ENTRIES_LIMIT = 500;

export const TASK_STATUS = Object.freeze({
	PENDING: 'pending',
	IN_PROGRESS: 'in_progress',
	PENDING_ACCEPTANCE: 'pending_acceptance',
	DONE: 'done',
	CANCELLED: 'cancelled',
	/** 02 §8.8 #5 tombstone; the domain layer task.js also treats it as a terminal value. */
	DELETED: 'deleted',
});

export const MEMBER_STATUS = Object.freeze({
	PROVISIONING: 'provisioning',
	RUNNING: 'running',
	IDLE: 'idle',
	FAILED: 'failed',
	RETIRED: 'retired',
});

const TASK_STATUS_VALUES = new Set(Object.values(TASK_STATUS));
const MEMBER_STATUS_VALUES = new Set(Object.values(MEMBER_STATUS));
const STREAM_KIND_VALUES = new Set([
	'human_message',
	'task_card',
	'acceptance',
	'handoff',
	'blocked_recovery',
	'milestone',
]);

const DISPOSITION_TO_STATE = Object.freeze({
	read: 'read',
	done: 'done',
	resolved: 'resolved',
	dismissed: 'dismissed',
	superseded: 'superseded',
});

const TERMINAL_INBOX_STATES = new Set(['done', 'resolved', 'dismissed', 'superseded']);

function emptyState() {
	return {
		lastSeq: 0,
		lastHash: GENESIS_HASH,
		projects: {},
		members: {},
		tasks: {},
		threads: {},
		inbox: {},
		stream: [],
		streamTotal: 0,
		followers: {},
		humanMemberId: null,
	};
}

/** New empty projection state (returns a new object each time, avoiding shared mutable state in tests/callers). */
export function initialState() {
	return emptyState();
}

function isEventLike(event) {
	return (
		isPlainObject(event) &&
		typeof event.type === 'string' &&
		Number.isSafeInteger(event.seq) &&
		event.seq > 0
	);
}

function advance(state, event, patch = {}) {
	return {
		...state,
		...patch,
		lastSeq: event.seq,
		lastHash: typeof event.hash === 'string' ? event.hash : state.lastHash,
	};
}

function textOr(value, fallback) {
	return typeof value === 'string' ? value : fallback;
}

function stringOrNull(value) {
	return typeof value === 'string' ? value : null;
}

function intOr(value, fallback) {
	return Number.isSafeInteger(value) ? value : fallback;
}

function intOrNull(value) {
	return Number.isSafeInteger(value) ? value : null;
}

function stringArray(value) {
	return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];
}

function actorMemberId(event) {
	const memberId = event?.actor?.memberId;
	return typeof memberId === 'string' ? memberId : null;
}

function actorIsHuman(event) {
	return event?.actor?.kind === 'human';
}

function nextRevision(task, payload) {
	if (Number.isSafeInteger(payload.revision) && payload.revision > 0) return payload.revision;
	return task.revision + 1;
}

function makeProject(payload, event) {
	const source = isPlainObject(payload.project) ? payload.project : payload;
	const owner = textOr(source.ownerId, textOr(source.ownerMemberId, null));
	return {
		id: textOr(source.id, event.projectId),
		name: textOr(source.name, ''),
		goal: textOr(source.goal, ''),
		ownerId: owner,
		ownerMemberId: owner,
		ownerName: stringOrNull(source.ownerName),
		workspacePath: stringOrNull(source.workspacePath),
		pmoAuto: source.pmoAuto !== false,
		compactHandoff: source.compactHandoff !== false,
		status: textOr(source.status, 'active'),
		createdAt: intOr(source.createdAt, event.at),
		archivedAt: null,
		...(isPlainObject(source.blueprint) ? { blueprint: source.blueprint } : {}),
	};
}

function avatarOr(value, fallback) {
	if (!isPlainObject(value)) return fallback;
	const pick = (key) => (typeof value[key] === 'string' && value[key] !== '' ? value[key] : null);
	const avatar = { gender: pick('gender'), age: pick('age'), race: pick('race') };
	if (!(avatar.gender && avatar.age && avatar.race)) return fallback;
	const art = pick('art');
	return art ? { ...avatar, art } : avatar;
}

function makeMember(payload, event, existing) {
	const source = isPlainObject(payload.member) ? payload.member : payload;
	const kind = source.kind === 'human' || source.kind === 'agent' ? source.kind : existing?.kind ?? 'agent';
	const status = MEMBER_STATUS_VALUES.has(source.status)
		? source.status
		: existing?.status ?? MEMBER_STATUS.PROVISIONING;
	return {
		id: textOr(source.id, textOr(source.memberId, existing?.id ?? null)),
		name: textOr(source.name, existing?.name ?? textOr(source.memberId, '')),
		kind,
		role: textOr(source.role, existing?.role ?? ''),
		// Source team and duty (teams/<team>/team.yml); null for old members, infer duty from the role text.
		team: stringOrNull(source.team) ?? existing?.team ?? null,
		// Which talent from the talent market and which version (talents/<talent>/talent.yml).
		talent: stringOrNull(source.talent) ?? existing?.talent ?? null,
		talentVersion: stringOrNull(source.talentVersion) ?? existing?.talentVersion ?? null,
		// Avatar parameters { gender, age, race } (lib/domain/avatar.js); if absent use the source talent or the default drawing.
		avatar: avatarOr(source.avatar, existing?.avatar ?? null),
		duty: ['lead', 'qa', 'executor'].includes(source.duty) ? source.duty : existing?.duty ?? null,
		status,
		preset: stringOrNull(source.preset),
		model: stringOrNull(source.model),
		workspace: stringOrNull(source.workspace),
		projectId: stringOrNull(source.projectId) ?? stringOrNull(payload.projectId),
		sessionId: stringOrNull(source.sessionId),
		memoryRef: stringOrNull(source.memoryRef),
		notesRef: stringOrNull(source.notesRef),
		personality: textOr(source.personality, existing?.personality ?? ''),
		notes: stringArray(source.notes).length > 0 ? stringArray(source.notes) : existing?.notes ?? [],
		skills: stringArray(source.skills).length > 0 ? stringArray(source.skills) : existing?.skills ?? [],
		profileVersion: intOr(source.profileVersion, existing?.profileVersion ?? 1),
		profileUpdatedAt: intOrNull(source.profileUpdatedAt) ?? existing?.profileUpdatedAt ?? null,
		distillVersion: intOr(source.distillVersion, existing?.distillVersion ?? 0),
		distilledAt: intOrNull(source.distilledAt) ?? existing?.distilledAt ?? null,
		talentPool: source.talentPool === true || existing?.talentPool === true,
		leftTeamAt: intOrNull(source.leftTeamAt) ?? existing?.leftTeamAt ?? null,
		createdAt: intOr(source.createdAt, existing?.createdAt ?? event.at),
		retiredAt: intOrNull(source.retiredAt) ?? existing?.retiredAt ?? null,
	};
}

function makeTask(payload, event) {
	const source = isPlainObject(payload.task) ? payload.task : payload;
	const owner = textOr(
		source.accountableOwnerId,
		textOr(source.ownerId, textOr(source.createdBy, actorMemberId(event))),
	);
	const status = TASK_STATUS_VALUES.has(source.status) ? source.status : TASK_STATUS.PENDING;
	return {
		id: textOr(source.id, textOr(source.taskId, null)),
		number: intOr(source.number, null),
		title: textOr(source.title, ''),
		description: textOr(source.description, ''),
		status,
		revision: intOr(source.revision, 1),
		// 03 field name and domain-layer consumption alias, always kept in sync.
		accountableOwnerId: owner === '' ? null : owner,
		ownerId: owner === '' ? null : owner,
		assigneeId: stringOrNull(source.assigneeId),
		reviewerId: stringOrNull(source.reviewerId),
		blockedBy: stringArray(source.blockedBy),
		...(source.goalPath ? { goalPath: source.goalPath } : {}),
		writeScopes: stringArray(source.writeScopes),
		claimHistory: stringArray(source.claimHistory),
		reviewRound: intOr(source.reviewRound, 0),
		resultDefinition: textOr(source.resultDefinition, textOr(source.doneCriteria, '')),
		evidence: Array.isArray(source.evidence) ? [...source.evidence] : [],
		summary: typeof source.summary === 'string' ? source.summary : null,
		humanExecuted: source.humanExecuted === true,
		irreversible: source.irreversible === true,
		qaRequired: source.qaRequired === true,
		...(source.codeDelivery === true ? { codeDelivery: true } : {}),
		qaChecklist: stringArray(source.qaChecklist),
		qaChecks: Array.isArray(source.qaChecks) ? [...source.qaChecks] : [],
		sourceMessageId: stringOrNull(source.sourceMessageId),
		resultRef: stringOrNull(source.resultRef),
		originRefs: stringArray(source.originRefs),
		...(isPlainObject(source.blueprintRun) ? { blueprintRun: source.blueprintRun } : {}),
		createdBy: textOr(source.createdBy, actorMemberId(event)),
		createdAt: intOr(source.createdAt, event.at),
		updatedAt: intOr(source.updatedAt, event.at),
		claimedAt: intOrNull(source.claimedAt),
		releasedAt: intOrNull(source.releasedAt),
		assignedAt: intOrNull(source.assignedAt),
		submittedAt: intOrNull(source.submittedAt),
		acceptedAt: intOrNull(source.acceptedAt),
		cancelledAt: intOrNull(source.cancelledAt),
		deletedAt: intOrNull(source.deletedAt),
		reopenedAt: intOrNull(source.reopenedAt),
		reopenedFrom: stringOrNull(source.reopenedFrom),
		releaseReason: null,
		cancelReason: null,
		deleteReason: null,
		reopenReason: null,
		tombstone: source.tombstone === true || status === TASK_STATUS.DELETED,
		lastReview: null,
	};
}

function reviewRecord(task, payload, event, verdict, round) {
	return {
		round,
		verdict,
		note: stringOrNull(payload.note),
		reviewerId: textOr(payload.reviewerId, actorMemberId(event)),
		selfExecuted: payload.selfExecuted === true,
		at: event.at,
	};
}

function applyTaskEvent(state, event, payload) {
	const taskId = textOr(payload.taskId, textOr(payload.id, null));
	if (taskId === null) return advance(state, event);
	const task = state.tasks[taskId];
	if (!task) return advance(state, event);
	if (task.tombstone) return advance(state, event);

	const revision = nextRevision(task, payload);
	// CAS: stale revisions (including the later of two concurrent claims) must not overwrite the current projection.
	if (revision <= task.revision) return advance(state, event);

	const patch = (nextTask) => {
		const next = advance(state, event, { tasks: { ...state.tasks, [taskId]: nextTask } });
		if (state.nudgeReceipts?.[taskId]) {
			next.nudgeReceipts = { ...state.nudgeReceipts };
			delete next.nudgeReceipts[taskId];
		}
		return next;
	};

	switch (event.type) {
		case 'task/claimed': {
			const assigneeId = stringOrNull(payload.assigneeId);
			if (assigneeId === null || task.status !== TASK_STATUS.PENDING) return advance(state, event);
			// Pre-assignment (assignee already set) permits claiming only by the same person; claiming is rejected after assignment to someone else.
			if (task.assigneeId !== null && task.assigneeId !== assigneeId) return advance(state, event);

			const history = [...task.claimHistory];
			const incoming = stringArray(payload.claimHistory);
			for (const memberId of incoming.length > 0 ? incoming : [assigneeId]) {
				if (!history.includes(memberId)) history.push(memberId);
			}
			if (!history.includes(assigneeId)) history.push(assigneeId);

			return patch({
				...task,
				status: TASK_STATUS.IN_PROGRESS,
				assigneeId,
				revision,
				claimedAt: event.at,
				updatedAt: event.at,
				// Only claims enter claimHistory; append-only, never cleared, and a repeated claim by the same member is recorded once.
				claimHistory: history,
			});
		}

		case 'task/released': {
			if (task.status !== TASK_STATUS.IN_PROGRESS) return advance(state, event);
			if (typeof payload.assigneeId === 'string' && payload.assigneeId !== task.assigneeId) {
				return advance(state, event);
			}
			return patch({
				...task,
				status: TASK_STATUS.PENDING,
				assigneeId: null,
				revision,
				releasedAt: event.at,
				releaseReason: stringOrNull(payload.reason),
				updatedAt: event.at,
			});
		}

		case 'task/assigned': {
			const assigneeId = stringOrNull(payload.assigneeId);
			if (assigneeId === null) return advance(state, event);
			if (task.status !== TASK_STATUS.PENDING && task.status !== TASK_STATUS.IN_PROGRESS) {
				return advance(state, event);
			}
			// Pre-assignment does not change state (lib/domain/task.js:assignTask); it enters in_progress only after claim.
			const released = task.status === TASK_STATUS.IN_PROGRESS && task.assigneeId != null && payload.releasedBy === task.assigneeId;
			return patch({
				...task,
				...(released ? {status:TASK_STATUS.PENDING, claimedAt:null} : {}),
				assigneeId,
				revision,
				assignedAt: event.at,
				updatedAt: event.at,
				// Assignment is not claiming (INV-07); claimHistory / humanExecuted are unchanged.
			});
		}

		case 'task/submitted': {
			if (task.status !== TASK_STATUS.IN_PROGRESS) return advance(state, event);
			return patch({
				...task,
				status: TASK_STATUS.PENDING_ACCEPTANCE,
				revision,
				summary: stringOrNull(payload.summary) ?? task.summary,
				evidence: Array.isArray(payload.evidence) ? [...payload.evidence] : task.evidence,
				...(payload.verification ? { verification: payload.verification } : {}),
				resultRef: stringOrNull(payload.resultRef) ?? task.resultRef,
				reviewerId: null,
				...(Object.hasOwn(payload, 'reviewTargetId') ? { reviewTargetId: stringOrNull(payload.reviewTargetId), submittedSeq:event.seq } : {}),
				// reviewRound increments on acceptance conclusions (accept / changes), not on submission.
				humanExecuted: task.humanExecuted || actorIsHuman(event),
				submittedAt: event.at,
				updatedAt: event.at,
				lastReview: null,
			});
		}

		case 'task/changes-requested':
		case 'review/changes-requested': {
			if (task.status !== TASK_STATUS.PENDING_ACCEPTANCE) return advance(state, event);
			const reviewerId = textOr(payload.reviewerId, actorMemberId(event));
			const round = intOr(payload.round, task.reviewRound + 1);
			return patch({
				...task,
				status: TASK_STATUS.IN_PROGRESS,
				revision,
				reviewerId,
				reviewRound: round,
				lastReview: reviewRecord(task, payload, event, 'changes_requested', round),
				updatedAt: event.at,
			});
		}

		case 'task/accepted':
		case 'review/accepted':
		case 'review/human_self_accept': {
			if (task.status !== TASK_STATUS.PENDING_ACCEPTANCE) return advance(state, event);
			const reviewerId = textOr(payload.reviewerId, actorMemberId(event));
			const round = intOr(payload.round, task.reviewRound + 1);
			const selfExecuted =
				payload.selfExecuted === true || event.type === 'review/human_self_accept';
			return patch({
				...task,
				status: TASK_STATUS.DONE,
				revision,
				reviewerId,
				reviewRound: round,
				acceptedAt: event.at,
				updatedAt: event.at,
				humanExecuted: task.humanExecuted || selfExecuted,
				qaChecks: Array.isArray(payload.qaChecks) ? payload.qaChecks : task.qaChecks ?? [],
				lastReview: reviewRecord(task, payload, event, 'accepted', round),
			});
		}

		case 'task/cancelled': {
			if (
				task.status !== TASK_STATUS.PENDING &&
				task.status !== TASK_STATUS.IN_PROGRESS &&
				task.status !== TASK_STATUS.PENDING_ACCEPTANCE
			) {
				return advance(state, event);
			}
			return patch({
				...task,
				status: TASK_STATUS.CANCELLED,
				revision,
				cancelledAt: event.at,
				cancelReason: stringOrNull(payload.reason),
				updatedAt: event.at,
			});
		}

		case 'task/reopened': {
			if (task.status !== TASK_STATUS.DONE && task.status !== TASK_STATUS.PENDING_ACCEPTANCE) {
				return advance(state, event);
			}
			let target;
			if (payload.status === TASK_STATUS.PENDING || payload.status === TASK_STATUS.IN_PROGRESS) {
				// When the command layer has checked assignee validity, payload is authoritative (lib/domain/task.js).
				target = payload.status;
			} else {
				const assignee = task.assigneeId === null ? null : state.members[task.assigneeId];
				const assigneeValid =
					task.assigneeId !== null &&
					assignee !== undefined &&
					assignee !== null &&
					assignee.status !== MEMBER_STATUS.RETIRED;
				target = assigneeValid ? TASK_STATUS.IN_PROGRESS : TASK_STATUS.PENDING;
			}
			return patch({
				...task,
				status: target,
				assigneeId: target === TASK_STATUS.PENDING ? null : task.assigneeId,
				revision,
				reopenedAt: event.at,
				reopenedFrom: task.status,
				reopenReason: stringOrNull(payload.reason),
				updatedAt: event.at,
			});
		}

		case 'task/taken-over': {
			const to = textOr(payload.toMemberId, null);
			if (to === null) return advance(state, event);
			// INV-07: only claim enters claimHistory. Takeover once wrote the successor into it, and
			// isReviewCandidate excludes everyone in claimHistory — so the successor was permanently
			// ineligible to accept the card under their own name. Takeover facts are recorded by takeoverHistory.
			const takeoverHistory = Array.isArray(task.takeoverHistory) ? task.takeoverHistory : [];
			return patch({
				...task,
				accountableOwnerId: to,
				ownerId: to,
				assigneeId: to,
				takeoverHistory: [...takeoverHistory, {
					from: textOr(payload.fromMemberId, task.assigneeId ?? task.ownerId ?? null),
					to,
					at: event.at,
					reason: textOr(payload.reason, ''),
				}],
				revision,
				updatedAt: event.at,
			});
		}

		case 'task/reassigned': {
			const to = textOr(payload.to, textOr(payload.accountableOwnerId, null));
			if (to === null) return advance(state, event);
			if (
				task.status !== TASK_STATUS.PENDING &&
				task.status !== TASK_STATUS.IN_PROGRESS &&
				task.status !== TASK_STATUS.PENDING_ACCEPTANCE
			) {
				return advance(state, event);
			}
			return patch({
				...task,
				accountableOwnerId: to,
				ownerId: to,
				revision,
				updatedAt: event.at,
			});
		}

		case 'task/deleted': {
			// 02 §8.8 #5: deleted is a delete event + tombstone, not a sixth storage state; status keeps five values.
			// delete is allowed only for "never-claimed pending"; pre-assigned (assignee non-empty) cards are still deletable.
			if (task.status !== TASK_STATUS.PENDING || task.claimHistory.length > 0) {
				return advance(state, event);
			}
			return patch({
				...task,
				status: task.status,
				tombstone: true,
				revision,
				deletedAt: event.at,
				deleteReason: stringOrNull(payload.reason),
				updatedAt: event.at,
			});
		}

		default:
			return state;
	}
}

function threadEntry(event, payload, previousHead) {
	const source = isPlainObject(payload.entry) ? payload.entry : payload;
	return {
		seq: Number.isSafeInteger(source.seq) && source.seq > 0 ? source.seq : previousHead + 1,
		baseSeq: intOr(source.baseSeq, previousHead),
		authorId: textOr(source.authorId, actorMemberId(event)),
		body: textOr(source.body, ''),
		refs: stringArray(source.refs),
		kind: textOr(source.kind, 'discussion'),
		at: intOr(source.at, event.at),
		eventId: event.id,
	};
}

// Rebuild a single thread on demand for pages older than the projection's retained tail.
export function archivedThreadEntries(events, taskId, after, through) {
	const entries = new Map();
	let head = 0;
	for (const event of events) {
		if (event.type !== 'thread/posted' || event.payload?.taskId !== taskId) continue;
		const entry = threadEntry(event, event.payload, head);
		head = Math.max(head, entry.seq);
		if (entry.seq > after && entry.seq <= through && !entries.has(entry.seq)) entries.set(entry.seq, entry);
	}
	return [...entries.values()].sort((a, b) => a.seq - b.seq);
}

function applyThreadPosted(state, event, payload) {
	const taskId = stringOrNull(payload.taskId);
	if (taskId === null) return advance(state, event);
	const previous = state.threads[taskId] ?? { taskId, headSeq: 0, lastAuthorId: null, lastAt: null, entries: [] };
	const entry = threadEntry(event, payload, previous.headSeq);
	const entrySeq = entry.seq;
	if (previous.entries.some(item => item.seq === entrySeq)) return advance(state, event);

	// Thread entry seq is monotonically increasing (dedupe already blocks same seq), so append directly; only manually out-of-order replay
	// falls back to insertion sort. entries is capped by THREAD_ENTRIES_LIMIT while headSeq remains monotonic.
	const lastEntry = previous.entries[previous.entries.length - 1];
	let entries = lastEntry !== undefined && lastEntry.seq > entrySeq
		? [...previous.entries, entry].sort((left, right) => left.seq - right.seq)
		: [...previous.entries, entry];
	if (entries.length > THREAD_ENTRIES_LIMIT) entries = entries.slice(entries.length - THREAD_ENTRIES_LIMIT);
	const headEntry = entries[entries.length - 1];
	const headSeq = Math.max(previous.headSeq, entrySeq, headEntry.seq);
	const thread = {
		taskId,
		headSeq,
		lastAuthorId: headEntry.authorId,
		lastAt: headEntry.at,
		entries,
	};
	return advance(state, event, { threads: { ...state.threads, [taskId]: thread } });
}

function applyInboxCreated(state, event, payload) {
	const source = isPlainObject(payload.item) ? payload.item : payload;
	const itemId = textOr(source.id, textOr(source.itemId, null));
	if (itemId === null || state.inbox[itemId] !== undefined) return advance(state, event);

	const item = {
		id: itemId,
		memberId: stringOrNull(source.memberId),
		type: stringOrNull(source.type),
		ref: source.ref ?? null,
		requiresDecision: source.requiresDecision === true,
		state: textOr(source.state, 'unread'),
		createdAt: intOr(source.createdAt, event.at),
		ackedAt: intOrNull(source.ackedAt),
		disposition: stringOrNull(source.disposition),
		decision: source.decision ?? null,
	};
	return advance(state, event, { inbox: { ...state.inbox, [itemId]: item } });
}

function applyInboxAcked(state, event, payload) {
	const itemId = stringOrNull(payload.itemId);
	if (itemId === null) return advance(state, event);
	const item = state.inbox[itemId];
	if (!item) return advance(state, event);
	// Each InboxItem has at most one terminal state (A-INV-09).
	if (TERMINAL_INBOX_STATES.has(item.state)) return advance(state, event);
	if (
		typeof payload.memberId === 'string' &&
		typeof item.memberId === 'string' &&
		payload.memberId !== item.memberId
	) {
		return advance(state, event);
	}

	const disposition = textOr(payload.disposition, 'read');
	const nextState = textOr(payload.state, DISPOSITION_TO_STATE[disposition] ?? null);
	if (nextState === null) return advance(state, event);

	const next = {
		...item,
		state: nextState,
		disposition,
		decision: payload.decision ?? item.decision,
		ackedAt: intOr(payload.at, event.at),
	};
	return advance(state, event, {
		inbox: { ...state.inbox, [itemId]: next },
		...(nextState === 'resolved' && typeof payload.answerWakeKey === 'string'
			? { pendingDecisionReplies: { ...state.pendingDecisionReplies, [itemId]: payload.answerWakeKey } } : {}),
	});
}

function applyStreamPosted(state, event, payload) {
	if (state.stream.some((entry) => entry.seq === event.seq)) return advance(state, event);
	const entry = {
		seq: event.seq,
		id: event.id,
		projectId: event.projectId,
		kind: STREAM_KIND_VALUES.has(payload.kind) ? payload.kind : 'human_message',
		authorId: textOr(payload.authorId, actorMemberId(event)),
		authorKind: stringOrNull(event.actor?.kind),
		body: stringOrNull(payload.body),
		refs: stringArray(payload.refs),
		taskIds: stringArray(payload.taskIds),
		parentEventId: stringOrNull(payload.parentEventId),
		at: event.at,
		// #65: image/file references and @members; old events lack these two fields and they also do not appear in the projection.
		...(Array.isArray(payload.attachments) && payload.attachments.length > 0 ? { attachments: normalizeAttachments(payload.attachments) } : {}),
		...(stringArray(payload.mentions).length > 0 ? { mentions: stringArray(payload.mentions) } : {}),
	};
	// Events arrive in increasing seq (applyEvent already blocks seq <= lastSeq) so simply append;
	// only manually constructed out-of-order replay needs insertion sort, detected by comparing the tail. The projection is capped by
	// STREAM_TAIL_LIMIT: full history is in the ledger and can be replayed.
	const last = state.stream[state.stream.length - 1];
	let stream = last !== undefined && last.seq > event.seq
		? [...state.stream, entry].sort((left, right) => left.seq - right.seq)
		: [...state.stream, entry];
	const streamTotal = (state.streamTotal ?? 0) + 1;
	if (stream.length > STREAM_TAIL_LIMIT) stream = stream.slice(stream.length - STREAM_TAIL_LIMIT);
	// Acceptance, settings changes, and member reports are not instructions to start the next round.
	const newRequest = state.goalPlanLocked && entry.authorKind === 'human' && entry.kind === 'human_message' && isBoardIdle(state);
	return advance(state, event, { stream, streamTotal, ...(newRequest ? { goalPlanLocked: false } : {}) });
}

function applyFollow(state, event, payload, following) {
	const taskId = stringOrNull(payload.taskId);
	const memberId = stringOrNull(payload.memberId);
	if (taskId === null || memberId === null) return advance(state, event);
	const current = Array.isArray(state.followers[taskId]) ? state.followers[taskId] : [];
	const next = following
		? current.includes(memberId)
			? current
			: [...current, memberId]
		: current.filter((id) => id !== memberId);
	return advance(state, event, { followers: { ...state.followers, [taskId]: next } });
}

/**
 * Apply one event. Unknown events, already-applied events, and invalid structures return the original state reference.
 *
 * Bounded autonomy (aligned with the official /goal maxGoalRounds). One "round" = members creating a new batch of Tasks after the board is emptied
 * — whether by PMO timed advancement or by the lead continuing after collecting results; there is only one definition:
 *   - any event authored by a Human: `pmoFreeWave = true`, `pmoRoundsUsed = 0`, `pmoCapped = false`;
 *   - a member creating cards on an empty board: consume freeWave if present (that is the batch the Human instructed), otherwise `pmoRoundsUsed + 1`;
 *   - `project/pmo-capped`: this budget has already been announced as paused (announced once).
 * Only the Human renews the budget; members cannot renew it themselves. The gate is in service (createTask / pmoGate).
 *
 * New progress (`pmoNews`, the empty-board advancement in pmoTick is allowed only when true):
 *   - Human-authored events and Tasks entering a terminal state (accepted / cancelled / deleted) → true;
 *   - the PMO is successfully woken to look at the situation (pmo_continue / wave_done / human_message) → false.
 * r09: after both project goals completed, the PMO was advanced every 10 minutes, pulled 5 members into a meeting, and sent a
 * "no change" note — 8 advancements / 40 meeting wakes in 35 minutes; wave_done and pmo_continue even duplicated in the same second.
 *
 * "Human-authored event" means Human intent (`isHumanIntent`). When the plugin activates members it records
 * `member/session-bound` (failure records `member/failed`) and `member/distilled` after reflection with Human identity; these already exist in large numbers in historical ledgers.
 * Restart reactivates members; counting them as Human actions would reset the budget and advance once on every restart
 * (r10 verification: within 1 second of restart, two silenced projects each held a meeting).
 */
const HUMAN_BOOKKEEPING_EVENTS = new Set([
	'member/session-bound', 'member/failed', 'member/distilled',
	// Changing settings is not instructing the team: do not renew the budget and do not count it as new progress.
	'member/profile-updated', 'member/config-updated', 'project/pmo-updated', 'project/handoff-updated',
]);

/** Whether the event represents Human intent (not bookkeeping recorded by the plugin on the Human's behalf). */
export function isHumanIntent(event) {
	// A directed conversation does not re-authorize the PMO to continue dispatching autonomously.
	if (event?.type === 'member/message' && event.payload?.direct === true) return false;
	if (DRAFT_CHANGE_TYPES.has(event?.type)) {
		return draftChanges(event)?.some(({ type }) => !HUMAN_BOOKKEEPING_EVENTS.has(type)) ?? false;
	}
	return event?.actor?.kind === 'human' && !HUMAN_BOOKKEEPING_EVENTS.has(event.type);
}

const PMO_NEWS_TASK_EVENTS = new Set(['task/accepted', 'task/cancelled', 'task/deleted']);
const PMO_SEEN_REASONS = new Set(['pmo_continue', 'wave_done', 'human_message']);

export function applyEvent(state, event) {
	if (DRAFT_CHANGE_TYPES.has(event?.type) && isEventLike(event)) {
		if (!isPlainObject(state)) throw new TypeError('applyEvent: state must be a plain object');
		const lastSeq = Number.isSafeInteger(state.lastSeq) ? state.lastSeq : 0;
		if (event.seq <= lastSeq) return state;
		const changes = draftChanges(event);
		if (changes === null) return advance(state, event);
		// Each item reuses the original event's fold semantics; ledger positions all belong to this complete record.
		const batch = changes.reduce((next, change) => applyEvent({ ...next, lastSeq }, {
			...event, type: change.type, payload: change.payload,
		}), state);
		return event.type === GOAL_PLAN_EVENT ? { ...batch, goalPlanLocked: true } : batch;
	}
	const next = applyBudget(state, event, applyEventCore(state, event));
	if (next === state) return next;
	if (isHumanIntent(event) || PMO_NEWS_TASK_EVENTS.has(event.type)) {
		return next.pmoNews === true ? next : { ...next, pmoNews: true };
	}
	if ((event.type === 'wake/delivered' && PMO_SEEN_REASONS.has(event.payload?.reason)) ||
		(event.type==='stream/posted' && event.actor?.kind==='system' && event.payload?.deliveryReceipt)) {
		return next.pmoNews === false ? next : { ...next, pmoNews: false };
	}
	return next;
}

/** Whether PMO timed advancement has any new progress to look at (default true: old ledgers and the first empty board). */
export function pmoHasNews(state) {
	return state.pmoNews !== false;
}

function applyBudget(state, event, next) {
	if (next === state) return next;
	if (event.type === 'project/pmo-capped') return { ...next, pmoCapped: true };
	if (isHumanIntent(event)) {
		if (next.pmoFreeWave === true && (next.pmoRoundsUsed ?? 0) === 0 && next.pmoCapped !== true) return next;
		return { ...next, pmoFreeWave: true, pmoRoundsUsed: 0, pmoCapped: false };
	}
	if (event.type === 'task/created' && event.actor?.kind === 'agent' && isBoardIdle(state)) {
		if (state.pmoFreeWave !== false) return { ...next, pmoFreeWave: false };
		return { ...next, pmoRoundsUsed: (state.pmoRoundsUsed ?? 0) + 1 };
	}
	return next;
}

const BOARD_ACTIVE_STATUSES = new Set(['pending', 'in_progress', 'pending_acceptance']);

/** No active tasks except the specified handoff card. When exceptId is omitted, check the whole board. */
export function isBoardIdle(state, exceptId = null) {
	return !Object.values(state.tasks ?? {}).some((task) => (exceptId === null || task.id !== exceptId)
		&& task.tombstone !== true && BOARD_ACTIVE_STATUSES.has(task.status));
}

function applyEventCore(state, event) {
	if (!isPlainObject(state)) throw new TypeError('applyEvent: state must be a plain object');
	if (!isEventLike(event)) return state;
	if (event.seq <= (Number.isSafeInteger(state.lastSeq) ? state.lastSeq : 0)) return state;

	const payload = isPlainObject(event.payload) ? event.payload : {};

	switch (event.type) {
		case 'timer/saved':
		case 'memory/saved':
		case 'notification/saved': {
			const table = { 'timer/saved': 'timers', 'memory/saved': 'memory', 'notification/saved': 'outbox' }[event.type];
			const row = table === 'outbox' ? { ...payload, queuedSeq: state.outbox?.[payload.id]?.queuedSeq ?? event.seq } : payload;
			return advance(state, event, { [table]: { ...state[table], [payload.id]: row } });
		}
		case 'memory/forgotten': {
			const memory = { ...state.memory };
			delete memory[payload.id];
			return advance(state, event, { memory, forgottenMemoryRevisions: { ...state.forgottenMemoryRevisions, [payload.id]: payload.revision } });
		}
		case 'project/created': {
			const project = makeProject(payload, event);
			if (typeof project.id !== 'string' || project.id.length === 0) return advance(state, event);
			return advance(state, event, { projects: { ...state.projects, [project.id]: project } });
		}

		case 'project/pmo-capped':
			// Counting happens outside applyEvent; here only advance seq so the event is "applied".
			return advance(state, event);

		case 'project/blueprint-evidence': {
			const project = state.projects?.[event.projectId];
			const field = { prepared: 'blueprintPrepared', time: 'blueprintTime', confirmation: 'blueprintConfirmation' }[payload.kind];
			if (!project?.blueprint || typeof field !== 'string' || !isPlainObject(payload.evidence)) return advance(state, event);
			return advance(state, event, { projects: { ...state.projects, [event.projectId]: { ...project, [field]: payload.evidence } } });
		}

		case 'project/blueprint-measured': {
			const project = state.projects?.[event.projectId];
			const measurement = payload.measurement;
			if (!project?.blueprint || !isPlainObject(measurement)) return advance(state, event);
			return advance(state, event, { projects: {
				...state.projects,
				[event.projectId]: {
					...project,
					blueprintMeasurement: measurement,
					...(measurement.qa === false ? { blueprintV1Measurement: measurement } : {}),
				},
			} });
		}

		case 'project/handoff-updated': {
			const id = event.projectId;
			const project = state.projects?.[id];
			if (!project || typeof payload.compactHandoff !== 'boolean') return advance(state, event);
			return advance(state, event, { projects: { ...state.projects, [id]: { ...project, compactHandoff: payload.compactHandoff } } });
		}

		case 'project/pmo-updated': {
			const projectId = textOr(payload.projectId, event.projectId);
			const project = state.projects?.[projectId];
			if (project === undefined || typeof payload.pmoAuto !== 'boolean') return advance(state, event);
			return advance(state, event, {
				projects: {
					...state.projects,
					[projectId]: { ...project, pmoAuto: payload.pmoAuto },
				},
			});
		}

		case 'project/archived': {
			const projectId = textOr(payload.projectId, event.projectId);
			const project = state.projects?.[projectId];
			if (project === undefined || payload.archived !== true) return advance(state, event);
			return advance(state, event, {
				projects: {
					...state.projects,
					[projectId]: { ...project, status: 'archived', archivedAt: event.at },
				},
			});
		}

		case 'project/run-state': {
			const projectId = textOr(payload.projectId, event.projectId);
			const project = state.projects?.[projectId];
			if (project === undefined || (payload.runState !== 'running' && payload.runState !== 'stopped')) return advance(state, event);
			return advance(state, event, {
				projects: {
					...state.projects,
					[projectId]: {
						...project,
						runState: payload.runState,
						// An explicit Human start = instruction: lift the empty-project P1a wait gate.
						explicitStart: project.explicitStart === true || payload.runState === 'running',
					},
				},
			});
		}

		case 'project/handoff': {
			const projectId = textOr(payload.projectId, event.projectId);
			const project = state.projects?.[projectId];
			if (project === undefined) return advance(state, event);
			return advance(state, event, {
				projects: {
					...state.projects,
					[projectId]: { ...project, lastHandoffAt: event.at, lastHandoffPath: textOr(payload.filePath, null) },
				},
			});
		}

		case 'project/workspace-changed': {
			const projectId = textOr(payload.projectId, event.projectId);
			const workspacePath = textOr(payload.workspacePath, null);
			const project = state.projects?.[projectId];
			if (project === undefined || workspacePath === null) return advance(state, event);
			return advance(state, event, {
				projects: {
					...state.projects,
					[projectId]: { ...project, workspacePath },
				},
			});
		}

		case 'project/owner-changed': {
			const projectId = textOr(payload.projectId, event.projectId);
			const ownerMemberId = textOr(payload.ownerMemberId, null);
			const project = state.projects?.[projectId];
			if (project === undefined || ownerMemberId === null) return advance(state, event);
			// ownerId and ownerMemberId must change together: `isLead` ORs both, so changing only
			// ownerMemberId would let the **previous** owner keep lead rights through the old ownerId.
			return advance(state, event, {
				projects: {
					...state.projects,
					[projectId]: { ...project, ownerId: ownerMemberId, ownerMemberId },
				},
			});
		}

		case 'project/member-added': {
			const source = isPlainObject(payload.member) ? payload.member : payload;
			const existingId = textOr(source.id, textOr(payload.memberId, null));
			const member = makeMember(
				payload,
				event,
				existingId === null ? undefined : state.members[existingId],
			);
			if (typeof member.id !== 'string' || member.id.length === 0) return advance(state, event);
			const humanMemberId =
				member.kind === 'human' && state.humanMemberId === null ? member.id : state.humanMemberId;
			return advance(state, event, {
				members: { ...state.members, [member.id]: member },
				humanMemberId,
			});
		}

		case 'member/session-bound': {
			const memberId = textOr(payload.memberId, null);
			const sessionId = textOr(payload.sessionId, null);
			const member = memberId === null ? undefined : state.members[memberId];
			if (member === undefined || sessionId === null) return advance(state, event);
			// Projection defense: retired members must not be revived by bind events; they must go through member.rejoin.
			if (member.status === MEMBER_STATUS.RETIRED) return advance(state, event);
			return advance(state, event, {
				members: {
					...state.members,
					[memberId]: {
						...member,
						sessionId,
						status: MEMBER_STATUS.RUNNING,
						activatedAt: event.at,
						// The model may still be switched after the host accepts the start and before it returns childId. Clear only the configuration change adopted by this start.
						routeStale: isPlainObject(payload.requestedRoute) &&
							(payload.requestedRoute.provider !== (member.config?.provider ?? '') ||
								payload.requestedRoute.model !== (member.config?.model ?? '')),
					},
				},
			});
		}

		case 'member/failed': {
			const memberId = textOr(payload.memberId, null);
			const member = memberId === null ? undefined : state.members[memberId];
			if (member === undefined) return advance(state, event);
			return advance(state, event, {
				members: {
					...state.members,
					[memberId]: {
						...member,
						status: MEMBER_STATUS.FAILED,
						failure: stringOrNull(payload.reason),
						failedAt: event.at,
					},
				},
			});
		}

		case 'wake/delivered':
		case 'wake/failed': {
			let pendingReplies;
			if (event.type === 'wake/delivered' && payload.reason === 'decision_answer' && payload.planKey
				&& state.pendingDecisionReplies?.[payload.decisionId] === payload.planKey
				&& state.inbox?.[payload.decisionId]?.ref?.memberId === payload.memberId) {
				pendingReplies = { ...state.pendingDecisionReplies };
				delete pendingReplies[payload.decisionId];
			}
			const timer = event.type === 'wake/delivered' && payload.reason === 'scheduled_followup'
				? Object.values(state.timers ?? {}).find((row) => row.pendingKey === payload.planKey && row.memberId === payload.memberId)
				: null;
			const advice = event.type === 'wake/delivered' && payload.pmoAdvice;
			// Only the lead's receipt can acknowledge this specific main-chat message.
			const delivery = payload.reason === 'human_message' && Number.isSafeInteger(payload.streamSeq)
				? (event.type === 'wake/delivered' ? 'delivered' : 'failed') : null;
			return advance(state, event, {
				...(delivery ? { stream: state.stream.map(entry =>
					entry.seq === payload.streamSeq && entry.projectId === event.projectId && entry.kind === 'human_message'
						&& entry.delivery !== 'delivered' ? { ...entry, delivery } : entry) } : {}),
				...(advice?.text ? { pmoAdvice: { ...advice, taskId: payload.taskId, memberId: payload.memberId, at: event.at } } : {}),
				...(timer ? { timers: { ...state.timers, [timer.id]: { ...timer, pendingKey: null, status: timer.nextDueAt === null ? 'done' : 'scheduled' } } } : {}),
				...(pendingReplies ? { pendingDecisionReplies: pendingReplies } : {}),
				...reminderReceiptPatch(state, event),
				lastWake: {
					type: event.type,
					memberId: stringOrNull(payload.memberId),
					taskId: stringOrNull(payload.taskId),
					reason: stringOrNull(payload.reason),
					messageId: stringOrNull(payload.messageId),
					error: stringOrNull(payload.error),
					at: event.at,
				},
			});
		}

		case 'team/host-bound': {
			const sessionId = stringOrNull(payload.sessionId);
			if (sessionId === null) return advance(state, event);
			const previous = stringOrNull(state.hostSessionId);
			if (previous === null || previous === sessionId) return advance(state, event, { hostSessionId: sessionId });
			// The PMO session changed: members with existing sessions are children of the old PMO, and the new PMO's deliveries to them are rejected
			// with UNAUTHORIZED (not in its subtree). Mark routeStale so the next wake rebuilds them under the new PMO in
			// the project workspace once (same path as model change); binding the new session clears the mark naturally.
			const members = {};
			for (const [id, member] of Object.entries(state.members ?? {})) {
				members[id] = member?.kind === 'agent' && typeof member.sessionId === 'string' && member.sessionId !== ''
					&& member.status !== MEMBER_STATUS.RETIRED
					? { ...member, routeStale: true }
					: member;
			}
			return advance(state, event, { hostSessionId: sessionId, members });
		}

		case 'member/config-updated': {
			const memberId = textOr(payload.memberId, null);
			const member = memberId === null ? undefined : state.members[memberId];
			if (member === undefined) return advance(state, event);
			const nextConfig = isPlainObject(payload.config) ? payload.config : (isPlainObject(payload.after) ? payload.after : null);
			if (nextConfig === null) return advance(state, event);
			const version = Number.isSafeInteger(payload.configVersion) ? payload.configVersion : member.configVersion ?? 0;
			// Two pieces of evidence that the session is on an old route:
			//  1) this configuration event explicitly marked routeChanged;
			//  2) provider/model in the last failure record differs from the **new config** — meaning the session still uses
			//     the old route (real case: failure record provider=deepseek-official, config changed to qwen).
			// The second depends only on the ledger itself, so **refolding history** marks already-switched members,
			// without extra migration scripts.
			const lastFailure = member.lastFailure;
			const routeDiffersFromFailure = lastFailure !== undefined && lastFailure !== null
				&& typeof lastFailure.provider === 'string' && lastFailure.provider !== ''
				&& (lastFailure.provider !== (nextConfig.provider ?? '')
					|| (lastFailure.model ?? null) !== (nextConfig.model ?? null));
			return advance(state, event, {
				members: {
					...state.members,
					[memberId]: {
						...member,
						config: nextConfig,
						configVersion: version,
						configUpdatedBy: event.actor?.memberId ?? event.actor?.kind ?? null,
						configUpdatedAt: event.at,
						configReason: stringOrNull(payload.reason),
						// Route (provider/model) change: a live session's provider is fixed in agentOptions at creation;
						// appending model/selection changes only the model name, not the route, so it looks like
						// "model changed to Qwen, provider still deepseek-official → missing key".
						// Mark it stale; the next wake rebuilds the session directly so the new route takes effect.
						routeStale: payload.routeChanged === true || routeDiffersFromFailure ? true : member.routeStale === true,
					},
				},
			});
		}

		case 'member/llm-failed': {
			const memberId = textOr(payload.memberId, null);
			const member = memberId === null ? undefined : state.members[memberId];
			if (member === undefined) return advance(state, event);
			const failure = {
				category: stringOrNull(payload.category) ?? 'unknown',
				attempt: Number.isSafeInteger(payload.attempt) ? payload.attempt : 1,
				retryable: payload.retryable === true,
				provider: stringOrNull(payload.provider),
				model: stringOrNull(payload.model),
				nextAction: stringOrNull(payload.nextAction) ?? 'stop',
				message: stringOrNull(payload.message),
				at: event.at,
			};
			return advance(state, event, {
				members: {
					...state.members,
					[memberId]: {
						...member,
						lastFailure: failure,
						attempts: failure.attempt,
						status: payload.fatal === true ? MEMBER_STATUS.FAILED : member.status,
					},
				},
			});
		}

		case 'member/recovered': {
			const memberId = textOr(payload.memberId, null);
			const member = memberId === null ? undefined : state.members[memberId];
			if (member === undefined) return advance(state, event);
			// Projection defense: an old session of a retired member reporting completed does not count as recovery.
			if (member.status === MEMBER_STATUS.RETIRED) return advance(state, event);
			return advance(state, event, {
				members: {
					...state.members,
					[memberId]: {
						...member,
						status: MEMBER_STATUS.RUNNING,
						attempts: 0,
						// A recovered member has no unresolved failure; keeping
						// lastFailure alive would pin it into the risk list forever.
						lastFailure: null,
						lastRecoveredAt: event.at,
						lastRecoveryAttempt: Number.isSafeInteger(payload.attempt) ? payload.attempt : member.attempts ?? 0,
					},
				},
			});
		}

		case 'member/retry-requested': {
			const memberId = textOr(payload.memberId, null);
			const member = memberId === null ? undefined : state.members[memberId];
			if (member === undefined) return advance(state, event);
			// Projection defense: retrying a retired member must go through member.rejoin (also clearing talentPool).
			if (member.status === MEMBER_STATUS.RETIRED) return advance(state, event);
			return advance(state, event, {
				members: {
					...state.members,
					[memberId]: {
						...member,
						status: MEMBER_STATUS.PROVISIONING,
						lastRetryRequestedAt: event.at,
					},
				},
			});
		}

		case 'project/member-retired': {
			const source = isPlainObject(payload.member) ? payload.member : payload;
			const memberId = textOr(source.id, textOr(source.memberId, null));
			if (memberId === null) return advance(state, event);
			const existing = state.members[memberId];
			const base = existing ? { ...existing } : makeMember({ ...payload, memberId }, event, undefined);
			base.id = memberId;
			base.status = MEMBER_STATUS.RETIRED;
			base.retiredAt = event.at;
			return advance(state, event, { members: { ...state.members, [memberId]: base } });
		}

		case 'member/profile-updated':
		case 'member/distilled': {
			const source = isPlainObject(payload.member) ? payload.member : payload;
			const memberId = textOr(source.memberId, textOr(source.id, null));
			const existing = memberId === null ? undefined : state.members[memberId];
			if (existing === undefined) return advance(state, event);
			const distilled = event.type === 'member/distilled';
			const base = {
				...existing,
				name: textOr(source.name, existing.name),
				role: textOr(source.role, existing.role),
				personality: textOr(source.personality, existing.personality ?? ''),
				avatar: avatarOr(source.avatar, existing.avatar ?? null),
				profileVersion: intOr(source.profileVersion, (existing.profileVersion ?? 1) + 1),
				profileUpdatedAt: event.at,
				profileUpdatedBy: textOr(source.updatedBy, actorMemberId(event)),
				distillVersion: intOr(source.distillVersion, distilled ? (existing.distillVersion ?? 0) + 1 : existing.distillVersion ?? 0),
				distilledAt: distilled ? event.at : existing.distilledAt ?? null,
			};
			return advance(state, event, { members: { ...state.members, [memberId]: base } });
		}

		case 'member/note-added':
		case 'member/skill-added': {
			const source = isPlainObject(payload.member) ? payload.member : payload;
			const memberId = textOr(source.memberId, textOr(source.id, null));
			const existing = memberId === null ? undefined : state.members[memberId];
			if (existing === undefined) return advance(state, event);
			const value = textOr(source.text, textOr(source.name, '')).trim();
			if (value === '') return advance(state, event);
			const key = event.type === 'member/note-added' ? 'notes' : 'skills';
			const list = Array.isArray(existing[key]) ? existing[key] : [];
			const nextList = key === 'notes' ? [...list, value].slice(-20) : [...new Set([...list, value])];
			return advance(state, event, {
				members: { ...state.members, [memberId]: { ...existing, [key]: nextList } },
			});
		}

		case 'member/left-team': {
			const source = isPlainObject(payload.member) ? payload.member : payload;
			const memberId = textOr(source.memberId, textOr(source.id, null));
			const existing = memberId === null ? undefined : state.members[memberId];
			if (existing === undefined) return advance(state, event);
			return advance(state, event, {
				members: {
					...state.members,
					[memberId]: {
						...existing,
						status: MEMBER_STATUS.RETIRED,
						talentPool: true,
						leftTeamAt: event.at,
						retiredAt: event.at,
					},
				},
			});
		}

		case 'member/rejoined': {
			const source = isPlainObject(payload.member) ? payload.member : payload;
			const memberId = textOr(source.memberId, textOr(source.id, null));
			const existing = memberId === null ? undefined : state.members[memberId];
			if (existing === undefined) return advance(state, event);
			return advance(state, event, {
				members: {
					...state.members,
					[memberId]: {
						...existing,
						status: MEMBER_STATUS.PROVISIONING,
						talentPool: false,
						leftTeamAt: null,
						retiredAt: null,
					},
				},
			});
		}

		case 'task/created': {
			const task = makeTask(payload, event);
			if (task.id === null) return advance(state, event);
			if (state.tasks[task.id] !== undefined) return advance(state, event);
			return advance(state, event, { tasks: { ...state.tasks, [task.id]: task } });
		}

		case 'thread/posted':
			return applyThreadPosted(state, event, payload);

		case 'inbox/item-created':
			return applyInboxCreated(state, event, payload);

		case 'inbox/acked':
			return applyInboxAcked(state, event, payload);

		case 'stream/posted': {
			if (!payload.notificationId) return applyStreamPosted(state, event, payload);
			const row = state.outbox?.[payload.notificationId];
			if (row?.status !== 'pending') return advance(state, event);
			const next = applyStreamPosted(state, event, payload);
			return { ...next, outbox: { ...state.outbox, [row.id]: { ...row, status: 'delivered', streamSeq: event.seq, deliveredAt: event.at } } };
		}

		case 'ledger/repaired':
			return advance(state, event, { lastRepair: payload.repairs ?? null });

		case 'review/assigned': {
			const task = state.tasks[payload.taskId];
			if (!task || task.tombstone || task.status !== TASK_STATUS.PENDING_ACCEPTANCE ||
				task.revision !== payload.revision || !Object.hasOwn(task,'reviewTargetId') ||
				typeof payload.reviewTargetId !== 'string') return advance(state, event);
			return advance(state, event, { tasks: { ...state.tasks,
				[task.id]: { ...task, reviewTargetId: payload.reviewTargetId },
			} });
		}
		case 'task/followed':
			return applyFollow(state, event, payload, true);

		case 'task/unfollowed':
			return applyFollow(state, event, payload, false);

		case 'task/claimed':
		case 'task/released':
		case 'task/assigned':
		case 'task/submitted':
		case 'task/changes-requested':
		case 'review/changes-requested':
		case 'task/accepted':
		case 'review/accepted':
		case 'review/human_self_accept':
		case 'task/cancelled':
		case 'task/reopened':
		case 'task/reassigned':
		case 'task/taken-over':
		case 'task/deleted':
			return applyTaskEvent(state, event, payload);

		default:
			// Unknown event: explicitly return the original reference (callers can use it to decide "no rebuild needed").
			return state;
	}
}

/**
 * Fold an array of events in order; folding the same array twice yields deepEqual (the second returns the original reference).
 */
export function fold(events, state = initialState()) {
	if (!Array.isArray(events)) throw new TypeError('fold: events must be an array');
	let next = state;
	for (const event of events) next = applyEvent(next, event);
	return next;
}

/** Replay the whole ledger from empty state; equivalent to fold(events, initialState()). */
export function replay(events) {
	return fold(events, initialState());
}

/** Whether the member is in claimHistory (historical predicate for review eligibility). */
export function hasClaimed(task, memberId) {
	return Boolean(task) && Array.isArray(task.claimHistory) && task.claimHistory.includes(memberId);
}

/** Derived state: there is a Task with un-done status in blockedBy (including a missing dependency). */
export function isTaskBlocked(state, taskOrId) {
	const task = typeof taskOrId === 'string' ? state.tasks[taskOrId] : taskOrId;
	if (!task || task.tombstone) return false;
	return task.blockedBy.some((dependencyId) => state.tasks[dependencyId]?.status !== TASK_STATUS.DONE);
}

/**
 * Pure review-eligibility function (02 INV-04 / Q-05):
 * - Human is the only exception and may accept Tasks it executed; the command layer handles second confirmation.
 * - Agent eligibility uniformly goes through policy.isReviewCandidate (same implementation as views/Waker).
 */
export function isEligibleReviewer(state, taskId, memberId) {
	const task = state.tasks[taskId];
	const member = state.members[memberId];
	if (!task || task.tombstone || !member) return false;
	if (member.kind === 'human') return true;
	return isReviewCandidate(member, task, state);
}

/** Whether a Task in state has a known status value (for tests/diagnostics). */
export function isValidTaskStatus(status) {
	return TASK_STATUS_VALUES.has(status);
}
