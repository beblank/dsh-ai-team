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
// 整条路径只占一条账本事件。提前限制逐卡暂存和预览的规模，最终字节数仍由账本核验。
const PLAN_LIMITS = Object.freeze({ steps:128, title:200, result:TASK_TEXT_LIMIT, bytes:MAX_EVENT_BYTES });
const canPlanFor = member => member?.kind === 'agent' && ACTIVE_MEMBER_STATUSES.includes(member.status);
const activePlan = state => !!state.goalPlanLocked && !isBoardIdle(state);
// after 是本次清单展平后的步骤序号（从 1 开始），只能向前引用。省略时汇合全部末端，旧版单链自然仍只等上一步。
function planPrerequisites(commands, { after, assigneeId, writeScopes }) {
	if (after !== undefined && (!Array.isArray(after) || after.some(n => !Number.isSafeInteger(n) || n < 1 || n > commands.length))) {
		fail(ERRORS.INVALID_ARGUMENT, `第 ${commands.length + 1} 步的 after 必须是已列出的前置步骤序号数组，序号从 1 开始。`);
	}
	const direct = new Set(after);
	const covered = new Set(direct);
	// 逆序扫描时，已选步骤的所有祖先都可以跳过。显式分支仅补齐同人、同写入范围的必要依赖。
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
		manualMinutes: repeat ? previous.blueprintRun.manualMinutes : blueprintNumber(payload.manualMinutes, '手工实测分钟数', 0.1, 10_080),
		sample: repeat ? previous.blueprintRun.sample : blueprintText(payload.sample, '样本文字', BLUEPRINT_SAMPLE_LIMIT),
		adjustment: progress.stage === 'improve' || payload.adjustment ? blueprintText(payload.adjustment, '调整说明', 500) : '',
	};
}

/**
 * 主理人只调度交付、不核对产出（用户 2026-11-18）：对别人的产出验收或退回都拒绝，并指路给验收人。
 * 只在命令层拦，不进 fold：历史账本里主理人验收过的事件重放不受影响。
 */
/** 成员头像参数：写错的值按 INVALID_ARGUMENT 拒绝（lib/domain/avatar.js 同一份校验）。 */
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
		&& /(^|[^A-Za-z])(human|@你|待你|需要你|请你|等你|你拍板)([^A-Za-z]|$)/i.test(body);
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
 * P6 交接文档：按时序拼接 Human 指令与全部任务关键信息，写入项目工作
 * 目录（交付给别的工具继续开发）；账本留痕记录路径。
 */
// P6 交接文档生成：Human 指令时序 + 任务全量关键信息，Markdown 落盘。
function handoffMarkdown(state, project, nowMs) {
	const line = (text) => String(text ?? '').replace(/\r?\n/g, '\n    ');
	const out = [];
	out.push(`# 项目交接文档 — ${project.name}`);
	out.push('');
	out.push(`- 生成时间：${new Date(nowMs).toISOString()}`);
	out.push(`- 项目 id：${project.id}`);
	out.push(`- 目标：${project.goal ?? '（未填写）'}`);
	out.push(`- 工作目录：${project.workspacePath}`);
	out.push(`- 运行态：${project.runState === 'stopped' ? '已停止（交接前）' : '运行中'}`);
	out.push('');
	out.push('## 一、Human 指令时序（按账本顺序）');
	out.push('');
	const humanMessages = (state.stream ?? []).filter((entry) => entry.kind === 'human_message');
	if (humanMessages.length === 0) out.push('（无 Human 指令记录）');
	for (const entry of humanMessages) {
		out.push(`- ${new Date(entry.at ?? 0).toISOString()} — ${line(entry.body)}`);
	}
	out.push('');
	out.push('## 二、任务清单（含状态与验收要点）');
	out.push('');
	const tasks = Object.values(state.tasks ?? {}).filter((task) => task.tombstone !== true)
		.sort((left, right) => (left.createdAt ?? 0) - (right.createdAt ?? 0));
	if (tasks.length === 0) out.push('（无任务）');
	for (const task of tasks) {
		if (task.goalPath?.firstNumber === task.number) out.push(`### 目标 · ${line(task.goalPath.title)}`);
		out.push(`### #${task.number ?? task.id} ${task.title} — ${task.status}`);
		out.push(`- 结果定义：${line(task.resultDefinition)}`);
		if (task.summary) out.push(`- 提交摘要：${line(task.summary)}`);
		for (const ev of task.evidence ?? []) out.push(`- 证据（${ev.kind}）：${line(ev.value)}`);
		if (task.qaChecks?.length) out.push(`- QA 检查：${task.qaChecks.map((c) => `${c.passed ? '✔' : '✘'} ${line(c.text ?? '')}`).join('；')}`);
		if (task.reason) out.push(`- 最近理由：${line(task.reason)}`);
		out.push(`- 责任位：owner=${task.ownerId ?? '—'}；assignee=${task.assigneeId ?? '—'}；更新于 ${new Date(task.updatedAt ?? 0).toISOString()}`);
		out.push('');
	}
	out.push('## 三、Thread 关键讨论（按任务）');
	out.push('');
	for (const [taskId, thread] of Object.entries(state.threads ?? {})) {
		const entries = thread.entries ?? [];
		if (entries.length === 0) continue;
		out.push(`### Task ${taskId}`);
		for (const entry of entries.slice(-20)) {
			out.push(`- ${new Date(entry.at ?? 0).toISOString()} ${entry.author ?? entry.authorId ?? '—'}：${line(entry.body)}`);
		}
		out.push('');
	}
	out.push('## 四、接手提示');
	out.push('');
	out.push('- 以上内容来自插件账本投影（append-only，时序可信）；接手工具可直接在工作目录继续开发。');
	out.push('- 成员的 DSH 会话仍在，如需复用团队请保持项目 runState；如改用其他工具，可停止本项目。');
	return out.join('\n') + '\n';
}

/**
 * 成员引用的统一校验：幽灵 id 写进投影后没有修复命令，卡片会永久挂在不存在的人名下。
 * `agentOnly` 用于只能由 Agent 担任的字段（assignee）。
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
		/** 有界自主：Human 那一批之外允许自主续开的批次数（配置 pmoMaxRounds）。 */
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
		// 归档项目仍要被「看见」：列表里过滤掉它们，但存在性判定必须用未过滤的
		// 记录——否则归归档项目会被报成 E_NOT_FOUND，与 board()/quadrants() 的口径
		// 打架，且客户端把归档项目渲染成可点的只读行，选中即失败。
		const allProjectRecords = Object.values(state.projects ?? {});
		const projects = allProjectRecords
			.filter((p) => p.status !== 'archived')
			.map((p) => ({
				id: p.id, name: p.name, goal: p.goal ?? '', owner: p.ownerName ?? p.ownerMemberId ?? p.ownerId, workspacePath: p.workspacePath ?? '', pmoAuto: p.pmoAuto !== false, compactHandoff: p.compactHandoff === true, active: p.status !== 'archived',
				ownerMemberId: p.ownerMemberId ?? p.ownerId ?? null,
				runState: p.runState === 'stopped' ? 'stopped' : 'running',
			}));
		// 开发↔验收配对（reviewPairs）：界面与外部工具读插件算好的搭档，不自己按字段重算。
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
		// 与 board/quadrants 同口径：显式给了**不存在**的 projectId 必须报错，不能返回
		// 一个 project:null 的空壳让调用方分不清「项目不存在」和「空项目」。
		// 存在性按未过滤记录判定：归档项目是「已归档」，不是「不存在」。
		if (projectId !== undefined && state.projects?.[projectId] === undefined) {
			fail(ERRORS.NOT_FOUND, `project ${String(projectId)} not found`);
		}
		// 归档项目：仍返回它的只读视图（列表里不出现，但请求它时可用）。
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
		// 大规模/长迭代裁剪：面板只需要最近的窗口，全史在账本里按需取。
		// stream 投影本身已封顶（≤500），bootstrap 再按窗口切尾。
		const stream = selectedProject === undefined
			? []
			: (state.stream ?? [])
				.filter((entry) => entry.projectId === selectedProject.id)
				.slice(-200)
				// 客户端按对象读作者（`item.author.kind` / `.name`），账本只有 authorId：
				// 在这里补成 { id, kind, name }，否则主对话与 Thread 的作者恒为「—」，
				// human 判定也永远是 false。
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
		// 路径包含性：Thread 正文由 agent 写，正文里的绝对路径不能变成
		// 「读主机任意文件」的通道——只接受项目工作目录内的 .md。
		// 必须按 **realpath** 比较：工作区内的 junction/symlink 指向外部时，
		// 纯词法比较会把它当成「在工作区内」，等于放行任意路径。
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
			const chosen = candidates.find((candidate) => /§6|六问/.test(candidate.entry.body))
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
					title: `需 Human 决策 · ${reportQuestions.length} 问`,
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
		// one done row with the duration in every case. 前置校验失败也必须留痕
		// （errors 档只留 .fail 行，校验抛出必须发生在 try 内才能落行）。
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
					// 只串行化带快速派单标识的重试检查和落盘，普通对话不按内容去重。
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

	/** 会话确认的编制变更。多项变更共享一条持久事件，单项沿用原命令。 */
	dispatchRoster(draft) {
		return this.#dispatchSessionDraft(draft, ROSTER_BATCH_EVENT, ROSTER_COMMANDS, '编制');
	}

	dispatchTaskDraft(draft, { preview = false } = {}) {
		return this.#dispatchSessionDraft(draft, TASK_BATCH_EVENT, TASK_DRAFT_COMMANDS, '任务', preview);
	}

	async #dispatchSessionDraft({ actor, projectId, correlationId, verifyDraft, commands }, batchType, allowed, label, preview = false) {
		if (actor?.kind !== 'human' || actor.memberId !== this.humanId() || typeof verifyDraft !== 'function') {
			fail(ERRORS.UNAUTHORIZED, `${label}草稿需要由本项目的用户确认`);
		}
		if (projectId !== this.ledger.projectId) fail(ERRORS.NOT_FOUND, `${label}草稿对应的项目已变化`);
		if (!Array.isArray(commands) || commands.length === 0 || commands.some((command) => !allowed.has(command?.type))) {
			fail(ERRORS.INVALID_ARGUMENT, `${label}草稿包含不支持的命令`);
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
				if (error?.code === 'E_LEDGER_HEAD_CHANGED') fail(ERRORS.REVISION, '项目在确认期间已有新变化，请重新生成草稿。');
				if (error?.code === 'E_EVENT_TOO_LARGE') fail(ERRORS.INVALID_ARGUMENT, `这份${label}草稿涉及的记录过多，请分成较小的草稿。`);
				throw error;
			}
			const ev = batchType === ROSTER_BATCH_EVENT ? 'session.roster.batch.committed' : 'session.task.batch.committed';
			this.diag?.append({ ev, projectId, draftId: correlationId, commands: commands.length, changes: changes.length });
			return results;
		});
	}

	// 在同一份临时投影上逐步校验，整批只写一次，后继卡引用所有前置卡实际生成的 ID。
	async planGoals(command, { goals, originRefs }) {
		const { actor, projectId, correlationId } = command;
		const project = this.state.projects?.[projectId];
		if (!project || actor.memberId !== (actor.kind === 'human' ? this.humanId() : project.ownerMemberId)) {
			fail(ERRORS.UNAUTHORIZED, '只有用户和项目负责人可以制定目标清单');
		}
		if (project.status === 'archived' || project.runState === 'stopped') fail(ERRORS.INVALID_STATE, '请先恢复项目');
		if (!isBoardIdle(this.state)) fail(ERRORS.CONFLICT, '请先处理现有任务，用 tasks 核对当前进度。');
		if (!Array.isArray(goals) || !goals.length) fail(ERRORS.INVALID_ARGUMENT, '请按推进顺序提供目标和关键步骤');
		const stepCount = goals.reduce((n,g)=>n+(Array.isArray(g?.steps) ? g.steps.length : 0),0);
		if (goals.length > PLAN_LIMITS.steps || stepCount > PLAN_LIMITS.steps) {
			fail(ERRORS.INVALID_ARGUMENT, `每次最多编排 ${PLAN_LIMITS.steps} 步，请拆分流程。`);
		}
		const refs = Array.isArray(originRefs) ? originRefs : [];
		const refsBytes = Buffer.byteLength(JSON.stringify(refs)) * stepCount;
		if (Buffer.byteLength(JSON.stringify(goals)) + refsBytes > PLAN_LIMITS.bytes) fail(ERRORS.INVALID_ARGUMENT, '流程内容过长，请拆分流程。');
		const commands = [];
		for (const goal of goals) {
			const title = typeof goal?.title === 'string' ? goal.title.trim() : '';
			if (!title || title.length > PLAN_LIMITS.title || !Array.isArray(goal.steps) || !goal.steps.length) {
				fail(ERRORS.INVALID_ARGUMENT, '每个目标需要标题和至少一个可验收步骤');
			}
			const goalPath = { title, firstNumber: null };
			for (const step of goal.steps) {
				if (typeof step?.assigneeId !== 'string' || !step.assigneeId.trim()) fail(ERRORS.INVALID_ARGUMENT, '请为每一步指定执行人 assigneeId');
				if (!canPlanFor(this.state.members[step.assigneeId])) fail(ERRORS.INVALID_ARGUMENT, '执行人已离队或暂不可用，请重新选择。');
				const { title, resultDefinition, assigneeId, qaRequired, qaChecklist, writeScopes, irreversible } = step;
				if (writeScopes !== undefined && (!Array.isArray(writeScopes) || writeScopes.some(item => typeof item !== 'string' || !item.trim()))) {
					fail(ERRORS.INVALID_ARGUMENT, 'writeScopes 应为文件或目录列表');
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
			if (error?.code === 'E_EVENT_TOO_LARGE') fail(ERRORS.INVALID_ARGUMENT, '流程内容过长，请拆分流程。');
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
					if (!isDraftChange(batchType, change)) fail(ERRORS.INVALID_STATE, '草稿产生了不支持的账本变更');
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
			// 草稿复核在外层完成。离队命令继续采用经复核的交接规则。
			results.push(await staging.dispatch({ type, payload, actor, projectId, correlationId, verifyDraft() {} }));
		}
		return { at, changes, expectedHeadSeq, results };
	}

	checkBlueprintCommand(command, payload) {
		const project = this.state.projects?.[command.projectId];
		if (!project?.blueprint) return;
		const { actor, type } = command;
		if (actor.kind === 'agent') {
			if (project.runState === 'stopped' || project.status === 'archived') fail(ERRORS.INVALID_STATE, '试跑已暂停');
			if (!BLUEPRINT_AGENT_COMMANDS.has(type)) fail(ERRORS.UNAUTHORIZED, '团队成员只协作处理首发样本，阶段推进由用户或项目 PMO 负责');
			if (['stream.post', 'decision.request'].includes(type) && actor.memberId !== project.ownerMemberId) {
				fail(ERRORS.UNAUTHORIZED, '请把内容写入任务讨论，由团队负责人转达给用户');
			}
		}
		if (BLUEPRINT_MANAGED_COMMANDS.has(type) && command.seedBlueprint !== true) {
			fail(ERRORS.INVALID_STATE, '请通过「首发试跑」确认派发或扩编');
		}
		if (type === 'member.message' && payload.memberId !== project.ownerMemberId) {
			fail(ERRORS.UNAUTHORIZED, '请在项目主对话联系团队负责人');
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
		if (!auto && command.actor.kind !== 'human') fail(ERRORS.UNAUTHORIZED, '试跑的下一步由用户或项目 PMO 确认');
		const state = this.state;
		const project = state.projects?.[command.projectId];
		const progress = blueprintProgress(state, project);
		if (!progress || project.status === 'archived') fail(ERRORS.INVALID_STATE, '当前项目没有可推进的首发试跑');
		const previous = latestBlueprintTask(state);
		if ((payload.taskId ?? null) !== progress.taskId) fail(ERRORS.REVISION, '试跑任务已变化，请刷新后再确认');
		// 用户可以先登记事实。暂停与待决策只阻断阶段推进，证据留在账本里。
		if (command.type === 'project.blueprint.prepare') {
			if (!BLUEPRINT_START_STAGES.includes(progress.stage)) fail(ERRORS.INVALID_STATE, '当前阶段已有派发记录');
			const evidence = blueprintRunInput(progress, previous, payload);
			await this.append(command, 'project/blueprint-evidence', { kind: 'prepared', evidence });
			this.diag?.append({ ev: 'blueprint.prepared', projectId: project.id, taskId: progress.taskId, manualMinutes: evidence.manualMinutes });
			return { samplePrepared: true };
		}
		if (command.type === 'project.blueprint.recordTime') {
			if (progress.stage !== 'measure') fail(ERRORS.INVALID_STATE, '草稿验收后才能登记本轮实际人工耗时');
			const humanMinutes = blueprintNumber(payload.humanMinutes, '试跑人工分钟数（含准备和审核）', 0, 10_080);
			await this.append(command, 'project/blueprint-evidence', { kind: 'time', evidence: { taskId: previous.id, humanMinutes } });
			this.diag?.append({ ev: 'blueprint.time', projectId: project.id, taskId: previous.id, humanMinutes });
			return { humanMinutes };
		}
		if (blocksBlueprintTask(state, progress.taskId)) fail(ERRORS.INVALID_STATE, '请先在收件箱处理待确认的决策');
		const plan = project.blueprint;
		switch (command.type) {
			case 'project.blueprint.start': {
				if (!BLUEPRINT_START_STAGES.includes(progress.stage) || project.runState === 'stopped') {
					fail(ERRORS.INVALID_STATE, '当前不能派发试跑，请处理已有任务或恢复项目');
				}
				const newInput = ['sample', 'manualMinutes', 'adjustment'].some((key) => Object.hasOwn(payload, key));
				const { manualMinutes, sample, adjustment } = progress.samplePrepared && !newInput
					? project.blueprintPrepared : blueprintRunInput(progress, previous, payload);
				const qaRequired = state.members?.[BLUEPRINT_ROLES.qa]?.kind === 'agent';
				const result = await this.createTask(command, {
					title: `首发试跑 · ${plan.selected.work}`,
					resultDefinition: [
						`仅根据一个真实样本交付${plan.output}。用户保留「${plan.humanWork}」。`,
						...(adjustment ? [`本次按用户确认的「${adjustment}」调整流程。`] : []),
					].join('\n\n'),
					ownerId: BLUEPRINT_ROLES.lead, assigneeId: BLUEPRINT_ROLES.executor,
					qaRequired, qaChecklist: plan.checks,
				}, { blueprintRun: { manualMinutes, sample } });
				this.diag?.append({ ev: 'blueprint.started', projectId: project.id, taskId: result.task.id, qaRequired, auto });
				return result;
			}
			case 'project.blueprint.confirm': {
				if (!auto || progress.stage !== 'measure' || !progress.roleReviewed || progress.confirmation) {
					fail(ERRORS.INVALID_STATE, '草稿需要通过蓝图指定岗位的验收');
				}
				const confirmation = { taskId: previous.id, taskRevision: previous.revision, reviewerId: previous.reviewerId, confirmedAt: this.now() };
				await this.append(command, 'project/blueprint-evidence', { kind: 'confirmation', evidence: confirmation });
				this.diag?.append({ ev: 'blueprint.confirmed', projectId: project.id, ...confirmation });
				return { confirmation };
			}
			case 'project.blueprint.measure': {
				if (progress.stage !== 'measure' || (auto ? !progress.confirmation : payload.confirmed !== true)) {
					fail(ERRORS.INVALID_STATE, '验收完成并确认草稿可用后才能完成测量');
				}
				const humanMinutes = blueprintNumber(auto ? progress.humanMinutes : payload.humanMinutes ?? progress.humanMinutes, '试跑人工分钟数（含审核）', 0, 10_080);
				const manualMinutes = previous.blueprintRun.manualMinutes;
				const savedPerWeek = Math.round((manualMinutes - humanMinutes) * plan.selected.perWeek * 100) / 100;
				const measurement = { taskId: previous.id, manualMinutes, humanMinutes, savedPerWeek, qa: previous.qaRequired, measuredAt: this.now() };
				await this.append(command, 'project/blueprint-measured', { measurement });
				this.diag?.append({ ev: 'blueprint.measured', projectId: project.id, taskId: previous.id, savedPerWeek, auto });
				return { measurement };
			}
			case 'project.blueprint.expand': {
				if (progress.stage !== 'expand' || (!auto && payload.confirmed !== true)) fail(ERRORS.INVALID_STATE, '草稿可用且试跑省时后，才能确认加入独立验收');
				const role = plan.roles.find((entry) => entry.duty === 'qa');
				const result = await this.addMember(command, blueprintMemberFields(role));
				this.diag?.append({ ev: 'blueprint.expanded', projectId: project.id, taskId: previous.id, memberId: role.id, auto });
				return result;
			}
			default: fail(ERRORS.INVALID_ARGUMENT, '未知的试跑操作');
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
		// 重复 id 会覆盖既有项目的 name/goal/owner/status（fold 按 id 合并），
		// 静默丢掉原项目。create 必须是「新建」。
		if (this.state.projects?.[id] !== undefined) {
			fail(ERRORS.CONFLICT, `project ${id} already exists`);
		}
		// 工作目录**必需**（用户裁定：每个项目都必须指定目录）：没有目录的项目里
		// 成员无法激活、PMO 也无从派发，等于建了个用不了的项目。
		// 例外只有内部播种（payload.seed）：它先建出「待设定目录」的默认项目，
		// 由首次使用引导补上目录，否则 boot 自己就会被这条校验挡住。
		const rawWorkspace = typeof payload.workspacePath === 'string' ? payload.workspacePath.trim() : '';
		if (rawWorkspace === '' && payload.seed !== true) {
			fail(ERRORS.INVALID_ARGUMENT, '工作目录是必填项：请选择一个已存在的目录作为项目工作区');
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
	 * 账本自检/修复入口（仅 Human）。`ledger.repair()` 此前没有任何生产调用点：
	 * 回滚失败被置为 poisoned 之后，除了重启宿主没有任何恢复路径。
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
			// 恢复区间与缺口：一次失败的批次可能把前缀留在盘上，调用方要能看出来。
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

	// P4：项目归档（软删）——账本 append-only 纪律下不可物理删除；archived
	// 项目从工作台消失（bootstrap 过滤），成员的 DSH 会话不受影响。
	// P6：项目运行态（启动/停止/交接）—— Human 的全局掌控面。
	// 'stopped'：PMO tick 停止派发（补派/心跳/升级/continue 全停），正在执行
	// 的回合自然完成；'running'（默认）：正常驱动。start 时 explicitStart=true
	// 解除空项目的 P1a 等待门（Human 显式启动即指令）。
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
			fail(ERRORS.INVALID_STATE, '项目未配置工作目录，无法落盘交接文档');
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
		// 归档许可由 Host 层判定（registry 是全局项目清单；本 service 只持有
		// 自己项目的账本，无法看到其它项目——旧实现的「最后 active 项目」检查
		// 在本账本里恒为 1，导致所有归档都被误拒 409）。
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
		// #65：主对话消息可带图片/文件（DSH 附件存储的持久引用）；只有附件没有文字也算一条消息。
		const attachments = normalizeAttachments(payload.attachments);
		const typed = typeof payload.body === 'string' ? payload.body.trim() : '';
		if (typed === '' && attachments.length === 0) fail(ERRORS.INVALID_ARGUMENT, 'stream message body is required');
		// DSH 标准会话的 @ 是会话链接：@ 先按原文识别（链接里带会话 id），主对话里显示成「@名字」。
		const body = typed === '' ? describeAttachments(attachments) : plainMentionLinks(typed);
		const author = this.state.members?.[command.actor.memberId];
		if (author === undefined) fail(ERRORS.UNAUTHORIZED, 'actor must be a Team member');
		let requestHash;
		if (quickId !== undefined) {
			if (author.kind !== 'human') fail(ERRORS.UNAUTHORIZED, '快速派单只允许由用户发起');
			if (quickId.length <= 6 || quickId.length > 128) fail(ERRORS.INVALID_ARGUMENT, '无效的派单标识');
			if (!this.state.projects?.[command.projectId]) fail(ERRORS.NOT_FOUND, '派单项目不存在');
			// 使用原请求而非渲染后的正文，保留 @ 会话、附件和来源等差异。只信任已落盘的事件，重启后同样有效。
			requestHash = sha256Hex(canonicalJson(payload));
			const previous = this.ledger.events.findLast(event => event.type === 'stream/posted'
				&& event.correlationId === quickId && event.projectId === command.projectId
				&& event.actor.kind === 'human' && event.actor.memberId === author.id);
			if (previous) {
				if (previous.payload.requestHash !== requestHash) fail(ERRORS.CONFLICT, '派单内容已变化，请重新发起');
				this.diag?.append({ ev:'stream.quick.reused', projectId:command.projectId, seq:previous.seq });
				return { entry: { ...previous.payload, seq: previous.seq }, event: previous };
			}
			// 负责人执行清单期间不能另开任务。先处理回执重取，再拒绝过时页面发来的新交办。
			if (activePlan(this.state)) fail(ERRORS.BLOCKED, '目标清单执行中，请等清单结束后再派任务。');
		}
		// seq 由账本事件定（fold 用 event.seq；payload 里的幻影计数会被忽略，
		// 并发下还会重复——曾造成 API 返回值与投影不一致）。
		// kind 必须反映真实作者：`human_message` 是 Waker 判定「Human 下了指令」的
		// 唯一依据（会触发建卡唤醒），agent 发言若也标成它，等于让 agent 冒充 Human。
		// taskIds：PMO 在主对话里附上的任务卡（界面就地渲染）；只收本项目真实存在的卡。
		const taskIds = Array.isArray(payload.taskIds)
			? [...new Set(payload.taskIds.filter((id) => typeof id === 'string' && Object.hasOwn(this.state.tasks ?? {}, id)))]
			: [];
		// @成员只对 Human 的话生效（负责人照常收到，被点名者另行唤醒，见 waker）。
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
		// id 由调用方给出时必须是非空字符串且未被占用：否则会覆盖既有成员
		// （fold 按 id 合并，sessionId/config 一起丢失），或写入非字符串 id 被
		// fold 丢弃却仍返回成功。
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
		// 从团队或人才市场建的成员带上来源团队、人才（含版本）、职责和技能（lib/domain/catalog.js）。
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
		// 退役成员不得经 bind 复活；重新入队必须走 member.rejoin（清 talentPool）。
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
		// 退役是终态：把 retired 改成 failed 会让 member.bind 之后把 ta 复活。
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
			if (typeof correlationId !== 'string' || !correlationId.trim() || correlationId.length > 128) fail(ERRORS.INVALID_ARGUMENT, '无效的消息标识');
			if (body.length > 16000) fail(ERRORS.INVALID_ARGUMENT, '单条消息最多 16000 个字符，请分开发送。');
			const prior = memberMessages(this.ledger.events, member.id).findLast(({ event }) =>
				event.correlationId === correlationId && event.projectId === command.projectId && event.actor.memberId === command.actor.memberId);
			if (prior) {
				if (prior.event.payload.body !== body) fail(ERRORS.CONFLICT, '消息内容已变化，请重新发送。');
				return { event: prior.event, memberId: member.id };
			}
			const project = this.state.projects?.[command.projectId];
			if (!project || project.status === 'archived' || (member.projectId && member.projectId !== command.projectId)) fail(ERRORS.INVALID_STATE, '项目不可用，无法发送。');
			if (!project.workspacePath?.trim()) fail(ERRORS.INVALID_STATE, '请先设置项目工作目录。');
			if (member.status === 'retired') fail(ERRORS.INVALID_STATE, '成员已离队。');
			if (member.status === 'failed') fail(ERRORS.INVALID_STATE, '成员不可用，请先在成员资料中重试。');
			if ((Object.hasOwn(payload, 'sessionId') && payload.sessionId !== sessionId) || !validMemberSession(this.state, member)) {
				fail(ERRORS.CONFLICT, '成员会话已变化或不可用，请重新打开后发送。');
			}
			if (sessionId && member.routeStale) {
				fail(ERRORS.CONFLICT, '成员会话仍使用旧配置，请先在「成员资料 → 协作与管理」中重置会话，再发送消息。');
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
				fail(ERRORS.INVALID_ARGUMENT, '接手人须是同项目内另一位可以工作的成员。');
			}
		}
		if (reviewed || successor !== null) {
			const project = this.state.projects?.[projectId];
			if (member.status === MEMBER_STATUS.RETIRED) fail(ERRORS.INVALID_STATE, '该成员已经离队。');
			if ((project?.ownerMemberId ?? project?.ownerId) === member.id) fail(ERRORS.INVALID_STATE, '请先变更项目负责人，再办理离队。');
			if (unfinished.length > 0 && successor === null) {
				fail(ERRORS.INVALID_ARGUMENT, '该成员还有未收口任务，请指定接手成员后重新生成草稿。');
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
			// policy 只能来自服务端注入：允许命令 payload 覆盖等于让调用方自己定义
			// 授权边界（实测可把 allowedModels 扩到未授权模型）。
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
		// 路由字段（provider/model）变化必须单独标记：已存活会话的 provider 在创建时
		// 就固定了，只追加 model/selection 改不了路由（实机：模型换成 Qwen，provider
		// 仍是 deepseek-official，于是报缺 DEEPSEEK_API_KEY 且一直不恢复）。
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
		// 退役成员的重启必须走 member.rejoin（清 talentPool/leftTeamAt）。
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
		// 退役成员不该被迟到的 LLM 失败改成 failed（fold 对这条事件没有 retired 守卫，
		// 之后 member.bind 就能把 ta 复活）。直接忽略，不写事件。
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
			// 去重必须用自己的判别字段：`ref.memberId` 在 requestDecision 里表示
			// 「申请人」，与这里「失败的成员」同名不同义——成员只要有一条自己提的
			// 未决决策，ta 的致命失败就再也不会生成升级项。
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
			fail(ERRORS.BLOCKED, isBoardIdle(state) ? '清单已结束。向用户汇报结果，等待下一条指令。' : '目标清单尚未完成。用 tasks 查看当前步骤，在原卡继续。');
		}
		// 有界自主：空看板上成员开新一批 = 一轮自主续开；预算用尽即拒绝（Issue #1：
		// 回收结果后主理人自己续开，绕过了 PMO 定时推进的闸门）。Human 建卡不受限。
		if (command.actor.kind === 'agent' && isBoardIdle(state)) {
			const budget = this.pmoBudget();
			if (budget.exhausted) {
				await this.announcePmoPause(projectId, budget);
				fail(ERRORS.PMO_PAUSED, `PMO 已暂停：自 Human 上一次操作以来已自主续开 ${budget.used} 批任务（上限 ${budget.cap}）。不要再建卡，也不要改用其它方式绕开；在当前回合结束，等待 Human 的下一条指令。`);
			}
		}
		const number = Math.max(0, ...Object.values(state.tasks ?? {}).map((task) => task.number ?? 0)) + 1;
		const ownerId = payload.ownerId ?? project.ownerMemberId ?? project.ownerId;
		const qaRequired = payload.qaRequired === true;
		const qaChecklist = Array.isArray(payload.qaChecklist) ? payload.qaChecklist.filter((item) => typeof item === 'string' && item.trim() !== '') : [];
		if (qaRequired && qaChecklist.length === 0) {
			fail(ERRORS.INVALID_ARGUMENT, 'qaRequired needs at least one qaChecklist item');
		}
		// 幽灵成员 id / 不存在的依赖会被直接写进投影，且没有修复命令：卡的 owner 永远
		// 不对，或被一个不存在的依赖永久 blocked。
		// 只校验**显式传入**的 ownerId：默认值来自 project.ownerMemberId，若该成员已退役，
		// 校验会把工作台的建卡入口整个封死（退役不转移所有权）。
		if (typeof payload.ownerId === 'string' && payload.ownerId !== '') requireMemberRef(state, payload.ownerId, 'ownerId');
		requireMemberRef(state, payload.assigneeId, 'assigneeId', { agentOnly: true });
		if (Array.isArray(payload.blockedBy)) {
			for (const dependency of payload.blockedBy) {
				if (typeof dependency !== 'string' || Object.hasOwn(state.tasks ?? {}, dependency) !== true) {
					fail(ERRORS.INVALID_ARGUMENT, `blockedBy ${String(dependency)} is not a Task of this project`);
				}
				// 删除是 tombstone 而不是物理移除，而依赖判定只认 status === 'done'：
				// 指向一张已删除的卡会让新卡**永久** blocked，且没有修复命令。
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
			const engineers = developers.filter(m => m.talent === 'engineer' || /^(?:编程|程序员|开发|工程师|engineer|developer|programmer)$/i.test(m.role));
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

	// 账本互斥区只记分配，不等待模型。成员空闲、扩编和恢复使用同一条补位路径。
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
				fail(ERRORS.NOT_ELIGIBLE, '首发试跑由指定执行者认领和提交');
			}
			if (action !== 'cancel' && blocksBlueprintTask(state, task.id)) {
				fail(ERRORS.INVALID_STATE, '试跑等待用户在收件箱中确认');
			}
		}
		// 目标成员必须真实存在且可用：幽灵 id 写进投影后，真实成员 claim 会一直
		// 撞 E_ALREADY_CLAIMED，只能由 owner/Human 重新指派才能解锁。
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
						fail(ERRORS.INVALID_ARGUMENT, '交单前核对未通过，任务仍在执行中。请修正后用同一 revision 再提交：' + verification.issues.join('；'));
					}
					outcome.event.payload.verification = verification;
				} else if (requiredGateIssues(task.qaChecklist, null).length) {
					fail(ERRORS.INVALID_ARGUMENT, '验收清单含 GATE 项，请在 verification 中提交对应的门禁和进程退出码');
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
							if (item && item.ref !== 'sha256:'+report.sha256) throw new Error('交付报告在核对和保存之间发生变化：'+report.file);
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
						if ('sha256:'+file.sha256!==item.ref) fail(ERRORS.INVALID_STATE,'交付后文件已变化，请重新提交并复验：'+item.label);
					}
				}
				if (task.verification?.issues.length) {
					fail(ERRORS.INVALID_STATE, '交单证据不一致，请退回修订：' + task.verification.issues.join('；'));
				}
				if (task.verification?.expected.files) {
					const { base, files } = task.verification.expected;
					const check = await auditSubmission({ base, files }, { workspace: state.projects[command.projectId].workspacePath });
					if (check.issues.length || !isDeepStrictEqual(check.files, task.verification.files)) {
						fail(ERRORS.INVALID_STATE, '验收时文件实物已变化，请退回按当前版本交单：' + (check.issues.join('；') || files.join('、')));
					}
				}
				for (const report of task.verification?.reports ?? []) {
					let fingerprint;
					try { ({ fingerprint } = await readDeliveryReport(state.projects[command.projectId].workspacePath, report.file)); } catch {}
					if (fingerprint?.sha256 !== report.sha256) fail(ERRORS.INVALID_STATE, '验收时交付正文已变化，请重新交单：' + report.file);
				}
				// 门禁对**所有**验收人都生效：Human 是 UI 上唯一的验收人，之前把它
				// 排除在 `reviewer !== null` 之外，等于让 qaRequired 的卡零勾选通过，
				// 未校验的 checks 还会原样写进 task.qaChecks。
				if (checklist.length > 0) {
					// QA 门禁必须逐项对应 task.qaChecklist：只比较条数 + passed 会让
					// 任意 item 文本（含伪造/无关条目）通过门禁，与 tool schema 契约
					// "Exact qaChecklist item" 不一致。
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
					// 没有清单却提交了勾选：不接受未知证据，避免写进投影后无从核对。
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
						title: `首发任务 #${task.number} 需要你决定`, taskId,
						source: 'blueprint-rework-limit',
						questions: [{ text: `已退回 ${BLUEPRINT_REWORK_LIMIT} 轮。最新验收意见为「${command.payload.note}」。请决定是否继续修改、调整标准或结束这次试跑。` }],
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
				fail(ERRORS.NOT_ELIGIBLE, '本轮验收未分配给你，请只处理分配给自己的验收任务');
			}
			const submitted=this.ledger.events?.findLast(event=>event.type==='task/submitted' && event.payload.taskId===taskId);
			if(submitted) outcome.event.payload.submissionId=submitted.id;
		}
		await this.ledger.append({ ...outcome.event, actor: command.actor, correlationId: command.correlationId, projectId: command.projectId, at: this.now() });
		// fold 会丢弃陈旧 revision 的事件（revision <= 当前），务必返回已提交的投影，
		// 否则并发 claim/accept 的失败方会收到“成功”并发出错误的 follower 通知。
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
			const body=['任务 #'+task.number+' 已通过独立验收',task.summary,'产物 '+files.join('、'),
				'验收清单 '+task.qaChecks.length+' 项通过',task.lastReview?.note].filter(Boolean).join('\n');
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
		// headSeq 的读取与 ledger.append 之间有一次 await：两个并发 reply 会读到同一个
		// headSeq、各自生成 seq=headSeq+1，fold 按 seq 去重后第二条被永久丢弃，而两次
		// 调用都返回成功。用 runExclusive 让「读头 + 分配 seq + 提交」串行。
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
	 * 有界自主预算（对齐官方 /goal 的 maxGoalRounds；计数口径见 fold.applyEvent）。
	 * exhausted：Human 那一批已开过，且自主开出的新批次已达上限——此时空看板上成员不得再建卡，
	 * PMO 也不再定时推进。`cap = 0` 表示 Human 那一批之外从不自主续开。
	 */
	pmoBudget(cap = this.pmoMaxRounds) {
		const used = this.state.pmoRoundsUsed ?? 0;
		const freeWave = this.state.pmoFreeWave !== false;
		return { used, cap, freeWave, exhausted: !freeWave && used >= cap, announced: this.state.pmoCapped === true };
	}

	/** 预算用尽时告知一次（账本 `project/pmo-capped` + 主流 milestone），之后静默。调用方须已持有 runExclusive。 */
	async announcePmoPause(projectId, budget) {
		if (budget.announced) return false;
		const actor = { kind: 'system', memberId: 'mem_pmo' };
		await this.ledger.append({ type: 'project/pmo-capped', payload: { projectId, rounds: budget.used, cap: budget.cap }, actor, projectId, at: this.now() });
		await this.ledger.append({
			type: 'stream/posted',
			payload: {
				kind: 'milestone',
				authorId: 'mem_pmo',
				body: `PMO 已在你上一次操作后自主续开 ${budget.used} 批任务（上限 ${budget.cap}），现在暂停，等待你的指令。发一条消息、新建或重开任务即可继续。`,
			},
			actor,
			projectId,
			at: this.now(),
		});
		this.diag?.append({ ev: 'pmo.paused', projectId, rounds: budget.used, cap: budget.cap });
		return true;
	}

	/** PMO 定时推进前调用：预算内放行；用尽则告知一次并拒绝。 */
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
		// 合同是「返回回答列表」：这里曾返回数字 0，调用方按数组迭代时抛 TypeError，
		// 整个 PMO tick 被打断且每个 tick 都重复失败。
		if (humanId === null || humanId === undefined) return [];
		const blueprint = this.state.projects?.[projectId]?.blueprint;
		// 只自动回答**有结构化问题**的决策项。成员致命失败生成的升级项没有 questions，
		// 自动作答会用一句通用话术把它 resolved，Human 再也看不到真正的失败。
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
			// 自动作答也要在锁内：它与 thread.post 一样是「读 head → 分配 seq → append」，
			// 并发时同 seq 会被 fold 静默丢弃，而 Human 的明确决策可能被自动决策替换。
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
			: ['- 无结构化问题：按当前 Task/Thread 的最高价值路径推进，不等待 Human。'];
		const body = `【PMO 自动决策】按最高价值建议执行，不需要 Human 再确认：\n${lines.join('\n')}`;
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
	 * 加人建议（planStaffingAdvice）落到 Human 收件箱。故意不带结构化 questions：
	 * autoAnswerDecisions 只自动回答带 questions 的项，加不加人必须由 Human 决定。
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
		const title = typeof payload.title === 'string' && payload.title.trim() !== '' ? payload.title.trim() : '需要你决策';
		const blueprintDecision = Boolean(this.state.projects?.[command.projectId]?.blueprint);
		const currentTask = blueprintDecision ? latestBlueprintTask(this.state) : null;
		const activeTaskId = currentTask && !['done', 'cancelled', 'deleted'].includes(currentTask.status) ? currentTask.id : null;
		const taskId = typeof payload.taskId === 'string' ? payload.taskId : activeTaskId;
		if (blueprintDecision && taskId !== activeTaskId) fail(ERRORS.INVALID_ARGUMENT, '试跑决策需要关联当前任务');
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
		// 终态前置：已 resolved/dismissed/superseded 的决策项再次提交过去会被接受，
		// 于是同一决策重复写 Thread 回复，ack 回来的 item 还是旧答案。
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
		// 决策必须覆盖全部问题：只答一半就把 item 置为 resolved，会让未答的问题
		// 从待决策表单里消失（UI 有 complete 校验，命令层也必须一致）。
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
		const body = `Human 决策：\n${lines.join('\n')}${typeof payload.note === 'string' && payload.note.trim() !== '' ? `\n备注：${payload.note.trim()}` : ''}`;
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
		// 归属校验：成员只能处理自己的收件项。缺了这条，任意 agent 可用一个
		// itemId 把别人的（含 Human 的）决策项标成 resolved。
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
