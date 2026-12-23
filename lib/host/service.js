import { requireWorkspaceDirectory } from './workspace-path.js';
import { memberMessages, validMemberSession } from './member-messages.js';
import { captureArtifacts, evidenceFileNames, workspaceFile } from './attachment-routes.js';
import { deliveryBook, implementationTarget } from './delivery-progress.js';
import { correctionRule } from './next-input.js';
import { auditSubmission, claimsFromEvidence, requiredGateIssues } from './submission-audit.js';
import { bodyClaims, readDeliveryReport } from './report-audit.js';
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import pathDefault from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { ERRORS, fail } from '../domain/errors.js';
import { ALWAYS_ON_COMMANDS, alwaysOnCommand, decisionReplyFields } from './always-on.js';
import { findReportPath, parseDecisionQuestions } from './decision-report.js';
import { ids } from '../domain/ids.js';
import { ackInboxItem, createInboxItem, isInformationalThreadMention } from '../domain/inbox.js';
import { chooseDecisionAnswers } from './pmo.js';
import {
	acceptTask,
	assignTask,
	cancelTask,
	claimTask,
	createTask,
	deleteTask,
	reassignTask,
	releaseTask,
	reopenTask,
	requestChangesTask,
	submitTask,
	TASK_TEXT_LIMIT,
} from '../domain/task.js';
import { MAX_EVENT_BYTES, canonicalJson, sha256Hex } from '../ledger/events.js';
import { appendReply, createThread } from '../domain/thread.js';
import { boardView, goalProgress, projectOverview, quadrantsView, taskCard } from './views.js';
import { applyMemberConfigPatch, normalizeMemberConfig } from '../domain/member-config.js';
import { parseAvatar } from '../domain/avatar.js';
import { GOAL_PLAN_EVENT, MEMBER_STATUS, ROSTER_BATCH_EVENT, TASK_BATCH_EVENT, applyEvent, isBoardIdle, isDraftChange, isHumanIntent } from '../ledger/fold.js';

const MEMBER_STATUS_VALUES = new Set(Object.values(MEMBER_STATUS));
import { checkPersonality, isQaMember, unfinishedTasksFor } from '../domain/member-profile.js';
import { ACTIVE_MEMBER_STATUSES, leadReviewBlocked, overlappingWrites, pairedReviewer, reviewAssignments, reviewPairs, teamRoles } from '../domain/policy.js';
import { describeAttachments, findMentions, normalizeAttachments, plainMentionLinks } from '../domain/rich-message.js';
import {
	BLUEPRINT_REWORK_LIMIT, BLUEPRINT_ROLES, BLUEPRINT_SAMPLE_LIMIT, allowsBlueprintAutoAnswer, blocksBlueprintTask,
	blueprintMemberFields, blueprintNumber, blueprintProgress, blueprintText, latestBlueprintTask, planBlueprintAdvance, renderTeamBlueprint,
} from '../domain/team-blueprint.js';

const PMO_ACTOR = Object.freeze({ kind: 'system', memberId: 'mem_pmo' });
// The whole path is one ledger event. Limit per-card staging and preview size early; the final byte count is still verified by the ledger.
const PLAN_LIMITS = Object.freeze({ steps:128, title:200, result:TASK_TEXT_LIMIT, bytes:MAX_EVENT_BYTES });
const canPlanFor = member => member?.kind === 'agent' && ACTIVE_MEMBER_STATUSES.includes(member.status);
const activePlan = state => !!state.goalPlanLocked && !isBoardIdle(state);
// after is the 1-based step index in this flattened list and may only reference earlier steps. When omitted, join all leaf steps; old single-chain plans naturally wait only for the previous step.
function planPrerequisites(commands, { after, assigneeId, writeScopes }) {
	if (after !== undefined && (!Array.isArray(after) || after.some(n => !Number.isSafeInteger(n) || n < 1 || n > commands.length))) {
		fail(ERRORS.INVALID_ARGUMENT, `Step ${commands.length + 1} after must be an array of already listed prerequisite step numbers, numbered from 1.`);
	}
	const direct = new Set(after);
	const covered = new Set(direct);
	// In a reverse scan, all ancestors of selected steps can be skipped. Explicit branches add only the necessary dependencies within the same person and write scope.
	for (let n = commands.length; n > 0; n--) {
		const previous = commands[n - 1];
		if (!covered.has(n)) {
			if (after !== undefined && previous.payload.assigneeId !== assigneeId &&
				!overlappingWrites(writeScopes, previous.payload.writeScopes)) continue;
			direct.add(n);
		}
		for (const ancestor of previous.after) covered.add(ancestor);
	}
	return [...direct].sort((a, b) => a - b);
}
const ROSTER_COMMANDS = new Set(['member.add', 'member.profile.update', 'member.leave']);
const TASK_DRAFT_COMMANDS = new Set(['task.create', 'task.assign']);
const BLUEPRINT_START_STAGES = ['sample', 'improve', 'rerun'];
const BLUEPRINT_AGENT_COMMANDS = new Set([
	'memory.save', 'memory.forget', 'notification.queue', 'notification.cancel', 'timer.schedule', 'timer.cancel',
	'stream.post', 'thread.post', 'task.claim', 'task.submit', 'task.accept', 'task.request_changes', 'decision.request',
]);
const BLUEPRINT_MANAGED_COMMANDS = new Set([
	'member.add', 'member.leave', 'member.retire', 'member.takeover', 'project.owner.update', 'project.plan',
	'task.create', 'task.convert', 'task.assign', 'task.reassign', 'task.release', 'task.reopen', 'task.delete',
]);

function blueprintRunInput(progress, previous, payload) {
	const repeat = progress.repeatsSample;
	return {
		taskId: progress.taskId,
		manualMinutes: repeat ? previous.blueprintRun.manualMinutes : blueprintNumber(payload.manualMinutes, 'manual minutes measured', 0.1, 10_080),
		sample: repeat ? previous.blueprintRun.sample : blueprintText(payload.sample, 'sample text', BLUEPRINT_SAMPLE_LIMIT),
		adjustment: progress.stage === 'improve' || payload.adjustment ? blueprintText(payload.adjustment, 'adjustment note', 500) : '',
	};
}

/**
 * The lead only dispatches delivery and does not check outputs (user 2026-11-18): reject accepting or returning others' outputs and point to the reviewer.
 * Blocked only at the command layer, not in fold: replay of historical events where a lead accepted is unaffected.
 */
/** Member avatar parameters: invalid values are rejected as INVALID_ARGUMENT (same validation as lib/domain/avatar.js). */
function memberAvatar(value) {
	try {
		return parseAvatar(value);
	} catch (error) {
		return fail(ERRORS.INVALID_ARGUMENT, error.message);
	}
}

function refuseLeadReview(state, reviewer, task) {
	if (!leadReviewBlocked(state, reviewer, task)) return;
	fail(ERRORS.NOT_ELIGIBLE, 'the lead does not review deliverables: only ask the assignee whether it is complete, and leave acceptance to a QA member (or Human)', {
		details: { memberId: reviewer.id, rule: 'lead-delivery-only' },
	});
}

function mentionsHuman(body) {
	return typeof body === 'string'
		&& /(^|[^A-Za-z])(human|@you|waiting for you|needs you|please|your call|over to you)([^A-Za-z]|$)/i.test(body);
}

/**
 * Team domain service on top of a Project ledger.
 *
 * The ledger is the single writer and owns `state`; this service only:
 *   1. reads the current view from `ledger.state`,
 *   2. validates the command with the pure domain rules,
 *   3. appends one event and returns the committed result.
 *
 * `ledger.append` must update `ledger.state` before resolving (or provide a
 * synchronous state read after an awaited append).
 */
/**
 * P6 handoff document: concatenate Human instructions and all key task information in order, write into the project work
 * directory (handed to another tool to continue development); the ledger records the path.
 */
// P6 handoff generation: Human instruction sequence + full key task information, written as Markdown.
function handoffMarkdown(state, project, nowMs) {
	const line = (text) => String(text ?? '').replace(/\r?\n/g, '\n    ');
	const out = [];
	out.push(`# Project handoff — ${project.name}`);
	out.push('');
	out.push(`- Generated at: ${new Date(nowMs).toISOString()}`);
	out.push(`- Project id: ${project.id}`);
	out.push(`- Goal: ${project.goal ?? '(not set)'}`);
	out.push(`- Workspace: ${project.workspacePath}`);
	out.push(`- Run state: ${project.runState === 'stopped' ? 'stopped (before handoff)' : 'running'}`);
	out.push('');
	out.push('## 1. Human instruction timeline (ledger order)');
	out.push('');
	const humanMessages = (state.stream ?? []).filter((entry) => entry.kind === 'human_message');
	if (humanMessages.length === 0) out.push('(no Human instruction records)');
	for (const entry of humanMessages) {
		out.push(`- ${new Date(entry.at ?? 0).toISOString()} — ${line(entry.body)}`);
	}
	out.push('');
	out.push('## 2. Task list (with status and acceptance points)');
	out.push('');
	const tasks = Object.values(state.tasks ?? {}).filter((task) => task.tombstone !== true)
		.sort((left, right) => (left.createdAt ?? 0) - (right.createdAt ?? 0));
	if (tasks.length === 0) out.push('(no tasks)');
	for (const task of tasks) {
		if (task.goalPath?.firstNumber === task.number) out.push(`### Goal · ${line(task.goalPath.title)}`);
		out.push(`### #${task.number ?? task.id} ${task.title} — ${task.status}`);
		out.push(`- Result definition: ${line(task.resultDefinition)}`);
		if (task.summary) out.push(`- Submission summary: ${line(task.summary)}`);
		for (const ev of task.evidence ?? []) out.push(`- Evidence (${ev.kind}): ${line(ev.value)}`);
		if (task.qaChecks?.length) out.push(`- QA checks: ${task.qaChecks.map((c) => `${c.passed ? '✔' : '✘'} ${line(c.text ?? '')}`).join('; ')}`);
		if (task.reason) out.push(`- Latest reason: ${line(task.reason)}`);
		out.push(`- Ownership: owner=${task.ownerId ?? '—'}; assignee=${task.assigneeId ?? '—'}; updated at ${new Date(task.updatedAt ?? 0).toISOString()}`);
		out.push('');
	}
	out.push('## 3. Key thread discussions (by task)');
	out.push('');
	for (const [taskId, thread] of Object.entries(state.threads ?? {})) {
		const entries = thread.entries ?? [];
		if (entries.length === 0) continue;
		out.push(`### Task ${taskId}`);
		for (const entry of entries.slice(-20)) {
			out.push(`- ${new Date(entry.at ?? 0).toISOString()} ${entry.author ?? entry.authorId ?? '—'}: ${line(entry.body)}`);
		}
		out.push('');
	}
	out.push('## 4. Handover notes');
	out.push('');
	out.push('- The above comes from the plugin ledger projection (append-only, trustworthy order); the receiving tool can continue in the workspace directly.');
	out.push('- Member DSH sessions still exist. To reuse the team, keep the project runState; to switch to other tools, you may stop the project.');
	return out.join('\n') + '\n';
}

/**
 * Unified validation of member references: once a ghost id enters the projection there is no repair command, and the card remains on a nonexistent person forever.
 * `agentOnly` applies to fields that only an Agent can hold (assignee).
 */
export function requireMemberRef(state, memberId, field, { agentOnly = false } = {}) {
	if (typeof memberId !== 'string' || memberId === '') return;
	const candidate = state?.members?.[memberId];
	if (candidate === undefined) fail(ERRORS.INVALID_ARGUMENT, `${field} ${memberId} is not a Team member`);
	if (agentOnly && candidate.kind !== 'agent') fail(ERRORS.INVALID_ARGUMENT, `${field} ${memberId} is not an agent member`);
	if (candidate.status === 'retired') fail(ERRORS.INVALID_ARGUMENT, `${field} ${memberId} has left the team`);
}

export class TeamService {
	/**
	 * @param {{ ledger: { state: any, append: (input: any) => Promise<any> }, now?: () => number, diag?: { append: (row: any) => any } }} options
	 */
	constructor(options) {
		this.ledger = options.ledger;
		this.persistence = options.persistence;
		this.now = options.now ?? (() => Date.now());
		this.memberConfigPolicy = options.memberConfigPolicy ?? {};
		/** Diagnostic sink ({ append(row) }); optional so tests run without it. */
		this.diag = options.diag ?? null;
		this.delivery = deliveryBook(this.diag);
		/** Bounded autonomy: how many batches beyond the Human batch may be autonomously continued (configured by pmoMaxRounds). */
		this.pmoMaxRounds = Number.isSafeInteger(options.pmoMaxRounds) ? options.pmoMaxRounds : 3;
	}

	get state() {
		return this.ledger.state;
	}

	/**
	 * Serialize a mutation that must observe a fresh projection across an await.
	 * `ledger.append` is async, so two concurrent dispatches can both read the
	 * same pre-append projection. A rejected run never poisons the chain.
	 */
	runExclusive(work) {
		const run = this.exclusive ?? Promise.resolve();
		const result = run.then(work, work);
		this.exclusive = result.then(() => undefined, () => undefined);
		return result;
	}

	/** The Human member id, derived once per call from the folded state. */
	humanId() {
		return this.state.humanMemberId
			?? Object.values(this.state.members ?? {}).find((member) => member.kind === 'human')?.id
			?? null;
	}

	/** Four-column board derived from the same ledger state. */
	board(projectId, options = {}) {
		if (projectId !== undefined && this.state.projects?.[projectId] === undefined) {
			fail(ERRORS.NOT_FOUND, `project ${String(projectId)} not found`);
		}
		return boardView(this.state, options);
	}

	/** Four-quadrant situation view; Human is the only attention target. */
	quadrants(projectId, options = {}) {
		if (projectId !== undefined && this.state.projects?.[projectId] === undefined) {
			fail(ERRORS.NOT_FOUND, `project ${String(projectId)} not found`);
		}
		const human = options.humanMemberId ?? this.humanId() ?? 'mem_human';
		return quadrantsView(this.state, { ...options, humanMemberId: human });
	}

	/** One page of workbench state; the UI reads this instead of the ledger. */
	currentPrediction() {
		const p = this.nextInput;
		return p && this.state.stream?.at(-1)?.id === p.id && Object.entries(p.revisions).every(([id, rev]) => this.state.tasks[id]?.revision === rev) ? p : null;
	}

	bootstrap(projectId, threadTaskId) {
		const state = this.state;
		// Archived projects must still be "seen": the list filters them out, but existence checks must use the unfiltered
		// records — otherwise archived projects report E_NOT_FOUND, conflicting with board()/quadrants()
		// and the client renders archived projects as clickable read-only rows that fail when selected.
		const allProjectRecords = Object.values(state.projects ?? {});
		const projects = allProjectRecords
			.filter((p) => p.status !== 'archived')
			.map((p) => ({
				id: p.id, name: p.name, goal: p.goal ?? '', owner: p.ownerName ?? p.ownerMemberId ?? p.ownerId, workspacePath: p.workspacePath ?? '', pmoAuto: p.pmoAuto !== false, compactHandoff: p.compactHandoff === true, active: p.status !== 'archived',
				ownerMemberId: p.ownerMemberId ?? p.ownerId ?? null,
				runState: p.runState === 'stopped' ? 'stopped' : 'running',
			}));
		// Developer↔reviewer pairing (reviewPairs): the UI and external tools read the pairing computed by the plugin rather than recomputing from fields.
		const pairs = reviewPairs(state);
		const members = Object.values(state.members ?? {}).map((m) => ({
			id: m.id,
			name: m.name,
			reviewerId: pairs.get(m.id) ?? null,
			role: m.role ?? '',
			status: m.status ?? 'idle',
			kind: m.kind ?? 'agent',
			sessionId: m.sessionId ?? null,
			preset: m.config?.preset ?? m.preset ?? 'standard',
			personality: m.personality ?? '',
			notes: m.notes ?? [],
			skills: m.skills ?? [],
			team: m.team ?? null,
			talent: m.talent ?? null,
			talentVersion: m.talentVersion ?? null,
			avatar: m.avatar ?? null,
			duty: m.duty ?? null,
			profileVersion: m.profileVersion ?? 1,
			distillVersion: m.distillVersion ?? 0,
			distilledAt: m.distilledAt ?? null,
			talentPool: m.talentPool === true,
			leftTeamAt: m.leftTeamAt ?? null,
			qa: isQaMember(m),
			config: m.config ?? null,
			configVersion: m.configVersion ?? 0,
			lastFailure: m.lastFailure ?? null,
			attempts: m.attempts ?? 0,
			lastRecoveredAt: m.lastRecoveredAt ?? null,
		}));
		const agents = members.filter((m) => m.kind !== 'human');
		// One Task card shape for board, quadrants and bootstrap; bootstrap only
		// adds the submission bookkeeping the panel needs.
		const tasks = Object.values(state.tasks ?? {})
			.filter((task) => task.tombstone !== true && task.status !== 'deleted')
			.map((task) => ({ ...taskCard(state, task), qaChecks: task.qaChecks ?? [] }));
		const project = projectId === undefined ? projects[0] : projects.find((p) => p.id === projectId);
		// Same semantics as board/quadrants: an explicit **nonexistent** projectId must error, not return
		// a project:null shell that leaves callers unable to distinguish "project does not exist" from "empty project".
		// Existence uses unfiltered records: an archived project is "archived", not "nonexistent".
		if (projectId !== undefined && state.projects?.[projectId] === undefined) {
			fail(ERRORS.NOT_FOUND, `project ${String(projectId)} not found`);
		}
		// Archived project: still return its read-only view (absent from lists, but available when requested).
		const archivedProject = projectId !== undefined && project === undefined
			? {
				id: projectId,
				name: state.projects[projectId].name ?? projectId,
				goal: state.projects[projectId].goal ?? '',
				owner: state.projects[projectId].ownerName ?? state.projects[projectId].ownerMemberId ?? null,
				workspacePath: state.projects[projectId].workspacePath ?? '',
				pmoAuto: state.projects[projectId].pmoAuto !== false,
				compactHandoff: state.projects[projectId].compactHandoff === true,
				active: false,
				archived: true,
				runState: state.projects[projectId].runState === 'stopped' ? 'stopped' : 'running',
			}
			: null;
		const selectedProject = project ?? archivedProject ?? undefined;
		// Large/long-iteration trimming: panels need only the recent window; full history is read on demand from the ledger.
		// The stream projection is already capped (≤500); bootstrap then trims the tail by window.
		const stream = selectedProject === undefined
			? []
			: (state.stream ?? [])
				.filter((entry) => entry.projectId === selectedProject.id)
				.slice(-200)
				// The client reads the author as an object (`item.author.kind` / `.name`), while the ledger has only authorId:
				// fill it into { id, kind, name } here; otherwise main-stream and Thread authors are always "—",
				// and the human check is always false.
				.map((entry) => {
					const member = state.members?.[entry.authorId];
					return {
						...entry,
						author: {
							id: entry.authorId ?? null,
							kind: member?.kind ?? entry.authorKind ?? 'agent',
							name: member?.name ?? entry.authorId ?? '',
						},
					};
				});
		const selected = threadTaskId ?? tasks.find((task) => task.status === 'in_progress')?.id ?? tasks[0]?.id;
		const threadOf = (taskId) => {
			const full = taskId === undefined || taskId === null ? undefined : state.threads?.[taskId];
			if (full === undefined) return { taskId, headSeq: 0, entries: [], entryTotal: 0 };
			const entries = Array.isArray(full.entries) ? full.entries : [];
			return { ...full, entries: entries.slice(-50).map(entry=>({...entry, author:state.members?.[entry.authorId]?.name ?? entry.author ?? entry.authorId, actorKind:state.members?.[entry.authorId]?.kind})), entryTotal: full.headSeq ?? entries.length };
		};
		const thread = selected === undefined ? null : threadOf(selected);
		const threads = Object.fromEntries(tasks.map((task) => [task.id, threadOf(task.id)]));
		const inbox = Object.values(state.inbox ?? {}).filter((item) =>
			(item.memberId === this.humanId())
			&& !isInformationalThreadMention(item));
		const blueprintProject = state.projects?.[selectedProject?.id];
		const progress = blueprintProgress(state, blueprintProject);
		const board = selectedProject === undefined ? null : this.board(selectedProject.id);
		return {
			project: selectedProject ?? null,
			goalProgress: blueprintProject ? goalProgress(state, blueprintProject, tasks) : null,
			planOptions: blueprintProject && !blueprintProject.blueprint && !archivedProject
				? { limits:PLAN_LIMITS, assignees:agents.filter(canPlanFor).map(member=>member.id), active:activePlan(state) } : null,
			nextInput: this.currentPrediction(),
			alwaysOn: { timers: Object.values(state.timers ?? {}), memory: Object.values(state.memory ?? {}), outbox: Object.values(state.outbox ?? {}) },
			projects,
			agents,
			members,
			tasks,
			stream,
			thread,
			threads,
			inbox,
			...(progress ? { blueprint: { ...progress, markdown: renderTeamBlueprint(blueprintProject.blueprint) } } : {}),
			board,
			...(board ? { overview: projectOverview(state, board, this.now()) } : {}),
			quadrants: selectedProject === undefined ? null : this.quadrants(selectedProject.id),
		};
	}

	/**
	 * Create missing Human decision items for existing Agent Thread messages
	 * that explicitly asked Human to decide. Runs on Project open once; the
	 * per-entry dedupe makes it idempotent.
	 */
	async backfillHumanMentions(workspacePath = '') {
		const humanId = this.humanId();
		if (humanId === null) return 0;
		const projectId = Object.keys(this.state.projects ?? {})[0];
		if (this.state.projects?.[projectId]?.blueprint) return 0;
		// Path containment: Thread bodies are written by agents, and absolute paths in them must not become
		// a channel to "read any host file" — accept only .md inside the project workspace.
		// Compare by **realpath**: when a junction/symlink inside the workspace points outside,
		// a purely lexical comparison treats it as "inside the workspace", effectively allowing any path.
		const realOrNull = (value) => {
			try { return realpathSync(value); } catch { return null; }
		};
		const allowedRoot = typeof workspacePath === 'string' && workspacePath !== ''
			? realOrNull(workspacePath) ?? pathDefault.resolve(workspacePath)
			: null;
		const insideWorkspace = (candidate) => {
			if (allowedRoot === null) return false;
			const resolved = realOrNull(candidate) ?? pathDefault.resolve(candidate);
			const relative = pathDefault.relative(allowedRoot, resolved);
			return relative !== '' && !relative.startsWith('..') && !pathDefault.isAbsolute(relative);
		};
		let reportPath = null;
		for (const task of Object.values(this.state.tasks ?? {})) {
			for (const entry of this.state.threads?.[task.id]?.entries ?? []) {
				const found = findReportPath(entry.body);
				if (found !== null && insideWorkspace(found) && existsSync(found)) { reportPath = found; break; }
			}
			if (reportPath !== null) break;
		}
		let reportQuestions = [];
		if (reportPath !== null) {
			try {
				// An agent-authored path drives a server-side read here; cap the
				// read so a giant or adversarial report cannot flood memory.
				if (statSync(reportPath).size > 256 * 1024) reportPath = null;
			} catch { reportPath = null; }
		}
		if (reportPath !== null) {
			try {
				reportQuestions = parseDecisionQuestions(readFileSync(reportPath, 'utf8'));
			} catch { /* report may be unavailable; keep the Thread fallback */ }
		}
		if (reportQuestions.length === 0) return 0;
		const candidates = [];
		for (const task of Object.values(this.state.tasks ?? {})) {
			if (task.tombstone === true) continue;
			for (const entry of this.state.threads?.[task.id]?.entries ?? []) {
				const author = this.state.members?.[entry.authorId];
				if (author?.kind !== 'agent' || !mentionsHuman(entry.body)) continue;
				candidates.push({ task, entry, key: `${task.id}:${entry.seq}` });
			}
		}
		if (candidates.length > 0) {
			const alreadyStructured = Object.values(this.state.inbox ?? {}).some((item) =>
				item.memberId === humanId
				&& item.ref?.source === reportPath
				&& Array.isArray(item.ref?.questions)
				&& item.ref.questions.length > 0);
			if (alreadyStructured) return 0;
			const chosen = candidates.find((candidate) => /§6|six questions/i.test(candidate.entry.body))
				?? candidates.sort((left, right) => (right.entry.seq ?? 0) - (left.entry.seq ?? 0))[0];
			const item = createInboxItem({
				memberId: humanId,
				type: 'decision_required',
				ref: {
					taskId: chosen.task.id,
					entrySeq: chosen.entry.seq,
					memberId: chosen.entry.authorId,
					memberName: this.state.members?.[chosen.entry.authorId]?.name ?? chosen.entry.authorId,
					category: 'thread_mention',
					title: `Human decision needed · ${reportQuestions.length} question${reportQuestions.length === 1 ? '' : 's'}`,
					questions: reportQuestions,
					source: reportPath,
				},
				requiresDecision: true,
			}, { at: this.now() });
			await this.ledger.append({
				type: 'inbox/item-created',
				payload: { itemId: item.id, ...item },
				actor: { kind: 'system' },
				projectId,
				at: this.now(),
			});
			return 1;
		}
		return 0;
	}

	/**
	 * Dispatch one command. The caller is an exact Team member (or Human) and
	 * the ledger serializes commands per Project.
	 * @param {{ type: string, payload?: any, actor: { kind: string, memberId?: string }, correlationId?: string, projectId?: string, verifyDraft?: () => void }} command
	 */
	async dispatch(command) {
		const payload = command.payload ?? {};
		const actor = command.actor;
		// Diagnostic trail: one entry row per command, one failure row on throw,
		// one done row with the duration in every case. Precondition failures must also leave a trace
		// (the errors level keeps only .fail lines; validation throws must happen inside try to write the line).
		const startedAt = Date.now();
		this.diag?.append({
			ev: 'dispatch.start',
			type: command.type,
			actor: actor?.kind ?? null,
			memberId: actor?.memberId ?? null,
			projectId: command.projectId ?? null,
		});
		const checkCommand = () => {
			if (actor?.kind !== 'human' && actor?.kind !== 'agent') {
				fail(ERRORS.UNAUTHORIZED, 'an exact Team member is required');
			}
			// An agent actor must resolve to a live, non-retired member: otherwise a
			// forged or stale memberId would bypass owner/QA checks downstream.
			if (actor.kind === 'agent') {
				const actingMember = this.state.members?.[actor.memberId];
				if (actingMember === undefined || actingMember.kind !== 'agent') {
					fail(ERRORS.UNAUTHORIZED, `agent actor ${String(actor.memberId ?? '?')} is not a Team member`);
				}
				if (actingMember.status === 'retired') {
					fail(ERRORS.INVALID_STATE, `agent ${actingMember.name ?? actingMember.id} is retired`);
				}
			}
			this.checkBlueprintCommand(command, payload);
		};
		const dispatchExclusive = (work) => this.runExclusive(() => {
			// A queued task mutation can outlive the actor's team membership.
			checkCommand();
			command.verifyDraft?.();
			return work();
		});
		try {
			checkCommand();
			if (ALWAYS_ON_COMMANDS.has(command.type)) return await dispatchExclusive(() => alwaysOnCommand(this, command, payload));
			switch (command.type) {
				case 'project.create': return await this.createProject(command, payload);
				case 'project.blueprint.prepare':
				case 'project.blueprint.recordTime':
				case 'project.blueprint.start':
				case 'project.blueprint.measure':
				case 'project.blueprint.expand': return await dispatchExclusive(() => this.advanceBlueprint(command, payload));
				case 'project.owner.update': return await dispatchExclusive(() => this.changeProjectOwner(command, payload));
				case 'project.workspace.update': return await dispatchExclusive(() => this.changeProjectWorkspace(command, payload));
				case 'project.repair': return await dispatchExclusive(() => this.repairLedger(command));
				case 'project.handoff.update': return await dispatchExclusive(() => this.setCompactHandoff(command, payload));
				case 'project.pmo.update': return await dispatchExclusive(() => this.setProjectPmo(command, payload));
				case 'project.archive': return await dispatchExclusive(() => this.setProjectArchive(command, payload));
				case 'project.runState': return await dispatchExclusive(() => this.setProjectRunState(command, payload));
				case 'project.handoff': return await this.handoffProject(command, payload);
				case 'stream.post': {
					const id = command.correlationId;
					// Serialize only retry checks and persistence for fast-dispatch ids; ordinary messages are not deduplicated by content.
					if (actor.kind === 'human' && typeof id === 'string' && id.startsWith('quick-')) {
						return await dispatchExclusive(() => this.postStream(command, payload, id));
					}
					return await this.postStream(command, payload);
				}
				case 'member.add': return await dispatchExclusive(() => this.addMember(command, payload));
				case 'member.bind': return await this.bindMemberSession(command, payload);
				case 'member.fail': return await this.failMember(command, payload);
				case 'member.retire': return await dispatchExclusive(() => this.retireMember(command, payload));
				case 'member.profile.update': return await dispatchExclusive(() => this.updateMemberProfile(command, payload));
				case 'member.evolve': return await this.evolveMember(command, payload);
				case 'member.distill': return await this.distillMember(command, payload);
				case 'member.leave': return await dispatchExclusive(() => this.leaveMember(command, payload));
				case 'member.rejoin': return await dispatchExclusive(() => this.rejoinMember(command, payload));
				case 'member.takeover': return await dispatchExclusive(() => this.takeoverMember(command, payload));
				case 'member.message': return payload.direct === true
					? await dispatchExclusive(() => this.messageMember(command, payload))
					: await this.messageMember(command, payload);
				case 'member.note': return await this.addMemberNote(command, payload);
				case 'member.skill': return await this.addMemberSkill(command, payload);
				case 'member.config.update': return await this.updateMemberConfig(command, payload);
				case 'member.retry': return await this.retryMember(command, payload);
				case 'project.plan': return await dispatchExclusive(() => this.planGoals(command, payload));
				case 'task.create': return await dispatchExclusive(() => this.createTask(command, payload));
				case 'task.claim': return await dispatchExclusive(() => this.taskCommand(command, 'claim'));
				case 'task.release': return await dispatchExclusive(() => this.taskCommand(command, 'release'));
				case 'task.assign': return await dispatchExclusive(() => this.taskCommand(command, 'assign'));
				case 'task.submit': return await dispatchExclusive(() => this.taskCommand(command, 'submit'));
				case 'task.accept': return await dispatchExclusive(() => this.taskCommand(command, 'accept'));
				case 'task.request_changes': return await dispatchExclusive(() => this.taskCommand(command, 'request_changes'));
				case 'task.cancel': return await dispatchExclusive(() => this.taskCommand(command, 'cancel'));
				case 'task.reopen': return await dispatchExclusive(() => this.taskCommand(command, 'reopen'));
				case 'task.reassign': return await dispatchExclusive(() => this.taskCommand(command, 'reassign'));
				case 'task.delete': return await dispatchExclusive(() => this.taskCommand(command, 'delete'));
				case 'task.convert': return await dispatchExclusive(() => this.convert(command, payload));
				case 'task.follow': return await this.follow(command, payload);
				case 'thread.post': return await this.postThread(command, payload);
				case 'inbox.ack': return await this.ack(command, payload);
				case 'decision.request': return await dispatchExclusive(() => this.requestDecision(command, payload));
				case 'decision.answer': return await dispatchExclusive(() => this.answerDecision(command, payload));
				default: fail(ERRORS.INVALID_ARGUMENT, `unknown command: ${String(command.type)}`);
			}
		} catch (error) {
			this.diag?.append({
				ev: 'dispatch.fail',
				type: command.type,
				code: error?.code ?? 'INTERNAL',
				projectId: command.projectId ?? null,
				message: error?.message ?? String(error),
				elapsedMs: Date.now() - startedAt,
			});
			throw error;
		} finally {
			this.diag?.append({
				ev: 'dispatch.done',
				type: command.type,
				projectId: command.projectId ?? null,
				elapsedMs: Date.now() - startedAt,
			});
		}
	}

	/** Roster changes confirmed in a session. Multiple changes share one durable event; a single change keeps the original command. */
	dispatchRoster(draft) {
		return this.#dispatchSessionDraft(draft, ROSTER_BATCH_EVENT, ROSTER_COMMANDS, 'Roster');
	}

	dispatchTaskDraft(draft, { preview = false } = {}) {
		return this.#dispatchSessionDraft(draft, TASK_BATCH_EVENT, TASK_DRAFT_COMMANDS, 'Task', preview);
	}

	async #dispatchSessionDraft({ actor, projectId, correlationId, verifyDraft, commands }, batchType, allowed, label, preview = false) {
		if (actor?.kind !== 'human' || actor.memberId !== this.humanId() || typeof verifyDraft !== 'function') {
			fail(ERRORS.UNAUTHORIZED, `${label} draft must be confirmed by this project user`);
		}
		if (projectId !== this.ledger.projectId) fail(ERRORS.NOT_FOUND, `${label} draft project has changed`);
		if (!Array.isArray(commands) || commands.length === 0 || commands.some((command) => !allowed.has(command?.type))) {
			fail(ERRORS.INVALID_ARGUMENT, `${label} draft contains an unsupported command`);
		}
		const scope = { actor, projectId, correlationId, verifyDraft };
		if (preview) return (await this.#stageSessionDraft(commands, scope, batchType)).results;
		if (commands.length === 1) {
			const [{ type, payload }] = commands;
			return [await this.dispatch({ ...scope, type, payload })];
		}

		return this.runExclusive(async () => {
			verifyDraft();
			const { at, changes, expectedHeadSeq, results } = await this.#stageSessionDraft(commands, scope, batchType);
			verifyDraft();
			try {
				await this.ledger.append({ type: batchType, projectId, actor, correlationId, at, payload: { changes } }, { expectedHeadSeq });
			} catch (error) {
				if (error?.code === 'E_LEDGER_HEAD_CHANGED') fail(ERRORS.REVISION, 'The project changed during confirmation; regenerate the draft.');
				if (error?.code === 'E_EVENT_TOO_LARGE') fail(ERRORS.INVALID_ARGUMENT, `This ${label} draft involves too many records; split it into smaller drafts.`);
				throw error;
			}
			const ev = batchType === ROSTER_BATCH_EVENT ? 'session.roster.batch.committed' : 'session.task.batch.committed';
			this.diag?.append({ ev, projectId, draftId: correlationId, commands: commands.length, changes: changes.length });
			return results;
		});
	}

	// Validate step by step on one temporary projection, write the whole batch once; later cards reference actual IDs generated by all prerequisite cards.
	async planGoals(command, { goals, originRefs }) {
		const { actor, projectId, correlationId } = command;
		const project = this.state.projects?.[projectId];
		if (!project || actor.memberId !== (actor.kind === 'human' ? this.humanId() : project.ownerMemberId)) {
			fail(ERRORS.UNAUTHORIZED, 'Only the user and project lead can define a goal list');
		}
		if (project.status === 'archived' || project.runState === 'stopped') fail(ERRORS.INVALID_STATE, 'Restore the project first');
		if (!isBoardIdle(this.state)) fail(ERRORS.CONFLICT, 'Handle existing tasks first; use tasks to check current progress.');
		if (!Array.isArray(goals) || !goals.length) fail(ERRORS.INVALID_ARGUMENT, 'Provide goals and key steps in execution order');
		const stepCount = goals.reduce((n,g)=>n+(Array.isArray(g?.steps) ? g.steps.length : 0),0);
		if (goals.length > PLAN_LIMITS.steps || stepCount > PLAN_LIMITS.steps) {
			fail(ERRORS.INVALID_ARGUMENT, `At most ${PLAN_LIMITS.steps} steps per plan; split the flow.`);
		}
		const refs = Array.isArray(originRefs) ? originRefs : [];
		const refsBytes = Buffer.byteLength(JSON.stringify(refs)) * stepCount;
		if (Buffer.byteLength(JSON.stringify(goals)) + refsBytes > PLAN_LIMITS.bytes) fail(ERRORS.INVALID_ARGUMENT, 'Flow content is too long; split the flow.');
		const commands = [];
		for (const goal of goals) {
			const title = typeof goal?.title === 'string' ? goal.title.trim() : '';
			if (!title || title.length > PLAN_LIMITS.title || !Array.isArray(goal.steps) || !goal.steps.length) {
				fail(ERRORS.INVALID_ARGUMENT, 'Each goal needs a title and at least one acceptable step');
			}
			const goalPath = { title, firstNumber: null };
			for (const step of goal.steps) {
				if (typeof step?.assigneeId !== 'string' || !step.assigneeId.trim()) fail(ERRORS.INVALID_ARGUMENT, 'Specify assigneeId for each step');
				if (!canPlanFor(this.state.members[step.assigneeId])) fail(ERRORS.INVALID_ARGUMENT, 'The assignee has left or is unavailable; choose another.');
				const { title, resultDefinition, assigneeId, qaRequired, qaChecklist, writeScopes, irreversible } = step;
				if (writeScopes !== undefined && (!Array.isArray(writeScopes) || writeScopes.some(item => typeof item !== 'string' || !item.trim()))) {
					fail(ERRORS.INVALID_ARGUMENT, 'writeScopes must be a list of files or directories');
				}
				commands.push({ type: 'task.create', goalPath, after: planPrerequisites(commands, step), payload: {
					title, resultDefinition, assigneeId, qaRequired, qaChecklist, writeScopes, irreversible,
					originRefs: refs,
				} });
			}
		}
		const { at, changes, expectedHeadSeq, results } = await this.#stageSessionDraft(commands, command, GOAL_PLAN_EVENT);
		try {
			await this.ledger.append({ type: GOAL_PLAN_EVENT, projectId, actor, correlationId, at,
				payload: { taskId: results[0].task.id, changes } }, { expectedHeadSeq });
		} catch (error) {
			if (error?.code === 'E_EVENT_TOO_LARGE') fail(ERRORS.INVALID_ARGUMENT, 'Flow content is too long; split the flow.');
			throw error;
		}
		this.diag?.append({ ev: 'project.goals.planned', projectId, goals: goals.length, steps: results.length });
		return { tasks: results.map(result => result.task) };
	}

	async #stageSessionDraft(commands, { actor, projectId, correlationId }, batchType) {
		let stagedState = this.state;
		const expectedHeadSeq = stagedState.lastSeq;
		const at = this.now();
		const changes = [];
		const staging = new TeamService({
			now: () => at,
			pmoMaxRounds: this.pmoMaxRounds,
			memberConfigPolicy: this.memberConfigPolicy,
			ledger: {
				projectId,
				get state() { return stagedState; },
				async append(draft) {
					const change = { type: draft.type, payload: draft.payload };
					if (!isDraftChange(batchType, change)) fail(ERRORS.INVALID_STATE, 'The draft produced an unsupported ledger change');
					const event = { ...draft, projectId, seq: stagedState.lastSeq + 1 };
					stagedState = applyEvent(stagedState, event);
					changes.push(change);
					return event;
				},
			},
		});
		const results = [];
		for (const { type, payload, goalPath, after } of commands) {
			if (batchType === GOAL_PLAN_EVENT) {
				const blockedBy = after.map(n => results[n - 1].task.id);
				const result = await staging.createTask({ type, actor, projectId, correlationId },
					{ ...payload, blockedBy }, { goalPath });
				goalPath.firstNumber ??= result.task.number;
				results.push(result);
				continue;
			}
			// Draft review happens in the outer layer. Leave commands still use reviewed handoff rules.
			results.push(await staging.dispatch({ type, payload, actor, projectId, correlationId, verifyDraft() {} }));
		}
		return { at, changes, expectedHeadSeq, results };
	}

	checkBlueprintCommand(command, payload) {
		const project = this.state.projects?.[command.projectId];
		if (!project?.blueprint) return;
		const { actor, type } = command;
		if (actor.kind === 'agent') {
			if (project.runState === 'stopped' || project.status === 'archived') fail(ERRORS.INVALID_STATE, 'The trial run is paused');
			if (!BLUEPRINT_AGENT_COMMANDS.has(type)) fail(ERRORS.UNAUTHORIZED, 'Team members only collaborate on the first sample; stage advancement is the responsibility of the user or project PMO');
			if (['stream.post', 'decision.request'].includes(type) && actor.memberId !== project.ownerMemberId) {
				fail(ERRORS.UNAUTHORIZED, 'Write content into the task discussion; the team lead relays it to the user');
			}
		}
		if (BLUEPRINT_MANAGED_COMMANDS.has(type) && command.seedBlueprint !== true) {
			fail(ERRORS.INVALID_STATE, 'Confirm dispatch or expansion through "First-run trial"');
		}
		if (type === 'member.message' && payload.memberId !== project.ownerMemberId) {
			fail(ERRORS.UNAUTHORIZED, 'Contact the team lead in the project main stream');
		}
	}

	async autoAdvanceBlueprint(projectId) {
		return this.runExclusive(async () => {
			const next = planBlueprintAdvance(this.state, this.state.projects?.[projectId]);
			if (!next) return null;
			return this.advanceBlueprint({ type: next.type, actor: PMO_ACTOR, projectId }, next.payload);
		});
	}

	async advanceBlueprint(command, payload) {
		const auto = command.actor === PMO_ACTOR;
		if (!auto && command.actor.kind !== 'human') fail(ERRORS.UNAUTHORIZED, 'The next trial step is confirmed by the user or project PMO');
		const state = this.state;
		const project = state.projects?.[command.projectId];
		const progress = blueprintProgress(state, project);
		if (!progress || project.status === 'archived') fail(ERRORS.INVALID_STATE, 'The current project has no advanceable first-run trial');
		const previous = latestBlueprintTask(state);
		if ((payload.taskId ?? null) !== progress.taskId) fail(ERRORS.REVISION, 'The trial task changed; refresh before confirming');
		// The user may record facts first. Pauses and pending decisions only block stage advancement; evidence stays in the ledger.
		if (command.type === 'project.blueprint.prepare') {
			if (!BLUEPRINT_START_STAGES.includes(progress.stage)) fail(ERRORS.INVALID_STATE, 'The current stage already has a dispatch record');
			const evidence = blueprintRunInput(progress, previous, payload);
			await this.append(command, 'project/blueprint-evidence', { kind: 'prepared', evidence });
			this.diag?.append({ ev: 'blueprint.prepared', projectId: project.id, taskId: progress.taskId, manualMinutes: evidence.manualMinutes });
			return { samplePrepared: true };
		}
		if (command.type === 'project.blueprint.recordTime') {
			if (progress.stage !== 'measure') fail(ERRORS.INVALID_STATE, 'Actual manual minutes for this round can be recorded only after the draft is accepted');
			const humanMinutes = blueprintNumber(payload.humanMinutes, 'trial manual minutes (including preparation and review)', 0, 10_080);
			await this.append(command, 'project/blueprint-evidence', { kind: 'time', evidence: { taskId: previous.id, humanMinutes } });
			this.diag?.append({ ev: 'blueprint.time', projectId: project.id, taskId: previous.id, humanMinutes });
			return { humanMinutes };
		}
		if (blocksBlueprintTask(state, progress.taskId)) fail(ERRORS.INVALID_STATE, 'Handle the pending decision in the inbox first');
		const plan = project.blueprint;
		switch (command.type) {
			case 'project.blueprint.start': {
				if (!BLUEPRINT_START_STAGES.includes(progress.stage) || project.runState === 'stopped') {
					fail(ERRORS.INVALID_STATE, 'Cannot dispatch the trial right now; handle existing tasks or restore the project');
				}
				const newInput = ['sample', 'manualMinutes', 'adjustment'].some((key) => Object.hasOwn(payload, key));
				const { manualMinutes, sample, adjustment } = progress.samplePrepared && !newInput
					? project.blueprintPrepared : blueprintRunInput(progress, previous, payload);
				const qaRequired = state.members?.[BLUEPRINT_ROLES.qa]?.kind === 'agent';
				const result = await this.createTask(command, {
					title: `First-run trial · ${plan.selected.work}`,
					resultDefinition: [
						`Deliver ${plan.output} from one real sample only. The user retains "${plan.humanWork}".`,
						...(adjustment ? [`This round adjusts the workflow per the user-confirmed "${adjustment}".`] : []),
					].join('\n\n'),
					ownerId: BLUEPRINT_ROLES.lead, assigneeId: BLUEPRINT_ROLES.executor,
					qaRequired, qaChecklist: plan.checks,
				}, { blueprintRun: { manualMinutes, sample } });
				this.diag?.append({ ev: 'blueprint.started', projectId: project.id, taskId: result.task.id, qaRequired, auto });
				return result;
			}
			case 'project.blueprint.confirm': {
				if (!auto || progress.stage !== 'measure' || !progress.roleReviewed || progress.confirmation) {
					fail(ERRORS.INVALID_STATE, 'The draft must pass acceptance by the role(s) the blueprint designates');
				}
				const confirmation = { taskId: previous.id, taskRevision: previous.revision, reviewerId: previous.reviewerId, confirmedAt: this.now() };
				await this.append(command, 'project/blueprint-evidence', { kind: 'confirmation', evidence: confirmation });
				this.diag?.append({ ev: 'blueprint.confirmed', projectId: project.id, ...confirmation });
				return { confirmation };
			}
			case 'project.blueprint.measure': {
				if (progress.stage !== 'measure' || (auto ? !progress.confirmation : payload.confirmed !== true)) {
					fail(ERRORS.INVALID_STATE, 'Measurement can be completed only after acceptance and confirming the draft is usable');
				}
				const humanMinutes = blueprintNumber(auto ? progress.humanMinutes : payload.humanMinutes ?? progress.humanMinutes, 'trial manual minutes (including review)', 0, 10_080);
				const manualMinutes = previous.blueprintRun.manualMinutes;
				const savedPerWeek = Math.round((manualMinutes - humanMinutes) * plan.selected.perWeek * 100) / 100;
				const measurement = { taskId: previous.id, manualMinutes, humanMinutes, savedPerWeek, qa: previous.qaRequired, measuredAt: this.now() };
				await this.append(command, 'project/blueprint-measured', { measurement });
				this.diag?.append({ ev: 'blueprint.measured', projectId: project.id, taskId: previous.id, savedPerWeek, auto });
				return { measurement };
			}
			case 'project.blueprint.expand': {
				if (progress.stage !== 'expand' || (!auto && payload.confirmed !== true)) fail(ERRORS.INVALID_STATE, 'You can confirm adding independent QA only after the draft is usable and the trial saves time');
				const role = plan.roles.find((entry) => entry.duty === 'qa');
				const result = await this.addMember(command, blueprintMemberFields(role));
				this.diag?.append({ ev: 'blueprint.expanded', projectId: project.id, taskId: previous.id, memberId: role.id, auto });
				return result;
			}
			default: fail(ERRORS.INVALID_ARGUMENT, 'Unknown trial action');
		}
	}

	async append(command, type, payload) {
		const event = await this.ledger.append({
			type,
			payload,
			actor: command.actor,
			correlationId: command.correlationId,
			at: this.now(),
		});
		return { event, result: payload };
	}

	async createProject(command, payload) {
		if (command.actor.kind !== 'human') fail(ERRORS.UNAUTHORIZED, 'only Human may create a Project');
		if (typeof payload.name !== 'string' || payload.name.trim() === '') fail(ERRORS.INVALID_ARGUMENT, 'project name is required');
		const id = this.ledger.projectId ?? payload.id ?? ids.project();
		// A duplicate id would overwrite the existing project's name/goal/owner/status (fold merges by id),
		// silently dropping the original project. create must be "new".
		if (this.state.projects?.[id] !== undefined) {
			fail(ERRORS.CONFLICT, `project ${id} already exists`);
		}
		// The workspace directory is **required** (user decision: every project must specify a directory): without it
		// members cannot activate and the PMO cannot dispatch, effectively creating an unusable project.
		// The only exception is internal seeding (payload.seed): it first creates a default project with a "workspace to be set",
		// with the first-run guide filling in the directory; otherwise boot itself would be blocked by this check.
		const rawWorkspace = typeof payload.workspacePath === 'string' ? payload.workspacePath.trim() : '';
		if (rawWorkspace === '' && payload.seed !== true) {
			fail(ERRORS.INVALID_ARGUMENT, 'The workspace directory is required: choose an existing directory as the project workspace');
		}
		if (rawWorkspace !== '') requireWorkspaceDirectory(rawWorkspace);
		const ownerMemberId = payload.ownerId ?? command.actor.memberId ?? this.humanId();
		const project = {
			id,
			name: payload.name.trim(),
			goal: payload.goal ?? '',
			ownerMemberId,
			workspacePath: rawWorkspace,
			status: 'active',
			createdAt: this.now(),
		};
		await this.append({ ...command, projectId: id }, 'project/created', {
			name: project.name,
			goal: project.goal,
			ownerMemberId,
			workspacePath: project.workspacePath,
			pmoAuto: payload.pmoAuto !== false,
			...(payload.blueprint ? { blueprint: payload.blueprint } : {}),
			status: project.status,
		});
		return { project: { ...project, compactHandoff: this.state.projects[id].compactHandoff } };
	}

	/**
	 * Ledger self-check/repair entry (Human only). `ledger.repair()` previously had no production call site:
	 * after a rollback failure poisoned the ledger, there was no recovery path besides restarting the host.
	 */
	async repairLedger(command) {
		if (command.actor.kind !== 'human') fail(ERRORS.UNAUTHORIZED, 'only Human may repair the ledger');
		const result = this.ledger.repair();
		this.diag?.append({
			ev: 'ledger.repaired',
			projectId: command.projectId ?? null,
			repair: result?.repair ?? null,
			events: result?.events ?? null,
			stateLastSeq: result?.stateLastSeq ?? null,
		});
		return {
			repaired: result?.repair ?? null,
			repairs: Array.isArray(result?.repairs) ? result.repairs : [],
			events: result?.events ?? null,
			stateLastSeq: result?.stateLastSeq ?? null,
			// Recovery range and gap: a failed batch may leave a prefix on disk; callers must be able to see it.
			acceptedRange: result?.acceptedRange ?? null,
			seqGaps: Array.isArray(result?.seqGaps) ? result.seqGaps : [],
		};
	}
	async changeProjectWorkspace(command, payload) {
		if (command.actor.kind !== 'human') fail(ERRORS.UNAUTHORIZED, 'only Human may change the Project workspace');
		const projectId = command.projectId;
		const project = this.state.projects?.[projectId];
		if (project === undefined) fail(ERRORS.NOT_FOUND, `project ${String(projectId)} not found`);
		if (typeof payload.workspacePath !== 'string' || payload.workspacePath.trim() === '') {
			fail(ERRORS.INVALID_ARGUMENT, 'workspacePath is required');
		}
		const workspacePath = requireWorkspaceDirectory(payload.workspacePath.trim());
		await this.append(command, 'project/workspace-changed', {
			projectId,
			workspacePath,
			reason: payload.reason ?? '',
		});
		return { project: { ...project, workspacePath } };
	}

	// P4: project archive (soft delete) — the append-only ledger discipline forbids physical deletion; archived
	// projects disappear from the workbench (bootstrap filters them); member DSH sessions are unaffected.
	// P6: project run state (start/stop/handoff) — the Human's global control surface.
	// 'stopped': PMO tick stops dispatching (re-dispatch/heartbeat/escalation/continue all stop); running
	// turns finish naturally; 'running' (default): normal driving. On start, explicitStart=true
	// lifts the empty-project P1a wait gate (an explicit Human start is an instruction).
	async setProjectRunState(command, payload) {
		const projectId = command.projectId;
		const project = this.state.projects?.[projectId];
		if (project === undefined) fail(ERRORS.NOT_FOUND, `project ${String(projectId)} not found`);
		const runState = payload.runState;
		if (runState !== 'running' && runState !== 'stopped') fail(ERRORS.INVALID_ARGUMENT, 'runState must be running or stopped');
		if (command.actor.kind !== 'human') fail(ERRORS.UNAUTHORIZED, 'only Human may change the project run state');
		await this.append(command, 'project/run-state', { projectId, runState, reason: payload.reason ?? '' });
		return { project: { ...project, runState, explicitStart: runState === 'running' ? true : project.explicitStart === true } };
	}


	async handoffProject(command, payload) {
		const projectId = command.projectId;
		const project = this.state.projects?.[projectId];
		if (project === undefined) fail(ERRORS.NOT_FOUND, `project ${String(projectId)} not found`);
		if (command.actor.kind !== 'human') fail(ERRORS.UNAUTHORIZED, 'only Human may request a handoff');
		if (typeof project.workspacePath !== 'string' || project.workspacePath.trim() === '') {
			fail(ERRORS.INVALID_STATE, 'The project has no workspace directory; cannot write the handoff document');
		}
		const nowMs = this.now();
		const markdown = handoffMarkdown(this.state, project, nowMs);
		const docsDir = pathDefault.join(project.workspacePath, 'docs');
		mkdirSync(docsDir, { recursive: true });
		const stamp = new Date(nowMs).toISOString().replace(/[:T]/g, '-').slice(0, 19);
		const filePath = pathDefault.join(docsDir, `HANDOFF-${stamp}.md`);
		writeFileSync(filePath, markdown, 'utf8');
		await this.append(command, 'project/handoff', { projectId, filePath, reason: payload.reason ?? '' });
		return { project, filePath };
	}

	async setProjectArchive(command, payload) {
		const projectId = command.projectId;
		const project = this.state.projects?.[projectId];
		if (project === undefined) fail(ERRORS.NOT_FOUND, `project ${String(projectId)} not found`);
		const archived = payload.archived !== false;
		if (command.actor.kind !== 'human') fail(ERRORS.UNAUTHORIZED, 'only Human may archive a project');
		if (archived === false && project.status === 'archived') fail(ERRORS.INVALID_STATE, 'archived projects cannot be un-archived in this version');
		// Archive permission is decided by the Host layer (the registry is the global project list; this service holds only
		// its own project's ledger and cannot see other projects — the old implementation's "last active project" check
		// was always 1 in this ledger, so every archive was wrongly rejected with 409).
		await this.append(command, 'project/archived', { projectId, archived, reason: payload.reason ?? '' });
		return { project: { ...project, status: archived ? 'archived' : 'active' } };
	}

	async setCompactHandoff(command, { compactHandoff }) {
		if (command.actor.kind !== 'human') fail(ERRORS.UNAUTHORIZED, 'only Human may change project handoff');
		const project = this.state.projects?.[command.projectId];
		if (!project) fail(ERRORS.NOT_FOUND, 'project not found');
		if (project.status === 'archived') fail(ERRORS.INVALID_STATE, 'archived project is read-only');
		if (typeof compactHandoff !== 'boolean') fail(ERRORS.INVALID_ARGUMENT, 'compactHandoff must be boolean');
		if ((project.compactHandoff === true) !== compactHandoff) {
			await this.append(command, 'project/handoff-updated', { projectId: command.projectId, compactHandoff });
		}
		return { project: this.state.projects[command.projectId] };
	}

	async setProjectPmo(command, payload) {		const projectId = command.projectId;
		const project = this.state.projects?.[projectId];
		if (project === undefined) fail(ERRORS.NOT_FOUND, `project ${String(projectId)} not found`);
		if (typeof payload.pmoAuto !== 'boolean') fail(ERRORS.INVALID_ARGUMENT, 'pmoAuto must be boolean');
		const isOwner = command.actor.kind === 'agent' && command.actor.memberId === project.ownerMemberId;
		if (command.actor.kind !== 'human' && !isOwner) fail(ERRORS.UNAUTHORIZED, 'only Human or the Project owner may change PMO mode');
		await this.append(command, 'project/pmo-updated', { projectId, pmoAuto: payload.pmoAuto, reason: payload.reason ?? '' });
		return { project: { ...project, pmoAuto: payload.pmoAuto } };
	}

	async changeProjectOwner(command, payload) {
		if (command.actor.kind !== 'human') fail(ERRORS.UNAUTHORIZED, 'only Human may change the Project owner');
		const projectId = command.projectId;
		const project = this.state.projects?.[projectId];
		if (project === undefined) fail(ERRORS.NOT_FOUND, `project ${String(projectId)} not found`);
		const ownerMemberId = payload.ownerMemberId;
		if (typeof ownerMemberId !== 'string' || this.state.members?.[ownerMemberId] === undefined) {
			fail(ERRORS.INVALID_ARGUMENT, 'ownerMemberId must name an existing member');
		}
		await this.append(command, 'project/owner-changed', { projectId, ownerMemberId, reason: payload.reason ?? '' });
		return { project: { ...project, ownerMemberId } };
	}

	async postStream(command, payload, quickId) {
		// #65: main-stream messages may carry images/files (persistent references in DSH attachment storage); attachments without text still count as a message.
		const attachments = normalizeAttachments(payload.attachments);
		const typed = typeof payload.body === 'string' ? payload.body.trim() : '';
		if (typed === '' && attachments.length === 0) fail(ERRORS.INVALID_ARGUMENT, 'stream message body is required');
		// In a standard DSH session, @ inserts a session link: recognize @ by its raw text first (the link contains the session id) and display it as "@name" in the main stream.
		const body = typed === '' ? describeAttachments(attachments) : plainMentionLinks(typed);
		const author = this.state.members?.[command.actor.memberId];
		if (author === undefined) fail(ERRORS.UNAUTHORIZED, 'actor must be a Team member');
		let requestHash;
		if (quickId !== undefined) {
			if (author.kind !== 'human') fail(ERRORS.UNAUTHORIZED, 'Fast dispatch may only be initiated by a user');
			if (quickId.length <= 6 || quickId.length > 128) fail(ERRORS.INVALID_ARGUMENT, 'Invalid dispatch id');
			if (!this.state.projects?.[command.projectId]) fail(ERRORS.NOT_FOUND, 'Dispatch project does not exist');
			// Use the original request, not the rendered body, preserving @ sessions, attachments, and source differences. Trust only persisted events, valid across restarts.
			requestHash = sha256Hex(canonicalJson(payload));
			const previous = this.ledger.events.findLast(event => event.type === 'stream/posted'
				&& event.correlationId === quickId && event.projectId === command.projectId
				&& event.actor.kind === 'human' && event.actor.memberId === author.id);
			if (previous) {
				if (previous.payload.requestHash !== requestHash) fail(ERRORS.CONFLICT, 'Dispatch content changed; start again');
				this.diag?.append({ ev:'stream.quick.reused', projectId:command.projectId, seq:previous.seq });
				return { entry: { ...previous.payload, seq: previous.seq }, event: previous };
			}
			// No new tasks while the lead executes a list. Handle receipt re-fetch first, then reject new assignments from a stale page.
			if (activePlan(this.state)) fail(ERRORS.BLOCKED, 'A goal list is running; wait for it to finish before assigning tasks.');
		}
		// seq comes from the ledger event (fold uses event.seq; phantom counters in payload are ignored,
		// and under concurrency they even duplicated — previously causing API responses to disagree with the projection).
		// kind must reflect the true author: `human_message` is the Waker's only basis for "a Human gave an instruction"
		// (it triggers task-card wakes); marking agent speech as it would let an agent impersonate the Human.
		// taskIds: task cards attached by the PMO in the main stream (rendered inline); accept only cards that exist in this project.
		const taskIds = Array.isArray(payload.taskIds)
			? [...new Set(payload.taskIds.filter((id) => typeof id === 'string' && Object.hasOwn(this.state.tasks ?? {}, id)))]
			: [];
		// @members take effect only on Human messages (the lead receives them as usual; mentioned members are woken separately, see waker).
		const mentions = command.actor.kind === 'human' && !this.state.projects?.[command.projectId]?.blueprint
			? findMentions(typed, this.state.members) : [];
		const suggestion = command.actor.kind === 'human' ? this.currentPrediction() : null;
		const rule = command.actor.kind === 'human' && correctionRule(body, taskIds);
		const parent = payload.parentEventId;
		if (parent != null && !this.ledger.events.some(event=>event.id===parent && event.projectId===command.projectId && event.type==='stream/posted')) {
			fail(ERRORS.INVALID_ARGUMENT,'parent message must belong to this project');
		}
		const entry = {
			kind: command.actor.kind === 'human' ? 'human_message' : 'milestone',
			authorId: author.id,
			body,
			...(requestHash ? { requestHash } : {}),
			at: this.now(),
			...(taskIds.length > 0 ? { taskIds } : {}),
			...(rule ? {projectRule:rule} : {}),
			...(parent ? {parentEventId:parent} : {}),
			...(attachments.length > 0 ? { attachments } : {}),
			...(mentions.length > 0 ? { mentions } : {}),
			...(suggestion && payload.predictionId === suggestion.id ? { prediction: {
				id:suggestion.id, text:suggestion.text, adopted:payload.predictionAdopted===true, edited:body !== suggestion.text,
				...(suggestion.ruleKeys?.length ? {ruleKeys:suggestion.ruleKeys} : {}),
			} } : {}),
		};
		const event = await this.ledger.append({
			type: 'stream/posted',
			payload: entry,
			actor: command.actor,
			correlationId: quickId,
			projectId: command.projectId,
			at: this.now(),
		});
		return { entry: { ...entry, seq: event.seq }, event };
	}

	async addMember(command, payload) {
		if (command.actor.kind !== 'human' && command.actor !== PMO_ACTOR) fail(ERRORS.UNAUTHORIZED, 'only Human or the pilot PMO may create a member');
		if (typeof payload.name !== 'string' || payload.name.trim() === '') fail(ERRORS.INVALID_ARGUMENT, 'member name is required');
		// When the caller supplies id, it must be a non-empty string that is not taken: otherwise it overwrites an existing member
		// (fold merges by id, losing sessionId/config together), or a non-string id is ignored by
		// fold while still reporting success.
		if (payload.id !== undefined) {
			if (typeof payload.id !== 'string' || payload.id.trim() === '') {
				fail(ERRORS.INVALID_ARGUMENT, 'member id must be a non-empty string');
			}
			if (this.state.members?.[payload.id] !== undefined) {
				fail(ERRORS.CONFLICT, `member ${payload.id} already exists`);
			}
		}
		const status = payload.status === undefined ? MEMBER_STATUS.IDLE : payload.status;
		if (!MEMBER_STATUS_VALUES.has(status)) {
			fail(ERRORS.INVALID_ARGUMENT, `member status must be one of ${[...MEMBER_STATUS_VALUES].join(', ')}`);
		}
		const member = {
			id: payload.id ?? ids.member(),
			name: payload.name.trim(),
			kind: payload.kind === 'human' ? 'human' : 'agent',
			role: payload.role ?? '',
			personality: typeof payload.personality === 'string' ? payload.personality : '',
			status,
			createdAt: this.now(),
		};
		if (payload.duty !== undefined && payload.duty !== null && !['lead', 'qa', 'executor'].includes(payload.duty)) {
			fail(ERRORS.INVALID_ARGUMENT, 'member duty must be one of lead, qa, executor');
		}
		// Members created from a team or talent market carry the source team, talent (with version), duty, and skills (lib/domain/catalog.js).
		const ref = (value) => (typeof value === 'string' && value.trim() !== '' ? value.trim().slice(0, 64) : null);
		const team = ref(payload.team);
		const talent = ref(payload.talent);
		const talentVersion = talent === null ? null : ref(payload.talentVersion);
		const skills = Array.isArray(payload.skills) ? payload.skills.filter((name) => typeof name === 'string' && name.trim() !== '').map((name) => name.trim()) : [];
		const avatar = memberAvatar(payload.avatar);
		await this.append(command, 'project/member-added', {
			memberId: member.id,
			name: member.name,
			kind: member.kind,
			role: member.role,
			personality: member.personality,
			status: member.status,
			projectId: payload.projectId,
			...(team !== null ? { team } : {}),
			...(talent !== null ? { talent, ...(talentVersion !== null ? { talentVersion } : {}) } : {}),
			...(payload.duty ? { duty: payload.duty } : {}),
			...(skills.length > 0 ? { skills } : {}),
			...(avatar !== null ? { avatar } : {}),
		});
		return { member };
	}

	async recordWake(memberId, info, projectId = Object.keys(this.state.projects ?? {})[0]) {
		const event = {
			type: info.ok === true ? 'wake/delivered' : 'wake/failed',
			payload: { memberId, taskId: info.taskId ?? null, reason: info.reason ?? null, messageId: info.messageId ?? null, error: info.error ?? null,
				...(info.pmoAdvice ? { pmoAdvice: info.pmoAdvice } : {}),
				...(Number.isSafeInteger(info.streamSeq) ? { streamSeq: info.streamSeq } : {}),
				...(Number.isSafeInteger(info.directSeq) ? { directSeq: info.directSeq, sessionId: info.sessionId ?? null } : {}),
				...(Number.isSafeInteger(info.nudgeRevision) ? { nudgeRevision: info.nudgeRevision } : {}),
				...(info.notice ? { notice: info.notice } : {}),
				...(info.decisionId ? { decisionId: info.decisionId } : {}),
				...(info.planKey ? { planKey: info.planKey } : {}) },
			actor: { kind: 'system' },
			projectId,
			at: this.now(),
		};
		await this.ledger.append(event);
		return event;
	}

	async bindHostSession(sessionId, projectId = Object.keys(this.state.projects ?? {})[0]) {
		if (typeof sessionId !== 'string' || sessionId === '') fail(ERRORS.INVALID_ARGUMENT, 'host sessionId is required');
		await this.ledger.append({
			type: 'team/host-bound',
			payload: { sessionId },
			actor: { kind: 'system' },
			projectId,
			at: this.now(),
		});
		return { sessionId };
	}

	async bindMemberSession(command, payload, requestedRoute) {
		if (command.actor.kind !== 'human') fail(ERRORS.UNAUTHORIZED, 'only Human may bind a member session');
		const member = this.state.members?.[payload.memberId];
		if (member === undefined) fail(ERRORS.NOT_FOUND, `member ${String(payload.memberId)} not found`);
		// Retired members must not revive through bind; rejoining must go through member.rejoin (clearing talentPool).
		if (member.status === 'retired') fail(ERRORS.INVALID_STATE, `member ${member.name ?? member.id} is retired`);
		if (typeof payload.sessionId !== 'string' || payload.sessionId === '') fail(ERRORS.INVALID_ARGUMENT, 'sessionId is required');
		await this.append(command, 'member/session-bound', {
			memberId: member.id,
			sessionId: payload.sessionId,
			status: 'running',
			...(requestedRoute && { requestedRoute: { provider: requestedRoute.provider ?? '', model: requestedRoute.model ?? '' } }),
		});
		return { member: this.state.members[member.id] };
	}

	async failMember(command, payload) {
		if (command.actor.kind !== 'human') fail(ERRORS.UNAUTHORIZED, 'only Human may mark a member failed');
		const member = this.state.members?.[payload.memberId];
		if (member === undefined) fail(ERRORS.NOT_FOUND, `member ${String(payload.memberId)} not found`);
		// retired is terminal: changing retired to failed would let member.bind revive the member later.
		if (member.status === 'retired') fail(ERRORS.INVALID_STATE, `member ${member.id} is retired`);
		await this.append(command, 'member/failed', { memberId: member.id, reason: payload.reason ?? '' });
		return { member: { ...member, status: 'failed', failure: payload.reason ?? '' } };
	}

	async retireMember(command, payload) {
		if (command.actor.kind !== 'human') fail(ERRORS.UNAUTHORIZED, 'only Human may retire a member');
		const member = this.state.members?.[payload.memberId];
		if (member === undefined) fail(ERRORS.NOT_FOUND, `member ${String(payload.memberId)} not found`);
		await this.append(command, 'project/member-retired', { memberId: member.id });
		return { member: { ...member, status: 'retired' } };
	}

	async updateMemberProfile(command, payload) {
		if (command.actor.kind !== 'human') fail(ERRORS.UNAUTHORIZED, 'only Human may change name, role, personality or avatar');
		const member = this.state.members?.[payload.memberId];
		if (member === undefined || member.kind !== 'agent') fail(ERRORS.NOT_FOUND, `agent ${String(payload.memberId)} not found`);
		const text = (value) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined);
		const name = text(payload.name);
		const role = text(payload.role);
		// An empty personality means "leave it unchanged", not "clear it".
		const personality = text(payload.personality);
		const avatar = memberAvatar(payload.avatar);
		const avatarChanged = avatar !== null && JSON.stringify(avatar) !== JSON.stringify(member.avatar ?? null);
		if (name === undefined && role === undefined && personality === undefined && !avatarChanged) {
			fail(ERRORS.INVALID_ARGUMENT, 'name, role, personality or avatar is required');
		}
		await this.append(command, 'member/profile-updated', {
			memberId: member.id,
			...(name === undefined ? {} : { name }),
			...(role === undefined ? {} : { role }),
			...(personality === undefined ? {} : { personality }),
			...(avatarChanged ? { avatar } : {}),
			updatedBy: command.actor.memberId,
			reason: payload.reason ?? '',
		});
		return { member: this.state.members[member.id] };
	}

	/** An Agent may evolve its own working personality, never its name/role. */
	async evolveMember(command, payload) {
		if (command.actor.kind !== 'agent') fail(ERRORS.UNAUTHORIZED, 'only an Agent may evolve its personality');
		const member = this.state.members?.[command.actor.memberId];
		if (member === undefined) fail(ERRORS.NOT_FOUND, 'actor member not found');
		if (payload.memberId !== undefined && payload.memberId !== member.id) {
			fail(ERRORS.UNAUTHORIZED, 'an Agent may only evolve itself');
		}
		const checked = checkPersonality(payload.personality);
		if (!checked.ok) fail(ERRORS.INVALID_ARGUMENT, checked.reason);
		await this.append(command, 'member/distilled', {
			memberId: member.id,
			personality: checked.personality,
			updatedBy: member.id,
			reason: payload.reason ?? 'self-evolution',
		});
		return { member: this.state.members[member.id] };
	}

	/** Human/Lead-triggered distillation snapshot; model quality is a later step. */
	async distillMember(command, payload) {
		if (command.actor.kind !== 'human' && command.actor.kind !== 'agent') fail(ERRORS.UNAUTHORIZED, 'a member is required');
		const member = this.state.members?.[payload.memberId];
		if (member === undefined || member.kind !== 'agent') fail(ERRORS.NOT_FOUND, `agent ${String(payload.memberId)} not found`);
		const lead = this.state.projects?.[command.projectId]?.ownerMemberId === command.actor.memberId;
		if (command.actor.kind !== 'human' && !lead && command.actor.memberId !== member.id) {
			fail(ERRORS.UNAUTHORIZED, 'only Human, the Project owner or the member may distill');
		}
		const supplied = typeof payload.personality === 'string' && payload.personality.trim() !== '';
		const checked = checkPersonality(supplied ? payload.personality : member.personality);
		if (!checked.ok) fail(ERRORS.INVALID_ARGUMENT, supplied ? checked.reason : `distillation needs a personality: ${checked.reason}`);
		await this.append(command, 'member/distilled', {
			memberId: member.id,
			personality: checked.personality,
			updatedBy: command.actor.memberId,
			reason: payload.reason ?? 're-distill',
		});
		return { member: this.state.members[member.id] };
	}

	async messageMember(command, payload) {
		if (command.actor.kind !== 'human') fail(ERRORS.UNAUTHORIZED, 'only Human may message a member');
		const member = this.state.members?.[payload.memberId];
		if (member === undefined || member.kind !== 'agent') fail(ERRORS.NOT_FOUND, `agent ${String(payload.memberId)} not found`);
		const body = typeof payload.body === 'string' ? payload.body.trim() : '';
		if (body === '') fail(ERRORS.INVALID_ARGUMENT, 'message body is required');
		let correlationId = command.correlationId;
		const sessionId = member.sessionId ?? null;
		if (payload.direct === true) {
			correlationId ??= ids.event();
			if (typeof correlationId !== 'string' || !correlationId.trim() || correlationId.length > 128) fail(ERRORS.INVALID_ARGUMENT, 'Invalid message id');
			if (body.length > 16000) fail(ERRORS.INVALID_ARGUMENT, 'A single message may contain at most 16000 characters; send it in parts.');
			const prior = memberMessages(this.ledger.events, member.id).findLast(({ event }) =>
				event.correlationId === correlationId && event.projectId === command.projectId && event.actor.memberId === command.actor.memberId);
			if (prior) {
				if (prior.event.payload.body !== body) fail(ERRORS.CONFLICT, 'Message content changed; send again.');
				return { event: prior.event, memberId: member.id };
			}
			const project = this.state.projects?.[command.projectId];
			if (!project || project.status === 'archived' || (member.projectId && member.projectId !== command.projectId)) fail(ERRORS.INVALID_STATE, 'The project is unavailable; cannot send.');
			if (!project.workspacePath?.trim()) fail(ERRORS.INVALID_STATE, 'Set the project workspace directory first.');
			if (member.status === 'retired') fail(ERRORS.INVALID_STATE, 'The member has left.');
			if (member.status === 'failed') fail(ERRORS.INVALID_STATE, 'The member is unavailable; retry from the member profile first.');
			if ((Object.hasOwn(payload, 'sessionId') && payload.sessionId !== sessionId) || !validMemberSession(this.state, member)) {
				fail(ERRORS.CONFLICT, 'The member session changed or is unavailable; reopen and send again.');
			}
			if (sessionId && member.routeStale) {
				fail(ERRORS.CONFLICT, 'The member session still uses the old configuration; reset the session in "Member profile → Collaboration and management" before sending.');
			}
		}
		const event = await this.ledger.append({
			type: 'member/message',
			payload: { memberId: member.id, authorId: command.actor.memberId, body, at: this.now(),
				...(payload.direct === true ? { direct: true, sessionId } : {}) },
			actor: command.actor,
			correlationId,
			projectId: command.projectId,
			at: this.now(),
		});
		return { event, memberId: member.id };
	}

	async addMemberNote(command, payload) {
		const member = this.state.members?.[payload.memberId ?? command.actor.memberId];
		if (member === undefined || member.kind !== 'agent') fail(ERRORS.NOT_FOUND, `agent ${String(payload.memberId ?? command.actor.memberId)} not found`);
		if (command.actor.kind === 'agent' && command.actor.memberId !== member.id) {
			fail(ERRORS.UNAUTHORIZED, 'an Agent may only note itself');
		}
		const text = typeof payload.text === 'string' ? payload.text.trim() : '';
		if (text === '') fail(ERRORS.INVALID_ARGUMENT, 'note text is required');
		await this.append(command, 'member/note-added', {
			memberId: member.id,
			text,
			addedBy: command.actor.memberId,
		});
		return { member: this.state.members[member.id] };
	}

	async addMemberSkill(command, payload) {
		const member = this.state.members?.[payload.memberId ?? command.actor.memberId];
		if (member === undefined || member.kind !== 'agent') fail(ERRORS.NOT_FOUND, `agent ${String(payload.memberId ?? command.actor.memberId)} not found`);
		if (command.actor.kind === 'agent' && command.actor.memberId !== member.id) {
			fail(ERRORS.UNAUTHORIZED, 'an Agent may only add its own skill');
		}
		const name = typeof payload.name === 'string' ? payload.name.trim() : '';
		if (name === '') fail(ERRORS.INVALID_ARGUMENT, 'skill name is required');
		await this.append(command, 'member/skill-added', {
			memberId: member.id,
			name,
			addedBy: command.actor.memberId,
		});
		return { member: this.state.members[member.id] };
	}

	describeMemberDeparture(projectId, payload, { reviewed = false } = {}) {
		const member = this.state.members?.[payload.memberId];
		if (member === undefined || member.kind !== 'agent') fail(ERRORS.NOT_FOUND, `agent ${String(payload.memberId)} not found`);
		const unfinished = unfinishedTasksFor(this.state, member.id);
		let successor = null;
		if (payload.successorId !== undefined) {
			successor = this.state.members?.[payload.successorId];
			if (successor?.kind !== 'agent' || successor.id === member.id
				|| ![MEMBER_STATUS.IDLE, MEMBER_STATUS.RUNNING].includes(successor.status)) {
				fail(ERRORS.INVALID_ARGUMENT, 'The successor must be another active member in the same project.');
			}
		}
		if (reviewed || successor !== null) {
			const project = this.state.projects?.[projectId];
			if (member.status === MEMBER_STATUS.RETIRED) fail(ERRORS.INVALID_STATE, 'The member has already left.');
			if ((project?.ownerMemberId ?? project?.ownerId) === member.id) fail(ERRORS.INVALID_STATE, 'Change the project lead before processing the departure.');
			if (unfinished.length > 0 && successor === null) {
				fail(ERRORS.INVALID_ARGUMENT, 'The member has unfinished tasks; specify a successor and regenerate the draft.');
			}
		}
		return { member, unfinished, successor };
	}

	async leaveMember(command, payload) {
		if (command.actor.kind !== 'human') fail(ERRORS.UNAUTHORIZED, 'only Human may move a member to the talent pool');
		const { member, unfinished, successor } = this.describeMemberDeparture(command.projectId, payload, { reviewed: command.verifyDraft !== undefined });
		// With a successor, commit the existing task transfers first. A partial write can
		// leave the departing member active, but must never strand their unfinished cards.
		const transfer = successor === null ? null : await this.takeoverMember(command, {
			fromMemberId: member.id, toMemberId: successor.id, reason: payload.reason,
		});
		await this.append(command, 'member/left-team', { memberId: member.id, reason: payload.reason ?? '' });
		return {
			member: this.state.members[member.id],
			unfinishedTasks: (transfer === null ? unfinished : []).map((task) => ({ id: task.id, number: task.number, title: task.title, status: task.status })),
			...(transfer === null ? {} : { transferredTasks: transfer.tasks }),
		};
	}

	async rejoinMember(command, payload) {
		if (command.actor.kind !== 'human') fail(ERRORS.UNAUTHORIZED, 'only Human may recruit from the talent pool');
		const member = this.state.members?.[payload.memberId];
		if (member === undefined || member.kind !== 'agent') fail(ERRORS.NOT_FOUND, `agent ${String(payload.memberId)} not found`);
		if (member.status !== 'retired') fail(ERRORS.INVALID_STATE, 'member is already in the team');
		await this.append(command, 'member/rejoined', { memberId: member.id, reason: payload.reason ?? '' });
		return { member: this.state.members[member.id] };
	}

	async takeoverMember(command, payload) {
		if (command.actor.kind !== 'human') fail(ERRORS.UNAUTHORIZED, 'only Human may assign a successor');
		const from = this.state.members?.[payload.fromMemberId];
		const to = this.state.members?.[payload.toMemberId];
		if (from === undefined) fail(ERRORS.NOT_FOUND, `member ${String(payload.fromMemberId)} not found`);
		if (to === undefined || to.kind !== 'agent' || to.status === 'retired') {
			fail(ERRORS.INVALID_ARGUMENT, 'successor must be an active Agent');
		}
		const unfinished = unfinishedTasksFor(this.state, from.id);
		const taken = [];
		for (const task of unfinished) {
			await this.append(command, 'task/taken-over', {
				taskId: task.id,
				revision: task.revision + 1,
				fromMemberId: from.id,
				toMemberId: to.id,
				reason: payload.reason ?? `takeover from ${from.name}`,
			});
			taken.push(this.state.tasks[task.id]);
		}
		return { from: from.id, to: to.id, tasks: taken };
	}

	/** Lead (Project owner) or Human may update another member's config. */
	async updateMemberConfig(command, payload) {
		const member = this.state.members?.[payload.memberId];
		if (member === undefined) fail(ERRORS.NOT_FOUND, `member ${String(payload.memberId)} not found`);
		const project = this.state.projects?.[command.projectId];
		const isHuman = command.actor.kind === 'human';
		const isLead = project?.ownerMemberId === command.actor.memberId || project?.ownerId === command.actor.memberId;
		if (!isHuman && !isLead) fail(ERRORS.UNAUTHORIZED, 'only the Project owner or Human may update member config');
		if (command.actor.memberId === member.id) {
			fail(ERRORS.UNAUTHORIZED, 'a member cannot update its own config; Lead self-config is Human-only');
		}
		if (Number.isSafeInteger(payload.expectedConfigVersion) && payload.expectedConfigVersion !== (member.configVersion ?? 0)) {
			fail(ERRORS.REVISION, 'member config changed since you read it', {
				details: { expected: payload.expectedConfigVersion, current: member.configVersion ?? 0 },
			});
		}
		const current = normalizeMemberConfig(member.config ?? {});
		const result = applyMemberConfigPatch(current, payload.patch ?? {}, {
			// policy must come only from server injection: allowing the command payload to override it lets the caller define
			// its own authorization boundary (measured: allowedModels could be expanded to unauthorized models).
			policy: { ...this.memberConfigPolicy },
			configVersion: member.configVersion ?? 0,
		});
		if (!result.changed) return { member, config: current, changed: false };
		const nextConfig = {
			...result.config,
			updatedBy: command.actor.memberId ?? command.actor.kind,
			updatedAt: this.now(),
			reason: typeof payload.reason === 'string' ? payload.reason : '',
		};
		// Routing field (provider/model) changes must be marked separately: a live session's provider is fixed at creation,
		// and appending only model/selection cannot change the route (real case: the model was changed to Qwen while provider
		// stayed deepseek-official, reporting a missing DEEPSEEK_API_KEY and never recovering).
		const routeChanged = (current.provider ?? '') !== (nextConfig.provider ?? '')
			|| (current.model ?? '') !== (nextConfig.model ?? '');
		await this.append(command, 'member/config-updated', {
			memberId: member.id,
			config: nextConfig,
			configVersion: nextConfig.configVersion,
			before: result.before,
			reason: nextConfig.reason,
			routeChanged,
		});
		return {
			member: { ...member, config: nextConfig, configVersion: nextConfig.configVersion, routeStale: routeChanged ? true : member.routeStale === true },
			config: nextConfig,
			changed: true,
			routeChanged,
		};
	}

	async retryMember(command, payload) {
		const member = this.state.members?.[payload.memberId];
		if (member === undefined) fail(ERRORS.NOT_FOUND, `member ${String(payload.memberId)} not found`);
		// Restarting a retired member must go through member.rejoin (clearing talentPool/leftTeamAt).
		if (member.status === 'retired') fail(ERRORS.INVALID_STATE, `member ${member.name ?? member.id} is retired; use member.rejoin`);
		const project = this.state.projects?.[command.projectId];
		const isHuman = command.actor.kind === 'human';
		const isLead = project?.ownerMemberId === command.actor.memberId || project?.ownerId === command.actor.memberId;
		if (!isHuman && !isLead) fail(ERRORS.UNAUTHORIZED, 'only the Project owner or Human may retry a member');
		await this.append(command, 'member/retry-requested', {
			memberId: member.id,
			reason: typeof payload.reason === 'string' ? payload.reason : '',
		});
		return { member: { ...member, status: 'provisioning' } };
	}

	/** Host/Waker calls these; actor is system, never a Human decision. */
	async recordMemberFailure(memberId, failure, projectId = Object.keys(this.state.projects ?? {})[0]) {
		const member = this.state.members?.[memberId];
		if (member === undefined) fail(ERRORS.NOT_FOUND, `member ${String(memberId)} not found`);
		// A retired member must not be changed to failed by a late LLM failure (fold has no retired guard on this event,
		// and member.bind could then revive the member). Ignore it and write no event.
		if (member.status === 'retired') return null;
		const attempt = Number.isSafeInteger(failure.attempt) ? failure.attempt : (member.lastFailure?.attempt ?? 0) + 1;
		const fatal = failure.category === 'auth' || failure.category === 'billing' || failure.category === 'policy' || failure.category === 'unknown'
			|| failure.category === 'session';
		// Tool-argument and provider dumps can run to kilobytes; the ledger and
		// the risk list only ever need a human-readable first act of the error.
		const message = typeof failure.message === 'string' && failure.message.length > 400
			? failure.message.slice(0, 400) + '…'
			: failure.message;
		const recorded = { ...failure, message, attempt };
		await this.ledger.append({
			type: 'member/llm-failed',
			payload: { ...recorded, memberId, fatal },
			actor: { kind: 'system' },
			projectId,
			at: this.now(),
		});
		this.diag?.append({
			ev: fatal ? 'member.fail' : 'member.llm-failed',
			memberId,
			category: recorded.category,
			attempt,
			provider: recorded.provider ?? null,
			model: recorded.model ?? null,
			projectId,
		});
		let inboxItem = null;
		if (fatal) {
			const humanId = this.humanId();
			// Deduplication must use its own discriminator: `ref.memberId` in requestDecision means
			// "requester", a different meaning from "failed member" here — one pending decision raised by a member
			// would permanently suppress escalation items for that member's fatal failures.
			const duplicate = humanId === null ? undefined : Object.values(this.state.inbox ?? {}).find((item) =>
				item.memberId === humanId
				&& item.requiresDecision === true
				&& (item.ref?.kind === 'member_failure'
					? item.ref?.failedMemberId === memberId
					: item.ref?.kind === undefined && item.ref?.memberId === memberId && item.ref?.category !== undefined)
				&& !['resolved', 'dismissed', 'superseded'].includes(item.state));
			if (humanId !== null && duplicate === undefined) {
				const activeTask = Object.values(this.state.tasks ?? {}).find((task) =>
					task.tombstone !== true
					&& ['pending', 'in_progress', 'pending_acceptance'].includes(task.status)
					&& (task.ownerId === memberId || task.assigneeId === memberId));
				const taskId = recorded.taskId ?? activeTask?.id ?? null;
				inboxItem = createInboxItem({
					memberId: humanId,
					type: 'decision_required',
					ref: { kind: 'member_failure', failedMemberId: memberId, memberId, category: recorded.category, taskId },
					requiresDecision: true,
				}, { at: this.now() });
				await this.ledger.append({
					type: 'inbox/item-created',
					payload: { itemId: inboxItem.id, ...inboxItem },
					actor: { kind: 'system' },
					projectId,
					at: this.now(),
				});
			}
		}
		return {
			member: { ...member, lastFailure: recorded, attempts: attempt, status: fatal ? 'failed' : member.status },
			inboxItem,
		};
	}

	/** Fallback changes are system-authored config events, rollback-able by Human. */
	async applySystemFallback(memberId, patch, reason = 'llm-fallback', projectId = Object.keys(this.state.projects ?? {})[0]) {
		const member = this.state.members?.[memberId];
		if (member === undefined) fail(ERRORS.NOT_FOUND, `member ${String(memberId)} not found`);
		const current = normalizeMemberConfig(member.config ?? {});
		const result = applyMemberConfigPatch(current, patch, {
			policy: this.memberConfigPolicy,
			configVersion: member.configVersion ?? 0,
		});
		if (!result.changed) return { member, config: current, changed: false };
		this.diag?.append({
			ev: 'member.fallback',
			memberId,
			reason,
			patch,
			projectId,
		});
		const nextConfig = {
			...result.config,
			updatedBy: 'system',
			updatedAt: this.now(),
			reason,
		};
		await this.ledger.append({
			type: 'member/config-updated',
			payload: {
				memberId,
				config: nextConfig,
				configVersion: nextConfig.configVersion,
				before: result.before,
				reason,
			},
			actor: { kind: 'system' },
			projectId,
			at: this.now(),
		});
		return { member: { ...member, config: nextConfig, configVersion: nextConfig.configVersion }, config: nextConfig, changed: true };
	}

	async recordMemberRecovery(memberId, attempt, effectiveConfig, projectId = Object.keys(this.state.projects ?? {})[0]) {
		const member = this.state.members?.[memberId];
		if (member === undefined) fail(ERRORS.NOT_FOUND, `member ${String(memberId)} not found`);
		await this.ledger.append({
			type: 'member/recovered',
			payload: { memberId, attempt, effectiveConfig: effectiveConfig ?? member.config ?? null },
			actor: { kind: 'system' },
			projectId,
			at: this.now(),
		});
		this.diag?.append({ ev: 'member.recovered', memberId, attempt, projectId });
		return { member: { ...member, status: 'running', lastRecoveredAt: this.now() } };
	}

	async createTask(command, payload, { blueprintRun, goalPath } = {}) {
		const state = this.state;
		const projectId = command.projectId;
		const project = state.projects?.[projectId];
		if (project === undefined) fail(ERRORS.NOT_FOUND, `project ${String(projectId)} not found`);
		if (command.actor.kind === 'agent' && state.goalPlanLocked) {
			fail(ERRORS.BLOCKED, isBoardIdle(state) ? 'The list is finished. Report results to the user and wait for the next instruction.' : 'The goal list is not complete. Use tasks to view the current step and continue on the original card.');
		}
		// Bounded autonomy: members starting a new batch on an empty board = one round of autonomous continuation; reject when budget is exhausted (Issue #1:
		// after collecting results the lead restarted itself, bypassing the PMO timed advancement gate). Human-created cards are unrestricted.
		if (command.actor.kind === 'agent' && isBoardIdle(state)) {
			const budget = this.pmoBudget();
			if (budget.exhausted) {
				await this.announcePmoPause(projectId, budget);
				fail(ERRORS.PMO_PAUSED, `PMO paused: ${budget.used} batches of tasks have been autonomously continued since the last Human action (limit ${budget.cap}). Do not create more cards or bypass this another way; end this turn and wait for the next Human instruction.`);
			}
		}
		const number = Math.max(0, ...Object.values(state.tasks ?? {}).map((task) => task.number ?? 0)) + 1;
		const ownerId = payload.ownerId ?? project.ownerMemberId ?? project.ownerId;
		const qaRequired = payload.qaRequired === true;
		const qaChecklist = Array.isArray(payload.qaChecklist) ? payload.qaChecklist.filter((item) => typeof item === 'string' && item.trim() !== '') : [];
		if (qaRequired && qaChecklist.length === 0) {
			fail(ERRORS.INVALID_ARGUMENT, 'qaRequired needs at least one qaChecklist item');
		}
		// Ghost member ids / nonexistent dependencies would be written straight into the projection with no repair command: the card owner is permanently
		// wrong, or the card is permanently blocked by a nonexistent dependency.
		// Validate only an **explicitly passed** ownerId: the default comes from project.ownerMemberId, and if that member retired,
		// validation would block the workbench's card-creation entry entirely (retirement does not transfer ownership).
		if (typeof payload.ownerId === 'string' && payload.ownerId !== '') requireMemberRef(state, payload.ownerId, 'ownerId');
		requireMemberRef(state, payload.assigneeId, 'assigneeId', { agentOnly: true });
		if (Array.isArray(payload.blockedBy)) {
			for (const dependency of payload.blockedBy) {
				if (typeof dependency !== 'string' || Object.hasOwn(state.tasks ?? {}, dependency) !== true) {
					fail(ERRORS.INVALID_ARGUMENT, `blockedBy ${String(dependency)} is not a Task of this project`);
				}
				// Deletion is a tombstone, not a physical removal, and dependency checks accept only status === 'done':
				// pointing at a deleted card makes the new card **permanently** blocked with no repair command.
				const dependencyTask = state.tasks[dependency];
				if (dependencyTask?.tombstone === true || dependencyTask?.status === 'deleted' || dependencyTask?.status === 'cancelled') {
					fail(ERRORS.INVALID_ARGUMENT, `blockedBy ${String(dependency)} can never complete (it is ${dependencyTask?.tombstone === true ? 'deleted' : String(dependencyTask?.status)})`);
				}
			}
		}
		const title = typeof payload.title === 'string' ? payload.title.trim() : '';
		const resultDefinition = typeof payload.resultDefinition === 'string' ? payload.resultDefinition.trim() : '';
		// A single implementation target and explicit tests can go straight to a specialist.
		// Leave unclear, dependent, high-risk and explicitly owned work to normal dispatch.
		const scope = [title, resultDefinition, ...qaChecklist].join('\n');
		const target = qaRequired && !goalPath && !blueprintRun && !payload.irreversible && !payload.blockedBy?.length
			&& implementationTarget(title,scope);
		const codeDelivery = !!target;
		let assigneeId = payload.assigneeId;
		if (codeDelivery && command.actor.kind === 'human' && assigneeId == null && !payload.ownerId && !project.blueprint) {
			const { developers, qas } = teamRoles(state);
			const engineers = developers.filter(m => m.talent === 'engineer' || /^(?:engineer|developer|programmer|coder)$/i.test(m.role));
			if (qas.length && engineers.length === 1 && engineers[0].status !== 'provisioning'
				&& !this.inTurn?.(engineers[0].sessionId) && unfinishedTasksFor(state, engineers[0].id).length === 0) {
				assigneeId = engineers[0].id;
			}
		}
		const duplicate = Object.values(state.tasks ?? {}).find((candidate) =>
			candidate.tombstone !== true
			&& ['pending', 'in_progress', 'pending_acceptance'].includes(candidate.status)
			&& candidate.ownerId === ownerId
			&& candidate.title === title
			&& candidate.resultDefinition === resultDefinition);
		if (duplicate !== undefined && payload.allowDuplicate !== true) {
			fail(ERRORS.CONFLICT, 'an active Task with the same title, result definition and owner already exists', {
				details: { taskId: duplicate.id, number: duplicate.number, title: duplicate.title },
			});
		}
		const { task, event } = createTask({
			number,
			title,
			resultDefinition,
			ownerId,
			assigneeId,
			codeDelivery,
			blockedBy: payload.blockedBy,
			goalPath: goalPath ? { title: goalPath.title, firstNumber: goalPath.firstNumber ?? number } : undefined,
			writeScopes: payload.writeScopes,
			irreversible: payload.irreversible,
			qaRequired,
			qaChecklist,
			originRefs: payload.originRefs,
			blueprintRun,
			at: this.now(),
		});
		if (target) await this.delivery.remember(task,project.workspacePath,target);
		await this.ledger.append({ ...event, actor: command.actor, correlationId: command.correlationId, at: this.now(), projectId });
		if (codeDelivery && assigneeId && !payload.assigneeId) this.diag?.append?.({ev:'task.direct', projectId, taskId:task.id, memberId:assigneeId});
		return { task };
	}

	// The ledger mutex records only assignments and does not wait for the model. Idle, expansion, and recovery use the same filling path.
	async assignPendingReviews(projectId) {
		return this.runExclusive(async () => {
			const project = this.state.projects?.[projectId];
			if (!project || project.status === 'archived' || project.runState === 'stopped') return;
			for (const [taskId, reviewTargetId] of reviewAssignments(this.state, this.inTurn)) {
				const {revision} = this.state.tasks[taskId];
				await this.ledger.append({type:'review/assigned', projectId, actor:PMO_ACTOR, at:this.now(),
					payload:{taskId, revision, reviewTargetId}});
				this.diag?.append({ev:'review.assigned', projectId, taskId, revision, reviewTargetId});
			}
		});
	}

	async taskCommand(command, action) {
		const state = this.state;
		const taskId = command.payload?.taskId;
		const task = state.tasks?.[taskId];
		if (task === undefined) fail(ERRORS.NOT_FOUND, `task ${String(taskId)} not found`);
		const expectedRevision = command.payload?.expectedRevision;
		const blueprint = state.projects?.[command.projectId]?.blueprint;
		if (blueprint && task.blueprintRun) {
			if (['claim', 'submit'].includes(action) && (command.actor.kind !== 'agent' || command.actor.memberId !== BLUEPRINT_ROLES.executor)) {
				fail(ERRORS.NOT_ELIGIBLE, 'The first-run trial is claimed and submitted by the designated executor');
			}
			if (action !== 'cancel' && blocksBlueprintTask(state, task.id)) {
				fail(ERRORS.INVALID_STATE, 'The trial is waiting for the user to confirm in the inbox');
			}
		}
		// The target member must exist and be available: after a ghost id enters the projection, a real member claim keeps
		// hitting E_ALREADY_CLAIMED and can be unlocked only by reassignment from the owner/Human.
		const requireAgentMember = (memberId, field) => requireMemberRef(this.state, memberId, field, { agentOnly: true });
		let outcome;
		switch (action) {
			case 'claim': outcome = claimTask(task, command.actor, state.tasks ?? {}, { expectedRevision, at: this.now() }); break;
			case 'release': outcome = releaseTask(task, command.actor, { expectedRevision, reason: command.payload?.reason, at: this.now() }); break;
			case 'assign':
				requireAgentMember(command.payload?.assigneeId, 'assigneeId');
				outcome = assignTask(task, command.actor, command.payload?.assigneeId, { expectedRevision, at: this.now() });
				break;
			case 'submit': {
				const evidence = Array.isArray(command.payload.evidence) ? command.payload.evidence : [];
				if (evidence.some(item => item?.kind === 'artifact' || item?.block)) fail(ERRORS.INVALID_ARGUMENT,'submit file versions through artifacts');
				const declared = command.payload.artifacts;
				const fileEvidence = Array.isArray(declared) ? declared.map(label => ({kind:'file', label})) : [];
				outcome = submitTask(task, command.actor, {...command.payload, evidence:[...evidence,...fileEvidence]}, { expectedRevision, at: this.now() });
				const nodeTest = task.codeDelivery && command.actor.kind==='agent'
					? this.delivery.requireTest(task,state.members[task.assigneeId]?.sessionId) : undefined;
				const evidenceClaims = claimsFromEvidence(outcome.task.evidence, command.payload.verification != null);
				const previous = task.verification?.expected;
				let claims = command.payload.verification ?? evidenceClaims;
				const requiredReports = (task.qaChecklist ?? []).filter(item => item.startsWith('REPORT=')).map(item => item.slice(7));
				if (requiredReports.length || evidenceClaims?.reports?.length) {
					if (claims?.reports !== undefined && !Array.isArray(claims.reports)) fail(ERRORS.INVALID_ARGUMENT, 'reports must be an array');
					claims = { ...claims, reports: [...new Set([...(claims?.reports ?? []), ...(evidenceClaims?.reports ?? []), ...requiredReports])] };
				}
				if (claims !== undefined || !bodyClaims(outcome.task.summary).next().done || task.verification) {
					const verification = await auditSubmission(claims, {
						previousExpected: previous, nodeTest,
						qaChecklist: task.qaChecklist,
						workspace: state.projects[command.projectId].workspacePath, persistence: this.persistence, summary: outcome.task.summary,
						sessionId: state.members[task.assigneeId]?.sessionId,
						since: Math.max(task.claimedAt ?? 0, task.lastReview?.at ?? 0, task.reopenedAt ?? 0),
					});
					verification.issues.push(...requiredGateIssues(task.qaChecklist, verification.run));
					this.diag?.append({ ev: verification.issues.length ? 'task.submission.audit.fail' : 'task.submission.audit', taskId, issues: verification.issues.length });
					if (verification.issues.length) {
						fail(ERRORS.INVALID_ARGUMENT, 'Pre-submission checks failed; the task is still in progress. Fix and submit again with the same revision: ' + verification.issues.join('; '));
					}
					outcome.event.payload.verification = verification;
				} else if (requiredGateIssues(task.qaChecklist, null).length) {
					fail(ERRORS.INVALID_ARGUMENT, 'The acceptance checklist contains GATE items; submit the corresponding gates and process exit codes in verification');
				}
				const reports = outcome.event.payload.verification?.reports ?? [];
				const store = this.attachmentStore?.();
				if (declared !== undefined && !Array.isArray(declared)) fail(ERRORS.INVALID_ARGUMENT,'artifacts must be an array');
				const workspace = state.projects[command.projectId].workspacePath;
				const fileRefs = store?.saveFile ? await evidenceFileNames(evidence,workspace) : [];
				const observedPaths = [...reports.map(report => report.file), ...fileRefs];
				const paths = declared !== undefined || (observedPaths.length && store?.saveFile)
					? [...new Set([...(declared ?? []), ...observedPaths])] : undefined;
				if (paths !== undefined) {
					try {
						const artifacts = await captureArtifacts(paths, workspace, store);
						const names = [...new Set(paths)];
						for (const report of reports) {
							const item = artifacts[names.indexOf(report.file)];
							if (item && item.ref !== 'sha256:'+report.sha256) throw new Error('Delivery report changed between verification and save: '+report.file);
						}
						outcome.event.payload.evidence = [...evidence,...artifacts];
						this.diag?.append({ev:'task.artifacts.saved', taskId, count:artifacts.length});
					} catch(error) {
						this.diag?.append({ev:'task.artifacts.fail',taskId,error:error.message});
						fail(ERRORS.INVALID_ARGUMENT,error.message);
					}
				}
				break;
			}
			case 'accept': {
				// Agent actors are pre-resolved by dispatch; resolve defensively here
				// so an unknown memberId fails closed instead of skipping the QA gate.
				const reviewer = command.actor.kind === 'agent'
					? this.state.members?.[command.actor.memberId] ?? undefined
					: null;
				if (command.actor.kind === 'agent' && reviewer === undefined) {
					fail(ERRORS.UNAUTHORIZED, `agent actor ${String(command.actor.memberId ?? '?')} is not a Team member`);
				}
				refuseLeadReview(state, reviewer, task);
				if (task.qaRequired === true && reviewer !== null && !isQaMember(reviewer)) {
					fail(ERRORS.INVALID_STATE, 'this task requires a QA reviewer');
				}
				const checklist = Array.isArray(task.qaChecklist) ? task.qaChecklist : [];
				const checks = Array.isArray(command.payload?.checks) ? command.payload.checks : [];
				// Check revision and review eligibility before suggesting corrections. The event is appended after all checks pass.
				outcome = acceptTask(task, command.actor, {
					note: command.payload?.note,
					confirmed: command.payload?.confirmed,
					qaChecks: checks,
				}, { expectedRevision, at: this.now() });
				if (task.codeDelivery) {
					if (reviewer) this.delivery.requireTest(task,reviewer.sessionId);
					for (const item of task.evidence.filter(e=>e.kind==='artifact')) {
						const file = await workspaceFile(state.projects[command.projectId].workspacePath,item.label);
						if ('sha256:'+file.sha256!==item.ref) fail(ERRORS.INVALID_STATE,'The file changed after delivery; resubmit and re-verify: '+item.label);
					}
				}
				if (task.verification?.issues.length) {
					fail(ERRORS.INVALID_STATE, 'Submission evidence is inconsistent; return for revision: ' + task.verification.issues.join('; '));
				}
				if (task.verification?.expected.files) {
					const { base, files } = task.verification.expected;
					const check = await auditSubmission({ base, files }, { workspace: state.projects[command.projectId].workspacePath });
					if (check.issues.length || !isDeepStrictEqual(check.files, task.verification.files)) {
						fail(ERRORS.INVALID_STATE, 'The file content changed during acceptance; return it for submission against the current version: ' + (check.issues.join('; ') || files.join(', ')));
					}
				}
				for (const report of task.verification?.reports ?? []) {
					let fingerprint;
					try { ({ fingerprint } = await readDeliveryReport(state.projects[command.projectId].workspacePath, report.file)); } catch {}
					if (fingerprint?.sha256 !== report.sha256) fail(ERRORS.INVALID_STATE, 'The delivered body changed during acceptance; submit again: ' + report.file);
				}
				// Gates apply to **all** reviewers: the Human is the only reviewer in the UI, and previously excluding the Human from
				// `reviewer !== null` let qaRequired cards pass with zero checks,
				// writing unverified checks into task.qaChecks unchanged.
				if (checklist.length > 0) {
					// QA gates must match task.qaChecklist item by item: comparing only count + passed lets
					// arbitrary item text (including fake/unrelated entries) pass the gate, violating the tool schema contract
					// "Exact qaChecklist item".
					const pending = checklist.map((item) => String(item));
					for (const check of checks) {
						if (check?.passed !== true) fail(ERRORS.INVALID_STATE, 'every QA checklist item must pass before acceptance');
						const text = typeof check?.item === 'string' ? check.item : '';
						const at = pending.indexOf(text);
						if (at === -1) {
							fail(ERRORS.INVALID_ARGUMENT, `unknown QA checklist item: ${text === '' ? '(empty)' : text}`, { details: { qaChecklist: [...checklist] } });
						}
						pending.splice(at, 1);
					}
					if (pending.length > 0) {
						fail(ERRORS.INVALID_STATE, `QA checklist item not verified: ${pending[0]}`, { details: { qaChecklist: [...checklist] } });
					}
				} else if (checks.length > 0) {
					// Checks submitted without a checklist: reject unknown evidence so it cannot enter the projection unverifiable.
					fail(ERRORS.INVALID_ARGUMENT, 'this task has no QA checklist; do not submit checks');
				}
				break;
			}
			case 'request_changes': {
				refuseLeadReview(state, command.actor.kind === 'agent' ? state.members?.[command.actor.memberId] : null, task);
				outcome = requestChangesTask(task, command.actor, { note: command.payload?.note }, { expectedRevision, at: this.now() });
				if (task.codeDelivery && command.actor.kind==='agent') {
					const proof = this.delivery.review(task,state.members[command.actor.memberId]?.sessionId,command.payload?.reproduction);
					outcome.event.payload.note = (proof+'\n'+outcome.event.payload.note).slice(0,8000);
				}
				if (blueprint && task.blueprintRun && command.actor.kind === 'agent' && task.reviewRound >= BLUEPRINT_REWORK_LIMIT) {
					const previous = Object.values(state.inbox ?? {}).find((item) => item.ref?.taskId === taskId && item.ref.source === 'blueprint-rework-limit');
					const item = previous ?? (await this.requestDecision(command, {
						title: `First task #${task.number} needs your decision`, taskId,
						source: 'blueprint-rework-limit',
						questions: [{ text: `Returned ${BLUEPRINT_REWORK_LIMIT} rounds. The latest acceptance note is "${command.payload.note}". Decide whether to keep revising, adjust the standard, or end this trial.` }],
					})).item;
					return { task, item, escalated: true };
				}
				break;
			}
			case 'cancel': outcome = cancelTask(task, command.actor, { reason: command.payload?.reason, expectedRevision, at: this.now() }); break;
			case 'reopen': outcome = reopenTask(task, command.actor, { reason: command.payload?.reason, expectedRevision, members: state.members, at: this.now() }); break;
			case 'reassign':
				requireAgentMember(command.payload?.ownerId, 'ownerId');
				outcome = reassignTask(task, command.actor, command.payload?.ownerId, { expectedRevision, reason: command.payload?.reason, at: this.now() });
				break;
			case 'delete': outcome = deleteTask(task, command.actor, { expectedRevision, at: this.now() }); break;
			default: fail(ERRORS.INVALID_ARGUMENT, `unknown task action: ${action}`);
		}
		if (action === 'submit' && !task.blueprintRun) {
			const reviewTargetId = reviewAssignments(this.state, this.inTurn, task).get(taskId) ?? null;
			outcome.event.payload.reviewTargetId = reviewTargetId;
			this.diag?.append({ev:reviewTargetId ? 'review.assigned' : 'review.waiting',
				projectId:command.projectId, taskId, revision:outcome.task.revision, reviewTargetId});
		}
		if (action==='accept' || action==='request_changes') {
			if (command.actor.kind === 'agent' && Object.hasOwn(task,'reviewTargetId') &&
				pairedReviewer(this.state, task)?.id !== command.actor.memberId) {
				fail(ERRORS.NOT_ELIGIBLE, 'This acceptance was not assigned to you; handle only acceptance tasks assigned to you');
			}
			const submitted=this.ledger.events?.findLast(event=>event.type==='task/submitted' && event.payload.taskId===taskId);
			if(submitted) outcome.event.payload.submissionId=submitted.id;
		}
		await this.ledger.append({ ...outcome.event, actor: command.actor, correlationId: command.correlationId, projectId: command.projectId, at: this.now() });
		// fold drops events with a stale revision (revision <= current); return the committed projection,
		// otherwise the losing side of a concurrent claim/accept receives "success" and sends wrong follower notifications.
		const committed = this.state.tasks?.[outcome.task.id] ?? outcome.task;
		if (action === 'accept') await this.notifyTaskFollowers(committed, command);
		return { task: committed, event: outcome.event };
	}

	async convert(command, payload) {
		const sourceEventIds = payload.sourceEventIds;
		if (!Array.isArray(sourceEventIds) || sourceEventIds.length === 0) fail(ERRORS.INVALID_ARGUMENT, 'sourceEventIds is required');
		const state = this.state;
		const existing = Object.values(state.tasks ?? {}).find((task) =>
			(task.originRefs ?? []).some((ref) => sourceEventIds.includes(ref)));
		if (existing !== undefined) {
			fail(ERRORS.CONFLICT, `already converted to ${existing.id}`, { details: { taskId: existing.id } });
		}
		const result = await this.createTask(command, {
			title: payload.title,
			resultDefinition: payload.doneCriteria ?? payload.resultDefinition,
			ownerId: payload.ownerId,
			assigneeId: payload.assigneeId,
			writeScopes: payload.writeScopes,
			originRefs: sourceEventIds,
		});
		return result;
	}

	// Serialize the ledger and command wake sources with new human instructions.
	async reportDelivery(projectId, taskId, revision) {
		return this.runExclusive(async () => {
			const state=this.state, task=state.tasks[taskId], project=state.projects[projectId];
			if (!task?.codeDelivery || task.status!=='done' || task.revision!==revision || !project ||
				task.goalPath || task.blueprintRun || project.blueprint ||
				project.runState==='stopped' || project.status==='archived' || !isBoardIdle(state) ||
				!task.summary?.trim() || !task.qaChecks?.length || task.qaChecks.some(c=>!c.passed) ||
				task.reviewerId===task.assigneeId || state.members[task.reviewerId]?.kind!=='agent') return false;
			const files=task.evidence.filter(e=>e.kind==='artifact').map(e=>e.label);
			if (!files.length) return false;
			const events=this.ledger.events;
			const accepted=events.findLast(e=>e.type==='task/accepted' && e.payload.taskId===taskId && e.payload.revision===revision);
			if (!accepted?.id || accepted.projectId!==projectId) return false;
			if (events.some(e=>e.type==='stream/posted' && e.payload.deliveryReceipt===accepted.id)) return true;
			let standalone=false;
			for (let i=events.length-1;i>=0;i--) {
				const e=events[i];
				if (e.seq>accepted.seq && isHumanIntent(e)) return false;
				if (e.type==='task/created' && e.payload.taskId===taskId) {
					standalone=e.actor?.kind==='human';
					break;
				}
				if (e.type==='task/accepted' && e.payload.taskId!==taskId) return false;
				if (e.type==='stream/posted' && e.payload.kind==='human_message') return false;
			}
			if (!standalone) return false;
			const body=['Task #'+task.number+' passed independent acceptance',task.summary,'Artifacts '+files.join(', '),
				'Acceptance checklist '+task.qaChecks.length+' items passed',task.lastReview?.note].filter(Boolean).join('\n');
			await this.ledger.append({type:'stream/posted',actor:{kind:'system',memberId:project.ownerMemberId},projectId,
				at:this.now(),payload:{kind:'milestone',authorId:project.ownerMemberId,taskIds:[taskId],body,deliveryReceipt:accepted.id}});
			this.diag?.append?.({ev:'delivery.report',projectId,taskId,revision});
			return true;
		});
	}

	/** Followers get one report when a Task is accepted; unfollow removes future reports. */
	async notifyTaskFollowers(task, command) {
		const followers = Array.isArray(this.state.followers?.[task.id]) ? this.state.followers[task.id] : [];
		for (const followerId of followers) {
			if (followerId === command.actor.memberId) continue;
			const duplicate = Object.values(this.state.inbox ?? {}).find((item) =>
				item.memberId === followerId
				&& item.type === 'followed_task_update'
				&& item.ref?.taskId === task.id
				&& item.ref?.kind === 'completed'
				&& item.state === 'unread');
			if (duplicate !== undefined) continue;
			const item = createInboxItem({
				memberId: followerId,
				type: 'followed_task_update',
				ref: { taskId: task.id, title: task.title, kind: 'completed' },
				requiresDecision: false,
			}, { at: this.now() });
			await this.ledger.append({
				type: 'inbox/item-created',
				payload: { itemId: item.id, ...item },
				actor: { kind: 'system' },
				projectId: command.projectId,
				at: this.now(),
			});
		}
	}

	async follow(command, payload) {
		if (typeof payload.taskId !== 'string') fail(ERRORS.INVALID_ARGUMENT, 'taskId is required');
		const following = payload.following === true;
		await this.ledger.append({
			type: following ? 'task/followed' : 'task/unfollowed',
			payload: { taskId: payload.taskId, memberId: command.actor.memberId ?? this.humanId() },
			actor: command.actor,
			correlationId: command.correlationId,
			projectId: command.projectId,
			at: this.now(),
		});
		return { following };
	}

	async postThread(command, payload) {
		const taskId = payload.taskId;
		if (this.state.tasks?.[taskId] === undefined) fail(ERRORS.NOT_FOUND, `task ${String(taskId)} not found`);
		// There is one await between reading headSeq and ledger.append: two concurrent replies read the same
		// headSeq and each generate seq=headSeq+1; fold deduplicates by seq, permanently dropping the second, while both
		// calls return success. Use runExclusive to serialize "read head + allocate seq + commit".
		return this.runExclusive(async () => {
			if (this.state.tasks?.[taskId] === undefined) fail(ERRORS.NOT_FOUND, `task ${String(taskId)} not found`);
			const thread = this.state.threads?.[taskId] ?? createThread(taskId);
			const actorKind = command.actor.kind;
			const authorId = command.actor.memberId ?? this.humanId();
			const outcome = appendReply(thread, { authorId, actorKind, baseSeq: payload.baseSeq, body: payload.body, refs: payload.refs }, { at: this.now() });
			await this.ledger.append({
				type: 'thread/posted',
				payload: { taskId, ...outcome.entry, ...(actorKind==='human' && payload.requestTeam===true ? {requestTeam:true} : {}) },
				actor: command.actor,
				correlationId: command.correlationId,
				projectId: command.projectId,
				at: this.now(),
			});
			return { thread: this.state.threads?.[taskId] ?? outcome.thread, entry: outcome.entry, missed: outcome.missed };
		});
	}

	/**
	 * Bounded autonomy budget (aligned with the official /goal maxGoalRounds; counting semantics in fold.applyEvent).
	 * exhausted: the Human batch has already started and the autonomous new batches have reached the cap — members must not create more cards on an empty board,
	 * and the PMO stops timed advancement. `cap = 0` means never continue autonomously beyond the Human batch.
	 */
	pmoBudget(cap = this.pmoMaxRounds) {
		const used = this.state.pmoRoundsUsed ?? 0;
		const freeWave = this.state.pmoFreeWave !== false;
		return { used, cap, freeWave, exhausted: !freeWave && used >= cap, announced: this.state.pmoCapped === true };
	}

	/** Announce once when the budget is exhausted (ledger `project/pmo-capped` + main-stream milestone), then stay silent. The caller must already hold runExclusive. */
	async announcePmoPause(projectId, budget) {
		if (budget.announced) return false;
		const actor = { kind: 'system', memberId: 'mem_pmo' };
		await this.ledger.append({ type: 'project/pmo-capped', payload: { projectId, rounds: budget.used, cap: budget.cap }, actor, projectId, at: this.now() });
		await this.ledger.append({
			type: 'stream/posted',
			payload: {
				kind: 'milestone',
				authorId: 'mem_pmo',
				body: `PMO has autonomously continued ${budget.used} batches of tasks since your last action (limit ${budget.cap}) and is now paused, waiting for your instruction. Send a message, create a task, or reopen a task to continue.`,
			},
			actor,
			projectId,
			at: this.now(),
		});
		this.diag?.append({ ev: 'pmo.paused', projectId, rounds: budget.used, cap: budget.cap });
		return true;
	}

	/** Called before PMO timed advancement: allow within budget; when exhausted, announce once and refuse. */
	pmoGate(projectId, cap = this.pmoMaxRounds) {
		return this.runExclusive(async () => {
			const budget = this.pmoBudget(cap);
			if (this.state.goalPlanLocked) return { admitted: false, ...budget, announcedNow: false };
			if (!budget.exhausted) return { admitted: true, ...budget, announcedNow: false };
			const announcedNow = await this.announcePmoPause(projectId, budget);
			return { admitted: false, ...budget, announcedNow };
		});
	}

	/** PMO: answer all pending structured questions with the max-value policy. */
	async autoAnswerDecisions(projectId = Object.keys(this.state.projects ?? {})[0]) {
		const humanId = this.humanId();
		// The contract is "return a list of answers": this once returned the number 0, and iterating it as an array threw TypeError,
		// breaking the whole PMO tick and repeating the failure every tick.
		if (humanId === null || humanId === undefined) return [];
		const blueprint = this.state.projects?.[projectId]?.blueprint;
		// Auto-answer only decision items with **structured questions**. Escalation items generated from fatal member failures have no questions;
		// auto-answering would resolve them with a generic phrase, and the Human would never see the real failure.
		const items = Object.values(this.state.inbox ?? {}).filter((item) =>
			item.memberId === humanId
			&& item.type === 'decision_required'
			&& item.state === 'unread'
			&& item.ref?.humanOnly !== true
			&& (!blueprint || item.ref?.blueprintDecision === true)
			&& Array.isArray(item.ref?.questions)
			&& item.ref.questions.length > 0);
		const results = [];
		for (const item of items) {
			const questions = Array.isArray(item.ref?.questions) ? item.ref.questions : [];
			const answers = chooseDecisionAnswers(questions);
			// Auto-answers must also run inside the lock: like thread.post, they do "read head → allocate seq → append";
			// under concurrency the same seq is silently dropped by fold, and the Human's explicit decision may be replaced by an auto decision.
			const result = await this.runExclusive(() => this.autoAnswerDecision(item, answers, projectId));
			if (result !== null) results.push(result);
		}
		return results;
	}

	async autoAnswerDecision(item, answers, projectId = Object.keys(this.state.projects ?? {})[0]) {
		const current = this.state.inbox?.[item.id];
		const project = this.state.projects?.[projectId];
		if (current?.state !== 'unread' || current.ref?.humanOnly === true) return null;
		if (project?.blueprint && (current.ref?.blueprintDecision !== true || project.pmoAuto === false || project.runState === 'stopped' || project.status === 'archived')) return null;
		const taskId = typeof item.ref?.taskId === 'string' ? item.ref.taskId : null;
		const task = taskId === null ? undefined : this.state.tasks?.[taskId];
		const questionById = new Map((item.ref?.questions ?? []).map((question) => [question.id, question.text]));
		const lines = answers.length > 0
			? answers.map((answer) => `- ${questionById.get(answer.id) ?? answer.id}: ${answer.value}`)
			: ['- No structured questions: advance along the highest-value path for the current Task/Thread without waiting for the Human.'];
		const body = `[PMO auto-decision] Following the highest-value recommendation; no further Human confirmation is needed:\n${lines.join('\n')}`;
		let entry = null;
		if (task !== undefined) {
			const thread = this.state.threads?.[task.id] ?? createThread(task.id);
			const outcome = appendReply(thread, {
				authorId: 'mem_pmo',
				actorKind: 'system',
				baseSeq: thread.headSeq,
				body,
			}, { at: this.now() });
			await this.ledger.append({
				type: 'thread/posted',
				payload: { taskId: task.id, ...outcome.entry },
				actor: { kind: 'system', memberId: 'mem_pmo' },
				projectId,
				at: this.now(),
			});
			entry = outcome.entry;
		}
		const next = ackInboxItem(item, {
			disposition: 'done',
			decision: { answers, auto: true, by: 'mem_pmo', body },
		}, { at: this.now() });
		this.diag?.append({
			ev: 'pmo.auto-answer',
			itemId: item.id,
			taskId,
			answers: answers.length,
			projectId,
		});
		await this.ledger.append({
			type: 'inbox/acked',
			payload: { itemId: next.id, memberId: next.memberId, state: next.state, disposition: next.disposition, decision: next.decision ?? null, at: next.ackedAt,
				...decisionReplyFields(this.state, item, projectId) },
			actor: { kind: 'system', memberId: 'mem_pmo' },
			projectId,
			at: this.now(),
		});
		return { item: next, entry };
	}

	/** Surface an explicit Human decision request with all questions inline. */
	/**
	 * Staffing advice (planStaffingAdvice) goes to the Human inbox. Deliberately without structured questions:
	 * autoAnswerDecisions answers only items with questions; whether to add people must be decided by the Human.
	 */
	async recordStaffingAdvice(projectId, advice) {
		return this.runExclusive(async () => {
			const project = this.state.projects?.[projectId];
			if (!project || project.pmoAuto === false || project.status === 'archived' || project.runState === 'stopped') return null;
			const humanId = this.humanId();
			if (humanId === null) return null;
			const item = createInboxItem({
				memberId: humanId,
				type: 'decision_required',
				ref: {
					kind: 'staffing_advice',
					role: advice.role,
					action: advice.action ?? 'add',
					count: advice.count,
					memberIds: advice.memberIds ?? [],
					title: advice.title,
					reasons: advice.reasons,
					taskIds: advice.taskIds,
					taskNumbers: Object.fromEntries((advice.taskIds ?? []).map((id) => [id, this.state.tasks?.[id]?.number]).filter(([, number]) => number !== undefined)),
					taskId: advice.taskIds?.[0] ?? null,
					memberName: 'PMO',
				},
				requiresDecision: true,
			}, { at: this.now() });
			await this.ledger.append({
				type: 'inbox/item-created',
				payload: { itemId: item.id, ...item },
				actor: { kind: 'system' },
				projectId,
				at: this.now(),
			});
			return item;
		});
	}

	async requestDecision(command, payload) {
		const humanId = this.humanId();
		if (humanId === null) fail(ERRORS.NOT_FOUND, 'Human member not found');
		const raw = Array.isArray(payload.questions) ? payload.questions : [];
		if (raw.length === 0 || raw.length > 20) fail(ERRORS.INVALID_ARGUMENT, 'questions must contain 1..20 items');
		const questions = raw.map((question, index) => {
			if (typeof question === 'string') return { id: `q${index + 1}`, text: question.trim() };
			if (question === null || typeof question !== 'object') fail(ERRORS.INVALID_ARGUMENT, `questions[${index}] must be a string or object`);
			const text = typeof question.text === 'string' ? question.text.trim() : '';
			if (text === '') fail(ERRORS.INVALID_ARGUMENT, `questions[${index}].text is required`);
			const options = Array.isArray(question.options) ? question.options.filter((option) => typeof option === 'string' && option.trim() !== '').slice(0, 12) : [];
			return {
				id: typeof question.id === 'string' && question.id !== '' ? question.id : `q${index + 1}`,
				text,
				...(options.length ? { options } : {}),
				...(typeof question.recommendation === 'string' && question.recommendation !== '' ? { recommendation: question.recommendation } : {}),
				...(typeof question.blocking === 'string' && question.blocking !== '' ? { blocking: question.blocking } : {}),
			};
		});
		const title = typeof payload.title === 'string' && payload.title.trim() !== '' ? payload.title.trim() : 'Decision needed';
		const blueprintDecision = Boolean(this.state.projects?.[command.projectId]?.blueprint);
		const currentTask = blueprintDecision ? latestBlueprintTask(this.state) : null;
		const activeTaskId = currentTask && !['done', 'cancelled', 'deleted'].includes(currentTask.status) ? currentTask.id : null;
		const taskId = typeof payload.taskId === 'string' ? payload.taskId : activeTaskId;
		if (blueprintDecision && taskId !== activeTaskId) fail(ERRORS.INVALID_ARGUMENT, 'Trial decisions must be linked to the current task');
		const humanOnly = blueprintDecision && !allowsBlueprintAutoAnswer({ type: payload.decisionType, title, questions, task: currentTask });
		const duplicate = Object.values(this.state.inbox ?? {}).find((item) =>
			item.memberId === humanId
			&& item.type === 'decision_required'
			&& item.ref?.title === title
			&& item.ref?.taskId === taskId
			&& item.ref?.memberId === (command.actor.memberId ?? null)
			&& Boolean(item.ref?.humanOnly) === humanOnly
			&& ['unread', 'read'].includes(item.state)
			&& isDeepStrictEqual(item.ref.questions, questions));
		if (duplicate !== undefined) return { item: duplicate, duplicate: true };
		const item = createInboxItem({
			memberId: humanId,
			type: 'decision_required',
			ref: {
				taskId,
				title,
				memberId: command.actor.memberId ?? null,
				memberName: this.state.members?.[command.actor.memberId]?.name ?? command.actor.memberId ?? null,
				questions,
				...(blueprintDecision ? { blueprintDecision: true, humanOnly } : {}),
				...(typeof payload.source === 'string' && payload.source !== '' ? { source: payload.source } : {}),
			},
			requiresDecision: true,
		}, { at: this.now() });
		await this.ledger.append({
			type: 'inbox/item-created',
			payload: { itemId: item.id, ...item },
			actor: command.actor,
			correlationId: command.correlationId,
			projectId: command.projectId,
			at: this.now(),
		});
		return { item, duplicate: false };
	}

	async answerDecision(command, payload) {
		if (command.actor.kind !== 'human') fail(ERRORS.UNAUTHORIZED, 'only Human may answer a decision');
		const item = this.state.inbox?.[payload.itemId];
		if (item === undefined) fail(ERRORS.NOT_FOUND, `inbox item ${String(payload.itemId)} not found`);
		if (item.type !== 'decision_required' || item.requiresDecision !== true) {
			fail(ERRORS.INVALID_STATE, 'this inbox item is not a Human decision');
		}
		const humanId = command.actor.memberId;
		if (item.memberId !== humanId) fail(ERRORS.UNAUTHORIZED, 'decision belongs to another member');
		// Terminal-state precondition: a decision item already resolved/dismissed/superseded would still accept a resubmission,
		// duplicating the Thread reply for the same decision and returning the old answer on ack.
		if (['resolved', 'dismissed', 'superseded', 'done'].includes(item.state)) {
			fail(ERRORS.INVALID_STATE, `decision ${String(item.id)} is already ${String(item.state)}`);
		}
		const answers = (Array.isArray(payload.answers) ? payload.answers : [])
			.map((answer, index) => ({
				id: typeof answer?.id === 'string' && answer.id !== '' ? answer.id : `q${index + 1}`,
				value: typeof answer?.value === 'string' ? answer.value.trim() : '',
			}))
			.filter((answer) => answer.value !== '');
		if (answers.length === 0) fail(ERRORS.INVALID_ARGUMENT, 'at least one answer is required');
		const questions = Array.isArray(item.ref?.questions) ? item.ref.questions : [];
		// A decision must cover all questions: resolving the item after answering only half would make unanswered questions
		// disappear from the pending decision form (the UI validates completeness; the command layer must match).
		if (questions.length > 0) {
			const known = new Set(questions.map((question) => question.id));
			const unknown = answers.filter((answer) => !known.has(answer.id)).map((answer) => answer.id);
			if (unknown.length > 0) fail(ERRORS.INVALID_ARGUMENT, `unknown question id(s): ${unknown.join(', ')}`);
			const missing = questions.filter((question) => !answers.some((answer) => answer.id === question.id)).map((question) => question.id);
			if (missing.length > 0) fail(ERRORS.INVALID_ARGUMENT, `every question must be answered; missing: ${missing.join(', ')}`);
		}
		const lines = answers.map((answer) => {
			const question = questions.find((candidate) => candidate.id === answer.id);
			return `- ${question?.text ?? answer.id}: ${answer.value}`;
		});
		const body = `Human decision:\n${lines.join('\n')}${typeof payload.note === 'string' && payload.note.trim() !== '' ? `\nNote: ${payload.note.trim()}` : ''}`;
		let entry = null;
		if (typeof item.ref?.taskId === 'string' && this.state.tasks?.[item.ref.taskId] !== undefined) {
			const taskId = item.ref.taskId;
			const thread = this.state.threads?.[taskId] ?? createThread(taskId);
			const outcome = appendReply(thread, {
				authorId: humanId,
				actorKind: 'human',
				baseSeq: thread.headSeq,
				body,
			}, { at: this.now() });
			await this.ledger.append({
				type: 'thread/posted',
				payload: { taskId, ...outcome.entry },
				actor: command.actor,
				projectId: command.projectId,
				at: this.now(),
			});
			entry = outcome.entry;
		}
		const next = ackInboxItem(item, { disposition: 'done', decision: { answers, note: payload.note ?? '', body } }, { at: this.now() });
		await this.ledger.append({
			type: 'inbox/acked',
			payload: { itemId: next.id, memberId: next.memberId, state: next.state, disposition: next.disposition, decision: next.decision ?? null, at: next.ackedAt,
				...decisionReplyFields(this.state, item, command.projectId) },
			actor: command.actor,
			projectId: command.projectId,
			at: this.now(),
		});
		return { item: next, entry };
	}

	async ack(command, payload) {
		const state = this.state;
		const item = state.inbox?.[payload.itemId];
		if (item === undefined) fail(ERRORS.NOT_FOUND, `inbox item ${String(payload.itemId)} not found`);
		// Ownership check: a member may handle only its own inbox items. Without this, any agent could use an
		// itemId to mark someone else's (including the Human's) decision item resolved.
		const actorMemberId = command.actor.memberId ?? this.humanId();
		if (command.actor.kind !== 'human' && item.memberId !== actorMemberId) {
			fail(ERRORS.UNAUTHORIZED, 'inbox item belongs to another member');
		}
		const next = ackInboxItem(item, { disposition: payload.disposition, decision: payload.decision }, { at: this.now() });
		await this.ledger.append({
			type: 'inbox/acked',
			payload: { itemId: next.id, memberId: next.memberId, state: next.state, disposition: next.disposition, decision: next.decision ?? null, at: next.ackedAt },
			actor: command.actor,
			correlationId: command.correlationId,
			projectId: command.projectId,
			at: this.now(),
		});
		return { item: next };
	}

	/** Create an inbox item and append it; used by the Waker/observer. */
	async notify(input, command = { actor: { kind: 'system' } }) {
		const item = createInboxItem(input, { at: this.now() });
		await this.ledger.append({
			type: 'inbox/item-created',
			payload: { itemId: item.id, ...item },
			actor: command.actor ?? { kind: 'system' },
			projectId: command.projectId,
			at: this.now(),
		});
		return item;
	}
}
