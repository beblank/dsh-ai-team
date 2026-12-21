/**
 * dsh-ai-team — Host half.
 *
 * M1: one default Project backed by the plugin-owned append-only ledger.
 * The workbench reads `GET /ai-team/api/bootstrap`; writes go through
 * `POST /ai-team/api/projects/:id/commands` (Human actor for now).
 *
 * The member runtime (real Agent sessions) lands in M2. Until then the
 * ledger/domain service is the only writer and the Host never fakes work.
 */
import { ACCEPTANCE_ACTIVITY, HOST_SUBAGENT_LIMIT, planDispatch, planIdleStaffing, planStaffingAdvice, planTaskNudges, staffingReview } from './lib/host/pmo.js';
import { pmoHasNews } from './lib/ledger/fold.js';
import { homedir, tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import z from '@deepseek-ai/schemastery';
import { ProjectRuntime } from './lib/host/project-runtime.js';
import { createDeliveryUsageCache, teamCallArguments } from './lib/host/delivery-usage.js';
import { createModelUsage } from './lib/host/model-usage.js';
import { dependenciesDone, memberHasInProgress, pairedReviewer } from './lib/domain/policy.js';
import { createProgressTracker } from './lib/host/delivery-progress.js';
import { isTaskNotice } from './lib/host/task-notices.js';
import { deliveryQuality } from './lib/host/delivery-quality.js';
import { ProjectRegistry } from './lib/host/project-registry.js';
import { resolveDefaultWorkspace } from './lib/host/default-workspace.js';
import { hostPlatform, requireWorkspaceDirectory, workspaceExample } from './lib/host/workspace-path.js';
import { sessionTeamCommand } from './lib/host/session-team-command.js';
import { createSessionRoster } from './lib/host/session-roster.js';
import { createSessionTasks } from './lib/host/session-tasks.js';
import { migrateLegacyNamespace, resolveProfile } from './lib/ledger/namespace.js';
import { ids } from './lib/domain/ids.js';
import { sha256Hex } from './lib/ledger/events.js';
import { ERRORS, fail } from './lib/domain/errors.js';
import { MemberRuntime, validatePermissionProfile } from './lib/runtime/member-runtime.js';
import { createMemberStartQueue, withMemberStart } from './lib/runtime/member-starts.js';
import { ensureHostAgent } from './lib/runtime/host-agent.js';
import { activationSpec } from './lib/runtime/activation-spec.js';
import { repairArchivedHosts as repairHostSessions, repairOnce } from './lib/runtime/host-repair.js';
import { classifyLlmFailure, memberAttemptLimit, nextRequestAttempt, retryDecision } from './lib/runtime/failure-policy.js';
import { memberIdentity } from './lib/domain/member-profile.js';
import { blocksBlueprintTask, blueprintFingerprint, blueprintUseCases, buildTeamBlueprint, renderTeamBlueprint } from './lib/domain/team-blueprint.js';
import { findSkill, findSkillText, loadSkillContext } from './lib/runtime/skill-loader.js';
import { skillKindForMember } from './lib/runtime/core-skill.js';
import { formatSkillSummaries, modelInvocableSkills, readSkillCatalog } from './lib/runtime/skill-catalog.js';
import { isSkillExcluded } from './lib/runtime/skill-policy.js';
import { installFileSkillProvider, pickProjectForCwd } from './lib/runtime/skill-provider.js';
import { installSkillPack, MAX_SKILL_IMPORT_REQUEST_BYTES } from './lib/host/skill-import.js';
import { apply as applySkillOpt } from './lib/vendor/skillopt/src/index.js';
import { createAdoptGate, wrapToolsWithAdoptGate } from './lib/skillopt/adopt-gate.js';
import { createSkillDisclosure, wrapToolsWithSkilloptAccess } from './lib/skillopt/tool-access.js';
import { applyLiveAtomically, backupLive, sha12 } from './lib/skillopt/proposal-store.js';
import { formatRubric, scoreSkillRubric } from './lib/skillopt/rubric.js';
import { makeJudge, makeReadPair } from './lib/skillopt/gate-wiring.js';
import { runOptimizeLoop, validateCandidate, weakestDimension } from './lib/skillopt/optimizer.js';
import { hasPairedKeepRecord, makeGenerator, makeResultAppender, makeVcs } from './lib/skillopt/optimize-wiring.js';
import { isJobExpired, listJobs, readJob, writeJob } from './lib/skillopt/jobs.js';

/** 评审通道 job 的兜底 TTL：与子代理通道（jobs.js JOB_TTL_MS）保持一致。 */
const REVIEW_JOB_TTL_MS = 30 * 60 * 1000;
import { reconcileJobs } from './lib/skillopt/job-runner.js';
import { awaitActivationText } from './lib/skillopt/subagent-text.js';
import { taskHistory } from './lib/host/task-history.js';
import { pmoNextStep, predictInput, predictionAnchor } from './lib/host/next-input.js';
import { createSessionSuggester, isPublicSessionReport } from './lib/host/session-next-input.js';
import { capabilityEvent, sessionEnvironment } from './lib/host/session-capabilities.js';
import { createSessionReader } from './lib/host/session-reader.js';
import { readMemberHistory } from './lib/host/member-history.js';
import { HANDOFF_DIR, stepHandoff } from './lib/skillopt/handoff-answerer.js';
import { execFile } from 'node:child_process';
import { collectReview, startReview } from './lib/skillopt/review-runner.js';
import { REVIEWER_NAME } from './lib/skillopt/reviewer.js';
import { judgeRecord } from './lib/skillopt/judge.js';
import { createMemberPermissionGuard } from './lib/host/permission-guard.js';
import { installFaultAdapter } from './lib/host/fault-adapter.js';
import { buildModelCatalog, buildModelEfforts } from './lib/host/model-catalog.js';
import { createTeamTool, createDeliveryToolScope } from './lib/host/member-tools.js';
import { memberMessages, validMemberSession, matchesMemberHeader } from './lib/host/member-messages.js';
import { canDeliverWake, deliverByMember, describeTaskContext, describeWake, planWakes } from './lib/host/waker.js';
import { describeCauseChain } from './lib/runtime/error-chain.js';
import { classifyWakeFailure, deferredWakeKind, isCapacityError, isMalformedTurnError, observeTreeCapacity } from './lib/runtime/wake-failure.js';
import { createDeferredWakes, isMessageWake } from './lib/runtime/deferred-wakes.js';
import { watchHeap } from './lib/runtime/heap-guard.js';
import { collectDueWork, memoryContext } from './lib/host/always-on.js';
import { deferredWakeStore } from './lib/runtime/deferred-wake-store.js';
import { registerShellGuard } from './lib/runtime/shell-guard.js';
import { registerOneShotToolGuard, registerStopGuard } from './lib/runtime/stop-guard.js';
import { registerTeamDiscipline, teamDisciplineText } from './lib/runtime/deferral-guard.js';
import { createPromptSettings } from './lib/host/prompt-settings.js';
import { registerHostSessionGate } from './lib/runtime/host-session-gate.js';
import { createActivationBudget } from './lib/runtime/activation-budget.js';
import { blocksActivation, probeProviderRegistration } from './lib/runtime/subagent-probe.js';
import { describeSubagentProviders, isRuntimeUnavailableFailure, resolveSubagentProviderName } from './lib/runtime/subagent-provider.js';
import { aggregatePeople, peopleProjectIsArchived } from './lib/host/people-view.js';
import { riskView } from './lib/host/risk-view.js';
import { weeklyView } from './lib/host/weekly-view.js';
import { isInformationalThreadMention } from './lib/domain/inbox.js';
import { messageContent, normalizeAttachments } from './lib/domain/rich-message.js';
import { readAttachment, uploadAttachment } from './lib/host/attachment-routes.js';
import { createDiagLogger, defaultDiagDir, installDiagSink } from './lib/diaglog.js';
import { CATALOG_PACKAGE, clearOfficialCatalog, officialStatus, syncOfficialCatalog } from './lib/domain/catalog-sync.js';
import { AVATAR_PACKAGE, avatarFile, avatarOptions, renderAvatarSvg, startAvatarLib } from './lib/domain/avatar.js';
import { DEFAULT_TEAM, catalogRoots, deleteTalent, deleteTeam, forkTalent, installSkill, listInstallableSkills, listTalents, listTeams, loadCatalog, matchTeamPresets, readSkillText, resolveTeam, suggestTeamSupplements, talentFromMember, talentIdFrom, uniqueTalentId, uniqueTeamId, userCatalogDir, writeTalent, writeTeam } from './lib/domain/catalog.js';

export const name = 'ai-team';

/** The workbench only makes sense where the Web carrier exists. */
// cordis 按 inject 保证属性注入；未声明的属性访问会抛错，因此这里列全插件
// 实际使用的服务（含可选服务：缺失时 serviceOf 回退 ctx.get 并返回 undefined）。
export const inject = ['webServer', 'connection', 'permissionPresets', 'sandboxPolicy', 'tools', 'shell', 'agents', 'subagents', 'sessions', 'systemPrompt'];

// 版本号只有一处真源：package.json。硬编码字面量曾让 /health 在升版后仍报旧版本，
// 误导「运行实例是否加载了新代码」的判断。
const VERSION = (() => {
	try {
		return JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version ?? '0.0.0';
	} catch {
		return '0.0.0';
	}
})();
const HUMAN_ID = 'mem_human';
const BLUEPRINT_ADVANCE_EVENTS = new Set([
	'project/blueprint-evidence', 'project/blueprint-measured', 'project/member-added', 'project/pmo-updated', 'project/handoff-updated',
	'project/run-state', 'task/accepted', 'review/accepted', 'inbox/acked',
]);

const SKILLOPT_BACKENDS = ['mock', 'claude', 'codex', 'copilot', 'cursor', 'pi', 'opencode', 'handoff', 'azure_openai'];

/**
 * Tunable values live in the plugin Config so users edit their patch layer
 * (the user's patch survives upgrades). Integer fields use `.step(1)`: the
 * bundled schemastery zod face has no `.int()`.
 */
export const Config = z.object({
	// diaglog level: 'off' silent, 'errors' crash/fail rows only, 'full' all rows
	diagLevel: z.union(['off', 'errors', 'full']).default('errors'),
	maxConcurrentAgents: z.number().step(1).min(0).max(Number.MAX_SAFE_INTEGER)
		.description('项目并发上限。0 跟随 DSH，正整数限制每个项目同时运行的子智能体数，最高不超过宿主上限。').default(0).volatile(),
	afterDeliveryReflection: z.union(['auto','on','off']).default('auto'),
	// Passive display is local unless the operator explicitly enables model calls.
	suggestionMode: z.union(['local','auto','manual']).default('local'),
	predictionMode: z.union(['on','off']).default('on'),
	predictionModel: z.string().default(''),
	predictionEffort: z.union(['auto','off','minimal','low','medium','high']).default('auto'),
	predictionPrompt: z.string().default(''),
	predictionLiveRate: z.number().min(0).max(1).default(1),
	predictionCatchUpRate: z.number().min(0).max(1).default(1),
	predictionMinConfidence: z.number().min(0).max(1).default(0),
	// directory of the diagnostic JSONL log (one file per day)
	diagLogDir: z.string().default(defaultDiagDir()),
	// rotation cap for one diagnostic log file
	diagLogMaxBytes: z.number().step(1).min(65536).max(16777216).default(1048576),
	// default SkillOpt backend for skillopt_* tools; 'mock' is the safe shipped
	// default (no model calls, no live-file writes) — a real backend must be
	// configured here or passed per call.
	skilloptBackend: z.union(SKILLOPT_BACKENDS).default('mock'),
	// per-call timeout for skillopt_* engine runs
	skilloptTimeoutMs: z.number().step(1).min(10_000).max(600_000).default(120_000),
	// Darwin paired judge：独立子代理票数，奇数 ≥3（接近平局可升 5）。
	skilloptJudgeVotes: z.number().step(1).min(3).max(9).default(3),
	// 初装默认项目与「新建项目」对话框的默认工作目录；留空则取宿主 cwd（见 boot）。
	defaultWorkspace: z.string().default(''),
	// 启动成员会话用的 subagent provider 名；留空按宿主实际注册的自动解析（默认 spawn）。
	subagentProviderName: z.string().default('spawn'),
	// 成员 shell 风险守卫：'warn' 只记诊断（默认），'block' 直接拒绝，'off' 不介入。
	// 实机事故：成员写 serve.ps1 并用隐藏窗口拉起常驻进程，触发杀软报毒。
	shellGuard: z.union(['off', 'warn', 'block']).default('warn'),
	// 有界自主：Human 每次操作后，PMO 最多自主推进（无 active Task 时开会、自拟下一批卡）几轮；
	// 用尽即暂停并在主流告知，等 Human 续。0 = 从不自主推进。Issue #1：一句「在吗」跑 7 小时。
	pmoMaxRounds: z.number().step(1).min(0).max(100).default(3),
	// 加人建议：可认领的待办没人接、或待验收排队，持续这么多分钟算「推进过慢」，给 Human 收件箱一条加人建议。
	staffingAdviceMinutes: z.number().step(1).min(1).max(1440).default(30),
	// 只读编制巡检的采样周期。0 关闭；试跑记录通过 full 诊断日志回读。
	staffingReviewMinutes: z.number().step(1).min(0).max(1440).default(0),
	// 新项目的初始团队：内置 teams/<团队>/，或 ~/.dsh/ai-team/catalog/user/teams/<团队>/（同名覆盖内置）。
	teamPreset: z.string().default('default'),
});

/** 人才市场目录（用户自建 + 插件内置；每次现读，改了文件不用重启）。见 lib/domain/catalog.js。 */
function talentCatalog(diag) {
	return loadCatalog({ roots: catalogRoots({ dshHome: dshHome() }), diag });
}

/** 成员的技能先在它的人才目录里找（talents/<人才>/skills/），再按调用方给的根找。 */
function memberCatalogDirs(member, diag) {
	const talent = typeof member?.talent === 'string' ? talentCatalog(diag).talents.get(member.talent) : undefined;
	return talent === undefined ? [] : [talent.dir];
}

function memberWorkspace(member, runtime) {
	const workspacePath = runtime?.service?.state?.projects?.[runtime.id]?.workspacePath;
	return member?.workspace || (typeof workspacePath === 'string' ? workspacePath.trim() : '');
}

/**
 * 成员技能的查找根（团队规程目录另由 preset 前置）：人才自带 → 工作区 `.dsh` → 用户 `~/.dsh` → 项目数据目录。
 * 用于兼容宿主技能目录之外的 Markdown。
 */
function memberSkillRoots(member, runtime, diag, talentRoots = memberCatalogDirs(member, diag)) {
	const dir = memberWorkspace(member, runtime);
	return [...talentRoots, ...(dir ? [join(dir, '.dsh')] : []), dshHome(), runtime?.dir].filter((root) => typeof root === 'string' && root !== '');
}

/** 团队、人才自带 Markdown 仍优先；注册表里的整包通过宿主 skill 工具加载。 */
async function memberHostSkillReferences(names, ownedRoots, summaries) {
	const registered = new Set(summaries.map((skill) => skill?.name));
	const references = new Set();
	for (const name of names) {
		if (registered.has(name) && await findSkill(ownedRoots, name) === null) references.add(name);
	}
	return references;
}

/** 新项目用哪个团队：新建时选的优先，其次插件设置 `teamPreset`，最后内置默认团队。 */
function teamPresetFor(config, diag, chosen = '', catalog = talentCatalog(diag)) {
	if (chosen !== '') {
		const entry = listTeams(catalog).find((team) => team.id === chosen);
		if (entry === undefined) fail(ERRORS.INVALID_ARGUMENT, `团队不存在：${chosen}`, { status: 400 });
		if (entry.broken) fail(ERRORS.INVALID_ARGUMENT, `团队「${entry.name}」引用了不存在的人才，先修好再用`, { status: 400 });
	}
	const preset = resolveTeam(catalog, chosen || config?.teamPreset || DEFAULT_TEAM, { diag });
	diag?.append?.({ ev: 'catalog.team', name: preset.id, source: preset.source, dir: preset.dir, members: preset.team.members.length });
	return preset;
}

function projectInput(payload) {
	const name = typeof payload?.name === 'string' ? payload.name.trim() : '';
	const goal = typeof payload?.goal === 'string' ? payload.goal.trim() : '';
	const workspacePath = typeof payload?.workspacePath === 'string' ? payload.workspacePath.trim() : '';
	if (name === '') fail(ERRORS.INVALID_ARGUMENT, 'project name is required', { status: 400 });
	if (workspacePath === '') fail(ERRORS.INVALID_ARGUMENT, '工作目录是必填项：请选择一个已存在的目录', { status: 400 });
	requireWorkspaceDirectory(workspacePath, 400);
	return { name, goal, workspacePath };
}

/**
 * 惰性 shell 服务代理：插件注入时机可能早于 shell 服务就绪，注册与 tick 都
 * 必须在调用时现取，避免「boot 时未就绪 → 整条技能链静默跳过」。
 */
/**
 * 取 DSH 服务：cordis 以属性形式注入（ctx.tools / ctx.shell …），
 * ctx.get(name) 是另一套查询；两者在不同宿主版本上可用性不同，故先属性后 get。
 */
function serviceOf(ctx, name) {
	// cordis Context 是 Proxy：访问未注入的属主会抛错，故必须 try/catch；
	// 属性不可用时回退 ctx.get(name)（可选服务缺失返回 undefined）。
	try {
		const direct = ctx?.[name];
		if (direct !== undefined && direct !== null) return direct;
	} catch { /* not injected: fall back to ctx.get */ }
	return ctx?.get?.(name);
}

function lazyShellService(ctx) {
	const get = () => {
		const service = serviceOf(ctx, 'shell');
		if (service === undefined || service === null) throw new Error('shell service is not available');
		return service;
	};
	return {
		resolve: (spec) => {
			const service = get();
			return typeof service.resolve === 'function' ? service.resolve(spec) : spec;
		},
		execute: async (spec) => {
			const service = get();
			return typeof service.execute === 'function' ? service.execute(spec) : service.run(spec);
		},
	};
}

/** 在线库状态给界面：不暴露本机绝对路径。 */
function publicOfficial(status) {
	return status === null ? null : { version: status.version, syncedAt: status.syncedAt, mirror: status.mirror, files: status.files };
}

function send(res, body, status = 200) {
	if (res.writableEnded) return;
	res.statusCode = status;
	res.setHeader('content-type', 'application/json; charset=utf-8');
	res.setHeader('cache-control', 'no-store');
	res.end(JSON.stringify(body));
}

async function readJson(req, limit = 1_000_000) {
	const tooLarge = () => Object.assign(new Error('body too large'), { code: 'E_INVALID_ARGUMENT', status: 413 });
	if (Number(req.headers?.['content-length']) > limit) throw tooLarge();
	const chunks = [];
	let size = 0;
	for await (const chunk of req) {
		size += chunk.length;
		if (size > limit) throw tooLarge();
		chunks.push(chunk);
	}
	if (chunks.length === 0) return {};
	return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function dshHome() {
	return process.env.DSH_HOME || join(homedir(), '.dsh');
}

function resolvedProfile() {
	return resolveProfile(process.argv, process.env);
}

function profileName() {
	// 桌面启动器不导出 DSH_PROFILE，而是把 profile 目录作为**位置参数**传进来
	// （… <dsh-root> C:\Users\…\.dsh\profiles\desktop …）。解析规则抽到
	// lib/ledger/namespace.js：`--profile x`、`--profile=x`、位置路径与 env 都要认。
	return resolvedProfile().name;
}

/**
 * Open the default Project ledger and seed the Human + Project skeleton once.
 * A torn tail is repaired by the writer; the repair is recorded as a system
 * event so the append-only history explains the gap.
 */
async function boot(diag, config = {}, persistence) {
	const dataDir = join(dshHome(), 'ai-team', profileName());
	// 旧版本把 desktop profile 的数据写进了 `ai-team/default/`（profile 名只认
	// `--profile`，而桌面启动器按位置参数传）。这里做一次性、数据驱动、可回退的
	// 搬迁：只有旧命名空间的数据明显更多时才搬，目标原有内容改名保留、不删除。
	const legacyDir = join(dshHome(), 'ai-team', 'default');
	// 只在**桌面启动器**（profile 以位置参数传入）时搬迁：那个坑正是它造成的。
	// 从 --profile ai-team 起一个 CLI 不该把 GUI 的团队偷走。
	if (dataDir !== legacyDir && ['argv-path', 'profiles-single'].includes(resolvedProfile().source)) {
		migrateLegacyNamespace({ fromDir: legacyDir, toDir: dataDir, diag });
	}
	// 默认工作目录：规则与优先级见 lib/host/default-workspace.js（有独立测试）。
	let defaultWorkspace = resolveDefaultWorkspace({
		configured: typeof config?.defaultWorkspace === 'string' ? config.defaultWorkspace : '',
		cwd: process.cwd(),
		home: homedir(),
		dataDir,
		// 整个 ~/.dsh 都不能当工作目录（桌面启动器的 cwd 就是 profile 目录）。
		// 同时排除**真实** home 下的 `.dsh`：`DSH_HOME` 被改到别处时（测试、隔离实例），
		// dshHome() 不再覆盖桌面 profile 目录，那条路径仍可能被当成建议值。
		excludeRoots: [...new Set([dshHome(), join(homedir(), '.dsh')])],
	});
	// 兜底建议是 `~/works`：它可能还不存在，而 `project.workspace.update` 只接受
	// 已存在的目录。用户确认的就是这个子目录，所以在这里建出来（失败则不提供建议）。
	if (defaultWorkspace !== '' && !existsSync(defaultWorkspace)) {
		try { mkdirSync(defaultWorkspace, { recursive: true }); } catch { defaultWorkspace = ''; }
	}
	const registry = ProjectRegistry.load(dataDir, { defaultWorkspacePath: defaultWorkspace });
	const runtimes = new Map();
	for (const project of registry.list()) {
		const runtime = await ProjectRuntime.open({
			persistence,
			rootDir: dataDir,
			projectId: project.id,
			projectName: project.name,
			projectGoal: project.goal,
			workspacePath: project.workspacePath ?? '',
			diag,
			pmoMaxRounds: config.pmoMaxRounds,
			teamPreset: teamPresetFor(config, diag),
		});
		runtimes.set(project.id, runtime);
	}

	// 索引补同步：账本里已有工作目录、但 registry 还是空的老数据（`project.activate`
	// 会用 registry 的值去开新 runtime）。只补空值，不覆盖已有设置。
	for (const runtime of runtimes.values()) {
		const ledgerPath = runtime.service.state.projects?.[runtime.id]?.workspacePath;
		const indexEntry = registry.list().find((project) => project.id === runtime.id);
		if (typeof ledgerPath !== 'string' || ledgerPath.trim() === '') continue;
		if (indexEntry !== undefined && typeof indexEntry.workspacePath === 'string' && indexEntry.workspacePath.trim() !== '') continue;
		try { registry.setWorkspace(runtime.id, ledgerPath.trim()); } catch { /* best-effort */ }
	}
	const activeProjectId = registry.activeProjectId;
	const runtime = runtimes.get(activeProjectId) ?? runtimes.values().next().value;
	diag?.append({
		ev: 'boot.done',
		dataDir,
		projects: [...runtimes.keys()],
		activeProjectId,
		events: [...runtimes.values()].reduce((sum, item) => sum + item.ledger.headSeq, 0),
	});
	return {
		...runtime,
		runtime,
		runtimes,
		registry,
		activeProjectId,
		ledger: runtime.ledger,
		service: runtime.service,
		dataDir,
		defaultWorkspace,
		sessionIds: [...runtimes.values()]
			.flatMap((entry) => [
				entry.service.state.hostSessionId,
				...Object.values(entry.service.state.members ?? {}).map((member) => member?.sessionId),
			])
			.filter((id) => typeof id === 'string' && id !== ''),
	};
}

export function apply(ctx, config = {}) {
	// Diagnostic log first: every later row (boot, wake, PMO, dispatch) lands
	// here with the configured level ('off'/'errors'/'full', errors shipped).
	// The `??` chain keeps direct apply() calls (tests) on shipped defaults.
	const diag = createDiagLogger({
		dir: config.diagLogDir ?? defaultDiagDir(),
		maxBytes: config.diagLogMaxBytes ?? 1048576,
		level: config.diagLevel ?? 'errors',
	});
	// 库模块（ledger / registry / host-agent / skill-provider / jobs）拿不到 diag，
	// 之前只能 console.warn——线上不可检索。这里把共享失败汇接到真正的 diag。
	const removeDiagSink = installDiagSink((row) => diag.append(row));
	// 启动探针：实机 `NOT_RESUMABLE` 的两种可能都指向「取不到服务」——
	// `agents.resume` 在 `sessionPersistence` 缺失时抛 "cannot resume: session
	// persistence is not configured"，`subagents.coldResume` 在同一个服务缺失时
	// 直接 notFound。这里把缺失的关键服务记成 `.fail`（发布默认级别可见），
	// 不必再靠猜。
	try {
		const required = ['sessions', 'sessionPersistence', 'subagents', 'agents', 'workspaceRegistry'];
		const missing = required.filter((name) => serviceOf(ctx, name) === undefined);
		const present = required.filter((name) => !missing.includes(name));
		diag.append({ ev: 'service.probe', present });
		if (missing.length > 0) diag.append({ ev: 'service.missing.fail', missing });
	} catch (probeError) {
		diag.append({ ev: 'service.probe.fail', message: probeError?.message ?? String(probeError) });
	}
	/**
	 * boot 之后真实读一次已知会话，把 persistence 的原始错误暴露出来。
	 *
	 * 实机 `NOT_RESUMABLE` 排查到最后只剩「persistence 读不出会话」这一种可能：
	 * 会话文件健康（87 事件、descriptor continuable）、目录键与文件名均符合后端规则、
	 * 工作区登记齐全。`persistence.stat` 是 `sessionQuery.observeSession` 的第一道
	 * 真实读取，成功/失败都能定性。
	 */
	const probePersistence = async (sessionIds = []) => {
		const persistence = serviceOf(ctx, 'sessionPersistence');
		if (persistence === undefined || typeof persistence.stat !== 'function') return;
		const probeId = (Array.isArray(sessionIds) ? sessionIds : []).find((id) => typeof id === 'string' && id !== '');
		if (probeId === undefined) return;
		try {
			const snapshot = await persistence.stat(probeId);
			diag.append({
				ev: 'persistence.stat.ok',
				sessionId: probeId,
				revision: snapshot?.revision ?? null,
				headerId: snapshot?.header?.id ?? null,
			});
		} catch (error) {
			diag.append({
				ev: 'persistence.stat.fail',
				sessionId: probeId,
				code: error?.code ?? error?.name ?? null,
				message: error?.message ?? String(error),
			});
		}
	};
	// HTTP 层失败/拒绝的统一落点（route.reject 在 errors 白名单内）。
	const errorResponse = (res, error) => {
		diag.append({
			ev: 'route.reject',
			code: typeof error?.code === 'string' ? error.code : 'INTERNAL',
			message: error?.message ?? String(error ?? 'command failed'),
		});
		const code = typeof error?.code === 'string' ? error.code : 'INTERNAL';
		const status = typeof error?.status === 'number' ? error.status : (code === 'E_STORAGE' ? 503 : 409);
		send(res, { error: { code, message: error?.message ?? 'command failed', details: error?.details ?? null } }, status);
	};
	ctx.effect(() => {
		const webServer = serviceOf(ctx, 'webServer');
		if (webServer === undefined) return () => {};
		// 头像库不随插件打包：先用本机缓存，后台从 npm 取 latest（lib/domain/avatar.js）。
		const avatarLib = startAvatarLib({ dshHome: dshHome(), diag });

		let booted = null;
		let bootError = null;
		let blueprintGuardReady = false;
		// 卸载闸门：teardown 之后仍在飞的异步链（boot 续体、ensureParent、归档修复重试）
		// 不能继续写状态，否则会把句柄塞进已清空的表里、或在清理之后重建定时器。
		let disposed = false;
		const readDeliveryUsage = createDeliveryUsageCache();
		const projectRuntime = (projectId) => booted?.runtimes?.get(projectId) ?? null;
		const runtimeForAgent = (sessionId) => {
			if (sessionId === undefined || sessionId === null) return null;
			for (const runtime of booted?.runtimes?.values() ?? []) {
				const member = Object.values(runtime.service.state.members ?? {})
					.find((entry) => entry.sessionId === sessionId);
				if (member !== undefined) return runtime;
			}
			return null;
		};
		/** 会话属于哪个团队（PMO 宿主会话或成员会话）：停止守卫与推进纪律共用这一份判定。 */
		const teamProjectOf = (sessionId) => {
			if (typeof sessionId !== 'string' || sessionId === '') return null;
			for (const runtime of booted?.runtimes?.values() ?? []) {
				const state = runtime.service.state;
				const inTeam = state.hostSessionId === sessionId
					|| Object.values(state.members ?? {}).some((member) => member?.sessionId === sessionId);
				if (!inTeam) continue;
				const project = state.projects?.[runtime.id];
				return { projectId: runtime.id, projectName: project?.name ?? '', stopped: project?.runState === 'stopped', heapPressure: heap.active, blueprint: Boolean(project?.blueprint) };
			}
			return null;
		};
		const workspaceForProject = async (projectRuntime) => {
			const registry = serviceOf(ctx, 'workspaceRegistry');
			const path = projectRuntime?.service?.state?.projects?.[projectRuntime.id]?.workspacePath;
			if (registry === undefined || typeof path !== 'string' || path === '') return null;
			try {
				const existing = await registry.resolveByPath?.(path);
				if (existing !== undefined && existing !== null) return existing;
				const created = await registry.create?.(path, projectRuntime.service.state.projects[projectRuntime.id]?.name ?? '文渊阁');
				return created ?? null;
			} catch (error) {
				diag.append({ ev: 'workspace.fail', projectId: projectRuntime.id, path, message: error?.message ?? String(error) });
				console.warn('[ai-team] workspace unavailable:', error?.message ?? error);
				return null;
			}
		};
		// 会话标题带项目前缀：多项目同名成员在 DSH 侧栏无法区分（用户实证）。
		const memberSessionTitle = (member, projectName) => `${projectName ? '【' + projectName + '】' : ''}${member?.name ?? 'Agent'}（${member?.role ?? 'Agent'}）`.trim().slice(0, 120);
		const projectNameOf = (projectRuntime) => projectRuntime?.service?.state?.projects?.[projectRuntime?.id]?.name ?? '';
		const pmoSessionTitle = (projectName) => `${projectName ? '【' + projectName + '】' : ''}文渊阁·PMO`.slice(0, 120);
		/** 给一个在线会话改标题（幂等）；不在线时跳过，下次再试。 */
		const titleSession = (sessionId, title, projectId = null) => {
			const sessions = serviceOf(ctx, 'sessions');
			const titleService = serviceOf(ctx, 'sessionTitle');
			const session = sessions?.get?.(sessionId);
			if (session === undefined || session === null || typeof titleService?.rename !== 'function') return;
			try {
				if (typeof titleService.get === 'function' && titleService.get(session)?.title === title) return;
				titleService.rename(session, title);
				diag.append({ ev: 'session.title', sessionId, title, projectId });
			} catch (error) {
				diag.append({ ev: 'session.title.fail', sessionId, message: error?.message ?? String(error) });
				console.warn('[ai-team] session title failed:', error?.message ?? error);
			}
		};
		const titleMemberSession = async (projectRuntime, member) => {
			if (member === undefined) return;
			titleSession(member.sessionId, memberSessionTitle(member, projectNameOf(projectRuntime)), projectRuntime.id);
		};
		// Startup and PMO ticks run outside activation. Don't queue a slot for
		// every historical member just to discover the title is already current.
		const syncLiveMember = async (runtime, member, boot = false) => {
			const session = serviceOf(ctx, 'sessions')?.get?.(member.sessionId);
			if (!session || disposed) return;
			const titles = serviceOf(ctx, 'sessionTitle');
			const persist = boot && member.config?.provider && member.config?.model && !modelSelectionLogged.has(member.sessionId);
			if (!persist) {
				if (typeof titles?.rename !== 'function') return;
				try {
					if (titles.get?.(session)?.title === memberSessionTitle(member, projectNameOf(runtime))) return;
				} catch { /* titleSession handles unavailable titles */ }
			}
			await withMemberStart(memberStarts, 'metadata', async () => {
				const current = runtime.service.state.members?.[member.id];
				if (current?.sessionId !== member.sessionId) return;
				await titleMemberSession(runtime, current);
				if (persist) persistModelSelection(current.sessionId, current.config, current.name);
			});
		};
		const attachMemberWorkspace = async (projectRuntime, sessionId) => {
			if (typeof sessionId !== 'string' || sessionId === '') return;
			// 归档项目（只读视图）的成员不会再干活：给它们 attach 只会每轮 boot 产生
			// 一对注定失败的 `workspace.attach.fail`（会话 cwd 是历史的插件数据目录）。
			// 这类项目交给「更换目录 + 重建会话」处理，不在这里制造噪音。
			const projectState = projectRuntime?.service?.state?.projects?.[projectRuntime?.id ?? ''];
			if (projectState?.status === 'archived') return;
			const workspace = await workspaceForProject(projectRuntime);
			if (workspace === null || workspace === undefined || typeof workspace.attachSession !== 'function') return;
			try {
				await workspace.attachSession(sessionId);
			} catch (error) {
				diag.append({ ev: 'workspace.attach.fail', sessionId, projectId: projectRuntime?.id ?? null, message: error?.message ?? String(error) });
				// cwd 不会随 attach 改变：这类失败只能靠重建会话修复，日志里直接给出动作，
				// 否则用户只看到一行警告，成员仍旧在插件数据目录里干活。
				console.warn('[ai-team] member session workspace attach failed:', error?.message ?? error, '— reseat the member (team member.reseat) to recreate its session in the project workspace');
			}
		};
		// 重建（reseat）替换掉的旧成员会话从工作区摘下。宿主没有删会话的 API，
		// 不摘的话每次重建都在工作区列表里多挂一个永不再用的会话（实机 il2c：
		// 11-12/13 两天 322 次自愈重建 → 323 个死会话挂在 il2c 工作区下）。
		const detachMemberWorkspace = async (projectRuntime, sessionId) => {
			if (typeof sessionId !== 'string' || sessionId === '') return;
			const workspace = await workspaceForProject(projectRuntime);
			if (workspace === null || workspace === undefined || typeof workspace.detachSession !== 'function') return;
			try {
				await workspace.detachSession(sessionId);
				diag.append({ ev: 'workspace.detach', sessionId, projectId: projectRuntime?.id ?? null });
			} catch (error) {
				diag.append({ ev: 'workspace.detach.fail', sessionId, projectId: projectRuntime?.id ?? null, message: error?.message ?? String(error) });
			}
		};
		// A restored member session has no live AgentOptions; without a recorded
		// model/selection event its prompt renders with an unresolvable {{model}}.
		const modelSelectionLogged = new Map();
		const persistModelSelection = (sessionId, selection, label) => {
			if (typeof sessionId !== 'string' || sessionId === '') return;
			if (typeof selection?.provider !== 'string' || selection.provider === ''
				|| typeof selection?.model !== 'string' || selection.model === '') return;
			// 推理等级也要记：只写 provider/model 会让下一轮回到模型默认档（实机：
			// 创建时 max，追加这条事件后第二次请求变成 high）。
			const effort = typeof selection.reasoningEffort === 'string' && selection.reasoningEffort !== ''
				? selection.reasoningEffort
				: null;
			const route = `${selection.provider}/${selection.model}` + (effort === null ? '' : `#${effort}`);
			if (modelSelectionLogged.get(sessionId) === route) return;
			try {
				const session = serviceOf(ctx, 'sessions')?.get?.(sessionId);
				if (session === undefined || session === null || typeof session.append !== 'function') return;
				session.append('model/selection', {
					provider: selection.provider,
					model: selection.model,
					...(effort === null ? {} : { reasoningEffort: effort }),
				});
				modelSelectionLogged.set(sessionId, route);
				diag.append({ ev: 'model.selection', sessionId, route, label: label ?? null });
			} catch (error) {
				diag.append({ ev: 'model.selection.fail', sessionId, label: label ?? null, message: error?.message ?? String(error) });
				console.warn('[ai-team] model selection persist failed:', label ?? sessionId, error?.message ?? error);
			}
		};
		const access = validatePermissionProfile({
			permissionPresets: serviceOf(ctx, 'permissionPresets'),
			sandboxPolicy: serviceOf(ctx, 'sandboxPolicy'),
		});
		const sessionReader = createSessionReader({
			diag,
			sessions: () => serviceOf(ctx, 'sessions'),
			persistence: () => serviceOf(ctx, 'sessionPersistence'),
			isMember: id => teamProjectOf(id) !== null,
		});
		const ready = access.ok
			? Promise.resolve().then(() => boot(diag, config, () => sessionReader))
				.then(async (value) => {
					// 卸载先于 boot 落定：teardown 当时看不到 booted，账本没人关；同进程下一次
					// 组合会读到 pid=本进程的锁而永久 E_LOCKED。这里补关，且不再接线。
					if (disposed) {
						await Promise.allSettled([...value.runtimes.values()].map((runtime) => runtime.close()));
						diag.append({ ev: 'boot.after-dispose', projects: value.runtimes.size });
						return null;
					}
					booted = value;
					for (const runtime of booted.runtimes.values()) runtime.service.inTurn = id => turnsInFlight.has(id);
					// 决定性探针：真实读一次已知会话。冷恢复失败的两种表现
					// （`agents.resume` 报 persistence 未配置、`coldResume` 报 notFound）
					// 都会在这里露出原始错误码——不再靠日志里那句
					// 「subagent X is unavailable」猜。
					await probePersistence(value.sessionIds);
					// 探针期间被卸载：teardown 已按 booted 关了账本，后面的对账/唤醒/巡检不得再跑。
					if (disposed) return null;
					for (const runtime of value.runtimes.values()) reconcileRoutes(runtime);
					for (const runtime of value.runtimes.values()) {
						for (const member of Object.values(runtime.service.state.members ?? {})) {
							if (member.kind === 'agent' && typeof member.sessionId === 'string') {
								await attachMemberWorkspace(runtime, member.sessionId);
								await syncLiveMember(runtime, member, true);
							}
						}
						// Attach the broadcast/wake hook before the first tick: events
						// produced by the tick must reach SSE clients immediately.
						attachRuntime(runtime);
						tickBackgroundWork(runtime);
						if (!pmoBusy.has(runtime.id)) {
							pmoBusy.add(runtime.id);
							void pmoTick(runtime).catch((error) => {
								diag.append({ ev: 'pmo.tick.fail', projectId: runtime.id, message: error?.message ?? String(error) });
								console.warn('[ai-team] PMO tick failed:', error?.message ?? error);
							}).finally(() => pmoBusy.delete(runtime.id));
						}
					}
					// 归档修复不能等 tick：workspaceRegistry 要等 sessionPersistence 与
					// 历史 bootstrap 完成才 active，boot 时通常还取不到。这里先试一次，
					// 再用一个短重试窗口（2s × 30）兜住就绪时间，不必等 60s 的 tick。
					void (async () => {
						for (let attempt = 0; attempt < 30; attempt += 1) {
							if (disposed) return;
							await repairArchivedHosts();
							if (hostRepaired || disposed) return;
							await new Promise((resolve) => { const timer = setTimeout(resolve, 2000); timer.unref?.(); });
						}
					})();
					if (disposed) return;
					if (pmoTimer === null) {
						pmoTimer = setInterval(() => {
							for (const runtime of booted?.runtimes?.values() ?? []) {
								tickBackgroundWork(runtime);
								if (pmoBusy.has(runtime.id)) {
									diag.append({ ev: 'pmo.tick.skip', projectId: runtime.id, reason: 'in-flight' });
									continue;
								}
								pmoBusy.add(runtime.id);
								void pmoTick(runtime).catch((error) => {
									diag.append({ ev: 'pmo.tick.fail', projectId: runtime.id, message: error?.message ?? String(error) });
									console.warn('[ai-team] PMO tick failed:', error?.message ?? error);
								}).finally(() => pmoBusy.delete(runtime.id));
							}
						}, 60_000);
						pmoTimer.unref?.();
					}
					return value;
				})
				.catch((error) => {
					bootError = error;
					diag.append({ ev: 'boot.fail', message: error?.message ?? String(error) });
					console.error('[ai-team] ledger boot failed:', error?.message ?? error);
					return null;
				})
			: Promise.resolve(null);
		if (!access.ok) {
			bootError = Object.assign(new Error(access.reason), { code: access.code, status: 503 });
			diag.append({ ev: 'boot.refused', code: access.code, reason: access.reason });
			console.error('[ai-team] refused to start:', access.code, access.reason);
		}

		const sseClients = new Set();
		const memberStarts = createMemberStartQueue({ clients: sseClients, log: row => diag.append(row), onChange: markConcurrency });
		const treeCapacity = observeTreeCapacity({ diag, maxConcurrentAgents: config.maxConcurrentAgents, onSettled: resampleCapacity });
		const startSkillChild = spec => withMemberStart(memberStarts, 'skill', () =>
			treeCapacity.guard(serviceOf(ctx, 'subagents')).startActivation(activationSpec(spec)));
		const activations = new Map();
		const closingSessions = new Map();
		const canUseSession = (runtime, parent, member) => {
			const current = runtime.service.state.members?.[member.id];
			return !disposed && hosts.get(runtime.id) === parent && !closingSessions.has(member.sessionId) &&
				current?.status !== 'retired' && current?.sessionId === member.sessionId;
		};
		// Bound normal provider backoff by the member's per-step budget.
		// Only legacy calls without a provider policy
		// may use the member's immediate same-route retries. A fallback
		// patch rewrites the persisted config, which a live step cannot pick up —
		// so the turn ends there and the next wake runs on the new route. Rate
		// limits end the turn too: no backoff clock means an immediate retry just
		// burns the budget against a throttled route.
		const requestAttempts = new Map();
		const offRequestError = typeof ctx.on === 'function'
			? ctx.on('agent/request-error', async (payload, next) => {
				if (booted === null) return next();
				const failureRuntime = runtimeForAgent(payload?.agent?.id);
				const member = failureRuntime === null ? undefined : Object.values(failureRuntime.service.state.members ?? {})
					.find((candidate) => candidate.sessionId === payload?.agent?.id);
				if (member === undefined || failureRuntime === null) return next();
				const failure = classifyLlmFailure(payload.failure);
				const managed = payload.retryPolicy != null;
				const stepKey = Number.isInteger(payload.turn) && Number.isInteger(payload.step)
					? payload.turn + '/' + payload.step : undefined;
				const attempt = nextRequestAttempt(requestAttempts, member.sessionId, Date.now(), undefined, stepKey);
				if (managed) {
					// Never extend a shorter provider budget. Keep explicit "always" and
					// the host's own backoff. Only persist terminal failures.
					if (payload.retryPolicy.mode === 'normal' && failure.retryable && attempt >= memberAttemptLimit(member.config)) {
						diag.append({ev:'member.retry.limit',memberId:member.id,code:failure.code,attempt,step:payload.step});
					} else {
						const action = await next();
						if (action != null || payload.signal?.aborted) return action;
					}
				}
				const finish = () => managed ? undefined : next();
				try {
					await failureRuntime.service.recordMemberFailure(member.id, {
						...failure,
						provider: payload.provider ?? null,
						model: member.config?.model ?? null,
					}, failureRuntime.id);
				} catch (error) {
					// diag 是唯一持久化通道：只打 console 等于线上不可诊断。
					diag.append({ ev: 'member.failure.record.fail', memberId: member.id, message: error?.message ?? String(error) });
					console.warn('[ai-team] member failure record failed:', member.id, error?.message ?? error);
					return finish();
				}
				// 不可重试 ≠ 不可恢复：model_unavailable / context_overflow 声明的是
				// fallback（换路），此前一律 next() 让它们的 fallback 永远不可达。
				const fallbackCapable = failure.action === 'fallback' || failure.action === 'compact_or_fallback';
				if (!failure.retryable && !fallbackCapable) return finish();
				// Provider retries all used the original route, not the fallback list.
				const decision = retryDecision(failure, member.config ?? {}, managed ? 1 : attempt);
				if (decision.action === 'fallback' && decision.patch !== undefined) {
					try {
						await failureRuntime.service.applySystemFallback(member.id, decision.patch, 'llm-fallback', failureRuntime.id);
					} catch (error) {
						diag.append({ ev: 'member.fallback.fail', memberId: member.id, message: error?.message ?? String(error) });
						console.warn('[ai-team] member fallback failed:', member.id, error?.message ?? error);
					}
				}
				if (decision.action !== 'retry' || managed || payload.signal?.aborted) return finish();
				return { kind: 'retry' };
			}, { prepend:true })
			: () => {};
		// 诊断：记录成员 agent 可见的工具名与 preset。规范签名（cordis_inspect_query
		// Event/agent/created 实测）：单参 payload = { agent, source, signal }，
		// 不是 (scopeCarrier, agent)。此前按双参取会把 payload 当 agent，agentId 恒 null。
		const offAgentCreated = typeof ctx.on === 'function'
			? ctx.on('agent/created', (payload) => {
				try {
					const agent = payload?.agent;
					const agentId = agent?.id ?? null;
					if (agentId === null) return;
					const runtime = runtimeForAgent(agentId);
					if (runtime === null) return; // 只关注成员会话
					const presets = serviceOf(ctx, 'agentPresets');
					const tools = agent?.ctx?.tools ?? presets?.serviceFor?.(agent, 'tools');
					const names = (tools?.definitions?.() ?? []).map((definition) => definition.name);
					let preset = null;
					try { preset = presets?.composedPreset?.(agent.ctx) ?? null; } catch { /* preset is optional */ }
					diag.append({
						ev: 'agent.created.probe',
						agentId,
						preset,
						toolCount: names.length,
						hasTeam: names.includes('team'),
						names: names.slice(0, 40),
					});
				} catch (error) {
					diag.append({ ev: 'agent.created.probe.fail', error: error?.message ?? String(error) });
				}
			})
			: () => {};
		// 正在跑回合的会话（宿主 turn/start → turn/end）。账本没有「回合结束」事件，
		// 成员投影一旦 session-bound 就永远是 running；补派若拿它判忙，就永远不派（#18：
		// il2c 2997 次唤醒里 pmo_dispatch 为 0）。进程内状态，重启即清空——重启时本就没有回合在跑。
		const turnsInFlight = new Map();
		const heap = watchHeap({ diag, onChange(active) {
			if (active) {
				suggestForSession.clearCache();
				for (const timer of intentTimers.values()) clearTimeout(timer);
				intentTimers.clear();
			} else {
				for (const id of intentListeners.keys()) notifyComposer(id, null);
			}
			for (const runtime of booted?.runtimes.values() ?? []) {
				syncDispatch(runtime);
				if (sseClients.size) broadcast(undefined, runtime);
			}
		} });
		const prompts = createPromptSettings({
			file: join(dshHome(),'ai-team',profileName(),'prompts.json'), predictionPrompt: config.predictionPrompt, diag,
		});
		const modelUsage = createModelUsage({
			directory: join(dshHome(), 'ai-team', profileName()), log: row => diag.append(row),
		});
		const automaticAdvice = config.suggestionMode === 'auto';
		const adviceModel = scope => modelUsage.meter(serviceOf(ctx, 'llm'), scope);
		const suggestForSession = createSessionSuggester({
			localOnly: !automaticAdvice,
			environment: id => sessionEnvironment(name => serviceOf(ctx, name), id, row => diag.append(row)),
			advicePrompt:prompts.values.advice,
			prediction:config.predictionMode==='off'?null:{
				model:config.predictionModel?.trim(),effort:config.predictionEffort==='auto'?undefined:config.predictionEffort,
				prompt:prompts.values.prediction,liveRate:config.predictionLiveRate,catchUpRate:config.predictionCatchUpRate,
				minConfidence:config.predictionMinConfidence,
			},
			cacheDir:join(dshHome(),'ai-team',profileName(),'cache','session-intent-v1'),
			persistence:()=>sessionReader,llm:(sessionId,trigger)=>adviceModel({source:trigger,sessionId}),
			defaultModel:()=>serviceOf(ctx,'agentDefaultModel')?.currentSelection?.(),
			getSignal:()=>heap.signal,log:row=>diag.append(row),
		});
		const predicted = new WeakMap();
		// Only the visible composer knows whether the user is editing a draft.
		// Flush and notify here. Its GET is the sole trigger for inference.
		const intentTimers=new Map();
		const intentListeners=new Map();
		function notifyComposer(id, seq) {
			for (const res of intentListeners.get(id) ?? []) {
				if (!res.destroyed && !res.writableEnded) res.write('data: '+JSON.stringify(seq)+'\n\n');
			}
		}
		function onIntentEvent(session,event){
			if(!session?.id || heap.signal.aborted)return;
			const human=event.type==='user/message' && event.data?.source?.kind==='user';
			if(!human && event.type!=='goal/change' && event.type!=='turn/end' && !capabilityEvent(event) && !isPublicSessionReport(event))return;
			clearTimeout(intentTimers.get(session.id));
			const timer=setTimeout(async()=>{
				intentTimers.delete(session.id);
				// 没有输入框订阅的会话不做预测。再次打开时由客户端主动取最新一段。
				if (!intentListeners.has(session.id)) {
					diag.append({ ev: 'next.refresh.background.skip', sessionId: session.id });
					return;
				}
				try{
					await serviceOf(ctx,'sessions')?.flush?.(session);
				}catch{ /* A closed writer can already have committed the turn. */ }
				if(heap.signal.aborted)return;
				notifyComposer(session.id, event.seq??null);
			},250);
			intentTimers.set(session.id,timer);
		}
		async function suggestAfterTurn(runtime, member) {
			if (heap.signal.aborted || !automaticAdvice) return;
			if (![...sseClients].some(client => client.projectId === runtime.id && !client.res.destroyed && !client.res.writableEnded)) {
				diag.append({ev:'next.board.background.skip',projectId:runtime.id});
				return;
			}
			const state = runtime.service.state;
			const anchor = predictionAnchor(state);
			if (!anchor || anchor.authorId !== member.id || predicted.get(runtime) === anchor.id) return;
			const llm = adviceModel({ source: 'board', projectId: runtime.id, sessionId: member.sessionId });
			const selection = member.config?.provider && member.config?.model ? member.config : serviceOf(ctx, 'agentDefaultModel')?.currentSelection?.();
			if (!llm?.stream || !selection?.provider || !selection.model) return;
			predicted.set(runtime, anchor.id);
			const signal = AbortSignal.any([heap.signal, AbortSignal.timeout(30000)]);
			const revisions = Object.fromEntries((anchor.taskIds ?? []).map(id => [id, state.tasks[id]?.revision]));
			const ruleKeys = [];
			const text = await predictInput({runtime, anchor, llm, selection:{provider:selection.provider, model:selection.model}, signal, ruleKeys});
			if (signal.aborted || predictionAnchor(runtime.service.state)?.id !== anchor.id) return;
			if (!text) {
				diag.append({ev:'next.input.silent', projectId:runtime.id, seq:anchor.seq});
				return;
			}
			runtime.service.nextInput = {id:anchor.id, text, revisions, ruleKeys};
			diag.append({ev:'next.input.ready', projectId:runtime.id, seq:anchor.seq});
			broadcast(undefined, runtime);
		}
		// 团队推进纪律：系统提示词段 + 回合收尾时纠偏「把行动挂在钟点上」（il2c：「今夜 03:17 自然相裁决点」）。
		const progress = createProgressTracker(diag);
		let teamDiscipline = { observe: () => {}, exempt: () => {}, isOneShot: () => false, dispose: () => {} };
		try {
			teamDiscipline = registerTeamDiscipline({
				systemPrompt: serviceOf(ctx, 'systemPrompt'),
				on: typeof ctx.on === 'function' ? (name, listener) => ctx.on(name, listener) : undefined,
				teamProjectOf,
				reviewCorrection:(id,turn)=>progress.reviewCorrection(id,turn,deliveryScope(id,true)),
				promptFor({projectId},agent,label) {
					const state = projectRuntime(projectId).service.state;
					if (state.hostSessionId === agent.id) return teamDisciplineText(prompts.values,'lead');
					const members = Object.values(state.members).filter(m => m.kind === 'agent');
					let member = members.find(m => m.sessionId === agent.id);
					if (!member && label && agent.session?.header?.parentSession === state.hostSessionId) {
						const matches = members.filter(m => m.name === label && m.status !== 'retired');
						if (matches.length === 1) member = matches[0];
					}
					const ownerId = state.projects[projectId]?.ownerMemberId;
					return teamDisciplineText(prompts.values, member && skillKindForMember(member,{ownerId}));
				},
				// 受限宿主（boot.refused：无会话/子代理服务、非 full-access）本就不跑团队，
				// 缺 systemPrompt 段是同一原因的派生，不再各记一行 .fail（il2c 11-16：42 次）。
				diag: access.ok ? diag : undefined,
				newId: randomUUID,
			});
		} catch (error) {
			diag.append({ ev: 'team.discipline.fail', message: error?.message ?? String(error) });
		}
		// 宿主会话的模型不自己跑：Human 与成员发进来的话转进文渊阁主对话，成员收工汇报原文
		// 不经模型直接呈现（il2c 11-17：它被通知叫醒后成了第二个 PMO；11-19：只剩一排「已完成，用时1秒」）。
		const hostSessionGate = registerHostSessionGate({
			on: typeof ctx.on === 'function' ? (name, listener) => ctx.on(name, listener) : undefined,
			isHostSession: (sessionId) => {
				for (const runtime of booted?.runtimes?.values() ?? []) {
					if (runtime.service.state.hostSessionId === sessionId) return { projectId: runtime.id };
				}
				return null;
			},
			forwardHuman: (projectId, body, attachments = []) => {
				const runtime = projectRuntime(projectId);
				if (runtime === null) return Promise.reject(new Error(`no Project runtime ${projectId}`));
				const refs = normalizeAttachments(attachments);
				return runtime.service.dispatch({ type: 'stream.post', payload: { body, ...(refs.length > 0 ? { attachments: refs } : {}) }, actor: { kind: 'human', memberId: HUMAN_ID }, projectId });
			},
			forwardMember: (projectId, senderSessionId, body) => {
				const runtime = projectRuntime(projectId);
				const member = Object.values(runtime?.service.state.members ?? {}).find((entry) => entry?.sessionId === senderSessionId);
				if (runtime === null || member === undefined) return Promise.reject(new Error(`no member for session ${senderSessionId}`));
				return runtime.service.dispatch({ type: 'stream.post', payload: { body }, actor: { kind: 'agent', memberId: member.id }, projectId });
			},
			// 收工汇报的抬头：成员名 + 头像（自己设过的 > 来源人才的 > 默认，与界面同一张脸）。
			memberOf: async (projectId, senderSessionId) => {
				const member = Object.values(projectRuntime(projectId)?.service.state.members ?? {}).find((entry) => entry?.sessionId === senderSessionId);
				if (member === undefined) return null;
				const talent = typeof member.talent === 'string' ? talentCatalog(diag).talents.get(member.talent) : undefined;
				let avatarUrl = null;
				try {
					// 库是懒同步的（界面取头像才查）；这里同样先等一次在途同步，取不到就只出名字。
					await avatarLib.ready(5000);
					avatarUrl = avatarFile(dshHome(), member.name, member.avatar ?? talent?.avatar ?? null);
				} catch (error) {
					diag.append({ ev: 'host.report.avatar.fail', message: error?.message ?? String(error) });
				}
				return { name: member.name, avatarUrl };
			},
			diag,
		});
		const offMemberDispose = typeof ctx.on === 'function' && ctx.on('session/disposed', async session => {
			if (disposed || heap.active || !session?.id || !(session.header?.origin === 'subagent' || teamProjectOf(session.id))) return;
			try { await suggestForSession.rememberMember(session); }
			catch (error) { diag.append({ ev:'next.window.fail', sessionId:session.id, error:error.message }); }
		});
		const offReviewRequest = ctx.on?.('agent/request', async (payload,next) => {
			const config=await next();
			const id=payload?.agent?.id;
			if (!id) return config;
			try { return progress.reviewRequest(payload,config,deliveryScope(id)); }
			catch (error) { diag.append({ev:'delivery.review.limit.fail',message:error.message}); return config; }
		});
		const deferredSkills = createSkillDisclosure(diag);
		const deliveryTools = createDeliveryToolScope(diag);
		const offDeliveryAgent = ctx.on?.('agent/disposed', ({agent})=>deliveryTools.forget(agent.id));
		const offProgress = ctx.on?.('agent/pre-step', async ({agent,turn,step}, next) => {
			const decision = await next();
			if (decision?.kind !== 'enter' || step < 2 || !Array.isArray(decision.messages)) return decision;
			const text = await progress.nextHint(agent?.id, turn);
			if (!text) return decision;
			return {...decision,messages:[...decision.messages,{
				id:randomUUID(),role:'user',source:{kind:'ai-team'},content:[{type:'text',text:'[插件运行反馈] '+text}],
			}]};
		});
		function deliveryScope(id, stopping=false) {
			const runtime = runtimeForAgent(id);
			if (!runtime) return;
			const {state, delivery} = runtime.service;
			const memberId = Object.values(state.members).find(m=>m.sessionId===id)?.id;
			if (!memberId) return;
			const active = Object.values(state.tasks).filter(task=>task.codeDelivery && !task.tombstone &&
				(((task.status==='in_progress' || (stopping && task.status==='pending')) && task.assigneeId===memberId) ||
				(task.status==='pending_acceptance' && pairedReviewer(state,task)?.id===memberId)));
			const task = active.length===1 ? active[0] : active.find(t=>t.id===turnsInFlight.get(id));
			if (task) return {task,memberId,book:delivery,root:state.projects[runtime.id]?.workspacePath,
				...(stopping?{state}:{})};
		}
		const offSessionEvent = typeof ctx.on === 'function'
			? ctx.on('session/event', async (session, event) => {
				if(event)onIntentEvent(session,event);
				deferredSkills.observe(session,event);
				try {
					// A new child can enter step 1 before member/session-bound.
					// Wait for that batch to finish before narrowing its next step.
					if (event?.type==='step/end' && event.data?.step===1) {
						const scope=deliveryScope(session.id,true);
						if (scope) deliveryTools.begin(serviceOf(ctx,'agents')?.get?.(session.id),scope.state,scope.task,scope.memberId);
					} else deliveryTools.observe(session?.id,event);
				} catch (error) { diag.append({ev:'tools.scope.delivery.fail',sessionId:session.id,message:error.message}); }
				try {
					if (event && ['turn/start','turn/end','user/message','assistant/message','tool/call','tool/result','job/settled'].includes(event.type)) {
						progress.observe(session?.id,event,event.type.startsWith('tool/') ? deliveryScope(session?.id) : undefined);
					}
				} catch(error) { diag.append({ev:'delivery.observe.fail',message:error.message}); }
				try { teamDiscipline.observe(session, event); } catch { /* 观察失败不影响事件流 */ }
				try { deferredWakes.observe(session, event); } catch { /* 观察失败不影响事件流 */ }
				if (typeof session?.id === 'string') {
					if (event?.type === 'assistant/message' || event?.type === 'turn/end') requestAttempts.delete(session.id);
					if (event?.type === 'turn/start') turnsInFlight.set(session.id, null);
					else if (event?.type === 'turn/end') turnsInFlight.delete(session.id);
					else if (event?.type === 'tool/call' && turnsInFlight.has(session.id)) {
						const args = teamCallArguments(event);
						if (typeof args?.taskId === 'string') turnsInFlight.set(session.id, args.taskId);
					}
				}
				// 成员输出探针：直接观察成员回合产出了什么（判定「成员是否真的在
				// 工作 / 是否调用工具」的唯一插件侧可见通道）。
				try {
					if (booted !== null && event?.type === 'assistant/message' && runtimeForAgent(session?.id) !== null) {
						const content = event?.data?.message?.content ?? [];
						const text = (Array.isArray(content) ? content : [])
							.map((block) => (typeof block === 'string' ? block : block?.text ?? ``))
							.filter(Boolean)
							.join('\n');
						diag.append({
							ev: 'member.output.probe',
							sessionId: session?.id ?? null,
							chars: text.length,
							preview: text.slice(0, 240),
						});
					}
				} catch (probeError) {
					diag.append({ ev: 'member.output.probe.fail', error: probeError?.message ?? String(probeError) });
				}
				if (booted === null || event?.type !== 'turn/end') return;
				const eventRuntime = runtimeForAgent(session?.id);
				const member = eventRuntime === null ? undefined : Object.values(eventRuntime.service.state.members ?? {})
					.find((candidate) => candidate.sessionId === session?.id);
				if (member === undefined || eventRuntime === null) return;
				queueReviews(eventRuntime);
				if (event.data?.reason?.kind === 'completed') void suggestAfterTurn(eventRuntime, member)
					.catch(error => diag.append({ev:'next.input.fail', projectId:eventRuntime.id, error:String(error?.message ?? error)}));
				// The child Agent owns a persisted session, but its live events are
				// buffered by the JSONL writer until a session/flush checkpoint. Flush
				// every member turn boundary so restart/memory can replay the history.
				const sessions = serviceOf(ctx, 'sessions');
				try {
					await sessions?.flush?.(session);
				} catch (error) {
					const message = error?.message ?? String(error);
					// 回合结束时句柄可能已经关闭（turn/end 之后会话被回收）：这不是缺陷，
					// 记成 `.fail` 会让发布默认的 errors 级别日志看起来一直在出错。
					if (/closed handle/i.test(message)) {
						diag.append({ ev: 'session.flush.skipped', sessionId: session?.id ?? null, message });
					} else {
						diag.append({ ev: 'session.flush.fail', sessionId: session?.id ?? null, message });
						console.warn('[ai-team] member session flush failed:', message);
					}
				}
				// 直接答复可以没有团队账本事件。落盘后通知本项目刷新。
				notifyMemberHistory(eventRuntime.id, member.id);
				// 回合结局必须全部可见：`blocked` 表示回合在发出模型请求前就被拒绝
				// （典型原因：会话或血缘祖先被归档），`error` 表示模型/工具链失败。
				// 旧实现只认 completed，这两种结局被静默丢弃，恢复链路永不触发。
				const endKind = event?.data?.reason?.kind ?? 'unknown';
				if (endKind !== 'completed') {
					diag.append({
						ev: 'member.turn.blocked',
						memberId: member.id,
						sessionId: session?.id ?? null,
						kind: endKind,
						reason: event?.data?.reason?.error?.message ?? null,
					});
					// blocked 最常见的原因是归档 gate：立刻复核一次血缘归档状态。
					if (endKind === 'blocked') void repairArchivedHosts();
					// 工具参数在传输中截断（MALFORMED_RESPONSE）：那次调用没有执行，成员
					// 停在半路。重发一次通常就好，交给带预算的续跑（见 retryMalformedTurn）。
					if (endKind === 'error' && isMalformedTurnError(event?.data?.reason)) {
						void retryMalformedTurn(eventRuntime, member);
					}
					return;
				}
				if (member.lastFailure === undefined || member.lastFailure === null) return;
				try {
					await eventRuntime.service.recordMemberRecovery(member.id, member.attempts ?? 0, member.config ?? null, eventRuntime.id);
					broadcast(undefined, eventRuntime);
				} catch (error) {
					diag.append({ ev: 'member.recovery.fail', memberId: member.id, message: error?.message ?? String(error) });
					console.warn('[ai-team] member recovery record failed:', member.id, error?.message ?? error);
				}
			})
			: () => {};
		let llmFaultMode = null;
		const offLlmFault = process.env.DSH_AI_TEAM_TEST === '1'
			? installFaultAdapter(serviceOf(ctx, 'llm'), () => llmFaultMode)
			: () => {};
		// 每个项目一个 PMO 会话（核心模型）：projectId → 已就绪的 host / 进行中的创建。
		const hosts = new Map();
		const hostPromises = new Map();
		const needsRouteRepair = new Set();
		const paused = runtime => heap.active || runtime.service.state.projects?.[runtime.id]?.runState === 'stopped';
		// 同一批成员释放、验收、增员事件合并检查。真正分配仍在项目写锁内复核。
		const reviewChecks = new WeakSet();
		function queueReviews(runtime) {
			if (disposed || paused(runtime) || reviewChecks.has(runtime)) return;
			const state = runtime.service.state;
			if (!Object.values(state.tasks ?? {}).some(task => !task.tombstone && !task.irreversible && task.status === 'pending_acceptance' &&
				Object.hasOwn(task, 'reviewTargetId') && !pairedReviewer(state, task))) return;
			reviewChecks.add(runtime);
			queueMicrotask(() => {
				reviewChecks.delete(runtime);
				if (disposed || paused(runtime)) return;
				void runtime.service.assignPendingReviews(runtime.id).catch(error =>
					diag.append({ev:'review.assign.fail', projectId:runtime.id, message:error.message}));
			});
		}
		function requireRunning(runtime, human = false) {
			if (heap.active || (!human && paused(runtime))) throw Object.assign(new Error('项目已暂停自动派发'), { code: 'E_PROJECT_PAUSED' });
		}
		// 路由过期对账：账本重新折叠时，凡是「上次失败的路由 ≠ 当前配置」的成员
		// 都会带上 routeStale（老数据无需迁移脚本），但那条标记只有**新配置事件**
		// 才会触发唤醒计划，失败成员又被排除在自动唤醒之外。所以 boot 后补一次
		// 强制重建，让升级本身就把卡住的成员救回来。
		function reconcileRoutes(runtime) {
			if (paused(runtime)) { needsRouteRepair.add(runtime.id); return; }
			needsRouteRepair.delete(runtime.id);
			for (const member of Object.values(runtime.service.state.members ?? {})) {
				if (member.kind !== 'agent') continue;
				// 两种「该重建」：路由过期（配置换了 provider/model），或上次失败是运行时/提供方
				// 不可用（rc.2 没有 list() 时激活全挂在 E_RUNTIME_UNAVAILABLE，成员进了 failed，
				// 而 waker 不再唤醒 failed —— 不在这里救就永远醒不过来）。
				const runtimeUnavailable = isRuntimeUnavailableFailure(member);
				if (member.routeStale !== true && runtimeUnavailable !== true) continue;
				if (member.status === 'retired') continue;
				// 只改过模型、还没开过会话的空闲成员没有旧路由要修复。首条消息自己激活，
				// 避免重启时抢先发出一条与用户无关的重建指令。已有失败的成员照常恢复。
				if (!member.sessionId && member.status === 'idle' && !member.lastFailure) continue;
				// 一个成员一个会话：只有「路由过期」（Human 换了 provider/model，会话的路由在
				// 创建时钉死）才新建会话。运行时不可用恢复后，已有会话原样复用——重新绑定同一
				// 会话把成员拉回 running，之后照常经 subagents.sendMessage 投递（冷恢复归宿主）；
				// 还没有会话的才首次创建。
				const reuse = member.routeStale !== true && typeof member.sessionId === 'string' && member.sessionId !== '';
				if (reuse) {
					void runtime.service.bindMemberSession(
						{ actor: { kind: 'human', memberId: HUMAN_ID }, projectId: runtime.id },
						{ memberId: member.id, sessionId: member.sessionId },
					).then(() => {
						diag.append({ ev: 'member.session.reused', projectId: runtime.id, memberId: member.id, sessionId: member.sessionId });
					}).catch((error) => {
						diag.append({ ev: 'member.route-reconcile.fail', projectId: runtime.id, memberId: member.id, message: error?.message ?? String(error) });
					});
					continue;
				}
				const activationKey = `${runtime.id}:${member.id}`;
				if (activationTasks.has(activationKey)) continue;
				const activation = activateMember({
					payload: {
						memberId: member.id,
						...(member.routeStale === true ? { force: true } : {}),
						prompt: runtimeUnavailable && member.routeStale !== true
							? '运行时已恢复（此前因 subagent provider 不可用而中断）。先读 tasks 与 thread 的当前状态，继续未完成的工作，不要重复已完成的事。'
							: '模型/提供方已切换，会话按新路由重建。先读 tasks 与 thread 的当前状态，继续未完成的工作，不要重复已完成的事。',
					},
				}, runtime, requireRunning);
				activationTasks.set(activationKey, activation);
				void activation.then((result) => {
					if (result?.error?.code === 'E_PROJECT_PAUSED') { needsRouteRepair.add(runtime.id); return; }
					diag.append({
						ev: result?.error === undefined ? 'member.route-reconciled' : 'member.route-reconcile.fail',
						projectId: runtime.id,
						memberId: member.id,
						sessionId: result?.member?.sessionId ?? null,
						error: result?.error ?? null,
					});
				}).catch((error) => {
					diag.append({ ev: 'member.route-reconcile.fail', projectId: runtime.id, memberId: member.id, message: error?.message ?? String(error) });
				}).finally(() => activationTasks.delete(activationKey));
			}
		}
		const wakeKeys = new Map();
		const directRow = (runtime, plan) => memberMessages(runtime.ledger.events, plan.memberId)
			.findLast(row => row.event.seq === plan.directSeq && row.event.projectId === runtime.id);
		// 首次激活直接使用最新配置。已有会话的模型不可原地替换，排队中的消息也不能跟随换绑。
		const directSessionChanged = (row, member) => !row || (member.sessionId && member.routeStale)
			|| (row.binding && row.binding !== member.sessionId);
		// DSH 接收消息和账本写入是两个边界。回执落盘失败时只补回执，不能再发一次。
		async function recordDirect(runtime, plan, error) {
			plan.directReceipt ??= { ok: false, error, sessionId: directRow(runtime, plan)?.binding ?? null };
			const receipt = { ...plan.directReceipt, directSeq: plan.directSeq, planKey: plan.key, reason: plan.reason };
			try {
				await runtime.service.recordWake(plan.memberId, receipt, runtime.id);
			} catch (failure) {
				diag.append({ ev:'wake.receipt.fail', projectId:runtime.id, memberId:plan.memberId, message:failure.message });
				deferredWakes.defer({ kind:'inbox', projectId:runtime.id, memberId:plan.memberId, plan, retry:true });
				return false;
			}
			wakeKeys.delete(plan.key);
			if (receipt.ok) deferredWakes.delivered(runtime.id, plan.memberId, receipt);
			diag.append({ ev:receipt.ok ? 'wake.delivered' : 'wake.fail', projectId:runtime.id, memberId:plan.memberId, ...receipt });
			return 'discard';
		}
		// 宿主暂时投不进的唤醒（热重载后旧树未散 / 超过并发上限排队）：等时机到了再投（lib/runtime/deferred-wakes.js）。
		// 停止自动派发时只允许用户显式发起的成员对话通过。
		const deferredWakes = createDeferredWakes({
			diag,
			onChange: markConcurrency,
			onCapacityDelivered: resampleCapacity,
			isCurrent: (projectId, plan) => {
				const runtime = projectRuntime(projectId);
				return !!runtime && canDeliverWake(runtime.service.state, plan);
			},
			redeliver: async ({ projectId, plan, kind }) => {
				if (disposed) return;
				const runtime = projectRuntime(projectId);
				if (runtime === null) return;
				const project = runtime.service.state.projects?.[projectId];
				if (plan.directSeq) {
					const row = directRow(runtime, plan);
					if (!row || row.receipt) return 'discard';
					if (plan.directReceipt) return recordDirect(runtime, plan);
					if (!project || project.status === 'archived' || (project.blueprint && !blueprintGuardReady) ||
						!canDeliverWake(runtime.service.state, plan)) return recordDirect(runtime, plan, 'E_MEMBER_UNAVAILABLE');
					const member = runtime.service.state.members[plan.memberId];
					if (directSessionChanged(row, member)) return recordDirect(runtime, plan, 'E_SESSION_CHANGED');
				}
				if (!project || project.status === 'archived' || (project.blueprint && !blueprintGuardReady)) return 'discard';
				if (heap.active || (!plan.directSeq && paused(runtime))) return false;
				if (!canDeliverWake(runtime.service.state, plan)) {
					if (plan.streamSeq) await runtime.service.recordWake(plan.memberId, {
						ok: false, reason: plan.reason, streamSeq: plan.streamSeq, error: 'E_LEAD_UNAVAILABLE',
					}, projectId);
					return 'discard';
				}
				if (plan.reason.startsWith('pmo_') && project.pmoAuto === false) return 'discard';
				const outcome = await deliverWakePlans(runtime, [plan], { retry: true, capacityRetry: kind === 'capacity', human: !!plan.directSeq });
				return outcome === false ? false : 'discard';
			},
		});
		// Recheck the current limit at release time. After a reduction several
		// children can finish before the first slot is actually free.
		function resampleCapacity(root, confirmedEnd = false) {
			if (disposed || !deferredWakes.hasCapacityWaiter(root)) return;
			const { remainingSlots } = treeCapacity.read(root, serviceOf(ctx, 'subagents'));
			if (remainingSlots === null && confirmedEnd) deferredWakes.capacityReleased(root);
			else deferredWakes.fillAvailable(root, remainingSlots);
		}
		function observeChild(info, ended) {
			if (disposed || !info?.parentSessionId) return;
			try {
				const parent = serviceOf(ctx, 'agents')?.get?.(info.parentSessionId);
				if (!parent) return;
				const subagents = serviceOf(ctx, 'subagents');
				const root = subagents?.rootOf?.(parent) ?? parent;
				if (ended) {
					treeCapacity.ended(root, info);
					resampleCapacity(root, true);
				} else treeCapacity.started(root, info);
				for (const [id, host] of hosts) if (host.agent === root) markConcurrency(id);
			} catch (error) {
				diag.append({ ev: 'wake.capacity.observe.fail', message: error?.message ?? String(error) });
			}
		}
		const offSubagentStart = ctx.on?.('subagent/start', info => observeChild(info, false));
		const offSubagentEnd = typeof ctx.on === 'function' ? ctx.on('subagent/end', info => observeChild(info, true)) : undefined;
		function refreshConcurrency() {
			if (disposed) return;
			for (const host of hosts.values()) resampleCapacity(host.agent);
			for (const client of sseClients) markConcurrency(client.projectId);
		}
		const offConcurrency = ctx.on?.('loader/volatile-update', refreshConcurrency);
		// Loader events are scoped to the changed plugin. Host limit edits
		// arrive separately through the public settings document event.
		const offHostLimit = ctx.on?.('settings/document-updated', ns => {
			if (ns === 'subagent') refreshConcurrency();
		});
			// provider 探测状态去重：能力缺失/确认无 provider 只各记一次，避免每轮刷日志。
			let lastProviderState = '';
		// PMO tick 是 fire-and-forget：慢 tick（模型/IO）会被下一分钟的定时器再入，
		// 造成 autoAnswerDecisions/reconcileJobs 并发执行同一条账本。按 Project 去重。
		const backgroundBusy = new Map();
		function tickBackgroundWork(runtime, resumed = false) {
			if (heap.active) return;
			const { state } = runtime.service;
			if (disposed || (!state.timers && !state.outbox && !Object.keys(state.pendingDecisionReplies ?? {}).length)) return;
			if (state.projects?.[runtime.id]?.blueprint && !blueprintGuardReady) return;
			if (backgroundBusy.has(runtime.id)) {
				// An interrupted sweep may already have seen the project stopped.
				if (resumed) backgroundBusy.set(runtime.id, true);
				return;
			}
			backgroundBusy.set(runtime.id, false);
			void collectDueWork(runtime.service, runtime.id).then((plans) => {
				for (const plan of plans) deferredWakes.defer({ kind: 'inbox', projectId: runtime.id, memberId: plan.memberId, plan });
			}).catch(error => {
				diag.append({ ev: 'background.tick.fail', projectId: runtime.id, message: error.message });
			}).finally(() => {
				const sweepAfterResume = backgroundBusy.get(runtime.id);
				backgroundBusy.delete(runtime.id);
				if (sweepAfterResume) tickBackgroundWork(runtime);
			});
		}
		const pmoBusy = new Set();
		// 同一项目目录的 reconcile 互斥：PMO tick 与 skillopt_jobs 工具会同时收割同一批
		// job，两边都在「读 job 状态 → 写回」，并发时后到的一次判断会覆盖前一次的结果。
		const reconcileBusy = new Set();
		const reconcileWithLock = async (projectDir, options) => {
			const key = typeof projectDir === 'string' ? projectDir : '';
			if (key !== '' && reconcileBusy.has(key)) return false;
			if (key !== '') reconcileBusy.add(key);
			try {
				await reconcileJobs(options);
				return true;
			} finally {
				if (key !== '') reconcileBusy.delete(key);
			}
		};
		const activationTasks = new Map();
		const pmoLastKick = new Map();
		const pmoQuiet = new Set();
		const pmoLastStall = new Map();
		const pmoLastHeartbeat = new Map();
		const pmoLastDispatch = new Map();
		// 空闲必派的节流状态（按项目）：上次叫的时间、局面签名、同一局面重复次数（planIdleStaffing）。
		const pmoLastStaffing = new Map();
		const pmoStaffingReviewWindows = new Map();
		// DSH 的 ActivationPool 按根 Agent 分配，已观察的上限随当前项目树而变。
		const pmoLastEscalate = new Map();
		const pmoLastReview = new Map();
		let pmoTimer = null;
		// 项目工作目录（显式，无兜底）：null 表示尚未设置。历史版本在此处用
		// runtime.dir（账本目录）兜底，曾把成员会话 cwd 钉进插件数据目录。
		// 技能里的 {{GOAL}}：项目目标来自账本 projects[id].goal；没填就明说，不要让成员
		// 对着一行空白猜（这也是 {{GOAL}} 之前"原样出现"的替代品）。
		// cwd → 项目：技能 provider 的 get() 只拿得到 cwd，用它反查所属项目，
		// 才能把 `{{GOAL}}` 渲染成那个项目的目标。
		const projectForCwd = (cwd) => {
			const projects = [];
			for (const runtime of booted?.runtimes?.values() ?? []) {
				const project = runtime?.service?.state?.projects?.[runtime.id];
				if (project !== undefined) projects.push(project);
			}
			return pickProjectForCwd(projects, cwd);
		};
		const goalForProject = (projectRuntime) => {
			const goal = projectRuntime?.service?.state?.projects?.[projectRuntime?.id]?.goal;
			const text = typeof goal === 'string' ? goal.trim() : '';
			return text === '' ? '（本项目尚未填写目标：请先在项目简报里补充）' : text;
		};
		const projectWorkspace = (projectRuntime, member) => member?.workspace
			|| projectRuntime?.service?.state?.projects?.[projectRuntime.id]?.workspacePath
			|| null;
		// 工具参数截断的续跑预算：与「会话重建」分开计数——重建会丢上下文，
		// 续跑只是重发一条消息，成本低但也不能无限。
		const malformedRetries = createActivationBudget({ limit: 3, windowMs: 10 * 60 * 1000 });
		const retryMalformedTurn = async (projectRuntime, member) => {
			try {
				const project = projectRuntime?.service?.state?.projects?.[projectRuntime.id];
				if (heap.active || project?.runState === 'stopped') return;
				const budget = malformedRetries.take(member.id);
				if (budget.allowed !== true) {
					diag.append({
						ev: 'member.malformed.retry.suppressed.fail',
						projectId: projectRuntime?.id ?? null,
						memberId: member.id,
						count: budget.count,
						limit: budget.limit,
						windowMs: budget.windowMs,
					});
					return;
				}
				const cwd = projectWorkspace(projectRuntime, member);
				if (typeof cwd !== 'string' || cwd === '') return;
				const parentInfo = await ensureParent(projectRuntime);
				if (parentInfo?.agent === undefined) return;
				const subagents = serviceOf(ctx, 'subagents');
				const sessionRuntime = new MemberRuntime({
					memberStarts,
					subagents: treeCapacity.guard(subagents),
					sessions: serviceOf(ctx, 'sessions'),
					permissionPresets: serviceOf(ctx, 'permissionPresets'),
					sandboxPolicy: serviceOf(ctx, 'sandboxPolicy'),
					agents: serviceOf(ctx, 'agents'),
					parent: parentInfo.agent,
					provider: resolveSubagentProviderName(subagents, config?.subagentProviderName),
					preset: 'standard',
					cwd,
				});
				const delivered = await sessionRuntime.wake(member, {
					queueMember: { projectId: projectRuntime.id, memberId: member.id },
					beforeDelivery: () => requireRunning(projectRuntime),
					stillNeeded: () => canUseSession(projectRuntime, parentInfo, member),
					prompt: [
						'上一轮你发起的工具调用在传输中被截断（Unexpected end of JSON input），那次调用没有执行。',
						'请重新发起同一次调用：参数写成一行紧凑 JSON，不要在参数里展开大段文本；',
						'需要写长内容时改用更短的措辞，或先落盘再引用路径。',
					].join(''),
				});
				if (delivered.skipped) return;
				diag.append({
					ev: 'member.malformed.retry',
					projectId: projectRuntime?.id ?? null,
					memberId: member.id,
					attempt: budget.count,
					messageId: delivered?.messageId ?? null,
				});
			} catch (error) {
				if (error?.code === 'E_PROJECT_PAUSED') return;
				diag.append({
					ev: 'member.malformed.retry.fail',
					projectId: projectRuntime?.id ?? null,
					memberId: member?.id ?? null,
					message: error?.message ?? String(error),
				});
			}
		};
		const wakeFromResult = async (projectRuntime, result, actor = {}) => {
			if (projectRuntime === null || projectRuntime === undefined) return;
			// P6 停止门（事件 hook 侧）：stopped 项目停止**自动派发**；Human
			// 主动触发的唤醒（如私信 member.message）仍放行——停止的是机器
			// 驱动，不断 Human 通道。
			const gateProject = projectRuntime.service.state.projects?.[projectRuntime.id];
			if (gateProject?.blueprint && (!blueprintGuardReady || gateProject.status === 'archived')) return;
			const whilePaused = paused(projectRuntime);
			const human = (result?.event?.actor?.kind ?? actor.kind) === 'human'
				&& ['member/message', 'stream/posted'].includes(result?.event?.type);
			if (gateProject?.runState === 'stopped' && (result?.event?.type === 'team/startup' || result?.event?.type?.startsWith('pmo/'))) return;
			const reflect = config.afterDeliveryReflection;
			const plans = planWakes(projectRuntime.service.state, result, actor, {
				projectId: projectRuntime.id, reflect: reflect === 'on' ? true : reflect === 'off' ? false : undefined,
			});
			if (human && result.event.type === 'stream/posted' && !plans.some(plan => plan.reason === 'human_message')) {
				await projectRuntime.service.recordWake(gateProject?.ownerMemberId ?? null, {
					ok: false, reason: 'human_message', streamSeq: result.event.seq, error: 'E_LEAD_UNAVAILABLE',
				}, projectRuntime.id);
			}
			if (plans.length === 0) return;
			// Window eviction: a key older than this horizon can no longer dedupe
			// a relevant event, so drop it instead of growing the Map forever.
			// 只淘汰**本项目**的键：`head` 是当前项目的账本水位，拿它去比较别的项目的
			// seq，会把水位较低的项目里刚产生的键全部删掉（那些键还没发挥去重作用）。
			const head = projectRuntime?.ledger?.head?.seq ?? 0;
			const projectSuffix = `:${projectRuntime.id}`;
			for (const [key, seq] of wakeKeys) {
				if (!key.endsWith(projectSuffix)) continue;
				if (Number.isSafeInteger(seq) && head - seq > 500) wakeKeys.delete(key);
			}
			const immediate = [];
			for (const plan of plans) {
				if (plan.reason==='wave_done' && !automaticAdvice && !whilePaused && !heap.active) {
					try {
						if (await projectRuntime.service.reportDelivery(projectRuntime.id,plan.taskId,result.event.payload.revision)) continue;
					} catch (error) {
						diag.append({ev:'delivery.report.fail',taskId:plan.taskId,message:error.message});
					}
				}
				if (isTaskNotice(plan)) {
					const state = projectRuntime.service.state;
					const sessionId = state.members[plan.memberId]?.sessionId;
					const task = state.tasks[plan.taskId];
					plan.notice = {
						at: Date.now(), inTurn: turnsInFlight.has(sessionId), lastTaskId: turnsInFlight.get(sessionId) ?? null,
						assignedTaskId: memberHasInProgress(state.tasks, plan.memberId)?.id ?? null,
						dependenciesDone: task ? dependenciesDone(task, state.tasks) : null,
						unblockedBy: plan.reason === 'pmo_dispatch' ? result?.event?.payload?.completedId ?? null : null,
					};
				}
				const queueMessage = isMessageWake(plan) && (plan.directSeq || !whilePaused || !gateProject?.workspacePath);
				if (heap.active || (whilePaused && !human) || queueMessage) {
					if (whilePaused && plan.taskId) plan.queueByTask = true;
					if (!wakeKeys.has(plan.key)) deferredWakes.defer({ kind: 'inbox', projectId: projectRuntime.id, memberId: plan.memberId, plan });
				} else immediate.push(plan);
			}
			if (immediate.length) await deliverWakePlans(projectRuntime, immediate, { seq: result?.event?.seq ?? head, human });
		};
		/**
		 * 投递一批唤醒计划（事件规划与「旧树未散」补投共用这一份实现）。
		 * @param {{ seq?: number|null, retry?: boolean, capacityRetry?: boolean, human?: boolean }} options human：Human 主动发出的消息
		 */
		const deliverWakePlans = async (projectRuntime, plans, { seq = null, retry = false, capacityRetry = false, human = false } = {}) => {
			const readyPlans = plans.filter((plan) => canDeliverWake(projectRuntime.service.state, plan));
			if (readyPlans.length === 0) return;
			const subagents = serviceOf(ctx, 'subagents');
			const sessions = serviceOf(ctx, 'sessions');
			const permissionPresets = serviceOf(ctx, 'permissionPresets');
			const sandboxPolicy = serviceOf(ctx, 'sandboxPolicy');
			if (subagents === undefined || sessions === undefined || permissionPresets === undefined || sandboxPolicy === undefined) return false;
			const providers = probeProviderRegistration(subagents);
			if (blocksActivation(providers)) {
				if (lastProviderState !== 'empty') {
					lastProviderState = 'empty';
					diag.append({ ev: 'wake.no-provider', projectId: projectRuntime.id });
				}
				return false;
			}
			if (providers === 'unknown' && lastProviderState !== 'unknown') {
				// 宿主（rc.2+）没有 list() 自省：能力缺失 ≠ 没有 provider，放行并留一条痕。
				lastProviderState = 'unknown';
				diag.append({ ev: 'subagents.introspect-missing' });
			}
			const parentInfo = await ensureParent(projectRuntime);
			// A live member already carries the activation context (identity,
			// personality, skills). A wake is only the Task delta; re-sending the
			// whole activation prompt caused the duplicated blocks users saw.
			const wakePrompt = async (plan, member, options = {}) => {
				const state = projectRuntime.service.state;
				// 原生 user 回合只提交用户原文。额外身份与回复引导仅用于首次激活和旧版 relay。
				if (plan.directSeq) return options.userMessage?.payload.body ?? describeWake(plan, state, options);
				const owner = state.members[state.projects[projectRuntime.id]?.ownerMemberId];
				const route = owner?.config?.provider && owner.config.model ? owner.config : serviceOf(ctx, 'agentDefaultModel')?.currentSelection?.();
				const suggestion = automaticAdvice ? await pmoNextStep({
					runtime: projectRuntime, plan, llm: adviceModel({ source: 'pmo', projectId: projectRuntime.id, taskId: plan.taskId }),
					pmoPrompt: prompts.values.lead, advicePrompt: prompts.values.advice,
					selection: route && { provider: route.provider, model: route.model },
					signal: heap.signal, log: row => diag.append(row),
				}) : null;
				const task = state.tasks[plan.taskId];
				if (task?.goalPath && ['task_assigned','pmo_dispatch'].includes(plan.reason)) {
					plan.pmoAdvice = suggestion && { ...suggestion, revision: task.revision, basedOn: state.lastSeq };
				}
				return describeWake({ ...plan, projectId: projectRuntime.id }, projectRuntime.service.state, { ...options, suggestion });
			};
			// #65：Human 消息里的图片/文件随唤醒一起交给成员会话（文字块 + 附件块）。
			const wakeContent = async (plan, member, options = {}) => messageContent(await wakePrompt(plan, member, options), plan.attachments);
			const capacity=treeCapacity.read(parentInfo.agent,subagents).capacity ?? HOST_SUBAGENT_LIMIT;
			if(readyPlans.length>1)diag.append({ev:'wake.batch',projectId:projectRuntime.id,plans:readyPlans.length,
				members:new Set(readyPlans.map(plan=>plan.memberId)).size,capacity});
			return deliverByMember(readyPlans,capacity,async (plan, inOrder)=>{
				if (heap.active || (!human && paused(projectRuntime))) {
					if (retry) return false;
					deferredWakes.defer({ kind: 'inbox', projectId: projectRuntime.id, memberId: plan.memberId, plan: { ...plan, queueByTask: true } });
					return;
				}
				if (wakeKeys.has(plan.key)) return;
				if (!canDeliverWake(projectRuntime.service.state, plan)) {
					if (plan.directSeq) return recordDirect(projectRuntime, plan, 'E_MEMBER_UNAVAILABLE');
					return;
				}
				let member = projectRuntime.service.state.members?.[plan.memberId];
				if (member === undefined) return;
				const beforeDelivery = () => {
					requireRunning(projectRuntime, human);
					// 发消息给仍在执行的成员不消耗新名额。空闲成员需要新名额，
					// 后到的复验不能抢走刚释放给队首的名额。
					const root = parentInfo.agent;
					if (!member.routeStale && (treeCapacity.active(root, member.sessionId) || turnsInFlight.has(member.sessionId))) return;
					const { remainingSlots } = treeCapacity.read(root, subagents);
					if (!capacityRetry && remainingSlots > 0) deferredWakes.fillAvailable(root, remainingSlots);
					if (!capacityRetry && deferredWakes.hasCapacityWaiter(root, remainingSlots)) {
						throw Object.assign(new Error('当前可用名额已预留给队首成员。'), { code: 'ACTIVATION_LIMIT_REACHED' });
					}
					if (remainingSlots === 0) {
						throw Object.assign(new Error('项目并发已满，等待下一位成员结束。'), { code: 'ACTIVATION_LIMIT_REACHED' });
					}
				};
				// 无工作目录的项目不 wake（与 activate 的 fail-closed 同一不变量）：
				// 冷恢复/直连唤醒都会在会话原 cwd 里干活，不该落到插件数据目录。
				// 必须在占用去重键**之前**判定：这些键多数不带时间桶，跳过时若已占用，
				// 同一事件（startup/thread/reflection）之后再也不会被重新规划。
				const projectWorkspacePath = projectWorkspace(projectRuntime, member);
				if (projectWorkspacePath === null || projectWorkspacePath.trim?.() === '') {
					diag?.append({ ev: 'wake.skip', projectId: projectRuntime.id, memberId: plan.memberId, reason: 'E_WORKSPACE_REQUIRED' });
					if (plan.directSeq) return recordDirect(projectRuntime, plan, 'E_WORKSPACE_REQUIRED');
					return;
				}
				// Reserve before the async delivery: the HTTP result and the ledger
				// event both schedule the same plan, and only one may deliver it.
				wakeKeys.set(plan.key, seq ?? projectRuntime?.ledger?.head?.seq ?? 0);
				const cwd = projectWorkspacePath;
				try {
					// Idle default members have no Agent session yet. A wake must
					// activate them first; otherwise the first Human message is
					// silently dropped in a fresh Project.
					let messageId = null;
					// 路由过期（成员 provider/model 改过）：已存活会话的 provider 是创建时
					// 固定的，直接唤醒只会继续用旧路由——实机表现就是「模型换成 Qwen，
					// provider 还是 deepseek-official，一直报缺 DEEPSEEK_API_KEY」。
					// 重建一次会话，让新配置真正生效；上下文由 wakePrompt 带上。
					const routeStale = !!member.sessionId && member.routeStale === true;
					if (routeStale) {
						diag?.append({ ev: 'wake.route-stale', projectId: projectRuntime.id, memberId: plan.memberId, reason: plan.reason });
					}
					if (plan.directSeq && directSessionChanged(directRow(projectRuntime, plan), member)) {
						return recordDirect(projectRuntime, plan, 'E_SESSION_CHANGED');
					}
					let sendToSession = true;
					if (member.sessionId === undefined || member.sessionId === null || routeStale) {
						const activationKey = `${projectRuntime.id}:${member.id}`;
						let activation = activationTasks.get(activationKey);
						if (activation === undefined) {
							sendToSession = false; // This activation already carries this plan's content.
							// 占位必须在**同步**段完成：此前 `prompt: await wakePrompt(...)` 写在
							// 调用里，await 先让出执行权、单飞表还没登记，并发的两个计划会各自
							// 启动一次激活（两个子会话）。
							activation = (async () => activateMember({
								payload: {
									memberId: member.id,
									...(routeStale ? { force: true } : {}),
									prompt: await wakePrompt(plan, member, { includeThread: true, activation: true }),
									...(Array.isArray(plan.attachments) ? { attachments: plan.attachments } : {}),
								},
							}, projectRuntime, beforeDelivery, inOrder, plan.taskId,
								() => canDeliverWake(projectRuntime.service.state, plan)))();
							activationTasks.set(activationKey, activation);
							activation.finally(() => activationTasks.delete(activationKey)).catch(() => {});
						}
						const activated = await activation;
						if (activated.skipped) {
							wakeKeys.delete(plan.key);
							if (sendToSession && canDeliverWake(projectRuntime.service.state, plan)) {
								// 同一位成员的首个任务已失效，等待它的有效消息需要接手激活。
								deferredWakes.defer({ kind:'inbox', projectId:projectRuntime.id, memberId:member.id, plan, retry });
							} else if (plan.directSeq) return recordDirect(projectRuntime, plan, 'E_MEMBER_UNAVAILABLE');
							return;
						}
						if (activated.error !== undefined) {
							throw Object.assign(new Error(activated.error.message), { code: activated.error.code });
						}
						messageId = activated.messageId ?? null;
						if (plan.directSeq && !sendToSession) plan.directReceipt = { ok:true, messageId, sessionId:activated.sessionId };
						member = projectRuntime.service.state.members?.[member.id] ?? member;
					}
					if (sendToSession) {
						const stillNeeded = () => {
							const state = projectRuntime.service.state;
							return canUseSession(projectRuntime, parentInfo, member) && canDeliverWake(state, plan)
								&& (!plan.directSeq || (validMemberSession(state, member) && directRow(projectRuntime, plan)?.binding === member.sessionId &&
									state.projects[projectRuntime.id]?.status !== 'archived' && !state.members[member.id]?.routeStale));
						};
						// 共用验收人可能在本次协同激活或冷恢复排队期间已验完其它卡。
						if (!stillNeeded()) {
							if (plan.directSeq) return recordDirect(projectRuntime, plan, 'E_SESSION_CHANGED');
							wakeKeys.delete(plan.key);
							return;
						}
						let userMessage;
						if (plan.directSeq && typeof subagents.prompt === 'function') {
							// prompt 是面向用户的独立回合。只有确认子会话属于当前项目才可直投。
							const header = sessions.get?.(member.sessionId)?.header ?? (await sessionReader.stat(member.sessionId))?.header;
							if (!matchesMemberHeader(header, member.sessionId, parentInfo.agent.id)) return recordDirect(projectRuntime, plan, 'E_SESSION_CHANGED');
							userMessage = directRow(projectRuntime, plan).event;
						}
						const runtime = new MemberRuntime({
							memberStarts,
							subagents: treeCapacity.guard(subagents, parentInfo.agent), sessions, permissionPresets, sandboxPolicy,
							agents: serviceOf(ctx, 'agents'),
							parent: parentInfo.agent,
							provider: resolveSubagentProviderName(serviceOf(ctx, 'subagents'), config?.subagentProviderName),
							preset: 'standard',
							cwd,
						});
						const delivered = await runtime.wake(member, {
							beforeDelivery, stillNeeded, inOrder, requestId:userMessage?.correlationId,
							onAccepted: plan.directSeq ? id => { plan.directReceipt = { ok:true, messageId:id, sessionId:member.sessionId }; } : undefined,
							queueMember: { projectId: projectRuntime.id, memberId: member.id, taskId: plan.taskId },
							afterDelivery: async () => {
								await titleMemberSession(projectRuntime, member);
								persistModelSelection(member.sessionId, member.config, member.name);
							},
							// 冷路径（会话不在线）才附 Thread 尾巴：成员靠它续跑，不必从零回忆；
							// 热路径上下文已在会话里，附上去只是白烧 token。
							prompt: await wakeContent(plan, member, { includeThread: sessions?.get?.(member.sessionId) === undefined, userMessage }),
						});
						if (delivered.skipped) {
							if (plan.directSeq) return recordDirect(projectRuntime, plan, 'E_SESSION_CHANGED');
							wakeKeys.delete(plan.key);
							return;
						}
						messageId = delivered.messageId ?? null;
					}
					if (plan.directSeq) return recordDirect(projectRuntime, plan);
					try {
						await projectRuntime.service.recordWake(plan.memberId, {
							ok: true, planKey: plan.key, taskId: plan.taskId, reason: plan.reason, streamSeq: plan.streamSeq, nudgeRevision: plan.nudgeRevision, messageId,
							...(plan.pmoAdvice ? { pmoAdvice: plan.pmoAdvice } : {}),
							...(plan.notice ? { notice: { ...plan.notice, sessionId: member.sessionId ?? null } } : {}),
							...(plan.decisionId ? { decisionId: plan.decisionId } : {}),
						}, projectRuntime.id);
					} catch (error) {
						if (!retry) throw error;
						wakeKeys.delete(plan.key);
						diag.append({ ev: 'wake.receipt.fail', projectId: projectRuntime.id, memberId: plan.memberId, message: error.message });
						return false;
					}
					if (plan.reason === 'scheduled_followup' || plan.reason === 'decision_answer') wakeKeys.delete(plan.key); // The ledger receipt now guards against replay.
					deferredWakes.delivered(projectRuntime.id, plan.memberId, { planKey: plan.key, taskId: plan.taskId, queueByTask: plan.queueByTask, sessionId: member.sessionId ?? null, reason: plan.reason, messageId });
					diag.append({
						ev: 'wake.delivered',
						projectId: projectRuntime.id,
						memberId: plan.memberId,
						taskId: plan.taskId ?? null,
						reason: plan.reason,
						activated: member.sessionId === undefined || messageId === null ? 'activation' : 'wake',
						messageId,
					});
				} catch (error) {
					wakeKeys.delete(plan.key);
					if (plan.directReceipt) return recordDirect(projectRuntime, plan);
					if (error?.code === 'E_PROJECT_PAUSED') {
						if (retry) return false;
						deferredWakes.defer({ kind: 'inbox', projectId: projectRuntime.id, memberId: plan.memberId, plan: { ...plan, queueByTask: true } });
						return;
					}
					// 宿主暂时投不进，不是会话坏了：暂存，时机到了再投，不记失败。
					// - 热重载后「旧树未散」：成员重载前开的回合仍挂在旧插件实例的宿主 Agent 下（il2c 11-19 04:47）。
					// - 超过宿主并发上限（默认 8）：宿主不排队直接拒绝，团队多出来的人由插件排队。
					const deferMember = projectRuntime.service.state.members?.[plan.memberId];
					const deferKind = deferredWakeKind(error);
					treeCapacity.record(parentInfo.agent, error);
					if (deferKind !== null && (deferKind !== 'stale-tree' || typeof deferMember?.sessionId === 'string')
						&& deferredWakes.defer({ kind: deferKind, sessionId: deferMember?.sessionId ?? null, root: parentInfo.agent, projectId: projectRuntime.id, memberId: plan.memberId, plan, retry })) {
						// A child may have ended while the host was returning its refusal.
						// Check once after enqueueing so that release cannot be missed.
						if (deferKind === 'capacity' && !retry) {
							deferredWakes.fillAvailable(parentInfo.agent, treeCapacity.read(parentInfo.agent, subagents).remainingSlots);
						}
						return;
					}
					const causeChain = describeCauseChain(error);
					// 实机根因：成员会话的**写句柄没有释放**——`sessions.get()` 已取不到它，
					// 但 persistence 仍判定它「already owned by an active write handle」，
					// 于是冷恢复必然失败。这是 Harness 侧的句柄泄漏，插件只能重建。
					// 归类成单独事件：不再让这类必然失败每天刷上百条 `wake.fail`，
					// 但仍在 `full` 级别可见，且重建路径不变。
					diag.append({
						ev: classifyWakeFailure(causeChain),
						projectId: projectRuntime.id,
						memberId: plan.memberId,
						taskId: plan.taskId ?? null,
						reason: plan.reason,
						code: error?.code ?? null,
						message: error?.message ?? String(error),
						// 外层错误只写「subagent X is unavailable」，真实原因在 cause 里
						// （persistence 读不出会话 / descriptor 不可续 / 血缘校验失败）。
						// 不把它带出来，每次只能看到同一句无从下手的提示。
						cause: causeChain,
					});
					console.warn('[ai-team] wake failed:', plan.memberId, error?.code ?? error?.message ?? error);
					// 会话续接失败：不自动新建子智能体（见下方 legacySession 分支），只把成员
					// 记为 failed 并交给 Human；会话被占用（write handle busy）是瞬时状态，
					// 不算失败，下一次唤醒照常投递到同一会话。
					// 注意：member 是 try 块内变量，catch 里必须从 state 取成员。
					const targetMember = projectRuntime.service.state.members?.[plan.memberId];
					const failureText = `${error?.code ?? ''} ${error?.message ?? String(error)}`;
					// 探针（.fail 后缀以便 errors 级可见）：自愈为什么没触发。
					diag.append({
						ev: 'wake.catch.probe.fail',
						memberId: plan.memberId,
						reason: plan.reason,
						hasTarget: targetMember !== undefined && targetMember !== null,
						sessionIdType: typeof targetMember?.sessionId,
						failureText: failureText.slice(0, 160),
					});
					// 只按结构化错误码判定：对整段 message 做宽词匹配会把「sessions
					// service is unavailable」「task not found」这类瞬时/无关错误也算命中，
					// 进而 force reseat 丢掉成员会话上下文。
					const failureCode = String(error?.code ?? '').toUpperCase();
					const deadSessionPool = failureCode === 'E_SESSION_MISSING'
						|| failureCode === 'NOT_RESUMABLE'
						|| failureCode === 'ENOTFOUND';
					const legacySession = deadSessionPool
						&& classifyWakeFailure(causeChain) !== 'wake.session-busy'
						&& typeof targetMember?.sessionId === 'string' && targetMember.sessionId !== '';
					diag.append({
						ev: 'wake.catch.probe.fail',
						stage: 'decision',
						memberId: plan.memberId,
						legacySession,
						hasActivateMember: typeof activateMember === 'function',
					});
					if (legacySession) {
						// 一个成员一个会话（官方契约：可续接子智能体只在首次 startActivation 创建，
						// 之后一律 subagents.sendMessage，离线由宿主冷恢复）。原会话续接不上时插件
						// **不新建**子智能体：成员记为 failed（waker 不再唤醒它），给 Human 一条决策项，
						// 由 Human 手动重建（member.reseat）或排查宿主。实机教训：自愈重建在 il2c 两天
						// 建了 322 个子智能体（issue #1 也是这条路径）。
						diag.append({
							ev: 'member.session.unresumable.fail',
							projectId: projectRuntime.id,
							memberId: plan.memberId,
							sessionId: targetMember.sessionId,
							reason: plan.reason,
							failureCode,
						});
						try {
							await projectRuntime.service.recordMemberFailure(plan.memberId, {
								category: 'session',
								code: failureCode,
								taskId: plan.taskId ?? null,
								message: `会话 ${targetMember.sessionId} 无法续接（${failureCode}）。插件不会自动新建子智能体；请手动重建该成员或排查宿主。`,
							}, projectRuntime.id);
						} catch { /* ledger may be closed */ }
					}
					if (plan.directSeq) return recordDirect(projectRuntime, plan, error?.code ?? 'E_DELIVERY_FAILED');
					try {
						await projectRuntime.service.recordWake(plan.memberId, {
							ok: false, taskId: plan.taskId, reason: plan.reason, streamSeq: plan.streamSeq, error: error?.code ?? error?.message ?? String(error),
						}, projectRuntime.id);
					} catch { /* ledger may be closed */ }
				}
			});
		};
		// 夜间 SkillOpt 环（handoff 后端）停在「有待回答的调用」时，由评审官身份的一次性
		// 子代理逐题作答并重跑计划任务（lib/skillopt/handoff-answerer.js）。与 job 收割
		// 一样不受 pmoAuto/停止门约束：夜间环是 Human 排的，与 PMO 派发无关。
		// 不 await：重跑引擎可能耗时，不能拖住 tick；同一工作区同时只推进一步。
		const handoffBusy = new Set();
		// 作答子代理的最终文本按 childId 收在内存里：activation.result 是评审子代理实测可用的
		// 取数路径；已结束的子代理在 agents/sessions 里查不到，observeChild 会一直报 running
		// （il2c 实机：16:39:59 回合已结束，15 分钟仍判在跑）。插件重启后内存丢失，按 TTL 重问。
		const handoffAnswers = new Map();
		const answerHandoff = (projectRuntime) => {
			const workspace = String(projectRuntime?.service?.state?.projects?.[projectRuntime.id]?.workspacePath ?? '').trim();
			if (workspace === '' || handoffBusy.has(workspace) || !existsSync(join(workspace, HANDOFF_DIR, 'pending.json'))) return;
			handoffBusy.add(workspace);
			stepHandoff({
				workspace,
				deps: {
					now: () => Date.now(),
					diag: (row) => diag.append(row),
					startChild: async (label, request) => {
						const parentInfo = await ensureParent(projectRuntime);
						// 作答在工作区之外的空目录里进行：项目 AGENTS.md / 仓库不进作答上下文，
						// 工具调用另由 registerOneShotToolGuard 一律拒绝。
						const answerCwd = join(tmpdir(), 'dsh-ai-team-skillopt-answer');
						mkdirSync(answerCwd, { recursive: true });
						const activation = await startSkillChild({
							provider: resolveSubagentProviderName(serviceOf(ctx, 'subagents'), config?.subagentProviderName),
							label,
							request: { cwd: answerCwd, prompt: [{ type: 'text', text: request.prompt }], parent: parentInfo?.agent },
							delivery: 'caller',
							signal: new AbortController().signal,
						});
						const childId = activation.childId;
						teamDiscipline.exempt(childId);
						awaitActivationText(activation, { timeoutMs: 14 * 60 * 1000 })
							.catch(() => '')
							.then(async (text) => {
								handoffAnswers.set(childId, typeof text === 'string' ? text : '');
								try { await activation?.dispose?.(); } catch { /* already gone */ }
							});
						return { childId, outputStart: activation.outputStart ?? null };
					},
					observe: (childId) => {
						if (!handoffAnswers.has(childId)) return { status: 'running', events: [] };
						const text = handoffAnswers.get(childId);
						handoffAnswers.delete(childId);
						return { status: 'idle', events: [], text };
					},
					rerun: (runScript) => new Promise((resolve) => {
						execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', runScript], { windowsHide: true, timeout: 30 * 60 * 1000 }, (error) => {
							resolve({ exitCode: error ? (typeof error.code === 'number' ? error.code : null) : 0 });
						});
					}),
				},
			}).catch((error) => {
				diag.append({ ev: 'skillopt.handoff.tick.fail', workspace, message: error?.message ?? String(error) });
			}).finally(() => handoffBusy.delete(workspace));
		};

		const advanceBlueprint = async (runtime) => {
			if (disposed || heap.active || !blueprintGuardReady || !runtime.service.state.projects?.[runtime.id]?.blueprint) return;
			try {
				await runtime.service.autoAdvanceBlueprint(runtime.id);
			} catch (error) {
				diag.append({ ev: 'blueprint.advance.fail', projectId: runtime.id, message: error?.message ?? String(error) });
			}
		};
		const inspectStaffing = (projectRuntime) => {
			const staffingState = projectRuntime.service.state;
			const project = staffingState.projects?.[projectRuntime.id];
			if (disposed || !project || project.status === 'archived' || project.runState === 'stopped') return [];
			const pmoAuto = project.pmoAuto !== false;
			const now = Date.now();
			const reviewInterval = (config.staffingReviewMinutes ?? 0) * 60_000;
			const reviewWindow = diag.level === 'full' && reviewInterval > 0 ? Math.floor(now / reviewInterval) : null;
			const previous = pmoStaffingReviewWindows.get(projectRuntime.id);
			const reviewDue = reviewWindow !== null && (previous === undefined || reviewWindow > previous.window);
			if (!pmoAuto && (!reviewDue || project.blueprint)) return [];
			const suppressed = [];
			const inTurn = (id) => turnsInFlight.has(id);
			const hostCapacity = treeCapacity.read(hosts.get(projectRuntime.id)?.agent, serviceOf(ctx, 'subagents'));
			const capacity = hostCapacity.capacity ?? HOST_SUBAGENT_LIMIT;
			const adviceList = planStaffingAdvice(staffingState, {
				now, inTurn, capacity, remainingSlots: hostCapacity.remainingSlots,
				humanId: projectRuntime.service.humanId(), wait: (config.staffingAdviceMinutes ?? 30) * 60_000,
				onSuppressed: reviewDue ? (entry) => suppressed.push(entry) : undefined,
			});
			if (reviewDue) {
				const sample = { window: reviewWindow };
				try {
					// 修复账本可能重用序号，只有原水位仍在这条哈希链上才能接续。
					const validPrior = previous?.window === reviewWindow - 1 && previous.headSeq <= staffingState.lastSeq
						&& projectRuntime.ledger.writer.hashAt(previous.headSeq) === previous.lastHash;
					const prior = validPrior ? previous : null;
					const review = staffingReview(staffingState, projectRuntime.ledger.events, {
						...hostCapacity, now, intervalMs: reviewInterval, since: prior?.now, afterSeq: prior?.headSeq, capacity,
						inTurn, advice: adviceList, suppressed,
					});
					diag.append({ ev: 'pmo.staffing.review', projectId: projectRuntime.id, window: reviewWindow, pmoAuto, ...review });
					Object.assign(sample, { now, headSeq: review.headSeq, lastHash: staffingState.lastHash });
				} catch (error) {
					diag.append({ ev: 'pmo.staffing.review.fail', projectId: projectRuntime.id, message: error?.message ?? String(error) });
				} finally {
					pmoStaffingReviewWindows.set(projectRuntime.id, sample);
				}
			}
			return pmoAuto ? adviceList : [];
		};
		// The periodic sweep and acceptance handoff share retry limits and deduplication.
		const dispatchPending = async (projectRuntime, tasks, now, completedId = null) => {
			const notified = new Set();
			const taskIds = [];
			const reservedScopes = [];
			for (const { id } of tasks) {
				const state = projectRuntime.service.state;
				const project = state.projects?.[projectRuntime.id];
				if (!project || paused(projectRuntime) || project.status === 'archived' || project.pmoAuto === false) return;
				const task = state.tasks?.[id];
				if (task?.status !== 'pending') continue;
				if (completedId !== null && !task.blockedBy?.includes(completedId)) continue;
				if (project.blueprint && (!blueprintGuardReady || blocksBlueprintTask(state, id))) continue;
				const last = pmoLastDispatch.get(id);
				const memberId = planDispatch(task, state, { inTurn: (sessionId) => turnsInFlight.has(sessionId), last, now, reservedScopes });
				if (memberId === null || notified.has(memberId)) continue;
				notified.add(memberId);
				for (const scope of task.writeScopes ?? []) reservedScopes.push(scope);
				const count = last?.memberId === memberId ? last.count + 1 : 1;
				pmoLastDispatch.set(id, { at: now, count, memberId });
				taskIds.push(id);
			}
			if(taskIds.length)await wakeFromResult(projectRuntime, {
				event: { type: 'pmo/dispatch', payload: { taskIds, bucket: Math.floor(now / 60_000), completedId } },
			}, {});
		};
		const pmoTick = async (projectRuntime) => {
			if (!projectRuntime || heap.active) return;
			// 归档修复重试点：boot 时 workspaceRegistry 往往还没 active，等 tick
			// （60s 后）再试一次；修好即置位，之后每个 tick 直接返回。
			await repairArchivedHosts();
			// job 收割先于 pmoAuto 门：Human 启动的优化 job 与 PMO 派发无关，
			// PMO 自动关闭时也必须收敛（否则 job 永远停在 generating）。
			// 两阶段异步优化 job 收割：与任务派发无关，放在停止门之前——
			// Human 启动的 job 必须在任意运行态下收敛（生成/评审/落盘）。
			let reconciled = true;
			try {
				reconciled = await reconcileWithLock(projectRuntime.dir, {
					ctx,
					// job 归属项目数据目录（与 skillopt_optimize 写入处一致）：
					// 与工作区/激活项目无关，保证任意 tick 都能找到待收割 job。
					projectDir: projectRuntime.dir,
					deps: {
						now: () => Date.now(),
						provider: resolveSubagentProviderName(serviceOf(ctx, 'subagents'), config?.subagentProviderName),
						// parent 惰性解析：仅启动 judge 子代理时需要；generating 阶段
						// 不依赖 agents 服务，避免 tick 阶段服务不可用时整块失败。
						ensureParent: () => ensureParent(projectRuntime),
						votes: config.skilloptJudgeVotes ?? 3,
						startChild: async (label, spec) => {
							// 必须走 serviceOf：这里不在 activateMember/wakeFromResult 的
							// 词法作用域内，裸写 subagents 会在判官轮抛 ReferenceError。
							const child = await startSkillChild({ ...spec, label });
							return { childId: child.childId, outputStart: child.outputStart ?? null };
						},
						readText: (file) => readFileSync(file, 'utf8'),
						writeText: (file, next) => writeFileSync(file, next, 'utf8'),
						score: (value) => scoreSkillRubric(value, { measured: false }),
						appendResult: makeResultAppender({ projectDir: projectRuntime.dir }),
						vcs: await makeVcs({ shell: lazyShellService(ctx), projectDir: projectRuntime.dir }),
						diag: (row) => diag.append(row),
					},
				});
			} catch (error) {
				diag.append({ ev: 'skillopt.job.tick.fail', message: error?.message ?? String(error) });
			}
			if (reconciled === false) diag.append({ ev: 'skillopt.reconcile.skip', projectId: projectRuntime.id, reason: 'in-flight' });
			if (heap.active) return;
			answerHandoff(projectRuntime);
			// 门禁必须在 await 之后重新取：reconcileJobs 可能耗时数秒，期间 Human
			// 可能已经停用 PMO / 归档 / 停止项目，用 await 之前的快照会继续写账本。
			const project = projectRuntime.service.state.projects?.[projectRuntime.id];
			// P6 停止门：stopped 项目停止一切派发（补派/心跳/升级/continue 全停），
			// 正在执行的回合自然完成；唤醒事件 hook 同样检查（见 wakeFromResult）。
			if (!project || project.status === 'archived' || project.runState === 'stopped') return;
			if (project.pmoAuto === false) {
				inspectStaffing(projectRuntime);
				return;
			}
			for (const member of Object.values(projectRuntime.service.state.members ?? {})) {
				if (member.kind === 'agent' && typeof member.sessionId === 'string') {
					await syncLiveMember(projectRuntime, member);
				}
			}
			if (disposed || paused(projectRuntime)) return;
			const results = await projectRuntime.service.autoAnswerDecisions(projectRuntime.id);
			if (project.blueprint) await advanceBlueprint(projectRuntime);
			for (const result of results) {
				if (project.blueprint) break; // 试跑等 inbox/acked 后再按当前岗位投递。
				const taskId = result?.item?.ref?.taskId;
				if (typeof taskId === 'string' && result.entry !== null && result.entry !== undefined) {
					await wakeFromResult(projectRuntime, {
						event: { type: 'thread/posted', payload: { taskId, entry: result.entry } },
					}, { agentId: 'mem_pmo' });
				}
			}
			const state = projectRuntime.service.state;
			const active = Object.values(state.tasks ?? {}).filter((task) =>
				task.tombstone !== true && ['pending', 'in_progress', 'pending_acceptance'].includes(task.status)
				&& (!project.blueprint || !blocksBlueprintTask(state, task.id)));
			const now = Date.now();
			await dispatchPending(projectRuntime, active, now);
			// 巡检提醒：两个时钟（Thread 闲 / 状态停滞）的判定在 planTaskNudges（lib/host/pmo.js）。
			const nudgeClocks = { review: pmoLastReview, heartbeat: pmoLastHeartbeat, escalate: pmoLastEscalate, stall: pmoLastStall };
			const nudgeEvent = {
				review: (task) => ({ type: 'pmo/review', payload: { taskId: task.id, bucket: Math.floor(now / 600_000) } }),
				heartbeat: (task) => ({ type: 'pmo/heartbeat', payload: { taskId: task.id, memberId: task.assigneeId ?? task.ownerId, bucket: Math.floor(now / 600_000) } }),
				escalate: (task) => ({ type: 'pmo/escalate', payload: { taskId: task.id, bucket: Math.floor(now / 3_600_000) } }),
				stall: (task) => ({ type: 'pmo/stall', payload: { taskId: task.id, bucket: Math.floor(now / 1_800_000) } }),
			};
			for (const task of active) {
				const threadAt = state.threads?.[task.id]?.entries?.at(-1)?.at ?? null;
				const last = Object.fromEntries(Object.entries(nudgeClocks).map(([kind, map]) => [kind, map.get(task.id) ?? 0]));
				for (const kind of planTaskNudges(task, { state, threadAt, now, last })) {
					const target = kind==='review' ? pairedReviewer(state,task)?.id : task.assigneeId??task.ownerId;
					if ((['heartbeat','review'].includes(kind) || (kind==='stall' && task.codeDelivery)) &&
						turnsInFlight.has(state.members[target]?.sessionId)) continue;
					nudgeClocks[kind].set(task.id, now);
					await wakeFromResult(projectRuntime, { event: nudgeEvent[kind](task) }, {});
				}
			}
			if (project.blueprint) return;
			// 上面的异步投递期间可能已经收尾，用最新看板判断是否仍需派活。
			const staffing = planIdleStaffing(projectRuntime.service.state, { now, inTurn: (id) => turnsInFlight.has(id), last: pmoLastStaffing.get(projectRuntime.id) });
			if (staffing !== null) {
				pmoLastStaffing.set(projectRuntime.id, { at: now, signature: staffing.signature, repeats: staffing.repeats });
				diag.append({ ev: 'pmo.staffing', projectId: projectRuntime.id, claims: staffing.claims, spare: staffing.spare, repeats: staffing.repeats });
				await wakeFromResult(projectRuntime, {
					event: { type: 'pmo/staffing', payload: { claims: staffing.claims, spare: staffing.spare, bucket: Math.floor(now / 60_000) } },
				}, {});
			}
			// 加人建议：推进过慢（待办没人接 / 待验收排长队）时给 Human 收件箱一条建议，由 Human 决定（planStaffingAdvice）。
			for (const advice of inspectStaffing(projectRuntime)) {
				const item = await projectRuntime.service.recordStaffingAdvice(projectRuntime.id, advice);
				if (item) diag.append({ ev: 'pmo.advice', projectId: projectRuntime.id, role: advice.role, count: advice.count, title: advice.title, itemId: item.id });
			}
			if (active.length > 0) {
				// Prune per-task clock entries whose task left the active set, so
				// the five Map keys track live work instead of growing forever.
				const live = new Set(active.map((task) => task.id));
				for (const map of [pmoLastReview, pmoLastHeartbeat, pmoLastEscalate, pmoLastStall, pmoLastDispatch]) {
					for (const taskId of map.keys()) {
						if (!live.has(taskId)) map.delete(taskId);
					}
				}
				return;
			}
			// P1a 门更新：空项目且未被 Human 显式启动 → 等待首条指令；显式启动
			// （project.runState=running）即视为指令，解除等待。
			const hasAnyTaskHistory = Object.keys(state.tasks ?? {}).length > 0;
			if (!hasAnyTaskHistory && project.explicitStart !== true) return;
			// 成功送达的回执已持久化。单纯经过一段时间或重启都不会产生新工作。
			const latest = projectRuntime.service.state;
			if (!pmoHasNews(latest)) {
				if (!pmoQuiet.has(projectRuntime.id)) {
					pmoQuiet.add(projectRuntime.id);
					diag.append({ ev: 'pmo.continue.quiet', projectId: projectRuntime.id, seq: latest.lastSeq });
				}
				return;
			}
			pmoQuiet.delete(projectRuntime.id);
			if (Object.values(latest.members).some(member => turnsInFlight.has(member.sessionId))) return;
			const last = pmoLastKick.get(projectRuntime.id) ?? 0;
			if (now - last < 10 * 60_000) return;
			pmoLastKick.set(projectRuntime.id, now);
			const gate = await projectRuntime.service.pmoGate(projectRuntime.id);
			diag.append({ ev: gate.admitted ? 'pmo.continue' : 'pmo.continue.paused', projectId: projectRuntime.id, used: gate.used, cap: gate.cap, freeWave: gate.freeWave, announcedNow: gate.announcedNow });
			if (!gate.admitted) return;
			await wakeFromResult(projectRuntime, {
				event: { type: 'pmo/continue', payload: { bucket: Math.floor(now / 600_000) } },
			}, {});
		};

		const distillMemberWithModel = async (projectRuntime, payload) => {
			const member = projectRuntime?.service.state.members?.[payload.memberId];
			if (member === undefined || member.kind !== 'agent') {
				return { error: { code: 'E_NOT_FOUND', message: 'agent not found' }, status: 404 };
			}
			const llm = adviceModel({ source: 'distill', projectId: projectRuntime.id, sessionId: member.sessionId });
			if (llm?.stream === undefined) {
				return { error: { code: 'E_RUNTIME_UNAVAILABLE', message: 'llm service is unavailable' }, status: 503 };
			}
			const selection = member.config?.provider && member.config?.model
				? { provider: member.config.provider, model: member.config.model }
				: serviceOf(ctx, 'agentDefaultModel')?.currentSelection?.();
			if (!selection?.provider || !selection?.model) {
				return { error: { code: 'E_RUNTIME_UNAVAILABLE', message: 'no provider/model configured' }, status: 503 };
			}
			const tasks = Object.values(projectRuntime.service.state.tasks ?? {})
				.filter((task) => task.ownerId === member.id || task.assigneeId === member.id)
				.slice(-8)
				.map((task) => `#${task.number ?? '?'} ${task.title} [${task.status}]`)
				.join('\n');
			const prompt = [
				`成员：${member.name}`,
				`角色：${member.role || 'Team member'}`,
				`现有个性：${member.personality || '（空）'}`,
				`备忘：${(member.notes ?? []).slice(-8).join('；') || '（空）'}`,
				`技能：${(member.skills ?? []).join('、') || '（空）'}`,
				`最近任务：\n${tasks || '（无）'}`,
				'',
				'请基于以上材料，把这个成员的工作个性重新蒸馏成一段简洁、可执行、可验证的中文描述。',
				'只输出 JSON：{"personality":"..."}；不要输出 Markdown、解释或代码块。',
			].join('\n');
			let text = '';
			try {
				const stream = llm.stream({
					provider: selection.provider,
					model: selection.model,
					// GenerateOptions has no top-level `system` field; the distiller
					// constraint travels as a system-role message.
					messages: [
						{ role: 'system', content: [{ type: 'text', text: '你是团队的人格蒸馏器。只输出要求的 JSON，不调用工具。' }] },
						{ role: 'user', content: [{ type: 'text', text: prompt }] },
					],
					maxTokens: 400,
				});
				for await (const chunk of stream) {
					if (chunk.type === 'text-delta') text += chunk.text;
					if (chunk.type === 'finish' && chunk.reason?.kind === 'error') {
						throw Object.assign(new Error(chunk.reason.failure?.message ?? 'model failed'), { code: chunk.reason.failure?.code ?? 'LLM_ERROR' });
					}
				}
			} catch (error) {
				return { error: { code: error?.code ?? 'E_DISTILL', message: error?.message ?? String(error) }, status: 502 };
			}
			const match = text.match(/\{[\s\S]*\}/);
			let personality = text.trim();
			if (match) {
				try { personality = JSON.parse(match[0]).personality ?? personality; } catch { /* keep text */ }
			}
			if (typeof personality !== 'string' || personality.trim() === '') {
				return { error: { code: 'E_DISTILL', message: 'model returned no personality' }, status: 502 };
			}
			const result = await projectRuntime.service.dispatch({
				type: 'member.distill',
				payload: { memberId: member.id, personality: personality.trim(), reason: payload.reason ?? 'model re-distill' },
				actor: { kind: 'human', memberId: HUMAN_ID },
				projectId: projectRuntime.id,
			});
			return { ok: true, member: result.member, distilled: { provider: selection.provider, model: selection.model } };
		};

		const skillsService = serviceOf(ctx, 'skills');
		let disposeSkillProvider = () => {};
		const lookupHostSkills = async (cwd, { requireRegistry = false, refresh = false } = {}) => {
			try {
				const skills = serviceOf(ctx, 'skills');
				if (requireRegistry && typeof skills?.list !== 'function') throw new Error('DSH skill registry is unavailable');
				if (refresh) disposeSkillProvider.invalidate?.();
				return await readSkillCatalog(skills, { cwd });
			} catch (error) {
				diag.append({ ev: 'skill.catalog.fail', cwd, message: error?.message ?? String(error) });
				return null;
			}
		};
		try {
			// A vendor failure must never fail composition activation: that left
			// fresh installs with a half-activated host until a process restart.
			disposeSkillProvider = installFileSkillProvider(skillsService, {
				dshHome: dshHome(),
				projectCwd: process.cwd(),
				bundledDir: fileURLToPath(new URL('./', import.meta.url)),
				// 成员用 `skill` 工具主动加载技能时，内容按文件原样返回——`{{GOAL}}`
				// 若不在这里渲染，成员看到的就是字面量。cwd 由 list() 随候选带下来，
				// 这里反查它属于哪个项目，再取该项目账本里的目标。
				resolveVars: ({ cwd }) => {
					const project = projectForCwd(cwd);
					return {
						GOAL: project?.goal || '（本项目尚未填写目标：请先在项目简报里补充）',
						PROJECT: project?.name ?? '',
						WORKSPACE: typeof cwd === 'string' ? cwd : '',
					};
				},
			}) ?? (() => {});
		} catch (error) {
			diag.append({ ev: 'skill.provider.fail', message: error?.message ?? String(error) });
			console.warn('[ai-team] file skill provider failed:', error?.message ?? error);
		}
		const tools = serviceOf(ctx, 'tools');
		let disposeSkillOpt = () => {};
		try {
			// shell 惰性代理：注入时机早于 shell 服务就绪时，注册仍必须完成——
			// 每次调用现取，避免「boot 时 shell 未就绪 → 整条技能链静默跳过」。
			const shellProxy = lazyShellService(ctx);
			if (!tools?.register && access.ok) {
				diag.append({ ev: 'skillopt.skip.fail', hasToolsRegister: false, hasShell: Boolean(serviceOf(ctx, 'shell')) });
				console.warn('[ai-team] SkillOpt tools not registered: no tool registry');
			}
			if (tools?.register) {
				// Darwin validation gate（对齐 darwin-skill v2.1）：adopt 之前必须
				// 通过 paired 独立 judge 的多数决；绝对 rubric 分只做 triage。
				const engineScript = fileURLToPath(new URL('./lib/vendor/skillopt/scripts/sleep.py', import.meta.url));
				const readPair = makeReadPair({ shell: shellProxy, engineScript, diag });
				const judge = makeJudge({
					memberStarts,
					subagents: treeCapacity.guard(serviceOf(ctx, 'subagents')),
					// 惰性解析：ensureParent 在 apply 之后才定义（const TDZ），
					// judge 只在 adopt 时调用，此处不能立即取值。
					ensureParent: () => ensureParent(),
					providerName: () => resolveSubagentProviderName(serviceOf(ctx, 'subagents'), config?.subagentProviderName),
					votes: config.skilloptJudgeVotes ?? 3,
					diag,
				});
				const adoptGate = createAdoptGate({
					readPair,
					// 两阶段异步模式：工具 execute 内无法等待子代理，判据改为
					// results.tsv 中该 skill 已存在 paired keep 记录（同步可查）。
					// results.tsv 的写入根是插件数据目录（job.project = runtime.dir），而
					// adopt 门拿到的是模型传入的 args.project（通常是工作区）。只查后者的
					// 话，keep 记录永远找不到、adopt 恒被拒——这里把两个根都查。
					hasKeepRecord: async ({ projectDir, skillPath, candidate }) => {
						const roots = new Set();
						if (typeof projectDir === 'string' && projectDir !== '') roots.add(projectDir);
						for (const runtime of booted?.runtimes?.values() ?? []) {
							if (typeof runtime?.dir === 'string' && runtime.dir !== '') roots.add(runtime.dir);
						}
						for (const root of roots) {
							if (hasPairedKeepRecord(root, skillPath, candidate)) return true;
						}
						diag.append({ ev: 'skillopt.adoptgate.norecord.fail', projectDir: projectDir ?? null, skillPath: skillPath ?? null, roots: roots.size });
						return false;
					},
					diag: (line, extra) => diag.append({
						ev: extra?.ev ?? 'skillopt.adoptgate',
						message: line,
						...(extra?.project === undefined ? {} : { project: extra.project }),
					}),
				});
				// 授权门：这批工具是全局注册的，但 adopt/schedule 会改 live 文件与系统
				// cron。只允许 Team 成员与 Human 面对的根会话；一次性子代理一律拒绝。
				const skilloptCallerAllowed = (exec) => {
					const agentId = exec?.agent?.id;
					if (typeof agentId !== 'string' || agentId === '') return false;
					if (runtimeForAgent(agentId) !== null) return true;
					return exec?.agent?.session?.header?.origin !== 'subagent';
				};
				const guardedTools = wrapToolsWithSkilloptAccess(tools, skilloptCallerAllowed, deferredSkills.names);
				// Backend/timeout come from the plugin Config (patch layer), so an
				// operator can move the skillopt_* tools off the safe mock default.
				disposeSkillOpt = applySkillOpt({
					tools: wrapToolsWithAdoptGate(guardedTools, adoptGate),
					shell: shellProxy,
					logger: console,
				}, {
					backend: config.skilloptBackend ?? 'mock',
					project: process.cwd(),
					timeoutMs: config.skilloptTimeoutMs ?? 120_000,
				}) ?? (() => {});
				// 9 维 rubric（triage）与独立 judge（keep/revert）作为新工具暴露。
				const rubricTool = guardedTools.register({
					name: 'skillopt_rubric',
					description: 'Score a SKILL.md against the 9-dimension Darwin rubric (triage only — absolute scores must not be used for keep/revert).',
					parameters: {
						type: 'object',
						properties: {
							project: { type: 'string', description: 'Project directory (defaults to cwd)' },
							skillPath: { type: 'string', description: 'Path to SKILL.md to score' },
							dim8: { type: 'number', description: 'Measured effect score 1-10 (omit for dry-run)' },
							measured: { type: 'boolean', description: 'Set when dim8 came from a real prompt run' },
						},
					},
					// DSH 工具输出协议：render 必须返回 content 数组（与 vendored 一致）。
					output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value) }] },
					async execute(args) {
						const project = typeof args?.project === 'string' && args.project !== '' ? args.project : process.cwd();
						const skillPath = typeof args?.skillPath === 'string' && args.skillPath !== ''
							? args.skillPath
							: join(project, 'SKILL.md');
						if (!existsSync(skillPath)) return `[skillopt rubric] SKILL.md not found: ${skillPath}`;
						const result = scoreSkillRubric(readFileSync(skillPath, 'utf8'), {
							dim8: typeof args?.dim8 === 'number' ? args.dim8 : undefined,
							measured: args?.measured === true,
						});
						diag.append({ ev: 'skillopt.rubric', project, skillPath, total: result.total, measured: result.evaluated });
						return formatRubric(result);
					},
				});
				const judgeTool = guardedTools.register({
					name: 'skillopt_judge',
					description: 'Paired independent-judge verdict (N odd votes, majority) for before/after SKILL.md — the authoritative keep/revert signal.',
					parameters: {
						type: 'object',
						properties: {
							project: { type: 'string', description: 'Project directory' },
							beforePath: { type: 'string', description: 'Baseline file path (default: current live SKILL.md)' },
							afterPath: { type: 'string', description: 'Candidate file path (default: latest staged proposal)' },
						},
					},
					// DSH 工具输出协议：render 必须返回 content 数组（与 vendored 一致）。
					output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value) }] },
					async execute(args) {
						const project = typeof args?.project === 'string' && args.project !== '' ? args.project : process.cwd();
						let pair;
						try {
							pair = await readPair(project);
						} catch (error) {
							return `[skillopt judge] cannot read pair: ${error?.message ?? error}`;
						}
						const before = typeof args?.beforePath === 'string' && existsSync(args.beforePath) ? readFileSync(args.beforePath, 'utf8') : pair.before;
						const after = typeof args?.afterPath === 'string' && existsSync(args.afterPath) ? readFileSync(args.afterPath, 'utf8') : pair.after;
						const result = await judge({ before, after, projectDir: project });
						const lines = result.votes.map((vote) => `  judge${vote.index}: ${vote.vote ?? 'invalid'} (margin ${vote.margin ?? '-'}) ${vote.reason}`);
						return [
							`[skillopt judge] verdict=${result.verdict} better=${result.better} worse=${result.worse} tie=${result.ties} valid=${result.valid}`,
							...lines,
							result.errors.length > 0 ? `  errors: ${result.errors.join('; ')}` : '',
						].filter(Boolean).join('\n');
					},
				});
				// Darwin Phase 2：自动 hill-climbing（诊断→生成→写入→judge→keep/revert）。
				// 同一轮只改一个维度，版本化走干净 git 仓库，否则 .bak 备份。
				// 两阶段异步：工具只启动生成子代理并写 job，收割由 PMO tick 完成
				// （工具 execute 内无法同步等待一次性子代理——实测 result 永不 settle）。
				const optimizeTool = guardedTools.register({
					name: 'skillopt_optimize',
					description: 'Start a Darwin hill-climbing job for one SKILL.md (diagnose, generate candidate, paired judge, keep/revert). The PMO tick harvests it; poll skillopt_jobs for the outcome.',
					parameters: {
						type: 'object',
						properties: {
							project: { type: 'string', description: 'Project directory' },
							skillPath: { type: 'string', description: 'Path to SKILL.md to optimize' },
							candidate: { type: 'string', description: 'Full improved SKILL.md text. Omit to get the diagnosis + rewrite request first; pass it to start the reviewer round.' },
						},
					},
					output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value) }] },
					async execute(args) {
						const project = typeof args?.project === 'string' && args.project !== '' ? args.project : process.cwd();
						const skillPath = typeof args?.skillPath === 'string' && args.skillPath !== '' ? args.skillPath : join(project, 'SKILL.md');
						if (!existsSync(skillPath)) return `[skillopt optimize] SKILL.md not found: ${skillPath}`;
						const text0 = readFileSync(skillPath, 'utf8');
						const rubric = scoreSkillRubric(text0, { measured: false });
						const dimension = weakestDimension(rubric);
						if (dimension === null) return '[skillopt optimize] rubric produced no scorable dimension';
						const candidate = typeof args?.candidate === 'string' ? args.candidate : '';
						if (candidate.trim() === '') {
							// 阶段一：只给诊断与改写要求（候选由调用方 agent 生成——它才是 LLM；
							// 插件不再尝试读一次性子代理的输出）。
							// 复用 weakestDimension（已排除 dim8：实测表现不可静态改写）。
							const weakest = dimension;
							return [
								`[skillopt optimize] diagnosis: total=${rubric.total} weakest=dim${weakest.id} ${weakest.name} (${weakest.score}/10 ×${weakest.weight})`,
								'  next: rewrite SKILL.md addressing ONLY that dimension (keep failure branches/checkpoints/counterexamples, stay under 150% size, no soft wording), then call skillopt_optimize again with the full text as `candidate`. A dedicated reviewer member will blind-compare the two versions.',
							].join('\n');
						}
						const validation = validateCandidate({ before: text0, after: candidate });
						if (!validation.ok) return `[skillopt optimize] candidate rejected: ${validation.reason}`;
						const runtime = currentRuntime();
						if (runtime === null) return '[skillopt optimize] no active project runtime';
						const jobId = 'job_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
						const actor = { kind: 'human', memberId: HUMAN_ID };
						// 评审投递走评审官原有会话（subagents.sendMessage 负责冷恢复，0.4.88 起）。
						// 旧版本在每次评审前 force 重建评审官会话——每调一次就多一个子智能体。
						const jobRecord = {
							id: jobId,
							state: 'judging',
							project: runtime.dir,
							skillPath,
							skillName: skillPath.split(/[\\/]/).slice(-2, -1)[0] ?? skillPath,
							dimension: `dim${dimension.id} ` + dimension.name,
							before: text0,
							candidate,
							createdAt: Date.now(),
						};
						const started = await startReview({
							service: runtime.service,
							projectRuntime: runtime,
							job: jobRecord,
							actor,
							votes: config.skilloptJudgeVotes ?? 3,
							// 卡片一创建就把 job 落盘：进程若在投递评审请求期间崩溃，下一轮仍能
							// 从 job 里读到卡 id，超时终态会把它收口，而不是留下孤儿卡。
							onCard: async (reviewTaskId) => {
								writeJob(runtime.dir, { ...jobRecord, reviewTaskId, reviewOrders: [], cardCreatedAt: Date.now() });
							},
						});
						writeJob(runtime.dir, {
							...jobRecord,
							reviewTaskId: started.reviewTaskId,
							reviewerId: started.reviewerId,
							reviewOrders: started.orders,
						});
						diag.append({ ev: 'skillopt.job.started', jobId, project: runtime.dir, skillPath, dimension: `dim${dimension.id}`, reviewTaskId: started.reviewTaskId, votes: started.orders.length });
						return [
							`[skillopt optimize] reviewing job=${jobId} target=dim${dimension.id} ${dimension.name} baseline=${rubric.total}`,
							`  reviewer=${REVIEWER_NAME} card=${started.reviewTaskId} votes=${started.orders.length} (blind A/B, odd majority)`,
							'  call skillopt_jobs to collect the verdict when the reviewer answers.',
						].join('\n');
					},
				});
				const jobsTool = guardedTools.register({
					name: 'skillopt_jobs',
					description: 'List optimize jobs (state, target dimension, verdict) for a project.',
					parameters: { type: 'object', properties: { project: { type: 'string', description: 'Project directory' } } },
					output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value) }] },
					async execute(args) {
						// 主动收割：工具调用即驱动（不依赖 PMO 定时器——实测宿主热重载/
						// 重启后 setInterval 可能不重建，工具驱动保证链路可用）。
						const explicit = typeof args?.project === 'string' && args.project !== '' ? args.project : null;
						// job 归属项目数据目录（runtime.dir），显式路径只作为额外搜索根。
					const runtimeRoots = [...(booted?.runtimes?.values?.() ?? [])].map((runtime) => runtime.dir).filter((root) => typeof root === 'string' && root !== '');
					const jobRoots = [...new Set([...runtimeRoots, ...(explicit !== null ? [explicit] : [])])];
						for (const jobRoot of jobRoots) {
							if (typeof jobRoot !== 'string' || jobRoot === '') continue;
							let reconciledHere = true;
							try {
								reconciledHere = await reconcileWithLock(jobRoot, {
									ctx,
									projectDir: jobRoot,
									deps: {
										now: () => Date.now(),
										provider: resolveSubagentProviderName(serviceOf(ctx, 'subagents'), config?.subagentProviderName),
										ensureParent: () => ensureParent(),
										votes: config.skilloptJudgeVotes ?? 3,
										startChild: async (label, spec) => {
											const child = await startSkillChild({ ...spec, label });
											return { childId: child.childId, outputStart: child.outputStart ?? null };
										},
										readText: (file) => readFileSync(file, 'utf8'),
										writeText: (file, next) => writeFileSync(file, next, 'utf8'),
										score: (value) => scoreSkillRubric(value, { measured: false }),
										appendResult: makeResultAppender({ projectDir: jobRoot }),
										vcs: await makeVcs({ shell: lazyShellService(ctx), projectDir: jobRoot }),
										diag: (row) => diag.append(row),
									},
								});
							} catch (error) {
								diag.append({ ev: 'skillopt.jobs.step.fail', message: error?.message ?? String(error), jobRoot });
							}
							if (reconciledHere === false) {
								diag.append({ ev: 'skillopt.reconcile.skip', projectId: jobRoot, reason: 'in-flight' });
							}
						}
						const roots = jobRoots.length > 0 ? jobRoots : [process.cwd()];
						const jobs = roots.flatMap((jobRoot) => listJobs(jobRoot));
						// judging 状态的 job：从评审卡收票（账本通道），不走子代理 reconcile。
						const actor = { kind: 'human', memberId: HUMAN_ID };
						// 评审卡收口：成功、超时、冲突三条终态都要关。否则卡保持 pending 进入
						// PMO 的 active 集合，被 heartbeat/stall/escalate 反复唤醒评审官。
						const closeReviewCard = async (runtime, taskId, reason) => {
							try {
								const card = runtime.service.state.tasks?.[taskId];
								if (card === undefined || card.status === 'done' || card.status === 'cancelled' || card.tombstone === true) return;
								await runtime.service.dispatch({
									type: 'task.cancel',
									payload: { taskId, expectedRevision: card.revision, reason },
									actor,
									projectId: runtime.id,
								});
							} catch (error) {
								diag.append({ ev: 'skillopt.review.card.close.fail', taskId, message: error?.message ?? String(error) });
							}
						};
						// failed 终态成行（与 job-runner.recordFail 同 10 列制式；257-#60②）。
						const appendFailResult = async (jobDir, job, reason) => {
							await makeResultAppender({ projectDir: jobDir })([
								new Date().toISOString().slice(0, 19),
								'-',
								job.skillName ?? '-',
								'-',
								'-',
								'failed',
								job.dimension ?? '-',
								String(reason).replace(/[\t\r\n]+/g, ' '),
								'paired',
								typeof job.candidate === 'string' ? sha12(job.candidate) : '-',
							].join('\t'));
						};
						for (const job of jobs) {
							if (job.state !== 'judging' || typeof job.reviewTaskId !== 'string') continue;
							// job.project 是绝对路径；命名空间迁移后它会指向旧目录，精确比较会让
							// 这些 judging job 永久跳过（既收不到票也不再超时）。目录相同优先，
							// 否则按项目 id（目录名）匹配。
							const allRuntimes = [...(booted?.runtimes?.values?.() ?? [])];
							const dirName = (value) => String(value ?? '').split(/[\\\\/]/).filter(Boolean).pop() ?? '';
							const runtime = allRuntimes.find((entry) => entry.dir === job.project)
								?? allRuntimes.find((entry) => entry.id === dirName(job.project));
							if (runtime === undefined) continue;
							const collected = collectReview({ service: runtime.service, job });
							const expected = collected.expected ?? job.reviewOrders?.length ?? 3;
							// 与 decideByMajority 的最少有效票契约一致：等「多数」而不是「全票」。
							// 等全票时，评审官漏回一票就要空等 30 分钟再判 failed。
							const minValid = Math.max(1, Math.ceil(expected / 2));
							if (collected.votes.length < minValid || collected.decision?.verdict === 'inconclusive') {
								// 评审通道被 reconcileJobs 明确排除，没有 TTL 兜底：评审官不回帖
								// 时 job 会永久停在 judging、评审卡永久 active。这里补超时终态。
								if (isJobExpired(job, Date.now(), REVIEW_JOB_TTL_MS)) {
									const timeoutReason = `review timed out after ${Math.round(REVIEW_JOB_TTL_MS / 60000)}min (${collected.votes.length}/${expected} votes)`;
									writeJob(job.project, {
										...job,
										state: 'failed',
										error: timeoutReason,
										updatedAt: Date.now(),
									});
									await appendFailResult(job.project, job, timeoutReason);
									// 超时也要收口：否则这张卡永久 pending，PMO 会一直唤醒评审官。
									await closeReviewCard(runtime, job.reviewTaskId, 'blind review timed out');
									diag.append({ ev: 'skillopt.job.timeout', jobId: job.id, got: collected.votes.length, expected });
									continue;
								}
								diag.append({ ev: 'skillopt.review.waiting', jobId: job.id, got: collected.votes.length, expected });
								continue;
							}
							const kept = collected.decision.verdict === 'keep';
							const jobDir = job.project;
							// 落盘前先确认 live 仍是评审时的基线：评审期间的人工修改不能被
							// 一次 revert 用陈旧快照覆盖（反之亦然）。
							let liveText = null;
							try { liveText = existsSync(job.skillPath) ? readFileSync(job.skillPath, 'utf8') : null; } catch { liveText = null; }
							// live 与候选一致 = 上一次已经落过盘、只差收尾（进程在「改 live」与
							// 「写 results/终态」之间崩溃）。这不是 conflict：按 conflict 处理会把
							// 一次成功的 keep 在下一轮判成失败。
							const liveSha = liveText === null ? null : sha12(liveText);
							const candidateSha = typeof job.candidate === 'string' ? sha12(job.candidate) : null;
							const alreadyApplied = liveSha !== null && candidateSha !== null && liveSha === candidateSha;
							if (!alreadyApplied && liveText !== null && typeof job.before === 'string' && liveSha !== sha12(job.before)) {
								const conflictReason = 'live SKILL.md changed during review (conflict)';
								writeJob(jobDir, { ...job, state: 'failed', error: conflictReason, updatedAt: Date.now() });
								await appendFailResult(jobDir, job, conflictReason);
								await closeReviewCard(runtime, job.reviewTaskId, 'blind review aborted: live file changed');
								diag.append({ ev: 'skillopt.job.conflict', jobId: job.id, skillPath: job.skillPath });
								continue;
							}
							if (alreadyApplied) diag.append({ ev: 'skillopt.job.resume', jobId: job.id, reason: 'candidate already applied' });
							let backupPath = null;
							try {
								backupPath = backupLive({ projectDir: jobDir, skillPath: job.skillPath, text: liveText ?? job.before ?? '' });
							} catch (error) {
								diag.append({ ev: 'skillopt.job.backup.fail', jobId: job.id, message: error?.message ?? String(error) });
							}
							// 先把决定落成 job 记录：进程若在「改 live」之后崩溃，下一次仍能看出
							// 这次要收尾成什么（配合上面的 alreadyApplied 幂等判定）。
							writeJob(jobDir, { ...job, decision: collected.decision, backup: backupPath ?? job.backup ?? null, applyingSince: Date.now() });
							// keep → 落盘候选；revert → 恢复基线（评审卡收票后才动文件）。
							if (!alreadyApplied) applyLiveAtomically(job.skillPath, kept ? job.candidate : job.before);
							const beforeScore = scoreSkillRubric(job.before, { measured: false })?.total ?? null;
							const afterScore = scoreSkillRubric(kept ? job.candidate : job.before, { measured: false })?.total ?? null;
							const appender = makeResultAppender({ projectDir: jobDir });
							await appender([
								new Date().toISOString().slice(0, 19),
								'-',
								job.skillName,
								String(beforeScore ?? '-'),
								String(afterScore ?? '-'),
								judgeRecord(collected.decision).status,
								job.dimension ?? '-',
								judgeRecord(collected.decision).note,
								'paired',
								sha12(job.candidate),
							].join('\t'));
							writeJob(jobDir, { ...job, state: 'done', decision: collected.decision, backup: backupPath ?? job.backup ?? null, updatedAt: Date.now() });
							// 评审卡必须收口：否则它保持 pending 进入 PMO 的 active 集合，
							// 会被 heartbeat/stall/escalate 反复唤醒评审官（每 job 永久留一张卡）。
							await closeReviewCard(runtime, job.reviewTaskId, `blind review collected: ${collected.decision.verdict}`);
							diag.append({ ev: 'skillopt.job.done', jobId: job.id, verdict: collected.decision.verdict, better: collected.decision.better, worse: collected.decision.worse, unparsed: collected.decision.unparsed, kept, source: 'reviewer-card' });
						}
						if (jobs.length === 0) return '[skillopt jobs] none';
						// 重新读一遍再打印：本次调用刚把某些 job 判成 keep/revert/done，
						// 用调用前的快照会显示成 judging 且没有 verdict，用户看到的与实际相反。
						const after = roots.flatMap((jobRoot) => listJobs(jobRoot));
						const view = after.length > 0 ? after : jobs;
						return ['[skillopt jobs]', ...view.map((job) => `  ${job.id} ${job.state} ${job.dimension ?? '-'}${job.decision ? ` verdict=${job.decision.verdict} (${job.decision.better}-${job.decision.worse})` : ''}${job.error ? ` error=${job.error}` : ''}`)].join('\n');
					},
				});
				// 先保存 applySkillOpt 的真实 disposer：直接把 disposeSkillOpt 指向
				// disposeExtra 会形成自引用递归（teardown 时栈溢出且原始 disposer 永不可达）。
				const innerSkillOptDispose = disposeSkillOpt;
				const disposeExtra = () => {
					try { innerSkillOptDispose?.(); } catch { /* already disposed */ }
					try { rubricTool?.(); } catch { /* noop */ }
					try { judgeTool?.(); } catch { /* noop */ }
					try { optimizeTool?.(); } catch { /* noop */ }
					try { jobsTool?.(); } catch { /* noop */ }
				};
				disposeSkillOpt = disposeExtra;
				diag.append({ ev: 'skillopt.registered', backend: config.skilloptBackend ?? 'mock', timeoutMs: config.skilloptTimeoutMs ?? 120_000, adoptGate: true, judgeVotes: config.skilloptJudgeVotes ?? 3, optimize: true });
			}
		} catch (error) {
			diag.append({ ev: 'skillopt.fail', message: error?.message ?? String(error) });
			console.warn('[ai-team] bundled SkillOpt tools failed:', error?.message ?? error);
		}
		let disposeTool = () => {};
		let teamToolReady = false;
		try {
			disposeTool = tools?.register
				? tools.register(createTeamTool({
					diag,
					deliveryTools,
					getDelivery: exec => runtimeForAgent(exec?.agent?.id)?.service.delivery,
					getTurn: progress.currentTurn,
					getEvents: (exec) => (runtimeForAgent(exec?.agent?.id) ?? booted?.runtime)?.ledger.events ?? [],
					getState: (exec) => runtimeForAgent(exec?.agent?.id)?.service.state
						?? booted?.service.state
						?? { projects: {}, members: {}, tasks: {}, threads: {}, inbox: {} },
					dispatch: async (command, exec) => {
						const runtime = runtimeForAgent(exec?.agent?.id) ?? projectRuntime(command?.projectId) ?? null;
						if (runtime === null) throw new Error('no Project runtime');
						// 交单、复验和退回会集中产生会话结束与后续唤醒。排队不占账本锁，
						// 进入账本临界区时再次核对成员、会话与任务版本。
						if (!['task.submit', 'task.accept', 'task.request_changes'].includes(command.type)) {
							return runtime.service.dispatch(command);
						}
						const sessionId = exec?.agent?.id;
						const verifyDraft = () => {
							if (disposed || exec?.signal?.aborted || !sessionId ||
								runtime.service.state.members?.[command.actor.memberId]?.sessionId !== sessionId) {
								fail(ERRORS.UNAUTHORIZED, '交单会话已失效，请由当前成员重新提交。');
							}
						};
						return withMemberStart(memberStarts, 'handoff', () => runtime.service.dispatch({ ...command, verifyDraft }), { signal: exec?.signal });
					},
				}), {
					// 可见性判定不能按「请求者是已知成员」来算：
					//   * 成员的首个 model step 发生在 bindMemberSession 写入 sessionId 之前
					//     （activate() 返回后才写），此时 runtimeForAgent(请求者) 为 null，
					//     实测首个 header 43 个工具、第二个起 44 个，差集恰好是 team；
					//   * owner/宿主永远不是成员，按此判定它也拿不到 team。
					// 因此只要本进程内 AI Team runtime 已 boot，团队板工具即对 agent 可见。
					when: () => booted !== null,
				})
				: () => {};
			teamToolReady = typeof tools?.register === 'function';
		} catch (error) {
			diag.append({ ev: 'team.tool.fail', message: error?.message ?? String(error) });
			console.warn('[ai-team] team tool registration failed:', error?.message ?? error);
		}
		// 成员 shell 风险守卫：实机事故是「成员写 serve.ps1 + Start-Process -WindowStyle
		// Hidden」被杀软报毒。默认只记录（warn），配置 shellGuard='block' 才拒绝。
		let disposeShellGuard = () => {};
		try {
			const memberSessions = () => {
				const ids = new Set();
				for (const runtime of booted?.runtimes?.values() ?? []) {
					for (const member of Object.values(runtime.service.state.members ?? {})) {
						if (typeof member?.sessionId === 'string' && member.sessionId !== '') ids.add(member.sessionId);
					}
				}
				return ids;
			};
			disposeShellGuard = registerShellGuard({
				tools: tools ?? serviceOf(ctx, 'tools'),
				memberSessions,
				diag,
				mode: config.shellGuard ?? 'warn',
			});
			diag.append({ ev: 'shell.guard', mode: config.shellGuard ?? 'warn' });
		} catch (error) {
			diag.append({ ev: 'shell.guard.fail', message: error?.message ?? String(error) });
		}
		// 停止即停：停止期间 PMO 与成员不得用宿主内置工具（send_message 等）互相唤醒或派生
		// 子智能体——实机停止后 PMO 收到「成员被停」通知，又用 send_message 把成员续跑了 25 分钟。
		let disposeStopGuard = () => {};
		let disposeOneShotToolGuard = () => {};
		try {
			const toolService = tools ?? serviceOf(ctx, 'tools');
			disposeStopGuard = registerStopGuard({ tools: toolService, projectOf: teamProjectOf, diag });
			blueprintGuardReady = teamToolReady && typeof toolService?.guard === 'function';
			disposeOneShotToolGuard = registerOneShotToolGuard({
				deferred: deferredSkills,
				tools: tools ?? serviceOf(ctx, 'tools'), agents: serviceOf(ctx, 'agents'),
				needsTeamTool: teamToolReady ? id => id?.startsWith('session-team-host-') || teamProjectOf(id) !== null : undefined,
				on: typeof ctx.on === 'function' ? (name, listener) => ctx.on(name, listener) : undefined,
				isOneShot: teamDiscipline.isOneShot, exempt: teamDiscipline.exempt, diag,
			});
		} catch (error) {
			diag.append({ ev: 'stop.guard.fail', message: error?.message ?? String(error) });
		}

		// 历史归档修复：成员是 host 的子会话，`archived-session-gate` 会沿 subagent
		// 血缘上溯，父会话被归档即拒绝整条血缘 —— 回合以 {kind:'blocked'} 结束且不发
		// 模型请求（实测 453 blocked / 0 completed）。旧版本把 host 归档用于隐藏会话。
		let hostRepaired = false;
		let hostRepairWarned = false;
		// 启动 tick、ensureParent、blocked 回合会并发调用：repairOnce 保证同一时刻只跑一次。
		const repairArchivedHosts = repairOnce(async () => {
			try {
				const registry = serviceOf(ctx, 'workspaceRegistry');
				const repaired = await repairHostSessions({
					runtimes: booted?.runtimes?.values() ?? [],
					sessions: serviceOf(ctx, 'sessions'),
					workspaceRegistry: registry,
					diag,
				});
				// null = workspaceRegistry 尚未 active（它要等 sessionPersistence 与
				// 历史 bootstrap）。保持未修复状态，交给下一次 tick/ensureParent 重试；
				// 否则一次早跑就永久放弃，正是上一版静默失效的原因。
				if (repaired === null) {
					if (!hostRepairWarned) {
						hostRepairWarned = true;
						let keys = [];
						try { keys = registry === null || registry === undefined ? [] : Object.keys(registry).slice(0, 8); } catch { keys = ['<unreadable>']; }
						diag.append({
							ev: 'host.repair.deferred.fail',
							reason: 'workspaceRegistry not ready',
							registryType: typeof registry,
							hasUnarchive: typeof registry?.unarchiveSession,
							keys,
						});
					}
					return;
				}
				hostRepaired = true;
				// 已绑定的 PMO 会话归入项目工作区（只动注册表，不唤醒会话）。0.4.90 之前的
				// host 从未 attach，侧栏里挂在「未分组」；而 ensureParent 只在唤醒时才跑，
				// pmoAuto 关闭、看板静止的项目重载后永远等不到那一次（实机 il2c：7 个成员
				// 已入工作区，唯独 PMO 不在）。cwd 不符的旧 host 会 attach 失败并记 .fail，
				// 下次唤醒由 ensureParent 换成项目工作区里的新 PMO。
				for (const runtime of booted?.runtimes?.values() ?? []) {
					await attachMemberWorkspace(runtime, runtime?.service?.state?.hostSessionId);
				}
				// 成功行必须留在 errors 级别：否则「归档修复有没有跑过」永远无法判定
				// （只有 boot 瞬间那一行 deferred.fail 可见，见 lib/diaglog.js 白名单）。
				diag.append({
					ev: 'host.repair.ok',
					archived: Array.isArray(repaired) ? repaired.length : 0,
					sessionIds: Array.isArray(repaired) ? repaired.slice(0, 5) : [],
				});
			} catch (error) {
				hostRepaired = true;
				diag.append({ ev: 'host.unarchive.sweep.fail', error: error?.message ?? String(error) });
			}
		}, () => hostRepaired);
		/**
		 * 取项目的 PMO 会话（成员的父会话）。核心模型：一个项目一个 PMO，驻留在项目工作区；
		 * 成员都是它的子会话，于是全部落在同一工作区。不传项目时取活动项目（skillopt 评审等
		 * 与具体项目无关的子代理）。没有工作区的项目没有 PMO——必须指定工作区才能工作。
		 */
		const ensureParent = async (projectRuntime = booted?.runtime, options = {}) => {
			if (projectRuntime === null || projectRuntime === undefined) {
				throw Object.assign(new Error('no project runtime for the PMO session'), { code: 'E_RUNTIME_UNAVAILABLE' });
			}
			const projectId = projectRuntime.id;
			// fresh：Human 的「换新团队会话」——丢掉当前 PMO 句柄，不续接旧会话、直接新建。
			const ready = hosts.get(projectId);
			if (options.fresh !== true && ready !== undefined) return ready;
			await repairArchivedHosts();
			let pending = hostPromises.get(projectId);
			if (pending === undefined || options.fresh === true) {
				const project = projectRuntime.service.state.projects?.[projectId];
				const cwd = typeof project?.workspacePath === 'string' ? project.workspacePath.trim() : '';
				if (cwd === '') {
					throw Object.assign(new Error('the project has no workspace; set one before the team can work'), { code: 'E_WORKSPACE_REQUIRED' });
				}
				// Publish the replacement promise before awaiting the previous handle.
				// A concurrent wake must not resume the old parent during renewal.
				const previous = pending;
				hosts.delete(projectId);
				const replace = async () => {
					if (!previous) return;
					const old = await previous.catch(() => null);
					if (old) {
						try { await withMemberStart(memberStarts, 'retire', () => old.dispose?.(), { releaseOnStart: true }); }
						catch (error) { if (error?.code === 'E_PROJECT_PAUSED') await old.dispose?.(); }
					}
				};
				const startParent = async () => {
					const value = await ensureHostAgent({
						agents: serviceOf(ctx, 'agents'),
						agentDefaultModel: serviceOf(ctx, 'agentDefaultModel'),
						workspaceRegistry: serviceOf(ctx, 'workspaceRegistry'),
						sessions: serviceOf(ctx, 'sessions'),
						cwd,
						resumeSessionId: options.fresh === true ? null : projectRuntime.service.state.hostSessionId,
					});
					// 卸载后才完成的父代理：句柄不能留在进程里，也不能写账本。
					if (disposed) {
						try { await value.dispose?.(); } catch { /* already gone */ }
						diag.append({ ev: 'host.created.after-dispose', projectId, sessionId: value.sessionId ?? null });
						fail(ERRORS.INVALID_STATE, '插件已卸载。');
					}
					// 落账（只落本项目）：它决定冷恢复与 sendMessage 的 parent；换了 PMO 时 fold
					// 会把旧 PMO 下的成员标为 routeStale，下次唤醒在新 PMO 下重建。
					if (projectRuntime.service.state.hostSessionId !== value.sessionId) {
						try {
							await projectRuntime.service.bindHostSession(value.sessionId, projectId);
						} catch (error) {
							diag.append({ ev: 'host.bind.fail', projectId, sessionId: value.sessionId, message: error?.message ?? String(error) });
							if (project.blueprint) {
								try { await value.dispose?.(); } catch { /* already gone */ }
								throw error;
							}
						}
					}
					// 归入项目工作区并命名：否则 DSH 侧栏里它是「未分组 / 未命名」，成员子会话跟着它。
					await attachMemberWorkspace(projectRuntime, value.sessionId);
					if (disposed || hostPromises.get(projectId) !== pending) {
						try { await value.dispose?.(); } catch { /* already gone */ }
						fail(ERRORS.INVALID_STATE, '主会话已换新或插件已卸载。');
					}
					titleSession(value.sessionId, pmoSessionTitle(projectNameOf(projectRuntime)), projectId);
					diag.append({ ev: 'host.ready', projectId, sessionId: value.sessionId, created: value.created === true, resumed: value.resumed === true });
					hosts.set(projectId, value);
					markConcurrency(projectId);
					deferredWakes.bindRoot(projectId, value.agent);
					deferredWakes.fillAvailable(value.agent, treeCapacity.read(value.agent, serviceOf(ctx, 'subagents')).remainingSlots);
					return value;
				};
				pending = replace().then(() => withMemberStart(memberStarts, 'parent', startParent)).catch((error) => {
					if (hostPromises.get(projectId) === pending) hostPromises.delete(projectId);
					throw error;
				});
				hostPromises.set(projectId, pending);
			}
			return pending;
		};
		const heapBusy = { code: 'E_PROJECT_PAUSED', message: 'DSH 内存紧张，已暂停创建成员会话。请等内存恢复后重试。' };
		const activateMember = async (body, projectRuntime, beforeDelivery, inOrder, taskId, stillNeeded) => {
			if (heap.active) return { error: heapBusy, status: 409 };
			const project = projectRuntime.service.state.projects?.[projectRuntime.id];
			if (project?.blueprint && !blueprintGuardReady) return { error: { code: 'E_RUNTIME_UNAVAILABLE', message: '宿主未注册首发试跑工具门禁' }, status: 503 };
			const member = projectRuntime.service.state.members?.[body.payload?.memberId];
			if (member === undefined) return { error: { code: 'E_NOT_FOUND', message: 'member not found' }, status: 404 };
			if (member.status === 'retired') return { error: { code: 'E_INVALID_STATE', message: 'member is retired' }, status: 409 };
			if (member.status === 'running' && body.payload?.force !== true) return { error: { code: 'E_INVALID_STATE', message: 'member is already running' }, status: 409 };
			// 无目录项目 fail-closed：成员绝不落到宿主默认目录或插件数据目录
			// （projectCwd 的 dir 兜底）里执行。显式判工作目录，不吃兜底。
			// 先于 reseat 释放旧句柄——否则无目录的 force 会先杀句柄再 409。
			const effectiveDir = memberWorkspace(member, projectRuntime);
			if (effectiveDir === '') {
				diag?.append({ ev: 'activate.reject', projectId: projectRuntime.id, memberId: member.id, code: 'E_WORKSPACE_REQUIRED' });
				return {
					error: {
						code: 'E_WORKSPACE_REQUIRED',
						message: 'this Project has no workspace yet; set a workspace directory before activating members',
					},
					status: 409,
				};
			}
			// 会话重建（reseat）：成员已有会话且本次为 force 时，先释放旧会话的
			// activation（插件只持有 startActivation 的回执，冷恢复归 manager），旧 DSH 会话本体由宿主持
			// 久管理，插件不再持有或唤醒它；新会话落在当前项目工作目录。这是
			// 修复历史"账本目录兜底 cwd"游离会话的唯一路径（会话 cwd 创建时
			// 钉死，resume 不覆盖，DSH 不提供原地改 cwd 的 API）。
			const staleId = typeof member.sessionId === 'string' && member.sessionId !== '' && body.payload?.force === true
				? member.sessionId
				: null;
			const subagents = serviceOf(ctx, 'subagents');
			const sessions = serviceOf(ctx, 'sessions');
			const permissionPresets = serviceOf(ctx, 'permissionPresets');
			const sandboxPolicy = serviceOf(ctx, 'sandboxPolicy');
			if (subagents === undefined || sessions === undefined || permissionPresets === undefined || sandboxPolicy === undefined) {
				diag?.append({ ev: 'activate.reject', projectId: projectRuntime.id, memberId: member.id, code: 'E_RUNTIME_UNAVAILABLE' });
				return { error: { code: 'E_RUNTIME_UNAVAILABLE', message: 'member runtime services are unavailable' }, status: 503 };
			}
			const providers = probeProviderRegistration(subagents);
			if (blocksActivation(providers)) {
				diag?.append({ ev: 'activate.reject', projectId: projectRuntime.id, memberId: member.id, code: 'E_RUNTIME_UNAVAILABLE', detail: 'no provider' });
				return { error: { code: 'E_RUNTIME_UNAVAILABLE', message: 'no subagent provider is registered' }, status: 503 };
			}
			let capacityRoot, releaseStart, started = false;
			try {
				const withModel = current => {
					if (current.config?.provider && current.config?.model) return current;
					const selection = serviceOf(ctx, 'agentDefaultModel')?.currentSelection?.();
					const provider = selection?.provider || current.config?.provider;
					const model = selection?.model || current.config?.model;
					if (!provider || !model) return null;
					return { ...current, config: { ...current.config, provider, model } };
				};
				const noModel = { error: { code: 'E_RUNTIME_UNAVAILABLE', message: 'no member or default provider/model is configured' }, status: 503 };
				let activationMember = withModel(member);
				if (!activationMember) return noModel;
				const parentInfo = await ensureParent(projectRuntime);
				capacityRoot = parentInfo.agent;
				const runtime = new MemberRuntime({
					subagents: treeCapacity.guard(subagents),
					sessions,
					permissionPresets,
					sandboxPolicy,
					agents: serviceOf(ctx, 'agents'),
					parent: parentInfo.agent,
					provider: resolveSubagentProviderName(serviceOf(ctx, 'subagents'), config?.subagentProviderName),
					preset: 'standard',
					cwd: effectiveDir,
				});
				const blueprintRole = project?.blueprint?.roles.find((role) => role.id === member.id);
				let skillContext;
				let promptMember = activationMember;
				if (blueprintRole) {
					skillContext = `\n\n${blueprintRole.prompt}`;
				} else {
					const preset = resolveTeam(talentCatalog(diag), activationMember.team ?? DEFAULT_TEAM, { diag });
					const assigned = Array.isArray(activationMember.skills) ? activationMember.skills : [];
					const summaries = await lookupHostSkills(effectiveDir);
					const talentRoots = memberCatalogDirs(activationMember, diag);
					const references = await memberHostSkillReferences(assigned, [preset.dir, ...talentRoots], summaries ?? []);
					const modelSkills = new Set(modelInvocableSkills(summaries ?? []).map((skill) => skill.name));
					promptMember = {
						...activationMember,
						skills: assigned.filter((name) => !isSkillExcluded(name) && (!references.has(name) || modelSkills.has(name))),
					};
					const dshSummaries = (summaries ?? []).filter((skill) => !assigned.includes(skill?.name) || references.has(skill.name));
					const dshSkills = formatSkillSummaries(dshSummaries, { assigned: [...references] });
					const inlineMember = { ...promptMember, skills: promptMember.skills.filter((name) => !references.has(name)) };
					const roots = summaries === null ? [...talentRoots, projectRuntime.dir] : memberSkillRoots(activationMember, projectRuntime, diag, talentRoots);
					skillContext = dshSkills + await loadSkillContext(inlineMember, roots, {
						vars: { GOAL: goalForProject(projectRuntime), PROJECT: project?.name ?? '', MEMBER: activationMember.name ?? '', WORKSPACE: effectiveDir },
						preset,
						ownerId: project?.ownerMemberId ?? project?.ownerId,
					});
				}
				// 技能准备不占创建名额。排队期间项目可能暂停、换目录或已由另一路绑定。
				const recheck = () => {
					if (stillNeeded?.() === false) return {skipped:true};
					beforeDelivery?.(projectRuntime);
					if (heap.active) return { error: heapBusy, status: 409 };
					const current = projectRuntime.service.state.members?.[member.id];
					if (!current || current.status === 'retired') return { error: { code: 'E_INVALID_STATE', message: 'member is retired' }, status: 409 };
					if (hosts.get(projectRuntime.id) !== parentInfo || current.sessionId !== member.sessionId || memberWorkspace(current, projectRuntime) !== effectiveDir ||
						projectRuntime.service.state.projects?.[projectRuntime.id]?.status === 'archived') {
						return { error: { code: 'E_CONFLICT', message: '会话或项目已变更，请刷新后重试。' }, status: 409 };
					}
					// 技能加载或并发排队期间可能又切换过模型。实际启动前取当前路由，
					// 否则新绑定会清除 routeStale，反而把旧模型固定在新会话里。
					if (current.config !== member.config) {
						activationMember = withModel(current);
						if (!activationMember) return noModel;
					}
				};
				if (inOrder) await inOrder();
				if (staleId !== null) {
					const blocked = await disposeMemberActivation(projectRuntime, member.id, 'reseat', recheck);
					if (blocked) return blocked;
				}
				releaseStart = await memberStarts.enter('start', undefined, { projectId: projectRuntime.id, memberId: member.id, taskId });
				if (disposed || !releaseStart) return { error: { code: 'E_RUNTIME', message: 'plugin is shutting down' }, status: 503 };
				const blocked = recheck();
				if (blocked) return blocked;
				// 保留发起时的成员配置（含跟随宿主默认值），与收到 childId 时的配置区分。
				const requestedRoute = projectRuntime.service.state.members[member.id].config ?? {};
				started = true;
				if (staleId !== null) diag?.append({ ev: 'member.reseat', memberId: member.id, oldSessionId: staleId, projectId: projectRuntime.id });
				const result = await runtime.activate(activationMember, {
					beforeRollback: releaseStart,
					beforeDelivery: beforeDelivery && (() => beforeDelivery(projectRuntime)),
					// #65：激活时若带着 Human 消息的图片/文件，一并放进首条消息。
					prompt: messageContent(`${memberIdentity(promptMember)}\n\n${memoryContext(projectRuntime.service.state)}${typeof body.payload?.prompt === 'string'
						? body.payload.prompt
						: '你被加入 AI Team。先读取项目简报与收件箱，再处理分配给你的任务。'}${skillContext}`, body.payload?.attachments),
				});
				let bound;
				try {
					bound = await projectRuntime.service.bindMemberSession(
						{ actor: { kind: 'human', memberId: HUMAN_ID }, projectId: projectRuntime.id },
						{ memberId: member.id, sessionId: result.childId },
						requestedRoute,
					);
				} catch (error) {
					releaseStart();
					try { await result.activation.dispose?.(); } catch { /* already gone */ }
					throw error;
				}
				// 卸载后才完成的激活：直接释放，不登记（否则句柄留在已清空的表里）。
				if (disposed) {
					try { await result.activation.dispose?.(); } catch { /* already gone */ }
					diag.append({ ev: 'member.activated.after-dispose', memberId: member.id, sessionId: result.childId });
					return { error: { code: 'E_RUNTIME', message: 'plugin is shutting down' }, status: 503 };
				}
				activations.set(result.childId, result.activation);
				await attachMemberWorkspace(projectRuntime, result.childId);
				await titleMemberSession(projectRuntime, bound.member);
				if (staleId !== null && staleId !== result.childId) await detachMemberWorkspace(projectRuntime, staleId);
				persistModelSelection(result.childId, activationMember.config, member.name);
				return {
					ok: true,
					member: bound.member,
					sessionId: result.childId,
					messageId: result.messageId,
				};
			} catch (error) {
				// 并发场景：激活进行中成员被退役，bind 会以 retired 拒绝。这里若无条件
				// failMember，会把 retired 覆写成 failed——退役是终态，之后 member.bind
				// 还能把成员复活。所以只对仍在册的成员记失败。
				if (error?.code === 'E_PROJECT_PAUSED') return { error: { code: error.code, message: error.message }, status: 409 };
				const currentStatus = projectRuntime.service.state.members?.[member.id]?.status;
				// 超过宿主并发上限：不是成员失败——记 failed 会让 waker 再也不叫它（团队超过 8 人时第 9 位
				// 首次激活就会被永久搁置）。保持原状态，唤醒路径会把它排进 deferredWakes 的 capacity 队列。
				if (isCapacityError(error)) {
					treeCapacity.record(capacityRoot, error);
					diag.append({ ev: 'member.activate.capacity', memberId: member.id, projectId: projectRuntime.id, message: error?.message ?? String(error) });
				} else if (currentStatus !== 'retired') {
					try {
						await projectRuntime.service.failMember(
							{ actor: { kind: 'human', memberId: HUMAN_ID }, projectId: projectRuntime.id },
							{ memberId: member.id, reason: `${error.code ?? 'E_RUNTIME'}: ${error.message ?? error}` },
						);
					} catch { /* member may already be gone */ }
				} else {
					diag.append({ ev: 'member.activate.aborted', memberId: member.id, projectId: projectRuntime.id, reason: 'member retired during activation' });
				}
				return { error: { code: error.code ?? 'E_RUNTIME', message: error.message ?? String(error) }, status: 409 };
			} finally {
				releaseStart?.(started);
			}
		};
		let attachRuntime = null;
		const currentRuntime = () => projectRuntime(booted?.activeProjectId) ?? booted?.runtime ?? null;
		const snapshot = (runtime = currentRuntime()) => ({
			rev: runtime?.ledger?.head?.seq ?? 0,
			generatedAt: Date.now(),
			board: runtime?.service?.board(runtime.id),
			quadrants: runtime?.service?.quadrants(runtime.id),
		});
		// #166: a fresh project accepts chat before it has a cwd. Park the existing
		// durable queue until setup completes instead of waiting for a 10-minute retry.
		const holdQueue = runtime => paused(runtime) || !projectWorkspace(runtime);
		const syncQueue = runtime => deferredWakes.setPaused(runtime.id, holdQueue(runtime), !heap.active && !!projectWorkspace(runtime));
		// Read-only. Opening an idle project must not create a parent Agent or run a model.
		function concurrencySnapshot(runtime) {
			const id = runtime.id;
			const slots = treeCapacity.snapshot(hosts.get(id)?.agent, serviceOf(ctx, 'subagents'));
			const queue = deferredWakes.memberQueue(id);
			const seen = new Set(queue.map(row => row.memberId));
			for (const row of memberStarts.memberQueue(id)) {
				if (seen.has(row.memberId)) continue;
				seen.add(row.memberId);
				queue.push(row);
			}
			return { ...slots, running: slots.running ?? 0, queue, paused: holdQueue(runtime) };
		}
		// 只发失效通知，避免消息正文进入项目级事件流。客户端只重读正在看的成员。
		function notifyMemberHistory(projectId, memberId) {
			for (const client of sseClients) {
				if (client.projectId !== projectId) continue;
				if (client.res.writableEnded || client.res.destroyed) { memberStarts.disconnect(client); continue; }
				try {
					client.res.write('event: member-history\ndata: ' + JSON.stringify({ memberId }) + '\n\n');
				} catch { memberStarts.disconnect(client); }
			}
		}
		function sendConcurrency(client, data) {
			if (client.res.writableEnded || client.res.destroyed) return memberStarts.disconnect(client);
			if (client.concurrency === data) return;
			try {
				client.res.write('event: concurrency\ndata: ' + data + '\n\n');
				client.concurrency = data;
			} catch { memberStarts.disconnect(client); }
		}
		// Queue changes can occur without a ledger event. Only send a small
		// delta to this project's viewers and coalesce bursts of child starts.
		const concurrencyFrames = new Map();
		function markConcurrency(id) {
			if (disposed || !sseClients.size || concurrencyFrames.has(id)) return;
			const timer = setTimeout(() => {
				concurrencyFrames.delete(id);
				const runtime = projectRuntime(id);
				if (!runtime || disposed) return;
				let data;
				for (const client of sseClients) {
					if (client.projectId !== id) continue;
					data ??= JSON.stringify(concurrencySnapshot(runtime));
					sendConcurrency(client, data);
				}
			}, 80);
			timer.unref?.();
			concurrencyFrames.set(id, timer);
		}
		function syncDispatch(runtime) {
			queueReviews(runtime);
			markConcurrency(runtime.id);
			const held = holdQueue(runtime);
			if (!syncQueue(runtime) || held) return;
			if (needsRouteRepair.has(runtime.id)) reconcileRoutes(runtime);
			tickBackgroundWork(runtime, true);
		}
		attachRuntime = (runtime) => {
			runtime.service.attachmentStore = () => serviceOf(ctx,'attachments');
			syncQueue(runtime);
			deferredWakes.attach(runtime.id, deferredWakeStore(runtime.dir), () => runtime.ledger.events);
			runtime.ledger.onEvent = (event) => {
				broadcast(event, runtime);
				if ((event.type === 'wake/delivered' || event.type === 'wake/failed') && event.payload?.directSeq) {
					notifyMemberHistory(runtime.id, event.payload.memberId);
				}
				if (/^(?:member\/|project\/(?:member-|owner|workspace|roster)|task\/(?:submitted|accepted|changes-requested|released|cancelled|deleted|assigned|reassigned|reopened|taken-over)|review\/(?:accepted|changes-requested|human_self_accept))/.test(event.type)) queueReviews(runtime);
				if (BLUEPRINT_ADVANCE_EVENTS.has(event?.type)) void advanceBlueprint(runtime);
				if (event?.type === 'project/run-state') syncDispatch(runtime);
				if (event?.type === 'project/workspace-changed') syncQueue(runtime);
				const decision = event?.type === 'inbox/item-created' ? event.payload?.ref : null;
				if (!heap.active && ((decision?.blueprintDecision === true && decision.humanOnly === false)
					|| (event?.type === 'project/pmo-updated' && event.payload.pmoAuto === true && runtime.service.state.projects?.[runtime.id]?.blueprint))) {
					void runtime.service.autoAnswerDecisions(runtime.id).catch((error) => {
						diag.append({ ev: 'blueprint.decision.fail', projectId: runtime.id, message: error?.message ?? String(error) });
					});
				}
				if (ACCEPTANCE_ACTIVITY.get(event.type) === 'accepted' && typeof event.payload?.taskId === 'string') {
					void dispatchPending(runtime, Object.values(runtime.service.state.tasks), Date.now(), event.payload.taskId).catch(error => {
						diag.append({ ev: 'pmo.dispatch.fail', projectId: runtime.id, message: error.message });
					});
				}
				const actorId = event?.actor?.kind === 'agent' ? event.actor.memberId : undefined;
				void wakeFromResult(runtime, { event }, actorId === undefined ? {} : { agentId: actorId }).catch((error) => {
					diag.append({ ev: 'wake.plan.fail', projectId: runtime.id, eventType: event?.type ?? null, message: error?.message ?? String(error) });
					console.warn('[ai-team] event wake planner failed:', error?.message ?? error);
				});
			};
		};
		let disposePermissionGuard = () => {};
		ready.then((value) => {
			if (value !== null && value !== undefined) {
				for (const runtime of value.runtimes.values()) attachRuntime(runtime);
				if (tools?.guard) {
					const allMembers = {
						get state() {
							const members = {};
							for (const runtime of booted?.runtimes?.values() ?? []) {
								Object.assign(members, runtime.service.state.members ?? {});
							}
							return { members };
						},
					};
					disposePermissionGuard = tools.guard(createMemberPermissionGuard({
						service: allMembers,
						permissionPresets: serviceOf(ctx, 'permissionPresets'),
						sandboxPolicy: serviceOf(ctx, 'sandboxPolicy'),
					})) ?? (() => {});
				}
				// A restart is an explicit lifecycle event: resume unfinished Tasks
				// once per Project, without timers or periodic polling.
				for (const runtime of value.runtimes.values()) {
					void advanceBlueprint(runtime);
					queueReviews(runtime);
					void wakeFromResult(runtime, { event: { type: 'team/startup' } }, {}).catch((error) => {
						diag.append({ ev: 'wake.plan.fail', projectId: runtime.id, eventType: 'team/startup', message: error?.message ?? String(error) });
						console.warn('[ai-team] startup wake planner failed:', error?.message ?? error);
					});
				}
			}
		}).catch(() => {});
		const broadcastNow = (event, runtime = currentRuntime()) => {
			if (runtime === null || runtime === undefined) return;
			const payload = {
				...snapshot(runtime),
				projectId: runtime.id,
				type: 'change',
				event: event === undefined ? null : { id: event.id, type: event.type, seq: event.seq },
			};
			const frame = `event: change\ndata: ${JSON.stringify(payload)}\n\n`;
			for (const client of sseClients) {
				if (client.projectId !== runtime.id) continue;
				if (client.res.writableEnded || client.res.destroyed) {
					memberStarts.disconnect(client);
					continue;
				}
				try {
					client.res.write(frame);
				} catch {
					memberStarts.disconnect(client);
				}
			}
		};
		// 合帧：一条 wake 链会连发 2-4 条账本事件，每条都全量重算 board+quadrants
		// 并整帧广播是平方级放大。按 Project 250ms 窗口合并为一次快照帧；
		// 帧内 event 取窗口最后一条（客户端 toast 仍有通知，rev 守卫保证幂等）。
		const pendingFrames = new Map();
		const broadcast = (event, runtime = currentRuntime()) => {
			if (runtime === null || runtime === undefined) return;
			markConcurrency(runtime.id);
			const queued = pendingFrames.get(runtime.id);
			if (queued !== undefined) {
				queued.lastEvent = event ?? queued.lastEvent;
				return;
			}
			const entry = { runtime, lastEvent: event ?? null };
			pendingFrames.set(runtime.id, entry);
			entry.timer = setTimeout(() => {
				pendingFrames.delete(runtime.id);
				broadcastNow(entry.lastEvent ?? undefined, entry.runtime);
			}, 250);
			entry.timer.unref?.();
		};

		const projectCreations = new Map();
		// 蓝图确认和普通新建共用在途请求。项目登记完成后，重试由持久化记录接管。
		function createOnce(key, fingerprint, start) {
			const pending = projectCreations.get(key);
			if (pending) {
				if (pending.fingerprint !== fingerprint) fail(ERRORS.CONFLICT, '同一次创建请求的内容已变化', { status: 409 });
				return pending.runtimePromise;
			}
			const runtimePromise = start().finally(() => projectCreations.delete(key));
			projectCreations.set(key, { fingerprint, runtimePromise });
			return runtimePromise;
		}
		const projectOperations = new Set();
		function trackProjectOperation(operation) {
			const settled = () => projectOperations.delete(operation);
			projectOperations.add(operation);
			operation.then(settled, settled);
			return operation;
		}
		function activateProject(projectId, input) {
			return trackProjectOperation(activateProjectRuntime(projectId, input));
		}
		async function activateProjectRuntime(nextProjectId, { name, goal, workspacePath = '', teamPreset = null, blueprint = null, pmoAuto = true, firstTask, kickoffGoals, creationReceipt }) {
			await ready;
			if (disposed || booted === null) throw new Error('team ledger is unavailable');
			let next = projectRuntime(nextProjectId);
			if (next === null) {
				const resumeInitialRoster = !booted.registry.list().some(({ id }) => id === nextProjectId);
				next = await ProjectRuntime.open({
					persistence: () => sessionReader,
					rootDir: booted.dataDir,
					projectId: nextProjectId,
					projectName: name,
					projectGoal: goal,
					workspacePath,
					diag,
					pmoMaxRounds: config.pmoMaxRounds,
					teamPreset: blueprint ? null : teamPreset ?? teamPresetFor(config, diag),
					resumeInitialRoster,
					blueprint,
					pmoAuto,
				});
				// 登记后工作台和启动恢复才可见。先落地确认过的成员和首发任务。
				try {
					if (firstTask) await next.seedFirstTask(kickoffGoals);
					booted.registry.add({ id: nextProjectId, name, goal, workspacePath, creationReceipt });
				} catch (error) {
					await next.close();
					throw error;
				}
				next.service.inTurn = id => turnsInFlight.has(id);
				booted.runtimes.set(nextProjectId, next);
				if (!disposed) attachRuntime(next);
				diag.append({ ev: 'project.create', id: nextProjectId, team: teamPreset?.id ?? null });
			}
			booted.registry.setActive(nextProjectId);
			booted = {
				...booted,
				runtime: next,
				activeProjectId: nextProjectId,
				ledger: next.ledger,
				service: next.service,
			};
			if (!disposed) {
				const event = firstTask ? next.firstTaskEvent() : undefined;
				if (event) next.ledger.onEvent?.(event);
				else broadcast(undefined, next);
			}
			return next;
		}
		async function disposeMemberActivation(runtime, memberId, reason, recheck) {
			const sessionId = runtime.service.state.members?.[memberId]?.sessionId;
			if (closingSessions.has(sessionId)) return closingSessions.get(sessionId);
			const activation = activations.get(sessionId);
			if (activation === undefined) return;
			// dispose() waits for tools in this turn. Some tools need their own
			// queue slot, so only schedule the call, never hold a slot until idle.
			const stop = withMemberStart(memberStarts, 'retire', async () => {
				const blocked = recheck?.();
				if (blocked) return blocked;
				if (activations.get(sessionId) !== activation) return;
				activations.delete(sessionId);
				try { await activation.dispose?.(); } catch { /* already gone */ }
				diag.append({ ev: 'member.activation.disposed', memberId, sessionId, reason });
			}, { releaseOnStart: true });
			closingSessions.set(sessionId, stop);
			try { return await stop; } finally { closingSessions.delete(sessionId); }
		}

		const sessionProjectAccess = {
			async runtimes() {
				await ready;
				if (disposed || booted === null) fail(ERRORS.INVALID_STATE, '文渊阁账本尚未就绪。');
				return booted.runtimes.values();
			},
			isAvailable: (runtime) => !disposed && projectRuntime(runtime.id) === runtime
				&& !peopleProjectIsArchived(booted.registry.list().find(({ id }) => id === runtime.id), runtime),
			actor: { kind: 'human', memberId: HUMAN_ID },
		};
		const nativeTeamCommand = sessionTeamCommand({
			prepare(input) {
				const project = projectInput(input);
				const catalog = talentCatalog(diag);
				let chosenTeam = input.team;
				let matchedTerms;
				if (input.recommend) {
					const candidates = matchTeamPresets(catalog, project.goal);
					diag.append({ ev: 'session.team.recommendation', candidates: candidates.map(({ id, terms }) => ({ id, terms })) });
					if (candidates.length !== 1) {
						const hint = `请用 /ai-team ${input.action} --team 预设ID 目标 指定团队。`;
						const summary = candidates.map(({ name, id, terms }) => `- ${name}（${id}） · ${terms.join('、')}`).join('\n');
						fail(ERRORS.INVALID_ARGUMENT, summary ? `目标对应多个团队。${hint}\n${summary}` : `目标中缺少明确的团队线索。${hint}`);
					}
					chosenTeam = candidates[0].id;
					matchedTerms = candidates[0].terms;
				}
				const teamPreset = teamPresetFor(config, diag, chosenTeam, catalog);
				const { preset, suggestions, added } = suggestTeamSupplements(catalog, teamPreset, project.goal, input.requestedMembers);
				if (suggestions.length > 0) {
					diag.append({
						ev: 'session.team.supplements', preset: teamPreset.id, requestedMembers: input.requestedMembers,
						candidates: suggestions.map(({ id, terms }) => ({ id, terms })),
						added: added.map(({ member }) => member.talent.id),
					});
				}
				return { ...project, teamPreset: preset, matchedTerms, suggestions, supplements: added };
			},
			async create(id, input) {
				const runtime = await activateProject(id, { ...input, pmoAuto: false });
				const taskId = input.firstTask ? runtime.firstTaskEvent()?.payload.taskId : undefined;
				return { project: runtime.service.state.projects[id], task: taskId ? runtime.service.state.tasks[taskId] : undefined };
			},
			prepareRoster: createSessionRoster({
				...sessionProjectAccess,
				catalog: () => talentCatalog(diag),
				disposeMemberActivation,
			}),
			prepareTasks: createSessionTasks(sessionProjectAccess),
			diag,
		});
		const registerSessionCommand = (scoped) => {
			const registry = serviceOf(scoped, 'commands');
			if (typeof registry?.register !== 'function') return () => {};
			const unregister = registry.register({
				...nativeTeamCommand,
				handler: (input) => trackProjectOperation(nativeTeamCommand.handler(input)),
			});
			diag.append({ ev: 'session.team.command.registered' });
			return unregister;
		};
		const commandScope = typeof ctx.inject === 'function'
			? ctx.inject(['commands'], (scoped) => scoped.effect(() => registerSessionCommand(scoped), 'ai-team: session command'))
			: null;
		const disposeSessionCommand = commandScope === null ? registerSessionCommand(ctx) : () => commandScope.dispose();

		const dispose = webServer.register({
			kind: 'prefix',
			path: '/ai-team',
			auth: 'required',
			handler: async (req, res, peer) => {
				try {
					// 0.2.3 的 WebServer 从宿主认证作用域传入 Peer；0.2.2 由 Connection 检查。
					let rejection = 503;
					if (peer) {
						const aborted = peer.signal?.aborted;
						if (typeof aborted === 'boolean') rejection = aborted ? 401 : undefined;
					} else {
						const connection = serviceOf(ctx, 'connection');
						if (typeof connection?.requestRejection === 'function') {
							rejection = connection.requestRejection(req);
						}
					}
					if (rejection !== undefined) {
						const status = rejection === 401 || rejection === 403 ? rejection : 503;
						diag.append({ ev: 'http.rejected.fail', status, method: req.method, path: String(req.url ?? '').split('?')[0], origin: req.headers?.origin ?? null });
						if (status === 503) return send(res, { error: { code: 'E_TRUST_FENCE_UNAVAILABLE', message: 'connection service is unavailable' } }, status);
						return send(res, { error: { code: status === 401 ? 'E_UNAUTHENTICATED' : 'E_FORBIDDEN', message: 'request rejected by the connection trust fence' } }, status);
					}
					const url = new URL(req.url, 'http://local');
					await ready;
					if (booted === null) {
						return send(res, {
							error: { code: 'BOOT_FAILED', message: 'team ledger is unavailable', details: bootError?.message ?? null },
						}, 503);
					}

					if (req.method === 'POST' && url.pathname === '/ai-team/api/session-frame') {
						const frame = await readJson(req, 256);
						return send(res, { acknowledged: memberStarts.acknowledge(frame?.id) });
					}
					if (url.pathname === '/ai-team/api/prompts') {
						res.setHeader('cache-control','no-store');
						if (req.method === 'GET') return send(res,prompts.snapshot());
						if (req.method === 'POST') {
							const body = await readJson(req,160_000);
							const previous = prompts.values;
							const saved = prompts.save(body);
							if (previous.prediction !== saved.values.prediction || previous.advice !== saved.values.advice) {
								suggestForSession.setPrompts(saved.values);
								for (const id of intentListeners.keys()) notifyComposer(id,null);
							}
							return send(res,saved);
						}
					}
					if (req.method === 'GET' && url.pathname === '/ai-team/api/skills-debug') {
						// Developer diagnostic; gated like the test.* hooks so production
						// does not expose the installed skill inventory.
						if (process.env.DSH_AI_TEAM_TEST !== '1') {
							return send(res, { error: { code: 'E_FORBIDDEN', message: 'debug endpoint is disabled' } }, 403);
						}
						const variants = {};
						for (const [label, options] of [
							['none', {}],
							['repo', { cwd: process.cwd() }],
							['data', { cwd: booted.dataDir }],
						]) {
							try {
								variants[label] = (await skillsService.list(options)).map((skill) => skill.name);
							} catch (error) {
								variants[label] = [error?.message ?? String(error)];
							}
						}
						return send(res, {
							variants,
							get: await skillsService.get('distilly', {}).then((skill) => skill?.name ?? null).catch(() => null),
						});
					}
					if (url.pathname === '/ai-team/api/host-skills' && (req.method === 'GET' || req.method === 'POST')) {
						const projectId = url.searchParams.get('project');
						const memberId = url.searchParams.get('member');
						if (projectId === null && memberId !== null) return send(res, { error: { code: 'E_INVALID_ARGUMENT', message: 'project is required with member' } }, 400);
						const importing = req.method === 'POST';
						let workspace = null;
						let targetRoot = projectId === null ? 'user-dsh' : null;
						if (projectId !== null) {
							const runtime = projectRuntime(projectId);
							if (runtime === null) return send(res, { error: { code: 'NOT_FOUND', message: 'project not found' } }, 404);
							if (importing && runtime.service.state.projects?.[projectId]?.status === 'archived') {
								return send(res, { error: { code: 'E_PROJECT_ARCHIVED', message: 'This project is archived.' } }, 409);
							}
							const member = memberId === null ? undefined : runtime.service.state.members?.[memberId];
							if (memberId !== null && member?.kind !== 'agent') return send(res, { error: { code: 'NOT_FOUND', message: 'member not found' } }, 404);
							workspace = memberWorkspace(member, runtime) || null;
							if (workspace !== null && isAbsolute(workspace)) {
								try {
									const canonical = await realpath(workspace);
									if ((await stat(canonical)).isDirectory()) {
										workspace = canonical;
										targetRoot = 'project-dsh:' + canonical;
									}
								} catch (error) {
									diag.append({ ev: 'skill.workspace.fail', projectId, workspace, message: error?.message ?? String(error) });
								}
							}
						}
						// Give the personal view an explicit cwd so the fallback provider cannot adopt the host's startup project.
						const cwd = workspace ?? dshHome();
						if (importing && targetRoot === null) {
							return send(res, { error: { code: 'E_SKILL_WORKSPACE_REQUIRED', message: 'Set an existing workspace for this project or member.' } }, 400);
						}
						const summaries = await lookupHostSkills(cwd, {
							requireRegistry: true, refresh: url.searchParams.get('refresh') === '1',
						});
						if (summaries === null) return send(res, { error: { code: 'E_RUNTIME_UNAVAILABLE', message: 'DSH skill catalog is unavailable' } }, 503);
						if (importing) {
							let confirming = false;
							try {
								const payload = await readJson(req, MAX_SKILL_IMPORT_REQUEST_BYTES);
								const source = projectId === null ? 'user-dsh' : 'project-dsh';
								const installedNames = new Set(summaries.filter((item) => item.source === source).map((item) => item.name));
								const skill = await installSkillPack(payload, {
									baseDir: cwd,
									project: projectId !== null,
									installedNames,
									async confirm({ name, path }) {
										confirming = true;
										// 子工作区可能处于宿主监视根的下一层。主动刷新，再确认胜出的路径。
										const updated = await lookupHostSkills(cwd, { requireRegistry: true, refresh: true });
										const item = modelInvocableSkills(updated ?? []).find((entry) => entry.name === name && entry.source === source);
										const loadedPath = typeof item?.path === 'string' ? await realpath(item.path).catch(() => null) : null;
										if (loadedPath === null || relative(path, loadedPath) !== '') {
											throw Object.assign(new Error('DSH did not resolve the imported skill in the selected scope.'), {
												code: 'E_SKILL_NOT_VISIBLE', status: 409, details: { name },
											});
										}
										return { name, description: item.description ?? '', source };
									},
								});
								diag.append({ ev: 'skill.import', projectId, memberId, workspace, name: skill.name, source: skill.source });
								return send(res, { skill }, 201);
							} catch (error) {
								if (confirming) disposeSkillProvider.invalidate?.();
								const status = error?.status ?? (error instanceof SyntaxError ? 400 : 500);
								const code = error?.code && error?.status ? error.code : 'E_SKILL_IMPORT';
								diag.append({ ev: 'skill.import.fail', projectId, memberId, workspace, code, status, message: error?.message ?? String(error) });
								const message = status === 500 ? 'Could not save the package to the DSH skill directory.' : error.message;
								return send(res, { error: { code, message, details: error.details } }, status);
							}
						}
						const skills = modelInvocableSkills(summaries)
							.filter((skill) => workspace !== null || !skill.source?.startsWith('project-'))
							.map((skill) => ({ name: skill.name, description: skill.description ?? '', source: skill.source ?? '' }));
						diag.append({ ev: 'skill.catalog', projectId, memberId, workspace, targetRoot, count: skills.length });
						return send(res, { skills, workspace, targetRoot });
					}
					// 人才市场：「添加成员」弹窗里可招聘的人才（用户自建优先于内置）。
					if (req.method === 'GET' && url.pathname === '/ai-team/api/talents') {
						return send(res, { talents: listTalents(talentCatalog(diag)) });
					}
					// 第 3 步：官方在线人才库。状态 / 同步（npmmirror → jsDelivr，逐文件 sha256 校验后整体替换）/ 清除（退回内置）。
					// 头像：运行时从 npm 取来的 @suifei/hash-avatar 在本机出 SVG。界面地址带库版本（v=），
					// 同版本同参同图，可长缓存；库换版本地址就变。库还没就绪回 503，界面退回首字母。
					if (req.method === 'GET' && url.pathname === '/ai-team/api/avatar/meta') {
						const lib = await avatarLib.ready(Number(url.searchParams.get('wait') ?? 0) || 0);
						return send(res, { package: AVATAR_PACKAGE, version: lib?.version ?? null, contract: lib?.contract ?? null, syncedAt: lib?.syncedAt ?? null, ready: lib !== null, options: avatarOptions(lib) });
					}
					if (req.method === 'GET' && url.pathname === '/ai-team/api/avatar.svg') {
						await avatarLib.ready();
						const q = url.searchParams;
						const svg = renderAvatarSvg(q.get('name') ?? '', { gender: q.get('gender'), age: q.get('age'), race: q.get('race'), art: q.get('art'), size: q.get('size') });
						if (svg === null) return send(res, { error: { code: 'E_UNAVAILABLE', message: `${AVATAR_PACKAGE} 还没取到（离线或镜像不可达）` } }, 503);
						res.statusCode = 200;
						res.setHeader('content-type', 'image/svg+xml; charset=utf-8');
						res.setHeader('cache-control', q.get('v') ? 'private, max-age=31536000, immutable' : 'private, max-age=3600');
						res.setHeader('x-content-type-options', 'nosniff');
						return res.end(svg);
					}
					if (req.method === 'GET' && url.pathname === '/ai-team/api/catalog') {
						return send(res, { package: CATALOG_PACKAGE, official: publicOfficial(officialStatus(dshHome())) });
					}
					if (req.method === 'POST' && url.pathname === '/ai-team/api/catalog/sync') {
						const body = await readJson(req);
						try {
							const result = await syncOfficialCatalog({ dshHome: dshHome(), pluginVersion: VERSION, force: body?.force === true });
							diag?.append({ ev: 'catalog.sync', updated: result.updated, version: result.version, previous: result.previous ?? null, files: result.files ?? null, mirror: result.mirror ?? null });
							return send(res, { ok: true, ...result, official: publicOfficial(officialStatus(dshHome())) });
						} catch (error) {
							diag?.append({ ev: 'catalog.sync.fail', message: error.message });
							return send(res, { error: { code: 'E_UPSTREAM', message: error.message }, official: publicOfficial(officialStatus(dshHome())) }, 502);
						}
					}
					if (req.method === 'POST' && url.pathname === '/ai-team/api/catalog/clear') {
						clearOfficialCatalog(dshHome());
						diag?.append({ ev: 'catalog.clear' });
						return send(res, { ok: true, official: null });
					}
					// 团队列表（新建项目选团队、组队面板）；defaultTeam 是插件设置里的默认团队。
					if (req.method === 'GET' && url.pathname === '/ai-team/api/teams') {
						return send(res, { teams: listTeams(talentCatalog(diag)), defaultTeam: config?.teamPreset || DEFAULT_TEAM, blueprintUseCases });
					}
					// 组队：从人才里挑人建一个用户团队（只写用户根；新建撞名加序号，改写需 overwrite）。
					if (req.method === 'POST' && url.pathname === '/ai-team/api/teams') {
						const body = await readJson(req);
						const cat = talentCatalog(diag);
						let id = talentIdFrom(body?.id) || talentIdFrom(body?.name);
						if (id === '' && typeof body?.name === 'string' && body.name.trim() !== '') id = 'team-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
						if (id === '') return send(res, { error: { code: 'E_INVALID_ARGUMENT', message: '团队需要一个名字' } }, 400);
						if (body?.overwrite !== true) id = uniqueTeamId(cat, id);
						try {
							const saved = writeTeam(userCatalogDir(dshHome()), id, body ?? {}, cat);
							diag?.append({ ev: 'team.write', id, members: saved.members.length });
							return send(res, { ok: true, team: listTeams(talentCatalog(diag)).find((entry) => entry.id === id) });
						} catch (error) {
							return send(res, { error: { code: 'E_INVALID_ARGUMENT', message: error.message } }, 400);
						}
					}
					if (req.method === 'POST' && url.pathname === '/ai-team/api/teams/delete') {
						const body = await readJson(req);
						const entry = talentCatalog(diag).teams.get(talentIdFrom(body?.id ?? ''));
						if (entry === undefined) return send(res, { error: { code: 'NOT_FOUND', message: 'team not found' } }, 404);
						if (entry.source !== 'user') return send(res, { error: { code: 'E_READONLY', message: '内置 / 在线团队只读，不能删除' } }, 409);
						deleteTeam(userCatalogDir(dshHome()), entry.id);
						diag?.append({ ev: 'team.delete', id: entry.id });
						return send(res, { ok: true });
					}
					// 「存为人才」草稿：按成员此刻的岗位、职责（与激活同一判定）、性格、模型与技能生成；标出每份技能找不找得到。
					const talentDraftRoute = url.pathname.match(/^\/ai-team\/api\/projects\/([^/]+)\/members\/([^/]+)\/talent-draft$/);
					if (req.method === 'GET' && talentDraftRoute !== null) {
						const runtime = projectRuntime(decodeURIComponent(talentDraftRoute[1]));
						const member = runtime?.service?.state?.members?.[decodeURIComponent(talentDraftRoute[2])];
						if (member === undefined || member.kind !== 'agent') return send(res, { error: { code: 'NOT_FOUND', message: 'member not found' } }, 404);
						const project = runtime.service.state.projects?.[runtime.id];
						const draft = talentFromMember(member, skillKindForMember(member, { ownerId: project?.ownerMemberId ?? project?.ownerId }));
						const teamDir = resolveTeam(talentCatalog(diag), member.team ?? DEFAULT_TEAM, { diag }).dir;
						const talentRoots = memberCatalogDirs(member, diag);
						const roots = [teamDir, ...memberSkillRoots(member, runtime, diag, talentRoots)];
						const summaries = draft.skills.length > 0 ? await lookupHostSkills(memberWorkspace(member, runtime) || dshHome()) : [];
						if (summaries === null) return send(res, { error: { code: 'E_RUNTIME_UNAVAILABLE', message: 'DSH skill catalog is unavailable' } }, 503);
						const references = await memberHostSkillReferences(draft.skills, [teamDir, ...talentRoots], summaries);
						const available = new Set(modelInvocableSkills(summaries).map((skill) => skill.name));
						const skills = [];
						for (const name of draft.skills) {
							if (references.has(name)) skills.push({ name, found: available.has(name), host: true });
							else skills.push({ name, found: (await findSkillText(roots, name)) !== null });
						}
						return send(res, { draft: { ...draft, skills }, projectId: runtime.id, memberId: member.id });
					}
					// 可安装的技能清单（每个人才自带的技能），给「从已有装」挑。
					if (req.method === 'GET' && url.pathname === '/ai-team/api/skills-install') {
						return send(res, { skills: listInstallableSkills(talentCatalog(diag)) });
					}
					// 某人才自带技能的正文（预览 / fork 前读）。
					if (req.method === 'GET' && url.pathname === '/ai-team/api/skills-install/content') {
						const cat = talentCatalog(diag);
						const t = cat.talents.get(url.searchParams.get('talent') ?? '');
						if (t === undefined) return send(res, { error: { code: 'NOT_FOUND', message: 'talent not found' } }, 404);
						try {
							return send(res, { markdown: readSkillText(t.dir, url.searchParams.get('name') ?? '') });
						} catch (error) {
							return send(res, { error: { code: 'NOT_FOUND', message: error.message } }, 404);
						}
					}
					// 新建 / 覆盖一个用户自定义人才（只写用户根；内置只读）。
					if (req.method === 'POST' && url.pathname === '/ai-team/api/talents') {
						const body = await readJson(req);
						// 显式 id 优先，其次按名字派生；中文名派生为空时生成兜底 id（纯中文名也能建）。
						let id = talentIdFrom(body?.id) || talentIdFrom(body?.name);
						if (id === '' && typeof body?.name === 'string' && body.name.trim() !== '') id = 'talent-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
						if (id === '') return send(res, { error: { code: 'E_INVALID_ARGUMENT', message: '人才需要一个名字（用于生成 id）' } }, 400);
						// 新建不静默覆盖：撞了已有人才（含内置）就加序号；要改写已有的自定义人才须显式 overwrite。
						if (body?.overwrite !== true) id = uniqueTalentId(talentCatalog(diag), id);
						if (id === '') return send(res, { error: { code: 'E_INVALID_ARGUMENT', message: '找不到可用的人才 id' } }, 400);
						try {
							const saved = writeTalent(userCatalogDir(dshHome()), id, body ?? {});
							diag?.append({ ev: 'talent.write', id, source: 'user' });
							return send(res, { ok: true, talent: { id: saved.id, source: saved.source, version: saved.version, name: saved.name, role: saved.role, duty: saved.duty, category: saved.category, tags: saved.tags, description: saved.description, personality: saved.personality, skills: saved.skills, model: saved.model } });
						} catch (error) {
							return send(res, { error: { code: 'E_INVALID_ARGUMENT', message: error.message } }, 400);
						}
					}
					// 删一个用户自定义人才（只删用户根的）。
					if (req.method === 'POST' && url.pathname === '/ai-team/api/talents/delete') {
						const body = await readJson(req);
						const cat = talentCatalog(diag);
						const t = cat.talents.get(talentIdFrom(body?.id ?? ''));
						if (t === undefined) return send(res, { error: { code: 'NOT_FOUND', message: 'talent not found' } }, 404);
						if (t.source !== 'user') return send(res, { error: { code: 'E_READONLY', message: '内置 / 在线人才只读，不能删除；它只会被同名的自定义人才遮盖' } }, 409);
						deleteTalent(userCatalogDir(dshHome()), t.id);
						diag?.append({ ev: 'talent.delete', id: t.id });
						return send(res, { ok: true });
					}
					// 2c：把内置人才 fork 成可编辑副本（同 id，整个文件夹拷进用户根）。已招成员下次激活即读副本；删副本恢复内置。
					const talentForkRoute = url.pathname.match(/^\/ai-team\/api\/talents\/([^/]+)\/fork$/);
					if (req.method === 'POST' && talentForkRoute !== null) {
						const t = talentCatalog(diag).talents.get(decodeURIComponent(talentForkRoute[1]));
						if (t === undefined) return send(res, { error: { code: 'NOT_FOUND', message: 'talent not found' } }, 404);
						if (t.source === 'user') return send(res, { error: { code: 'E_CONFLICT', message: '已经是可编辑的人才了' } }, 409);
						const { forked } = forkTalent(userCatalogDir(dshHome()), t);
						diag?.append({ ev: 'talent.fork', id: t.id, forked });
						return send(res, { ok: true, forked, talent: listTalents(talentCatalog(diag)).find((x) => x.id === t.id) });
					}
					// 2c：技能「进化」入口。找到成员实际读的那份技能；在内置人才里就先 fork 人才，让技能落到可写的副本里；
					// 再私信该成员按 SkillOpt 两步走（诊断 → 只改最弱一维交 candidate → 评审官盲评 keep/revert）。
					const evolveRoute = url.pathname.match(/^\/ai-team\/api\/projects\/([^/]+)\/members\/([^/]+)\/skills\/evolve$/);
					if (req.method === 'POST' && evolveRoute !== null) {
						const body = await readJson(req);
						const runtime = projectRuntime(decodeURIComponent(evolveRoute[1]));
						const member = runtime?.service?.state?.members?.[decodeURIComponent(evolveRoute[2])];
						if (member === undefined || member.kind !== 'agent') return send(res, { error: { code: 'NOT_FOUND', message: 'member not found' } }, 404);
						let found = await findSkill(memberSkillRoots(member, runtime, diag), body?.name);
						if (found === null) return send(res, { error: { code: 'E_INVALID_ARGUMENT', message: `成员「${member.name}」没有可进化的技能 ${String(body?.name ?? '')}（岗位规程属于团队，不在这里进化）` } }, 400);
						let forked = false;
						const talent = typeof member.talent === 'string' ? talentCatalog(diag).talents.get(member.talent) : undefined;
						if (talent !== undefined && talent.source !== 'user' && found.root === talent.dir) {
							forked = forkTalent(userCatalogDir(dshHome()), talent).forked;
							found = await findSkill(memberSkillRoots(member, runtime, diag), found.name);
							if (found === null || found.root === talent.dir) return send(res, { error: { code: 'E_INTERNAL', message: 'fork 后仍找不到可写的技能副本' } }, 500);
						}
						const message = [
							`技能进化：请优化你的技能「${found.name}」，文件 ${found.path}。`,
							`1. 调用 skillopt_optimize（skillPath=${found.path}，不带 candidate）拿诊断；`,
							'2. 只针对诊断出的最弱维度改写整份 SKILL.md（保留失败分支与检查点，不超过原文 150%），再带 candidate 调一次；',
							'3. 评审官盲评后用 skillopt_jobs 查结果，好就保留、不好自动回退。只改这一个文件，不开新卡。',
						].join('\n');
						await runtime.service.dispatch({ type: 'member.message', actor: { kind: 'human', memberId: HUMAN_ID }, projectId: runtime.id, payload: { memberId: member.id, body: message } });
						diag?.append({ ev: 'talent.skill.evolve', memberId: member.id, skill: found.name, path: found.path, forked });
						return send(res, { ok: true, skill: found.name, skillPath: found.path, forked, talent: talent?.id ?? null });
					}
					// 往某用户人才装一份技能：自写（markdown）或从现成人才 fork（fromTalent + fromSkill）。
					const talentSkillRoute = url.pathname.match(/^\/ai-team\/api\/talents\/([^/]+)\/skills$/);
					if (req.method === 'POST' && talentSkillRoute !== null) {
						const body = await readJson(req);
						const cat = talentCatalog(diag);
						const t = cat.talents.get(decodeURIComponent(talentSkillRoute[1]));
						if (t === undefined) return send(res, { error: { code: 'NOT_FOUND', message: 'talent not found' } }, 404);
						if (t.source !== 'user') return send(res, { error: { code: 'E_READONLY', message: '内置 / 在线人才只读；先 fork 成可编辑副本再装技能' } }, 409);
						let markdown = typeof body?.markdown === 'string' ? body.markdown : null;
						if (markdown === null && typeof body?.fromTalent === 'string' && typeof body?.fromSkill === 'string') {
							const src = cat.talents.get(body.fromTalent);
							if (src === undefined) return send(res, { error: { code: 'E_INVALID_ARGUMENT', message: '来源人才不存在' } }, 400);
							try { markdown = readSkillText(src.dir, body.fromSkill); } catch (error) { return send(res, { error: { code: 'E_INVALID_ARGUMENT', message: error.message } }, 400); }
						}
						// 「存为人才」：按来源成员实际读技能的路径找正文（团队规程目录 + 成员技能根），拷进新人才。
						if (markdown === null && typeof body?.fromProject === 'string' && typeof body?.fromMember === 'string') {
							const runtime = projectRuntime(body.fromProject);
							const member = runtime?.service?.state?.members?.[body.fromMember];
							if (member === undefined) return send(res, { error: { code: 'E_INVALID_ARGUMENT', message: '来源成员不存在' } }, 400);
							const roots = [resolveTeam(cat, member.team ?? DEFAULT_TEAM, { diag }).dir, ...memberSkillRoots(member, runtime, diag)];
							markdown = await findSkillText(roots, body?.name);
							if (markdown === null) return send(res, { error: { code: 'E_INVALID_ARGUMENT', message: `成员「${member.name}」能读到的位置里找不到技能 ${String(body?.name)}` } }, 400);
						}
						if (markdown === null) return send(res, { error: { code: 'E_INVALID_ARGUMENT', message: '需要 markdown 正文，或 fromTalent + fromSkill，或 fromProject + fromMember' } }, 400);
						try {
							const name = installSkill(t.dir, body?.name, markdown);
							const saved = writeTalent(userCatalogDir(dshHome()), t.id, { ...t, skills: [...new Set([...t.skills, name])] });
							diag?.append({ ev: 'talent.skill.install', id: t.id, skill: name, from: body?.fromTalent ?? null });
							return send(res, { ok: true, skill: name, talent: { id: saved.id, source: saved.source, skills: saved.skills } });
						} catch (error) {
							return send(res, { error: { code: 'E_INVALID_ARGUMENT', message: error.message } }, 400);
						}
					}
					if (req.method === 'GET' && url.pathname === '/ai-team/api/models') {
						const catalog = await buildModelCatalog(serviceOf(ctx, 'llm'), serviceOf(ctx, 'agentDefaultModel'));
						return send(res, catalog);
					}
					// 成员模型配置的「推理等级」选项：按选定路由按需解析（目录接口不承担这个成本）。
					if (req.method === 'GET' && url.pathname === '/ai-team/api/model-efforts') {
						const efforts = await buildModelEfforts(
							serviceOf(ctx, 'llm'),
							url.searchParams.get('provider') ?? '',
							url.searchParams.get('model') ?? '',
						);
						return send(res, efforts, efforts.ok ? 200 : (efforts.error?.code === 'E_INVALID_ARGUMENT' ? 400 : 200));
					}
				// R-17 person 别名：视图层绑定（name → personId），文件存策略数据
				// 目录；聚合时别名生效，未绑定回落同名聚合（可回退路径）。
				const aliasesPath = join(booted.dataDir, 'people-aliases.json');
				const readAliases = () => {
					try {
						const parsed = JSON.parse(readFileSync(aliasesPath, 'utf8'));
						return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
					} catch {
						return null;
					}
				};
				// 人员池：按"人"聚合各项目账本的成员身份/状态/失败/任务数
				//（11-管理视角与信息架构 §2；只读，复用既有投影，不建新数据）。
				if (req.method === 'GET' && url.pathname === '/ai-team/api/people') {
					const registryEntries = booted.registry.list();
					const people = aggregatePeople(registryEntries, [...booted.runtimes.values()], { aliases: readAliases() });
					return send(res, { ok: true, people });
				}
				// R-17 绑定：把一个名字并到某个 personId（Human 在人员池显式确认）。
				// 批量恢复入口：把「因运行时/提供方不可用而 failed」的成员按新运行时重建。
				// 这类失败与任务无关，但 failed 成员被 waker 排除，不手动救就永远醒不过来
				// （实机：rc.2 那次激活全挂，6 个成员一起变 failed）。
				// #65：图片/文件进 DSH 附件存储（与标准会话输入框同一份存储），返回可放进 stream.post 的块。
				if (req.method === 'POST' && url.pathname === '/ai-team/api/attachments') {
					try {
						const result = await uploadAttachment({ store: serviceOf(ctx, 'attachments'), req, url });
						if (result.status >= 400) diag?.append({ ev: 'attachment.upload.fail', code: result.body?.error?.code ?? null });
						return send(res, result.body, result.status);
					} catch (error) {
						diag?.append({ ev: 'attachment.upload.fail', code: error?.code ?? null, message: error?.message ?? String(error) });
						return send(res, { ok: false, error: { code: error?.code ?? 'E_ATTACHMENT', message: error?.message ?? String(error) } }, 400);
					}
				}
				if (req.method === 'GET' && url.pathname === '/ai-team/api/attachments/content') {
					const requested = url.searchParams.get('project');
					const runtime = requested === null ? currentRuntime() : projectRuntime(requested);
					try {
						const result = await readAttachment({ store: serviceOf(ctx, 'attachments'), state: runtime?.service?.state, events:runtime?.ledger.events, url });
						if (result.bytes === undefined) return send(res, result.body, result.status);
						res.statusCode = 200;
						res.setHeader('content-type', result.contentType);
						res.setHeader('cache-control', 'private, max-age=31536000, immutable');
						const disposition = result.contentType.startsWith('image/') ? 'inline' : 'attachment';
						res.setHeader('content-disposition', `${disposition}; filename*=UTF-8''${encodeURIComponent(result.name || 'file')}`);
						if (result.bytes instanceof Uint8Array) return res.end(Buffer.from(result.bytes));
						for await (const chunk of result.bytes) res.write(Buffer.from(chunk));
						return res.end();
					} catch (error) {
						diag?.append({ ev: 'attachment.read.fail', code: error?.code ?? null, message: error?.message ?? String(error) });
						if (res.headersSent) return res.destroy(error);
						return send(res, { ok: false, error: { code: error?.code ?? 'E_ATTACHMENT', message: error?.message ?? String(error) } }, 500);
					}
				}
				if (req.method === 'POST' && url.pathname === '/ai-team/api/members/retry') {
					const body = await readJson(req);
					const includeAll = body?.all === true;
					const runtimeEntries = [...(booted?.runtimes?.values() ?? [])];
					const revived = [];
					const skipped = [];
					for (const runtime of runtimeEntries) {
						if (peopleProjectIsArchived(booted.registry.list().find((entry) => entry.id === runtime.id), runtime)) continue;
						for (const member of Object.values(runtime.service.state.members ?? {})) {
							if (member.kind !== 'agent' || member.status === 'retired') continue;
							const eligible = includeAll ? member.status === 'failed' : isRuntimeUnavailableFailure(member);
							if (eligible !== true) continue;
							if (member.status === 'running') { skipped.push({ memberId: member.id, reason: 'running' }); continue; }
							// Human 点的批量恢复：显式意图，不受自动重建冷却限制。
							const result = await activateMember({
								payload: {
									memberId: member.id,
									force: true,
									prompt: '运行时已恢复，会话已重建。先读 tasks 与 thread 的当前状态，继续未完成的工作，不要重复已完成的事。',
								},
							}, runtime);
							if (result?.error === undefined) revived.push(member.id);
							else skipped.push({ memberId: member.id, reason: result.error.code ?? 'error' });
						}
					}
					diag?.append({ ev: 'member.retry.batch', revived: revived.length, skipped: skipped.length, all: includeAll });
					return send(res, { ok: true, revived, skipped });
				}				if (req.method === 'POST' && url.pathname === '/ai-team/api/people-aliases') {
					const body = await readJson(req);
					const memberName = typeof body?.name === 'string' ? body.name.trim() : '';
					const personId = typeof body?.personId === 'string' ? body.personId.trim() : '';
					if (memberName === '' || personId === '') {
						return send(res, { error: { code: 'E_INVALID_ARGUMENT', message: 'name and personId are required' } }, 400);
					}
					// 读失败/文件损坏不能当成空表：那会把用户已有的别名整文件覆盖掉。
					const existing = readAliases();
					if (existing === null && existsSync(aliasesPath)) {
						return send(res, { error: { code: 'E_UNREADABLE', message: 'people-aliases.json 无法解析；请先修正或删除该文件再绑定' } }, 409);
					}
					const aliases = existing ?? {};
					// 归一到视图层的桶键：接受 `person:<id>`、`name:<名字>` 或裸名字。
					// 归一后才能与 aggregatePeople 的桶键对齐（裸名字曾让两行永不合并，
					// 而界面还提示「已绑定」）。
					const normalized = personId.startsWith('person:') || personId.startsWith('name:') ? personId : `name:${personId}`;
					aliases[memberName] = normalized;
					// 原子写：先写临时文件再改名，半个文件会让下一次读取直接判损坏。
					const tempPath = `${aliasesPath}.tmp`;
					writeFileSync(tempPath, JSON.stringify(aliases, null, 2) + '\n', 'utf8');
					renameSync(tempPath, aliasesPath);
					diag?.append({ ev: 'people.alias', name: memberName, personId });
					return send(res, { ok: true, aliases });
				}
					// 待验收跨项目队列（R-09）：各项目 q1 中需要 Human 验收的任务
					//（review/irreversible 类目，复用 quadrantsView 既有投影）。
					if (req.method === 'GET' && url.pathname === '/ai-team/api/pending-acceptance') {
						const registryEntries = booted.registry.list();
						const rows = [];
						for (const runtime of booted.runtimes.values()) {
							const projectName = registryEntries.find((project) => project.id === runtime.id)?.name ?? runtime.id;
							const q1 = runtime.service.quadrants(runtime.id).q1;
							for (const item of q1.items ?? []) {
								if (item.kind !== 'task' || (item.category !== 'review' && item.category !== 'irreversible')) continue;
								rows.push({ ...item, projectId: runtime.id, projectName });
							}
						}
						return send(res, { ok: true, rows });
					}
					// 风险清单（R-07）：当前项目账本的三类风险只读投影（受阻/失败/待决超时）。
					if (req.method === 'GET' && url.pathname === '/ai-team/api/risks') {
						const requested = url.searchParams.get('project');
						const runtime = (requested === null ? null : projectRuntime(requested)) ?? currentRuntime();
						if (runtime === null || runtime === undefined) {
							return send(res, { ok: true, risks: { rev: 0, generatedAt: Date.now(), blocked: [], failures: [], staleDecisions: [], counts: { blocked: 0, failures: 0, staleDecisions: 0 } } });
						}
						const staleHours = Number.parseFloat(url.searchParams.get('staleHours') ?? '');
						const risks = riskView(runtime.service.state, {
							now: Date.now(),
							staleHours: Number.isFinite(staleHours) && staleHours > 0 ? staleHours : 24,
						});
						return send(res, { ok: true, projectId: runtime.id, risks });
					}
					const history = url.pathname.match(/^\/ai-team\/api\/projects\/([^/]+)\/members\/([^/]+)\/history$/);
					if (req.method === 'GET' && history) {
						const runtime = projectRuntime(decodeURIComponent(history[1]));
						const memberId = decodeURIComponent(history[2]);
						const page = await readMemberHistory({
							runtime, memberId, before: url.searchParams.get('before'),
							reader: sessionReader, query: serviceOf(ctx, 'sessionQuery'),
							signal: AbortSignal.any([heap.signal, AbortSignal.timeout(15000)]),
						});
						diag.append({ ev: 'member.history.read', projectId: runtime.id, memberId,
							count: page.messages.length, more: page.nextBefore !== null });
						return send(res, page);
					}
					// 按需读取会话计量，常规 bootstrap 不加载历史。
					const quality = url.pathname.match(/^\/ai-team\/api\/projects\/([^/]+)\/delivery-quality$/);
					if (req.method === 'GET' && quality) {
						const runtime = projectRuntime(decodeURIComponent(quality[1]));
						if (!runtime) return send(res, { error: { code: 'NOT_FOUND', message: 'project not found' } }, 404);
						const now = Date.now();
						const events = runtime.ledger.events.slice();
						const tasks = runtime.service.state.tasks;
						const usage = await readDeliveryUsage(sessionReader, events);
						return send(res, { ...deliveryQuality(tasks, events, usage, now), directUsage: await modelUsage.report() });
					}
					// 项目周报（R-11）：同一投影的正向/负向双解读数据面。
					const weekly = url.pathname.match(/^\/ai-team\/api\/projects\/([^/]+)\/weekly$/);
					if (req.method === 'GET' && weekly !== null) {
						const runtime = projectRuntime(decodeURIComponent(weekly[1]));
						if (runtime === null) return send(res, { error: { code: 'NOT_FOUND', message: 'project not found' } }, 404);
						const weeks = Number.parseInt(url.searchParams.get('weeks') ?? '', 10);
						return send(res, {
							ok: true,
							projectId: runtime.id,
							weekly: weeklyView(runtime.service.state, {
								now: Date.now(),
								weeks: Number.isSafeInteger(weeks) && weeks > 0 ? Math.min(weeks, 12) : 1,
							}),
						});
					}
					// 任务事件历史（R-18）：Human 侧可追溯入口的只读数据面。
					const taskEvents = url.pathname.match(/^\/ai-team\/api\/projects\/([^/]+)\/tasks\/([^/]+)\/events$/);
					if (req.method === 'GET' && taskEvents !== null) {
						const runtime = projectRuntime(decodeURIComponent(taskEvents[1]));
						const taskId = decodeURIComponent(taskEvents[2]);
						if (runtime === null || runtime === undefined) return send(res, { error: { code: 'NOT_FOUND', message: 'project not found' } }, 404);
						const events = taskHistory(runtime.ledger.events, runtime.service.state, taskId);
						if (!events) return send(res, {error:{code:'NOT_FOUND', message:'task not found'}}, 404);
						const usage = await readDeliveryUsage(sessionReader, runtime.ledger.events);
						const runs = usage.turns.filter(turn=>turn.taskId===taskId || turn.taskIds?.includes(taskId));
						const actions = [...(usage.actionsBySession ?? [])].flatMap(([sessionId,items]) =>
							items.filter(item=>item.taskId===taskId).map(item=>({...item,sessionId})));
						diag.append({ev:'task.history.read', projectId:runtime.id, taskId, events:events.length});
						return send(res, {ok:true, taskId, events, runs, actions, incompleteSessions:!usage.available || Boolean(usage.failed || usage.missing)});
					}
					if (req.method === 'GET' && url.pathname === '/ai-team/api/health') {						const head = booted.ledger.head;
						return send(res, {
							ok: true,
							plugin: name,
							version: VERSION,
							heapPressure: heap.active,
							projectId: booted.activeProjectId,
							activeProjectId: booted.activeProjectId,
							ledger: { events: booted.ledger.headSeq, head },
							projects: [...booted.runtimes.values()].map((runtime) => ({
								id: runtime.id,
								events: runtime.ledger.headSeq,
								head: runtime.ledger.head.seq,
								active: runtime.id === booted.activeProjectId,
							})),
							runtime: {
								roots: serviceOf(ctx, 'agents')?.roots?.().length ?? null,
								// 服务探测（技能进化链路依赖 tools.register + shell）：
								// 同步可观测，避免历史「静默未启用」盲区。
								services: {
									tools: typeof serviceOf(ctx, 'tools')?.register === 'function',
									shell: Boolean(serviceOf(ctx, 'shell')),
									skilloptTools: (serviceOf(ctx, 'tools')?.definitions?.() ?? []).map((definition) => definition.name).filter((toolName) => String(toolName).startsWith('skillopt_')),
								},
								defaultModel: serviceOf(ctx, 'agentDefaultModel')?.currentSelection?.() ?? null,
								llmProviders: serviceOf(ctx, 'llm')?.listProviders?.() ?? [],
								...describeSubagentProviders(serviceOf(ctx, 'subagents'), config?.subagentProviderName),
								teamTool: serviceOf(ctx, 'tools')?.definitions?.().some((definition) => definition.name === 'team') ?? null,
								skillsService: skillsService !== null && skillsService !== undefined,
								skillNames: skillsService?.list
									? await Promise.resolve(skillsService.list({})).then((rows) => rows.map((skill) => skill.name).filter((skillName) => !isSkillExcluded(skillName))).catch(() => [])
									: [],
								skilloptTools: tools?.definitions?.().map((definition) => definition.name).filter((name) => name.startsWith('skillopt_')) ?? [],
								presets: await Promise.resolve(serviceOf(ctx, 'agentPresets')?.list?.()).catch(() => []),
								members: Object.values(booted.service.state.members ?? {})
									.filter((member) => member.kind === 'agent')
									.map((member) => {
										const agent = serviceOf(ctx, 'agents')?.get?.(member.sessionId);
										let lastEvent = null;
										let seq = null;
										try {
											const events = agent?.session?.snapshotEvents?.() ?? [];
											lastEvent = events.at(-1)?.type ?? null;
											seq = events.at(-1)?.seq ?? null;
										} catch { /* diagnostic only */ }
										let tail = [];
										try {
											tail = (agent?.session?.snapshotEvents?.() ?? []).slice(-20).map((entry) => ({
												seq: entry.seq,
												type: entry.type,
												tool: entry.type === 'tool/call' ? entry.data?.name ?? null : undefined,
												reason: entry.type === 'turn/end' ? entry.data?.reason ?? null : undefined,
												inbox: entry.type === 'agent/inbox/spliced'
													? {
														target: entry.data?.target ?? null,
														inserted: Array.isArray(entry.data?.inserted) ? entry.data.inserted.length : null,
													}
													: undefined,
											}));
										} catch { /* diagnostic only */ }
										return { id: member.id, status: agent?.status ?? null, lastEvent, seq, tail };
									}),
							},
						});
					}
					if (req.method === 'GET' && url.pathname === '/ai-team/api/session-next-input') {
						const sessionId = url.searchParams.get('session');
						if (!sessionId || sessionId.length > 256) return send(res,{error:'invalid session'},400);
						if(url.searchParams.get('watch')==='1'){
							res.writeHead(200,{'content-type':'text/event-stream; charset=utf-8','cache-control':'no-cache, no-transform','x-accel-buffering':'no'});
							res.write(': listening\n\n');
							const listeners=intentListeners.get(sessionId)??new Set();
							listeners.add(res);
							intentListeners.set(sessionId,listeners);
							res.on('close',()=>{
								listeners.delete(res);
								if(!listeners.size)intentListeners.delete(sessionId);
							});
							return;
						}
						if (heap.active) return send(res, { text: null });
						const opening=url.searchParams.get('trigger')==='open';
						const full = opening && url.searchParams.get('history') === 'full';
						if (!full && config.suggestionMode === 'manual') return send(res, { text: null });
						const liveTurn = opening && url.searchParams.get('sync')==='1';
						if(liveTurn){
							const sessions=serviceOf(ctx,'sessions');
							const live=sessions?.get?.(sessionId);
							if(live)await sessions.flush(live);
						}
						return send(res,opening && url.searchParams.get('phase')==='first'
							? await suggestForSession.preview(sessionId,full,liveTurn && !full) : await suggestForSession(sessionId,opening,full));
					}
					if (req.method === 'GET' && url.pathname === '/ai-team/api/session-project') {
						const sessionId = url.searchParams.get('session');
						const team = teamProjectOf(sessionId);
						const project = team && projectRuntime(team.projectId)?.service.state.projects?.[team.projectId];
						if (!project || project.status === 'archived') return send(res, { projectId: null });
						diag.append({ ev: 'session.board.lookup', sessionId, projectId: team.projectId });
						return send(res, { projectId: team.projectId, projectName: team.projectName });
					}
					if (req.method === 'GET' && url.pathname === '/ai-team/api/bootstrap') {
						const requested = url.searchParams.get('project');
						const requestedRuntime = requested === null ? null : projectRuntime(requested);
						// 账本里真实存在的项目（registry 的 active 可能与正在服务的账本脱钩）。
						const servedProjects = (runtime) => Object.keys(runtime?.service?.state?.projects ?? {});
						// 显式指定了不存在的项目：必须 404，不能静默回退到活动项目——
						// 否则删掉项目后，指向它的旧链接/书签会悄悄显示另一个项目的数据。
						if (requested !== null && requestedRuntime === null) {
							return send(res, { error: { code: 'NOT_FOUND', message: `project ${requested} not found` } }, 404);
						}
						let bootstrapRuntime = requestedRuntime ?? currentRuntime();
						if (requested === null && servedProjects(bootstrapRuntime).length === 0 && servedProjects(booted?.runtime).length > 0) {
							bootstrapRuntime = booted.runtime;
						}
						// 隐式请求用该 runtime 账本里的第一个项目；显式传了不存在的 id 仍由
						// service 的严格校验报错（保留审计修复，不再静默返回空壳）。
						const servedProjectId = servedProjects(bootstrapRuntime)[0] ?? bootstrapRuntime.id;
						const bootstrap = bootstrapRuntime.service.bootstrap(requested === null ? servedProjectId : bootstrapRuntime.id);
						const queue = deferredWakes.streamQueue(bootstrapRuntime.id);
						for (const entry of bootstrap.stream) {
							if (entry.delivery || !queue.has(entry.seq)) continue;
							entry.delivery = !bootstrap.project?.workspacePath ? 'workspace'
								: heap.active ? 'memory' : bootstrap.project.runState === 'stopped' ? 'paused' : queue.get(entry.seq);
						}
						// 跨项目收件箱聚合：其它项目只读 state.inbox 过滤（此前对每个
						// 项目整调 bootstrap——board+quadrants+threads 全算，O(项目数×
						// 全视图)/请求）。
						const inbox = [];
						for (const runtime of booted.runtimes.values()) {
							const projectName = booted.registry.list().find((project) => project.id === runtime.id)?.name ?? runtime.id;
							if (runtime.id === bootstrapRuntime.id) {
								for (const item of bootstrap.inbox ?? []) {
									inbox.push({ ...item, projectId: runtime.id, projectName });
								}
								continue;
							}
							const humanId = runtime.service.humanId();
							for (const item of Object.values(runtime.service.state.inbox ?? {})) {
								if (humanId === null || item.memberId !== humanId) continue;
								if (isInformationalThreadMention(item)) continue;
								inbox.push({ ...item, projectId: runtime.id, projectName });
							}
						}
						inbox.sort((left, right) => (right.createdAt ?? 0) - (left.createdAt ?? 0));
						return send(res, {
							...bootstrap,
							concurrency: concurrencySnapshot(bootstrapRuntime),
							heapPressure: heap.active,
							// 新建项目对话框的默认「工作目录」：初装默认项目也用它，避免
							// 建出一个没有工作目录的项目（成员只能在插件数据目录里跑）。
							defaultWorkspace: booted.defaultWorkspace ?? '',
							// 目录输入框的示例必须跟宿主平台一致：WSL/Linux 要 /mnt/... 形式，
							// 给 Windows 的 D:/... 在 POSIX 上只是带反斜杠的文件名。
							platform: hostPlatform(),
							workspaceExample: workspaceExample(),
							// 首次使用：当前项目还没有工作目录时，界面必须先让用户设定目录。
							setupRequired: (bootstrap.project?.workspacePath ?? '') === '',
							inbox,
							inboxUnread: inbox.filter((item) => item.state === 'unread').length,
							projects: booted.registry.list()
								.filter((project) => project.archived !== true)
								.map((project) => {
									const active = bootstrap.projects?.find((entry) => entry.id === project.id);
									return {
										...project,
										owner: active?.owner ?? null,
										goal: active?.goal ?? '',
										workspacePath: active?.workspacePath ?? project.workspacePath ?? '',
										pmoAuto: project.pmoAuto ?? active?.pmoAuto ?? true,
										compactHandoff: booted.runtimes.get(project.id)?.service.state.projects[project.id]?.compactHandoff === true,
										runState: active?.runState ?? 'running',
										archived: project.archived === true,
										active: project.id === booted.activeProjectId,
									};
								}),
							runtime: {
								defaultModel: serviceOf(ctx, 'agentDefaultModel')?.currentSelection?.() ?? null,
								providers: describeSubagentProviders(serviceOf(ctx, 'subagents'), config?.subagentProviderName).providers,
							},
						});
					}

					const events = url.pathname.match(/^\/ai-team\/api\/projects\/([^/]+)\/events$/);
					if (req.method === 'GET' && events !== null) {
						const projectId = decodeURIComponent(events[1]);
						const runtime = projectRuntime(projectId);
						if (runtime === null) {
							return send(res, { error: { code: 'NOT_FOUND', message: 'project not found' } }, 404);
						}
						res.writeHead(200, {
							'content-type': 'text/event-stream; charset=utf-8',
							'cache-control': 'no-cache, no-transform',
							connection: 'keep-alive',
							'x-accel-buffering': 'no',
						});
						res.write(`event: ready\ndata: ${JSON.stringify({ ...snapshot(runtime), type: 'ready' })}\n\n`);
						const client = { res, projectId, frames: url.searchParams.get('frames') === '1' };
						sseClients.add(client);
						sendConcurrency(client, JSON.stringify(concurrencySnapshot(runtime)));
						const cleanup = () => memberStarts.disconnect(client);
						req.on('close', cleanup);
						res.on('close', cleanup);
						return;
					}

					const board = url.pathname.match(/^\/ai-team\/api\/projects\/([^/]+)\/board$/);
					if (req.method === 'GET' && board !== null) {
						const projectId = decodeURIComponent(board[1]);
						const runtime = projectRuntime(projectId);
						if (runtime === null) {
							return send(res, { error: { code: 'NOT_FOUND', message: 'project not found' } }, 404);
						}
						try {
							const doneLimit = Number.parseInt(url.searchParams.get('doneLimit') ?? '', 10);
							return send(res, runtime.service.board(projectId, {
								doneLimit: Number.isSafeInteger(doneLimit) ? doneLimit : undefined,
							}));
						} catch (error) {
							return errorResponse(res, error);
						}
					}

					const quadrants = url.pathname.match(/^\/ai-team\/api\/projects\/([^/]+)\/quadrants$/);
					if (req.method === 'GET' && quadrants !== null) {
						const projectId = decodeURIComponent(quadrants[1]);
						const runtime = projectRuntime(projectId);
						if (runtime === null) {
							return send(res, { error: { code: 'NOT_FOUND', message: 'project not found' } }, 404);
						}
						try {
							const q4Limit = Number.parseInt(url.searchParams.get('q4Limit') ?? '', 10);
							const q4Days = Number.parseFloat(url.searchParams.get('q4Days') ?? '');
							return send(res, runtime.service.quadrants(projectId, {
								q4Limit: Number.isSafeInteger(q4Limit) ? q4Limit : undefined,
								q4Days: Number.isFinite(q4Days) ? q4Days : undefined,
							}));
						} catch (error) {
							return errorResponse(res, error);
						}
					}

					const commands = url.pathname.match(/^\/ai-team\/api\/projects\/([^/]+)\/commands$/);
					if (req.method === 'POST' && commands !== null) {
						const projectId = decodeURIComponent(commands[1]);
						const runtime = projectRuntime(projectId);
						if (runtime === null) {
							return send(res, { error: { code: 'NOT_FOUND', message: 'project not found' } }, 404);
						}
						let body;
						try {
							body = await readJson(req);
						} catch (error) {
							return errorResponse(res, error.code === 'E_INVALID_ARGUMENT' ? error : Object.assign(error, {
								code: 'E_INVALID_ARGUMENT',
								message: 'JSON body is required',
								status: 400,
							}));
						}
						if (typeof body?.type !== 'string' || body.type === '') {
							return send(res, { error: { code: 'E_INVALID_ARGUMENT', message: 'command type is required' } }, 400);
						}
						// 人员池可能还持有归档前的快照，不允许旧的批量配置修改归档项目。
						if (body.type === 'member.config.update' &&
							peopleProjectIsArchived(booted.registry.list().find((entry) => entry.id === runtime.id), runtime)) {
							return send(res, { error: { code: 'E_INVALID_STATE', message: 'project is archived' } }, 409);
						}
						// 归档保护在实际的全局清单上判定（registry 跨项目；service 只见
						// 自己的账本，旧实现在 service 内判定导致所有归档被误拒）。
						if (body.type === 'project.archive' && body.payload?.archived !== false) {
							const others = booted.registry.list().filter((project) => project.archived !== true && project.id !== projectId);
							if (others.length === 0) {
								return send(res, { error: { code: 'E_INVALID_STATE', message: 'cannot archive the last active project' } }, 409);
							}
						}
						if (body.type === 'test.llm.fault') {
							if (process.env.DSH_AI_TEAM_TEST !== '1') {
								return send(res, { error: { code: 'E_FORBIDDEN', message: 'test hook is disabled' } }, 403);
							}
							const mode = body.payload?.mode ?? null;
							if (mode !== null && mode !== 'billing' && mode !== 'network') {
								return send(res, { error: { code: 'E_INVALID_ARGUMENT', message: 'mode must be billing, network or null' } }, 400);
							}
							llmFaultMode = mode;
							return send(res, { ok: true, mode });
						}
						if (body.type === 'test.permission.downgrade') {
							if (process.env.DSH_AI_TEAM_TEST !== '1') {
								return send(res, { error: { code: 'E_FORBIDDEN', message: 'test hook is disabled' } }, 403);
							}
							const member = runtime.service.state.members?.[body.payload?.memberId];
							const agent = member?.sessionId === undefined ? undefined : serviceOf(ctx, 'agents')?.get?.(member.sessionId);
							const session = agent?.session;
							if (session === undefined || session === null) {
								return send(res, { error: { code: 'E_NOT_FOUND', message: 'member session not found' } }, 404);
							}
							const permissionPresets = serviceOf(ctx, 'permissionPresets');
							permissionPresets?.set?.(session, 'workspace-write');
							return send(res, {
								ok: true,
								mode: serviceOf(ctx, 'sandboxPolicy')?.overrideOf?.(session) ?? null,
							});
						}
						if (body.type === 'test.permission.read') {
							if (process.env.DSH_AI_TEAM_TEST !== '1') {
								return send(res, { error: { code: 'E_FORBIDDEN', message: 'test hook is disabled' } }, 403);
							}
							const member = runtime.service.state.members?.[body.payload?.memberId];
							const agent = member?.sessionId === undefined ? undefined : serviceOf(ctx, 'agents')?.get?.(member.sessionId);
							const session = agent?.session;
							return send(res, {
								ok: true,
								mode: session === undefined || session === null
									? null
									: serviceOf(ctx, 'sandboxPolicy')?.overrideOf?.(session) ?? null,
							});
						}
						if (body.type === 'member.distill' && body.payload?.mode === 'model') {
							const distilled = await distillMemberWithModel(runtime, body.payload ?? {});
							if (distilled.error !== undefined) return send(res, { error: distilled.error }, distilled.status ?? 502);
							return send(res, distilled);
						}
						if (body.type === 'project.create' || body.type === 'project.blueprint.preview') {
							const input = projectInput(body.payload);
							const { name, goal, workspacePath } = input;
							const preview = body.type === 'project.blueprint.preview';
							const blueprint = preview || body.payload?.blueprint !== undefined ? buildTeamBlueprint({ ...body.payload?.blueprint, goal }) : null;
							if (blueprint) {
								const id = preview ? ids.project() : body.payload?.blueprintId;
								if (typeof id !== 'string' || !/^prj_[0-9A-HJKMNP-TV-Z]{22}$/.test(id)) {
									return send(res, { error: { code: 'E_INVALID_ARGUMENT', message: '请先预览试跑蓝图' } }, 400);
								}
								const fingerprint = blueprintFingerprint({ id, name, workspacePath, blueprint });
								if (preview) {
									diag.append({ ev: 'blueprint.previewed', id, useCase: blueprint.selected.kind, candidates: blueprint.candidates.filter((entry) => entry.work).length });
									return send(res, { ok: true, id, fingerprint, markdown: renderTeamBlueprint(blueprint) });
								}
								if (body.payload?.blueprintFingerprint !== fingerprint) {
									return send(res, { error: { code: 'E_CONFLICT', message: '答案有更新，请重新预览并确认蓝图' } }, 409);
								}
								const existing = projectRuntime(id)?.service.state.projects?.[id];
								if (existing) {
									const existingFingerprint = blueprintFingerprint({ id, name: existing.name, workspacePath: existing.workspacePath, blueprint: existing.blueprint });
									if (fingerprint !== existingFingerprint) return send(res, { error: { code: 'E_CONFLICT', message: '蓝图对应的项目已存在' } }, 409);
									return send(res, { ok: true, project: existing });
								}
								const next = await createOnce(id, fingerprint, () => activateProject(id, { ...input, blueprint }));
								return send(res, { ok: true, project: next.service.state.projects[id] });
							}
							const team = typeof body.payload?.team === 'string' ? body.payload.team.trim() : '';
							const key = typeof body.correlationId === 'string' && body.correlationId.trim() ? sha256Hex(body.correlationId) : null;
							const receipt = key ? { key, fingerprint: sha256Hex(JSON.stringify({ ...input, team })) } : undefined;
							const previous = key && booted.registry.findCreation(key);
							if (previous) {
								const project = projectRuntime(previous.id)?.service.state.projects?.[previous.id];
								if (!project || previous.archived || previous.creationReceipt.fingerprint !== receipt.fingerprint) {
									return send(res, { error: { code: 'E_CONFLICT', message: '创建请求已用于其他内容，或对应项目已不可用' } }, 409);
								}
								return send(res, { ok: true, project });
							}
							const start = () => activateProject(ids.project(), { ...input, teamPreset: teamPresetFor(config, diag, team), creationReceipt: receipt });
							const next = await (receipt ? createOnce(key, receipt.fingerprint, start) : start());
							return send(res, { ok: true, project: next.service.state.projects[next.id] });
						}
						if (body.type === 'project.blueprint.start' && runtime.service.state.projects?.[runtime.id]?.blueprint && !blueprintGuardReady) {
							return errorResponse(res, Object.assign(new Error('宿主未注册首发试跑工具门禁'), { code: 'E_RUNTIME_UNAVAILABLE', status: 503 }));
						}
						if (body.type === 'project.activate') {
							const target = body.payload?.projectId;
							if (typeof target !== 'string' || !booted.registry.list().some((project) => project.id === target)) {
								return send(res, { error: { code: 'NOT_FOUND', message: 'project not found' } }, 404);
							}
							const record = booted.registry.list().find((project) => project.id === target);
							// 透传 workspacePath：否则账本里的 project/created 会把工作目录写成空，
							// 之后该项目的成员激活永远 E_WORKSPACE_REQUIRED。
							const next = await activateProject(target, record);
							return send(res, { ok: true, project: next.service.state.projects[target] ?? record });
						}
						// 重建会先释放旧句柄。内存保护期间在任何释放、解绑动作之前返回。
						if (heap.active && ['project.team.renew','member.reseat'].includes(body.type)) {
							return send(res, { error: heapBusy }, 409);
						}
						if (body.type === 'member.activate') {
							const activated = await activateMember(body, runtime);
							if (activated.error !== undefined) return send(res, { error: activated.error }, activated.status ?? 409);
							broadcast(undefined);
							return send(res, activated);
						}
						// 成员恢复巡检（不依赖 boot/tick）：subagent provider 不提供
						// continuable 会话，唤醒失败后必须重建会话——单成员或全量。
						// 换新团队会话（Human）：新建 PMO 会话、7 个成员在新 PMO 下各重建一次、归档旧 PMO。
						// 用途：旧 PMO 的子智能体目录在创建时记下全部成员关系且永久保留（官方契约，无删除
						// API）——il2c 的旧 PMO 因历史自愈重建挂着 330 个子智能体。只能在项目停止时做。
						if (body.type === 'project.team.renew') {
							const state = runtime.service.state;
							if (state.projects?.[runtime.id]?.runState !== 'stopped') {
								return send(res, { error: { code: 'E_INVALID_STATE', message: 'stop the project before renewing its team sessions' } }, 409);
							}
							const previousHostSessionId = typeof state.hostSessionId === 'string' ? state.hostSessionId : null;
							let host;
							try {
								host = await ensureParent(runtime, { fresh: true });
							} catch (error) {
								diag.append({ ev: 'team.renew.fail', projectId: runtime.id, stage: 'host', message: error?.message ?? String(error) });
								return send(res, { error: { code: error?.code ?? 'E_RUNTIME', message: error?.message ?? String(error) } }, 409);
							}
							const results = [];
							for (const member of Object.values(runtime.service.state.members ?? {}).filter((entry) => entry.kind === 'agent' && entry.status !== 'retired')) {
								const before = member.sessionId ?? null;
								// 把成员手上那张卡（及最近讨论）直接递过去：重建 = 上下文清零。
								const activeTaskOf = (target) => Object.values(runtime.service.state.tasks ?? {}).find((task) => task.tombstone !== true
									&& ['in_progress', 'pending_acceptance', 'pending'].includes(task.status)
									&& (task.assigneeId === target.id || task.ownerId === target.id))?.id ?? null;
								try {
									const activated = await activateMember({
										payload: {
											memberId: member.id,
											force: true,
											prompt: `团队会话已换新（Human 操作，你的上一段对话不在本会话里）。先读 tasks 与 thread 的当前状态，再继续你名下未完成的工作；项目当前已停止，等 Human 重新启动后再动手。${describeTaskContext(runtime.service.state, activeTaskOf(member), { includeThread: true })}`,
										},
									}, runtime);
									results.push({ memberId: member.id, ok: activated.error === undefined, oldSessionId: before, newSessionId: activated.sessionId ?? null, error: activated.error ?? null });
								} catch (error) {
									results.push({ memberId: member.id, ok: false, oldSessionId: before, newSessionId: null, error: { code: 'E_RUNTIME', message: error?.message ?? String(error) } });
								}
							}
							// 旧 PMO：从工作区摘下并归档，侧栏不再出现；它名下的旧子智能体随血缘一起归档。
							let archived = false;
							if (previousHostSessionId !== null && previousHostSessionId !== host.sessionId) {
								const registry = serviceOf(ctx, 'workspaceRegistry');
								try {
									await withMemberStart(memberStarts, 'archive', async () => {
										await detachMemberWorkspace(runtime, previousHostSessionId);
										if (typeof registry?.archiveSession === 'function') {
											await registry.archiveSession(previousHostSessionId, { stopActivity: true });
											archived = true;
										}
									});
								} catch (error) {
									diag.append({ ev: 'team.renew.fail', projectId: runtime.id, stage: 'archive', sessionId: previousHostSessionId, message: error?.message ?? String(error) });
								}
							}
							diag.append({
								ev: 'team.renewed',
								projectId: runtime.id,
								previousHostSessionId,
								hostSessionId: host.sessionId,
								archived,
								members: results.map((row) => ({ memberId: row.memberId, ok: row.ok, oldSessionId: row.oldSessionId, newSessionId: row.newSessionId })),
							});
							broadcast(undefined);
							return send(res, { ok: results.every((row) => row.ok), hostSessionId: host.sessionId, previousHostSessionId, archived, results });
						}
						if (body.type === 'member.reseat') {
							const payload = body.payload ?? {};
							const state = runtime.service.state;
							const targets = Array.isArray(payload.memberIds) && payload.memberIds.length > 0
								? payload.memberIds
								: typeof payload.memberId === 'string' && payload.memberId !== ''
									? [payload.memberId]
									: payload.all === true
										? Object.values(state.members ?? {}).filter((member) => member.kind === 'agent' && member.status !== 'retired').map((member) => member.id)
										: [];
							if (targets.length === 0) {
								return send(res, { error: { code: 'E_INVALID_ARGUMENT', message: 'memberIds, memberId or all:true is required' } }, 400);
							}
							const results = [];
							for (const memberId of targets) {
								const before = state.members?.[memberId]?.sessionId ?? null;
								try {
									const activated = await activateMember({
										payload: {
											memberId,
											force: true,
											prompt: typeof payload.prompt === 'string' && payload.prompt !== ''
												? payload.prompt
												: '会话已重建（成员恢复）。先读 tasks/thread 当前状态，继续推进；不要重复已完成的工作。',
										},
									}, runtime);
									// reseat 后旧会话不再使用：清掉选择日志缓存，避免随重建累积（泄漏）。
									if (before !== null) modelSelectionLogged.delete(before);
									results.push({
										memberId,
										ok: activated.error === undefined,
										oldSessionId: before,
										newSessionId: activated.sessionId ?? null,
										error: activated.error ?? null,
									});
								} catch (error) {
									results.push({ memberId, ok: false, oldSessionId: before, newSessionId: null, error: { code: 'E_RUNTIME', message: error?.message ?? String(error) } });
								}
								if (typeof diag?.append === 'function') {
									diag.append({
										ev: results.at(-1)?.ok === true ? 'member.reseat' : 'member.reseat.fail',
										projectId: projectId,
										memberId,
										oldSessionId: before,
										newSessionId: results.at(-1)?.newSessionId ?? null,
										message: results.at(-1)?.error?.message ?? null,
									});
								}
							}
							broadcast(undefined);
							return send(res, { ok: results.every((row) => row.ok), results });
						}
						try {
							const result = await runtime.service.dispatch({
								type: body.type,
								payload: body.payload ?? {},
								actor: { kind: 'human', memberId: HUMAN_ID },
								projectId: runtime.id,
								correlationId: typeof body.correlationId === 'string' ? body.correlationId : undefined,
							});
							// 归档必须同时落到全局 registry：否则 bootstrap 仍报 archived:false，
							// 项目留在树上，且「最后一个 active 项目」保护对后续归档永远失效。
							if (body.type === 'project.archive' && body.payload?.archived !== false) {
								try {
									booted.registry.setArchived(runtime.id, true);
								} catch (error) {
									diag.append({ ev: 'project.archive.registry.fail', projectId: runtime.id, message: error?.message ?? String(error) });
								}
								// 归档的正是当前 active：必须同步把 booted 指向 registry 选出的
								// fallback，否则无参 bootstrap 仍落在已归档 runtime 上 → 工作台
								// 直接 UNREACHABLE，刷新后也没有项目树可切走，只能重启宿主。
								if (booted.activeProjectId === runtime.id) {
									const fallbackId = booted.registry.activeProjectId;
									const fallback = booted.registry.list().find((project) => project.id === fallbackId);
									if (fallback !== undefined && fallback.id !== runtime.id) {
										try {
											await activateProject(fallback.id, fallback);
											diag.append({ ev: 'project.archive.reactivated', from: runtime.id, to: fallback.id });
										} catch (error) {
											diag.append({ ev: 'project.archive.reactivate.fail', from: runtime.id, to: fallback.id, message: error?.message ?? String(error) });
										}
									}
								}
							}
							// 退役/离队后必须释放常驻子代理：否则 activation 句柄只在 force
							// 重建或插件卸载时才回收，退役成员的会话会一直挂在进程里。
							if (body.type === 'member.retire' || body.type === 'member.leave') {
								await disposeMemberActivation(runtime, body.payload?.memberId, body.type);
							}
							send(res, { ok: true, ...result });
							// 唤醒只由账本事件路径规划（attachRuntime 的 onEvent）：dispatch 的
							// 返回值只有投影、没有 event，这里再算一次要么算不出计划、要么与
							// 事件路径用不同的键重复唤醒。同一能力保留一份实现。
							return;
						} catch (error) {
							return errorResponse(res, error);
						}
					}

					return send(res, { error: { code: 'NOT_FOUND', message: 'not found' } }, 404);
				} catch (error) {
					return errorResponse(res, error);
				}
			},
		});

		heap.sample();
		return () => {
			// Teardown must fully settle before the loader activates the next
			// composition: a racing parent-agent dispose left the previous
			// session-controller graph half-disposed and broke plugin toggles.
			disposed = true;
			for (const timer of concurrencyFrames.values()) clearTimeout(timer);
			concurrencyFrames.clear();
			memberStarts.dispose();
			try { avatarLib.dispose(); } catch { /* already disposed */ }
			try { removeDiagSink(); } catch { /* sink already replaced */ }
			try { disposeShellGuard(); } catch { /* already disposed */ }
			try { disposeStopGuard(); } catch { /* already disposed */ }
			try { disposeOneShotToolGuard(); } catch { /* already disposed */ }
			try { teamDiscipline.dispose(); } catch { /* already disposed */ }
			try { deferredWakes.dispose(); } catch { /* already disposed */ }
			hostSessionGate.dispose();
			heap.dispose();
			for(const timer of intentTimers.values())clearTimeout(timer);
			intentTimers.clear();
			for(const listeners of intentListeners.values())for(const res of listeners)res.end();
			intentListeners.clear();
			// 先收完建队和会话编制操作，再关闭账本。
			const closeRuntimes = Promise.allSettled([ready, ...projectOperations, ...hostPromises.values()]).then(() =>
				Promise.allSettled([...(booted?.runtimes?.values() ?? [])].map(async (runtime) => runtime.close())));
			const cleanup = [closeRuntimes, Promise.resolve().then(disposeSessionCommand)];
			for (const client of sseClients) {
				try { client.res.end(); } catch { /* socket already gone */ }
			}
			sseClients.clear();
			for (const entry of pendingFrames.values()) {
				try { clearTimeout(entry.timer); } catch { /* already fired */ }
			}
			pendingFrames.clear();
			if (pmoTimer !== null) { clearInterval(pmoTimer); pmoTimer = null; }
			for (const activation of activations.values()) {
				cleanup.push(Promise.resolve().then(async () => {
					try { await activation.dispose?.(); } catch { /* already gone */ }
				}));
			}
			activations.clear();
			for (const value of hosts.values()) {
				cleanup.push(Promise.resolve().then(async () => {
					try { await value.dispose?.(); } catch { /* already gone */ }
				}));
			}
			hosts.clear();
			try { disposePermissionGuard(); } catch { /* already disposed */ }
			try { offLlmFault(); } catch { /* already disposed */ }
			try { disposeSkillProvider(); } catch { /* already disposed */ }
			try { disposeSkillOpt(); } catch { /* already disposed */ }
			offRequestError();
			if (typeof offMemberDispose === 'function') offMemberDispose();
			offSessionEvent();
			if (typeof offDeliveryAgent==='function') offDeliveryAgent();
			deliveryTools.dispose();
			if (typeof offProgress === 'function') offProgress();
			if (typeof offReviewRequest === 'function') offReviewRequest();
			offAgentCreated();
			offSubagentStart?.();
			offSubagentEnd?.();
			offConcurrency?.();
			offHostLimit?.();
			disposeTool();
			dispose();
			return Promise.allSettled(cleanup).then(() => undefined);
		};
	}, 'ai-team: workbench routes');
}
