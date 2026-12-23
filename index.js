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

/** Fallback TTL for review-channel jobs: consistent with the subagent channel (jobs.js JOB_TTL_MS). */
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
// cordis guarantees property injection per inject; accessing an undeclared property throws, so list all services the plugin
// actually uses here (including optional services: when missing, serviceOf falls back to ctx.get and returns undefined).
export const inject = ['webServer', 'connection', 'permissionPresets', 'sandboxPolicy', 'tools', 'shell', 'agents', 'subagents', 'sessions', 'systemPrompt'];

// The only source of the version number is package.json. A hardcoded literal previously made /health report the old version after an upgrade,
// misleading the judgment of "does the running instance load the new code".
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
		.description('Project concurrency cap. 0 follows DSH; a positive integer limits concurrently running subagents per project, never above the host cap.').default(0).volatile(),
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
	// Darwin paired judge: independent subagent vote count, odd ≥3 (near-ties may raise to 5).
	skilloptJudgeVotes: z.number().step(1).min(3).max(9).default(3),
	// Default workspace directory for the fresh-install default project and the "New project" dialog; empty means the host cwd (see boot).
	defaultWorkspace: z.string().default(''),
	// Subagent provider name for starting member sessions; empty resolves automatically from what the host actually registers (default spawn).
	subagentProviderName: z.string().default('spawn'),
	// Member shell risk guard: 'warn' logs diagnostics only (default), 'block' rejects outright, 'off' does not intervene.
	// Real incident: a member wrote serve.ps1 and started a background process in a hidden window, triggering antivirus alerts.
	shellGuard: z.union(['off', 'warn', 'block']).default('warn'),
	// Bounded autonomy: after each Human action, how many rounds the PMO may advance autonomously (meets when there is no active Task, drafts the next batch of cards);
	// when exhausted it pauses and tells the main stream, waiting for the Human to renew. 0 = never advance autonomously. Issue #1: a single "are you there" ran 7 hours.
	pmoMaxRounds: z.number().step(1).min(0).max(100).default(3),
	// Staffing advice: claimable todos with no one taking them, or a queue awaiting acceptance, lasting this many minutes counts as "progress too slow" and sends a staffing advice to the Human inbox.
	staffingAdviceMinutes: z.number().step(1).min(1).max(1440).default(30),
	// Sampling period for the read-only roster sweep. 0 disables it; trial records are read back from full diagnostic logs.
	staffingReviewMinutes: z.number().step(1).min(0).max(1440).default(0),
	// Initial team for a new project: built-in teams/<team>/, or ~/.dsh/ai-team/catalog/user/teams/<team>/ (same-name overrides the built-in).
	teamPreset: z.string().default('default'),
});

/** Talent market catalog (user-built + plugin bundled; re-read each time, file changes need no restart). See lib/domain/catalog.js. */
function talentCatalog(diag) {
	return loadCatalog({ roots: catalogRoots({ dshHome: dshHome() }), diag });
}

/** A member's skills are looked up first in its talent catalog (talents/<talent>/skills/), then in the roots given by the caller. */
function memberCatalogDirs(member, diag) {
	const talent = typeof member?.talent === 'string' ? talentCatalog(diag).talents.get(member.talent) : undefined;
	return talent === undefined ? [] : [talent.dir];
}

function memberWorkspace(member, runtime) {
	const workspacePath = runtime?.service?.state?.projects?.[runtime.id]?.workspacePath;
	return member?.workspace || (typeof workspacePath === 'string' ? workspacePath.trim() : '');
}

/**
 * Lookup roots for member skills (team procedure directories are also prefixed by preset): talent bundled → workspace `.dsh` → user `~/.dsh` → project data directory.
 * Used to support Markdown outside the host skill directory.
 */
function memberSkillRoots(member, runtime, diag, talentRoots = memberCatalogDirs(member, diag)) {
	const dir = memberWorkspace(member, runtime);
	return [...talentRoots, ...(dir ? [join(dir, '.dsh')] : []), dshHome(), runtime?.dir].filter((root) => typeof root === 'string' && root !== '');
}

/** Team and talent bundled Markdown still take priority; whole packages in the registry load through the host skill tool. */
async function memberHostSkillReferences(names, ownedRoots, summaries) {
	const registered = new Set(summaries.map((skill) => skill?.name));
	const references = new Set();
	for (const name of names) {
		if (registered.has(name) && await findSkill(ownedRoots, name) === null) references.add(name);
	}
	return references;
}

/** Which team a new project uses: the one chosen at creation first, then plugin setting `teamPreset`, finally the built-in default team. */
function teamPresetFor(config, diag, chosen = '', catalog = talentCatalog(diag)) {
	if (chosen !== '') {
		const entry = listTeams(catalog).find((team) => team.id === chosen);
		if (entry === undefined) fail(ERRORS.INVALID_ARGUMENT, `Team does not exist: ${chosen}`, { status: 400 });
		if (entry.broken) fail(ERRORS.INVALID_ARGUMENT, `Team "${entry.name}" references a missing talent; fix it first`, { status: 400 });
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
	if (workspacePath === '') fail(ERRORS.INVALID_ARGUMENT, 'The workspace directory is required: choose an existing directory', { status: 400 });
	requireWorkspaceDirectory(workspacePath, 400);
	return { name, goal, workspacePath };
}

/**
 * Lazy shell service proxy: plugin injection may happen before the shell service is ready, so registration and tick
 * must fetch it at call time, avoiding "not ready at boot → the whole skill chain silently skipped".
 */
/**
 * Get a DSH service: cordis injects as properties (ctx.tools / ctx.shell ...),
 * ctx.get(name) is a separate lookup; availability differs across host versions, so try the property first, then get.
 */
function serviceOf(ctx, name) {
	// cordis Context is a Proxy: accessing an uninjected property throws, so try/catch is required;
	// when the property is unavailable fall back to ctx.get(name) (optional service missing returns undefined).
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

/** Online catalog status for the UI: never expose local absolute paths. */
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
	// The desktop launcher does not export DSH_PROFILE, but passes the profile directory as a **positional argument**
	// (… <dsh-root> C:\Users\…\.dsh\profiles\desktop …). Parsing rules live in
	// lib/ledger/namespace.js: `--profile x`, `--profile=x`, positional paths, and env must all be recognized.
	return resolvedProfile().name;
}

/**
 * Open the default Project ledger and seed the Human + Project skeleton once.
 * A torn tail is repaired by the writer; the repair is recorded as a system
 * event so the append-only history explains the gap.
 */
async function boot(diag, config = {}, persistence) {
	const dataDir = join(dshHome(), 'ai-team', profileName());
	// Older versions wrote desktop profile data into `ai-team/default/` (profile name only recognized
	// `--profile`, while the desktop launcher passes it positionally). Here we do a one-time, data-driven, reversible
	// migration: migrate only when the old namespace clearly has more data; rename and keep the target's original content, deleting nothing.
	const legacyDir = join(dshHome(), 'ai-team', 'default');
	// Migrate only for the **desktop launcher** (profile passed positionally): that pitfall was caused by it.
	// Starting a CLI with --profile ai-team must not steal the GUI's team.
	if (dataDir !== legacyDir && ['argv-path', 'profiles-single'].includes(resolvedProfile().source)) {
		migrateLegacyNamespace({ fromDir: legacyDir, toDir: dataDir, diag });
	}
	// Default workspace directory: rules and priority in lib/host/default-workspace.js (independently tested).
	let defaultWorkspace = resolveDefaultWorkspace({
		configured: typeof config?.defaultWorkspace === 'string' ? config.defaultWorkspace : '',
		cwd: process.cwd(),
		home: homedir(),
		dataDir,
		// The whole ~/.dsh cannot be a workspace directory (the desktop launcher's cwd is the profile directory).
		// Also exclude `.dsh` under the **real** home: when `DSH_HOME` is pointed elsewhere (tests, isolated instances),
		// dshHome() no longer covers the desktop profile directory, and that path could still be suggested.
		excludeRoots: [...new Set([dshHome(), join(homedir(), '.dsh')])],
	});
	// The fallback suggestion is `~/works`: it may not exist yet, and `project.workspace.update` accepts only
	// an existing directory. The user confirmed this subdirectory, so create it here (if creation fails, give no suggestion).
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

	// Index backfill: old data whose ledger has a workspace directory but whose registry is still empty (`project.activate`
	// opens a new runtime with the registry value). Fill only empty values, never overwrite existing settings.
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
	// Library modules (ledger / registry / host-agent / skill-provider / jobs) cannot get diag,
	// and previously could only console.warn — unsearchable online. Here connect the shared failure sink to the real diag.
	const removeDiagSink = installDiagSink((row) => diag.append(row));
	// Startup probe: both real-world possibilities for `NOT_RESUMABLE` point to "cannot get the service" —
	// `agents.resume` throws "cannot resume: session persistence is not configured" when `sessionPersistence` is missing,
	// and `subagents.coldResume` returns notFound directly when the same service is missing.
	// Record missing critical services as `.fail` (visible at the default publish level),
	// requiring no more guessing.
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
	 * After boot, actually read a known session once to expose persistence's raw error.
	 *
	 * Real-world `NOT_RESUMABLE` investigation ended with only "persistence cannot read the session" left:
	 * session file healthy (87 events, descriptor continuable), directory keys and filenames match backend rules,
	 * workspace registration complete. `persistence.stat` is `sessionQuery.observeSession`'s first real
	 * read; success/failure both give a diagnosis.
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
	// Unified landing point for HTTP-layer failures/rejections (route.reject is in the errors allowlist).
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
		// The avatar library is not bundled: use the local cache first, then fetch latest from npm in the background (lib/domain/avatar.js).
		const avatarLib = startAvatarLib({ dshHome: dshHome(), diag });

		let booted = null;
		let bootError = null;
		let blueprintGuardReady = false;
		// Unload gate: async chains still in flight after teardown (boot continuation, ensureParent, archive repair retries)
		// must not keep writing state, or they would stuff handles into already-cleared maps or re-create timers after cleanup.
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
		/** Which team a session belongs to (PMO host session or member session): stop guard and progress discipline share this check. */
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
				const created = await registry.create?.(path, projectRuntime.service.state.projects[projectRuntime.id]?.name ?? 'Wenyuan Pavilion');
				return created ?? null;
			} catch (error) {
				diag.append({ ev: 'workspace.fail', projectId: projectRuntime.id, path, message: error?.message ?? String(error) });
				console.warn('[ai-team] workspace unavailable:', error?.message ?? error);
				return null;
			}
		};
		// Session titles include the project prefix: same-named members across projects cannot be distinguished in the DSH sidebar (confirmed by the user).
		const memberSessionTitle = (member, projectName) => `${projectName ? '[' + projectName + '] ' : ''}${member?.name ?? 'Agent'} (${member?.role ?? 'Agent'})`.trim().slice(0, 120);
		const projectNameOf = (projectRuntime) => projectRuntime?.service?.state?.projects?.[projectRuntime?.id]?.name ?? '';
		const pmoSessionTitle = (projectName) => `${projectName ? '[' + projectName + '] ' : ''}Wenyuan Pavilion · PMO`.slice(0, 120);
		/** Rename an online session (idempotent); skip when offline and retry later. */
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
			// Members of archived projects (read-only view) no longer work: attaching them only produces
			// a pair of doomed `workspace.attach.fail` on every boot (the session cwd is a historical plugin data directory).
			// Handled by "change directory + rebuild session"; do not create noise here.
			const projectState = projectRuntime?.service?.state?.projects?.[projectRuntime?.id ?? ''];
			if (projectState?.status === 'archived') return;
			const workspace = await workspaceForProject(projectRuntime);
			if (workspace === null || workspace === undefined || typeof workspace.attachSession !== 'function') return;
			try {
				await workspace.attachSession(sessionId);
			} catch (error) {
				diag.append({ ev: 'workspace.attach.fail', sessionId, projectId: projectRuntime?.id ?? null, message: error?.message ?? String(error) });
				// cwd does not change with attach: such failures can only be fixed by rebuilding the session; state the action directly in the log,
				// otherwise the user sees only a warning and members keep working in the plugin data directory.
				console.warn('[ai-team] member session workspace attach failed:', error?.message ?? error, '— reseat the member (team member.reseat) to recreate its session in the project workspace');
			}
		};
		// Old member sessions replaced by reseating are removed from the workspace. The host has no API to delete sessions;
		// without removal every rebuild adds a never-used session to the workspace list (real il2c case:
		// 322 self-heal rebuilds on 11-12/13 → 323 dead sessions attached under the il2c workspace).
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
			// Reasoning effort must also be recorded: writing only provider/model makes the next round fall back to the model default (real case:
			// max at creation; after appending this event the second request became high).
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
					// Unload before boot settles: teardown did not see booted at the time, so nobody closed the ledger; the next
					// composition in the same process reads a lock with pid=this process and is permanently E_LOCKED. Close it here and wire no more.
					if (disposed) {
						await Promise.allSettled([...value.runtimes.values()].map((runtime) => runtime.close()));
						diag.append({ ev: 'boot.after-dispose', projects: value.runtimes.size });
						return null;
					}
					booted = value;
					for (const runtime of booted.runtimes.values()) runtime.service.inTurn = id => turnsInFlight.has(id);
					// Decisive probe: actually read a known session once. Both cold-recovery symptoms
					// (`agents.resume` reports persistence not configured, `coldResume` reports notFound)
					// expose the raw error code here — no more guessing from the log line
					// "subagent X is unavailable".
					await probePersistence(value.sessionIds);
					// Unloaded during the probe: teardown already closed the ledger based on booted; later reconciliation/wake/sweep must not run.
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
					// Archive repair cannot wait for the tick: workspaceRegistry becomes active only after sessionPersistence and
					// history bootstrap finish, often unavailable at boot. Try once here,
					// then cover readiness with a short retry window (2s × 30) instead of waiting for the 60s tick.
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
					// diag is the only persistent channel: console only means undiagnosable online.
					diag.append({ ev: 'member.failure.record.fail', memberId: member.id, message: error?.message ?? String(error) });
					console.warn('[ai-team] member failure record failed:', member.id, error?.message ?? error);
					return finish();
				}
				// Not retryable != not recoverable: model_unavailable / context_overflow declare
				// fallback (route switch); previously always calling next() made their fallback unreachable.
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
		// Diagnostics: record tool names and preset visible to the member agent. Canonical signature (cordis_inspect_query
		// Event/agent/created measured): single-parameter payload = { agent, source, signal },
		// not (scopeCarrier, agent). Reading it as two parameters previously treated payload as agent, so agentId was always null.
		const offAgentCreated = typeof ctx.on === 'function'
			? ctx.on('agent/created', (payload) => {
				try {
					const agent = payload?.agent;
					const agentId = agent?.id ?? null;
					if (agentId === null) return;
					const runtime = runtimeForAgent(agentId);
					if (runtime === null) return; // Only observe member sessions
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
		// Sessions with a turn running (host turn/start → turn/end). The ledger has no "turn end" event,
		// so once a member projection is session-bound it is always running; if re-dispatch treated that as busy it would never dispatch (#18:
		// il2c: 0 pmo_dispatch among 2997 wakes). In-process state, cleared on restart — no turn is running after a restart anyway.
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
				// Sessions without a composer subscription are not predicted. When opened again the client actively fetches the latest segment.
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
		// Team progress discipline: system prompt section + correction when a turn closes "attaches actions to clock times" (il2c: "tonight 03:17 natural-phase checkpoint").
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
				// A restricted host (boot.refused: no session/subagent service, not full-access) does not run the team anyway;
				// a missing systemPrompt section derives from the same cause, so do not log a .fail line each time (il2c 11-16: 42 times).
				diag: access.ok ? diag : undefined,
				newId: randomUUID,
			});
		} catch (error) {
			diag.append({ ev: 'team.discipline.fail', message: error?.message ?? String(error) });
		}
		// The host session model does not run itself: Human and member messages are forwarded into the Wenyuan Pavilion main stream, and member closing reports
		// are presented verbatim without the model (il2c 11-17: woken by notifications it became a second PMO; 11-19: only a row of "completed, took 1 second" remained).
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
			// Closing-report header: member name + avatar (self-set > source talent > default, same face as the UI).
			memberOf: async (projectId, senderSessionId) => {
				const member = Object.values(projectRuntime(projectId)?.service.state.members ?? {}).find((entry) => entry?.sessionId === senderSessionId);
				if (member === undefined) return null;
				const talent = typeof member.talent === 'string' ? talentCatalog(diag).talents.get(member.talent) : undefined;
				let avatarUrl = null;
				try {
					// The library syncs lazily (checked only when the UI requests an avatar); here too wait for one in-flight sync, and show only the name if unavailable.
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
				id:randomUUID(),role:'user',source:{kind:'ai-team'},content:[{type:'text',text:'[Plugin runtime feedback] '+text}],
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
				try { teamDiscipline.observe(session, event); } catch { /* observation failure must not affect the event stream */ }
				try { deferredWakes.observe(session, event); } catch { /* observation failure must not affect the event stream */ }
				if (typeof session?.id === 'string') {
					if (event?.type === 'assistant/message' || event?.type === 'turn/end') requestAttempts.delete(session.id);
					if (event?.type === 'turn/start') turnsInFlight.set(session.id, null);
					else if (event?.type === 'turn/end') turnsInFlight.delete(session.id);
					else if (event?.type === 'tool/call' && turnsInFlight.has(session.id)) {
						const args = teamCallArguments(event);
						if (typeof args?.taskId === 'string') turnsInFlight.set(session.id, args.taskId);
					}
				}
				// Member output probe: directly observe what a member turn produced (the only plugin-visible channel for judging "is the member actually
				// working / calling tools").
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
					// At turn end the handle may already be closed (the session is reclaimed after turn/end): that is not a defect;
					// logging it as `.fail` makes the default errors-level log look like it is always failing.
					if (/closed handle/i.test(message)) {
						diag.append({ ev: 'session.flush.skipped', sessionId: session?.id ?? null, message });
					} else {
						diag.append({ ev: 'session.flush.fail', sessionId: session?.id ?? null, message });
						console.warn('[ai-team] member session flush failed:', message);
					}
				}
				// A direct answer may have no team ledger event. After persisting, notify this project to refresh.
				notifyMemberHistory(eventRuntime.id, member.id);
				// All turn outcomes must be visible: `blocked` means the turn was rejected before sending a model request
				// (typical cause: the session or a lineage ancestor was archived); `error` means the model/tool chain failed.
				// The old implementation recognized only completed; those two outcomes were silently dropped and the recovery chain never fired.
				const endKind = event?.data?.reason?.kind ?? 'unknown';
				if (endKind !== 'completed') {
					diag.append({
						ev: 'member.turn.blocked',
						memberId: member.id,
						sessionId: session?.id ?? null,
						kind: endKind,
						reason: event?.data?.reason?.error?.message ?? null,
					});
					// The most common cause of blocked is the archive gate: immediately recheck lineage archive status.
					if (endKind === 'blocked') void repairArchivedHosts();
					// Tool arguments truncated in transit (MALFORMED_RESPONSE): that call did not execute and the member
					// stopped halfway. Resending usually fixes it; hand it to a budgeted continuation (see retryMalformedTurn).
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
		// One PMO session per project (core model): projectId → ready host / in-progress creation.
		const hosts = new Map();
		const hostPromises = new Map();
		const needsRouteRepair = new Set();
		const paused = runtime => heap.active || runtime.service.state.projects?.[runtime.id]?.runState === 'stopped';
		// Merge-check the member release, acceptance, and staffing events in the same batch. Actual allocation is rechecked under the project write lock.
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
			if (heap.active || (!human && paused(runtime))) throw Object.assign(new Error('Project paused auto-dispatch'), { code: 'E_PROJECT_PAUSED' });
		}
		// Route-stale reconciliation: when the ledger is refolded, every member whose "last failed route != current config"
		// gets routeStale (old data needs no migration script), but that mark only triggers a wake plan on a **new configuration event**,
		// and failed members are excluded from auto-wake. So after boot, force one rebuild
		// so the upgrade itself rescues stuck members.
		function reconcileRoutes(runtime) {
			if (paused(runtime)) { needsRouteRepair.add(runtime.id); return; }
			needsRouteRepair.delete(runtime.id);
			for (const member of Object.values(runtime.service.state.members ?? {})) {
				if (member.kind !== 'agent') continue;
				// Two cases of "should rebuild": route stale (provider/model changed), or the last failure was runtime/provider
				// unavailable (with rc.2 lacking list(), activation all failed with E_RUNTIME_UNAVAILABLE, members went to failed,
				// and waker no longer wakes failed — without rescuing here they would never wake).
				const runtimeUnavailable = isRuntimeUnavailableFailure(member);
				if (member.routeStale !== true && runtimeUnavailable !== true) continue;
				if (member.status === 'retired') continue;
				// Idle members whose model changed but who never had a session have no old route to fix. Their first message activates them,
				// avoiding a rebuild instruction unrelated to the user on restart. Members with an existing failure recover as usual.
				if (!member.sessionId && member.status === 'idle' && !member.lastFailure) continue;
				// One session per member: create a new session only on "route stale" (Human changed provider/model, and a session's route is
				// pinned at creation). After a runtime-unavailable recovery, reuse the existing session as-is — rebinding the same
				// session brings the member back to running, after which delivery goes through subagents.sendMessage as usual (cold recovery belongs to the host);
				// only members with no session yet are created for the first time.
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
							? 'Runtime recovered (previously interrupted because the subagent provider was unavailable). First read the current state of tasks and thread, continue unfinished work, and do not repeat completed work.'
							: 'Model/provider switched and the session was rebuilt under the new route. First read the current state of tasks and thread, continue unfinished work, and do not repeat completed work.',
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
		// First activation uses the latest config directly. A live session's model cannot be replaced in place, and queued messages cannot follow a rebind.
		const directSessionChanged = (row, member) => !row || (member.sessionId && member.routeStale)
			|| (row.binding && row.binding !== member.sessionId);
		// DSH accepting a message and writing the ledger are two boundaries. If persisting the receipt fails, only retry the receipt; do not send again.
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
		// Wakes the host temporarily cannot deliver (after hot reload the old tree has not dispersed / over the concurrency cap and queued): deliver when the time is right (lib/runtime/deferred-wakes.js).
		// When auto-dispatch is stopped, allow only member conversations explicitly initiated by the user.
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
			// Provider probe status dedup: missing capability / confirmed no provider are each logged only once, avoiding log spam every round.
			let lastProviderState = '';
		// The PMO tick is fire-and-forget: a slow tick (model/IO) is re-entered by the next minute's timer,
		// causing autoAnswerDecisions/reconcileJobs to run on the same ledger concurrently. Dedup by Project.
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
		// Reconcile for the same project directory is mutually exclusive: the PMO tick and the skillopt_jobs tool harvest the same batch of
		// jobs at once, both doing "read job state → write back"; under concurrency a late decision can overwrite the previous result.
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
		// Throttle state for always-dispatch-idle (per project): last request time, situation signature, repeat count of the same situation (planIdleStaffing).
		const pmoLastStaffing = new Map();
		const pmoStaffingReviewWindows = new Map();
		// DSH's ActivationPool allocates per root Agent; the observed cap varies with the current project tree.
		const pmoLastEscalate = new Map();
		const pmoLastReview = new Map();
		let pmoTimer = null;
		// Project workspace directory (explicit, no fallback): null means not set yet. Historical versions fell back to
		// runtime.dir (the ledger directory) here, which pinned member session cwd into the plugin data directory.
		// {{GOAL}} in skills: the project goal comes from ledger projects[id].goal; if unset, say so explicitly rather than letting members
		// guess from a blank line (this is also the replacement for {{GOAL}} previously appearing literally).
		// cwd → project: the skill provider's get() only sees cwd, so with it we can look up the owning project
		// and render `{{GOAL}}` as that project's goal.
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
			return text === '' ? '(This project has no goal yet: fill it in in the project brief first)' : text;
		};
		const projectWorkspace = (projectRuntime, member) => member?.workspace
			|| projectRuntime?.service?.state?.projects?.[projectRuntime.id]?.workspacePath
			|| null;
		// Continuation budget for truncated tool arguments: counted separately from "session rebuild" — rebuild loses context,
		// continuation only resends a message, cheaper but still not unlimited.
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
						'The tool call you issued in the previous turn was truncated in transit (Unexpected end of JSON input); that call did not execute.',
						'Please reissue the same call: write the arguments as one compact JSON line and do not expand large text in the arguments;',
						'for long content use shorter wording, or write it to disk first and reference the path.',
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
			// P6 stop gate (event hook side): a stopped project stops **auto-dispatch**; a wake proactively
			// triggered by the Human (e.g. a direct message member.message) still passes — it stops machine-driven
			// dispatch, not the Human channel.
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
			// Evict only **this project's** keys: `head` is the current project's ledger watermark; comparing it with another project's
			// seq would delete all keys just produced by projects with a lower watermark (those keys have not yet done their dedup job).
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
		 * Deliver a batch of wake plans (shared by event planning and "old tree has not dispersed" re-delivery).
		 * @param {{ seq?: number|null, retry?: boolean, capacityRetry?: boolean, human?: boolean }} options human: a message proactively sent by the Human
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
				// The host (rc.2+) has no list() introspection: missing capability != no provider; allow it and leave a trace.
				lastProviderState = 'unknown';
				diag.append({ ev: 'subagents.introspect-missing' });
			}
			const parentInfo = await ensureParent(projectRuntime);
			// A live member already carries the activation context (identity,
			// personality, skills). A wake is only the Task delta; re-sending the
			// whole activation prompt caused the duplicated blocks users saw.
			const wakePrompt = async (plan, member, options = {}) => {
				const state = projectRuntime.service.state;
				// A native user turn submits only the user original text. Extra identity and reply guidance apply only to first activation and legacy relay.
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
			// #65: images/files in Human messages are handed to the member session with the wake (text block + attachment blocks).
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
					// Messaging a member already running does not consume a new slot. Idle members need a new slot,
					// and a late recheck must not take the slot just freed for the head of the queue.
					const root = parentInfo.agent;
					if (!member.routeStale && (treeCapacity.active(root, member.sessionId) || turnsInFlight.has(member.sessionId))) return;
					const { remainingSlots } = treeCapacity.read(root, subagents);
					if (!capacityRetry && remainingSlots > 0) deferredWakes.fillAvailable(root, remainingSlots);
					if (!capacityRetry && deferredWakes.hasCapacityWaiter(root, remainingSlots)) {
						throw Object.assign(new Error('The available slot is currently reserved for the member at the head of the queue.'), { code: 'ACTIVATION_LIMIT_REACHED' });
					}
					if (remainingSlots === 0) {
						throw Object.assign(new Error('Project concurrency is full; wait for the next member to finish.'), { code: 'ACTIVATION_LIMIT_REACHED' });
					}
				};
				// A project without a workspace directory is not woken (same invariant as activate's fail-closed):
				// cold recovery/direct wake would work in the session's original cwd, which should not land in the plugin data directory.
				// This must be checked **before** occupying dedup keys: most of those keys have no time bucket, and if skipped after occupying,
				// the same event (startup/thread/reflection) would never be planned again.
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
					// Route stale (member provider/model changed): a live session's provider was fixed at creation,
					// so waking directly only keeps using the old route — in practice "model changed to Qwen,
					// provider still deepseek-official, always missing DEEPSEEK_API_KEY".
					// Rebuild the session once so the new config takes effect; wakePrompt carries the context.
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
							// The placeholder must be created in the **synchronous** section: previously `prompt: await wakePrompt(...)` was written in the
							// call, so await yielded before the single-flight table was registered, and two concurrent plans each
							// started an activation (two sub-sessions).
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
								// The first task of this member is no longer valid; a valid message waiting for it needs to take over the activation.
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
						// The shared reviewer may have accepted other cards during this coordinated activation or cold-recovery queue.
						if (!stillNeeded()) {
							if (plan.directSeq) return recordDirect(projectRuntime, plan, 'E_SESSION_CHANGED');
							wakeKeys.delete(plan.key);
							return;
						}
						let userMessage;
						if (plan.directSeq && typeof subagents.prompt === 'function') {
							// prompt is a user-facing independent turn. Only deliver directly after confirming the child session belongs to the current project.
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
							// Only the cold path (session offline) attaches the Thread tail: members use it to resume without recalling from scratch;
							// on the hot path the context is already in the session, so attaching it only wastes tokens.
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
					// The host temporarily cannot deliver — this is not a broken session: store it and deliver when the time is right, without logging a failure.
					// - after hot reload "old tree has not dispersed": a turn a member opened before reload still hangs under the old plugin instance's host Agent (il2c 11-19 04:47).
					// - over the host concurrency cap (default 8): the host rejects without queuing, and the plugin queues the extra team members.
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
					// Field root cause: the member session's **write handle was not released** — `sessions.get()` can no longer find it,
					// but persistence still judges it "already owned by an active write handle",
					// so cold recovery always fails. This is a Harness-side handle leak; the plugin can only rebuild.
					// Classify it as a separate event: stop such inevitable failures from spamming hundreds of `wake.fail` every day,
					// while still visible at `full` level and keeping the rebuild path unchanged.
					diag.append({
						ev: classifyWakeFailure(causeChain),
						projectId: projectRuntime.id,
						memberId: plan.memberId,
						taskId: plan.taskId ?? null,
						reason: plan.reason,
						code: error?.code ?? null,
						message: error?.message ?? String(error),
						// The outer error only says "subagent X is unavailable"; the real cause is in cause
						// (persistence cannot read the session / descriptor not resumable / lineage check failed).
						// Without surfacing it, only the same unhelpful message appears every time.
						cause: causeChain,
					});
					console.warn('[ai-team] wake failed:', plan.memberId, error?.code ?? error?.message ?? error);
					// Session continuation failed: do not automatically create a subagent (see the legacySession branch below); only mark the member
					// failed and hand it to the Human; a session being occupied (write handle busy) is transient,
					// not a failure, and the next wake delivers to the same session as usual.
					// Note: member is a try-block variable; the catch must fetch the member from state.
					const targetMember = projectRuntime.service.state.members?.[plan.memberId];
					const failureText = `${error?.code ?? ''} ${error?.message ?? String(error)}`;
					// Probe (.fail suffix so it is visible at errors level): why self-healing did not trigger.
					diag.append({
						ev: 'wake.catch.probe.fail',
						memberId: plan.memberId,
						reason: plan.reason,
						hasTarget: targetMember !== undefined && targetMember !== null,
						sessionIdType: typeof targetMember?.sessionId,
						failureText: failureText.slice(0, 160),
					});
					// Judge only by structured error codes: broad word matching over the whole message would also match transient/unrelated errors like "sessions
					// service is unavailable" or "task not found", causing force reseat and losing member session context.
					// 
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
						// One session per member (official contract: a resumable subagent is created only at the first startActivation;
						// after that always subagents.sendMessage, and the host cold-resumes when offline). When the original session cannot be continued, the plugin
						// **does not create** a new subagent: mark the member failed (waker no longer wakes it), give the Human a decision item,
						// and let the Human manually rebuild (member.reseat) or investigate the host. Field lesson: self-heal rebuilding created 322 subagents
						// in two days on il2c (issue #1 is also this path).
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
								message: `Session ${targetMember.sessionId} cannot be continued (${failureCode}). The plugin will not automatically create a subagent; manually rebuild this member or investigate the host.`,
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
		// When the nightly SkillOpt loop (handoff backend) stops at "calls awaiting an answer", a one-shot subagent acting as the reviewer
		// answers each question and reruns the scheduled task (lib/skillopt/handoff-answerer.js). Like job harvesting, it is not constrained
		// by pmoAuto/stop gate: the nightly loop was scheduled by the Human and is unrelated to PMO dispatch.
		// Do not await: rerunning the engine can take a long time and must not hold the tick; only one step per workspace at a time.
		const handoffBusy = new Set();
		// The answer subagent's final text is kept in memory by childId: activation.result is the data path measured as available for review subagents;
		// a finished subagent cannot be found in agents/sessions, and observeChild keeps reporting running
		// (il2c real case: the turn ended at 16:39:59 but it was still judged running 15 minutes later). Plugin restart loses memory; retry by TTL.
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
						// The answer happens in an empty directory outside the workspace: project AGENTS.md / repo do not enter the answer context,
						// and tool calls are all rejected by registerOneShotToolGuard.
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
					// Ledger repair may reuse sequence numbers; continuation is valid only if the original watermark is still on this hash chain.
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
			// Archive repair retry point: workspaceRegistry is often not active yet at boot, so wait for the tick
			// (60s later) and try again; once repaired, set the flag and every later tick returns immediately.
			await repairArchivedHosts();
			// Job harvesting runs before the pmoAuto gate: optimization jobs started by the Human are unrelated to PMO dispatch
			// and must converge even when PMO auto is off (otherwise the job stays in generating forever).
			// Two-phase async optimization job harvesting: unrelated to task dispatch, placed before the stop gate —
			// Human-started jobs must converge in any run state (generate/review/persist).
			let reconciled = true;
			try {
				reconciled = await reconcileWithLock(projectRuntime.dir, {
					ctx,
					// Jobs belong to the project data directory (same as where skillopt_optimize writes):
					// unrelated to the workspace/active project, so any tick can find jobs to harvest.
					projectDir: projectRuntime.dir,
					deps: {
						now: () => Date.now(),
						provider: resolveSubagentProviderName(serviceOf(ctx, 'subagents'), config?.subagentProviderName),
						// parent is resolved lazily: only needed when starting judge subagents; the generating phase
						// does not depend on the agents service, avoiding the whole block failing when the service is unavailable during tick.
						ensureParent: () => ensureParent(projectRuntime),
						votes: config.skilloptJudgeVotes ?? 3,
						startChild: async (label, spec) => {
							// Must go through serviceOf: this is not in the lexical scope of activateMember/wakeFromResult,
							// and writing subagents bare would throw ReferenceError in the judge round.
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
			// The gate must be re-read after await: reconcileJobs may take several seconds, during which the Human
			// may have disabled PMO / archived / stopped the project; using the pre-await snapshot would keep writing the ledger.
			const project = projectRuntime.service.state.projects?.[projectRuntime.id];
			// P6 stop gate: a stopped project stops all dispatch (re-dispatch/heartbeat/escalation/continue all stop),
			// running turns finish naturally; the wake event hook checks the same (see wakeFromResult).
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
				if (project.blueprint) break; // Wait for inbox/acked in the trial, then deliver by current role.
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
			// Sweep reminders: the two clocks (Thread idle / state stalled) are decided in planTaskNudges (lib/host/pmo.js).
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
			// During the async delivery above it may already have finished; use the latest board to decide whether staffing is still needed.
			const staffing = planIdleStaffing(projectRuntime.service.state, { now, inTurn: (id) => turnsInFlight.has(id), last: pmoLastStaffing.get(projectRuntime.id) });
			if (staffing !== null) {
				pmoLastStaffing.set(projectRuntime.id, { at: now, signature: staffing.signature, repeats: staffing.repeats });
				diag.append({ ev: 'pmo.staffing', projectId: projectRuntime.id, claims: staffing.claims, spare: staffing.spare, repeats: staffing.repeats });
				await wakeFromResult(projectRuntime, {
					event: { type: 'pmo/staffing', payload: { claims: staffing.claims, spare: staffing.spare, bucket: Math.floor(now / 60_000) } },
				}, {});
			}
			// Staffing advice: when progress is too slow (nobody taking todos / a long queue awaiting acceptance), send a suggestion to the Human inbox; the Human decides (planStaffingAdvice).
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
			// P1a gate update: empty project not explicitly started by the Human → wait for the first instruction; an explicit start
			// (project.runState=running) counts as an instruction and lifts the wait.
			const hasAnyTaskHistory = Object.keys(state.tasks ?? {}).length > 0;
			if (!hasAnyTaskHistory && project.explicitStart !== true) return;
			// The receipt of successful delivery is persisted. Merely elapsing time or a restart does not create new work.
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
				`Member: ${member.name}`,
				`Role: ${member.role || 'Team member'}`,
				`Current personality: ${member.personality || '(empty)'}`,
				`Notes: ${(member.notes ?? []).slice(-8).join('; ') || '(empty)'}`,
				`Skills: ${(member.skills ?? []).join(', ') || '(empty)'}`,
				`Recent tasks:\n${tasks || '(none)'}`,
				'',
				'Using the material above, distill this member working personality into one concise, executable, verifiable paragraph in English.',
				'Output only JSON: {"personality":"..."}; no Markdown, explanation, or code blocks.',
			].join('\n');
			let text = '';
			try {
				const stream = llm.stream({
					provider: selection.provider,
					model: selection.model,
					// GenerateOptions has no top-level `system` field; the distiller
					// constraint travels as a system-role message.
					messages: [
						{ role: 'system', content: [{ type: 'text', text: 'You are the team personality distiller. Output only the requested JSON and call no tools.' }] },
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
				// When a member loads a skill on demand with the `skill` tool, content is returned verbatim from the file — if `{{GOAL}}`
				// is not rendered here, the member sees the literal. cwd comes down with candidates from list(),
				// and here we look up which project it belongs to and take that project's goal from the ledger.
				resolveVars: ({ cwd }) => {
					const project = projectForCwd(cwd);
					return {
						GOAL: project?.goal || '(This project has no goal yet: fill it in in the project brief first)',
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
			// Lazy shell proxy: when injection happens before the shell service is ready, registration must still complete —
			// fetch each call to avoid "shell not ready at boot → the whole skill chain silently skipped".
			const shellProxy = lazyShellService(ctx);
			if (!tools?.register && access.ok) {
				diag.append({ ev: 'skillopt.skip.fail', hasToolsRegister: false, hasShell: Boolean(serviceOf(ctx, 'shell')) });
				console.warn('[ai-team] SkillOpt tools not registered: no tool registry');
			}
			if (tools?.register) {
				// Darwin validation gate (aligned with darwin-skill v2.1): before adopt it must
				// pass a paired independent judge majority; the absolute rubric score is only for triage.
				const engineScript = fileURLToPath(new URL('./lib/vendor/skillopt/scripts/sleep.py', import.meta.url));
				const readPair = makeReadPair({ shell: shellProxy, engineScript, diag });
				const judge = makeJudge({
					memberStarts,
					subagents: treeCapacity.guard(serviceOf(ctx, 'subagents')),
					// Lazy resolution: ensureParent is defined after apply (const TDZ),
					// and judge is only called on adopt, so do not evaluate it here eagerly.
					ensureParent: () => ensureParent(),
					providerName: () => resolveSubagentProviderName(serviceOf(ctx, 'subagents'), config?.subagentProviderName),
					votes: config.skilloptJudgeVotes ?? 3,
					diag,
				});
				const adoptGate = createAdoptGate({
					readPair,
					// Two-phase async mode: tool execute cannot wait for subagents, so the criterion becomes
					// an existing paired keep record for the skill in results.tsv (synchronously checkable).
					// The results.tsv write root is the plugin data directory (job.project = runtime.dir), while
					// the adopt gate receives the model-passed args.project (usually the workspace). Checking only the latter
					// would never find the keep record and adopt would always be rejected — check both roots here.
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
				// Authorization gate: these tools are globally registered, but adopt/schedule change live files and the system
				// cron. Allow only team members and root sessions facing the Human; reject one-shot subagents.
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
				// 9-dimension rubric (triage) and independent judge (keep/revert) exposed as new tools.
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
					// DSH tool output protocol: render must return a content array (same as vendored).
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
					// DSH tool output protocol: render must return a content array (same as vendored).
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
				// Darwin Phase 2: automatic hill-climbing (diagnose → generate → write → judge → keep/revert).
				// Only one dimension per round; versioning uses a clean git repo, otherwise .bak backups.
				// Two-phase async: the tool only starts the generation subagent and writes a job; harvesting is done by the PMO tick
				// (tool execute cannot synchronously wait for a one-shot subagent — measured: result never settles).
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
							// Phase one: give only diagnosis and rewrite requirements (the candidate is generated by the calling agent — it is the LLM;
							// the plugin no longer tries to read one-shot subagent output).
							// Reuse weakestDimension (already excludes dim8: measured performance cannot be statically rewritten).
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
						// Review delivery goes through the reviewer's existing session (subagents.sendMessage handles cold recovery since 0.4.88).
						// Older versions forced a reviewer session rebuild before each review — adding a subagent on every call.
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
							// Persist the job as soon as the card is created: if the process crashes while delivering the review request, the next round can still
							// read the card id from the job, and the timeout terminal state closes it out instead of leaving an orphan card.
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
						// Proactive harvesting: tool call drives it (does not depend on the PMO timer — measured: after host hot reload/
						// restart setInterval may not be recreated; tool-driven keeps the chain usable).
						const explicit = typeof args?.project === 'string' && args.project !== '' ? args.project : null;
						// Jobs belong to the project data directory (runtime.dir); an explicit path is only an additional search root.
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
						// Jobs in judging state: collect votes from the review card (ledger channel), not subagent reconcile.
						const actor = { kind: 'human', memberId: HUMAN_ID };
						// Close the review card: all three terminal states (success, timeout, conflict) must close it. Otherwise the card stays pending and enters
						// the PMO's active set, repeatedly waking the reviewer via heartbeat/stall/escalate.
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
						// failed terminal state gets a row too (same 10-column format as job-runner.recordFail; 257-#60②).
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
							// job.project is an absolute path; after namespace migration it points to the old directory, and an exact comparison would make
							// these judging jobs skip forever (no votes and no timeout). Prefer identical directory, otherwise match
							// by project id (directory name).
							const allRuntimes = [...(booted?.runtimes?.values?.() ?? [])];
							const dirName = (value) => String(value ?? '').split(/[\\\\/]/).filter(Boolean).pop() ?? '';
							const runtime = allRuntimes.find((entry) => entry.dir === job.project)
								?? allRuntimes.find((entry) => entry.id === dirName(job.project));
							if (runtime === undefined) continue;
							const collected = collectReview({ service: runtime.service, job });
							const expected = collected.expected ?? job.reviewOrders?.length ?? 3;
							// Consistent with decideByMajority's minimum valid-vote contract: wait for a "majority", not "all votes".
							// Waiting for all votes would leave a 30-minute empty wait then failed if the reviewer misses one.
							const minValid = Math.max(1, Math.ceil(expected / 2));
							if (collected.votes.length < minValid || collected.decision?.verdict === 'inconclusive') {
								// The review channel is explicitly excluded from reconcileJobs and has no TTL backstop: when the reviewer does not reply
								// the job stays judging forever and the review card stays active. Add a timeout terminal state here.
								if (isJobExpired(job, Date.now(), REVIEW_JOB_TTL_MS)) {
									const timeoutReason = `review timed out after ${Math.round(REVIEW_JOB_TTL_MS / 60000)}min (${collected.votes.length}/${expected} votes)`;
									writeJob(job.project, {
										...job,
										state: 'failed',
										error: timeoutReason,
										updatedAt: Date.now(),
									});
									await appendFailResult(job.project, job, timeoutReason);
									// Timeout must also close it: otherwise the card stays pending forever and the PMO keeps waking the reviewer.
									await closeReviewCard(runtime, job.reviewTaskId, 'blind review timed out');
									diag.append({ ev: 'skillopt.job.timeout', jobId: job.id, got: collected.votes.length, expected });
									continue;
								}
								diag.append({ ev: 'skillopt.review.waiting', jobId: job.id, got: collected.votes.length, expected });
								continue;
							}
							const kept = collected.decision.verdict === 'keep';
							const jobDir = job.project;
							// Before persisting, confirm live is still the reviewed baseline: manual edits during review must not be
							// overwritten by a revert with a stale snapshot (and vice versa).
							let liveText = null;
							try { liveText = existsSync(job.skillPath) ? readFileSync(job.skillPath, 'utf8') : null; } catch { liveText = null; }
							// live matches the candidate = the previous run already persisted and only wrap-up is left (the process crashed between "change live" and
							// "write results/terminal state"). This is not a conflict: treating it as a conflict would mark
							// a successful keep as failed next round.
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
							// Record the decision in the job first: if the process crashes after "change live", the next run can still see
							// what this was supposed to finish as (combined with the alreadyApplied idempotency check above).
							writeJob(jobDir, { ...job, decision: collected.decision, backup: backupPath ?? job.backup ?? null, applyingSince: Date.now() });
							// keep → persist the candidate; revert → restore the baseline (touch files only after collecting votes from the review card).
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
							// The review card must close: otherwise it stays pending, enters the PMO's active set,
							// and the reviewer is repeatedly woken by heartbeat/stall/escalate (one permanent card per job).
							await closeReviewCard(runtime, job.reviewTaskId, `blind review collected: ${collected.decision.verdict}`);
							diag.append({ ev: 'skillopt.job.done', jobId: job.id, verdict: collected.decision.verdict, better: collected.decision.better, worse: collected.decision.worse, unparsed: collected.decision.unparsed, kept, source: 'reviewer-card' });
						}
						if (jobs.length === 0) return '[skillopt jobs] none';
						// Reread before printing: this call just judged some jobs keep/revert/done;
						// using the pre-call snapshot would show judging with no verdict, opposite to what the user sees.
						const after = roots.flatMap((jobRoot) => listJobs(jobRoot));
						const view = after.length > 0 ? after : jobs;
						return ['[skillopt jobs]', ...view.map((job) => `  ${job.id} ${job.state} ${job.dimension ?? '-'}${job.decision ? ` verdict=${job.decision.verdict} (${job.decision.better}-${job.decision.worse})` : ''}${job.error ? ` error=${job.error}` : ''}`)].join('\n');
					},
				});
				// First save applySkillOpt's real disposer: pointing disposeSkillOpt directly at
				// disposeExtra would cause self-referential recursion (stack overflow at teardown and the original disposer becomes unreachable).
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
						// Submission, re-verification, and returns centrally produce session ends and follow-up wakes. Queuing does not hold the ledger lock;
						// recheck the member, session, and task version when entering the ledger critical section.
						if (!['task.submit', 'task.accept', 'task.request_changes'].includes(command.type)) {
							return runtime.service.dispatch(command);
						}
						const sessionId = exec?.agent?.id;
						const verifyDraft = () => {
							if (disposed || exec?.signal?.aborted || !sessionId ||
								runtime.service.state.members?.[command.actor.memberId]?.sessionId !== sessionId) {
								fail(ERRORS.UNAUTHORIZED, 'The submitting session is no longer valid; resubmit as the current member.');
							}
						};
						return withMemberStart(memberStarts, 'handoff', () => runtime.service.dispatch({ ...command, verifyDraft }), { signal: exec?.signal });
					},
				}), {
					// Visibility must not be based on "the requester is a known member":
					//   * a member's first model step happens before bindMemberSession writes sessionId
					//     (written only after activate() returns); at that point runtimeForAgent(requester) is null,
					//     measured: the first header had 43 tools, the second onward 44, and the difference is exactly team;
					//   * the owner/host is never a member, so by this check it would also lack team.
					// Therefore, once the AI Team runtime in this process has booted, the team board tool is visible to agents.
					when: () => booted !== null,
				})
				: () => {};
			teamToolReady = typeof tools?.register === 'function';
		} catch (error) {
			diag.append({ ev: 'team.tool.fail', message: error?.message ?? String(error) });
			console.warn('[ai-team] team tool registration failed:', error?.message ?? error);
		}
		// Member shell risk guard: the real incident was a member writing serve.ps1 + Start-Process -WindowStyle
		// Hidden being flagged by antivirus. By default only log (warn); reject only when shellGuard='block'.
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
		// Stop means stop: during a stop the PMO and members must not wake each other or spawn
		// subagents through host built-in tools (send_message etc.) — after the real stop the PMO received a "member stopped" notice and used send_message to resume the member for another 25 minutes.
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

		// Historical archive repair: members are child sessions of the host, and `archived-session-gate` walks up subagent
		// lineage; if the parent session is archived the whole lineage is rejected — the turn ends with {kind:'blocked'} and sends no
		// model request (measured: 453 blocked / 0 completed). Older versions used host archiving to hide sessions.
		let hostRepaired = false;
		let hostRepairWarned = false;
		// Startup tick, ensureParent, and blocked turns call this concurrently: repairOnce ensures only one run at a time.
		const repairArchivedHosts = repairOnce(async () => {
			try {
				const registry = serviceOf(ctx, 'workspaceRegistry');
				const repaired = await repairHostSessions({
					runtimes: booted?.runtimes?.values() ?? [],
					sessions: serviceOf(ctx, 'sessions'),
					workspaceRegistry: registry,
					diag,
				});
				// null = workspaceRegistry not active yet (it waits for sessionPersistence and
				// history bootstrap). Keep the unrepaired state for the next tick/ensureParent retry;
				// otherwise one early run would give up forever, which is exactly why the previous version silently failed.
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
				// A bound PMO session is added to the project workspace (registry only, does not wake the session). Before 0.4.90
				// the host was never attached, so it sat in "Ungrouped" in the sidebar; ensureParent only runs on wake, so
				// projects with pmoAuto off and an idle board never get that run after reload (real il2c: 7 members
				// were in the workspace, only the PMO was not). An old host with a mismatched cwd fails attach and logs .fail;
				// at the next wake ensureParent replaces it with a new PMO in the project workspace.
				for (const runtime of booted?.runtimes?.values() ?? []) {
					await attachMemberWorkspace(runtime, runtime?.service?.state?.hostSessionId);
				}
				// The success line must stay at errors level: otherwise "did archive repair run" can never be determined
				// (only the boot moment's deferred.fail line is visible, see the lib/diaglog.js allowlist).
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
		 * Get the project's PMO session (the parent of members). Core model: one PMO per project, residing in the project workspace;
		 * members are its child sessions, so all land in the same workspace. Without a project, use the active project (skillopt reviews etc.
		 * are subagents unrelated to a specific project). Projects without a workspace have no PMO — a workspace is required to work.
		 */
		const ensureParent = async (projectRuntime = booted?.runtime, options = {}) => {
			if (projectRuntime === null || projectRuntime === undefined) {
				throw Object.assign(new Error('no project runtime for the PMO session'), { code: 'E_RUNTIME_UNAVAILABLE' });
			}
			const projectId = projectRuntime.id;
			// fresh: the Human's "new team session" — drop the current PMO handle, do not continue the old session, create a new one directly.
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
					// Parent agent completing after unload: the handle must not stay in the process or write the ledger.
					if (disposed) {
						try { await value.dispose?.(); } catch { /* already gone */ }
						diag.append({ ev: 'host.created.after-dispose', projectId, sessionId: value.sessionId ?? null });
						fail(ERRORS.INVALID_STATE, 'The plugin has been unloaded.');
					}
					// Persist to the ledger (this project only): it determines cold recovery and sendMessage's parent; when the PMO changes, fold
					// marks members under the old PMO routeStale, so the next wake rebuilds them under the new PMO.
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
					// Add to the project workspace and name it: otherwise in the DSH sidebar it is "Ungrouped / unnamed", and member child sessions follow it.
					await attachMemberWorkspace(projectRuntime, value.sessionId);
					if (disposed || hostPromises.get(projectId) !== pending) {
						try { await value.dispose?.(); } catch { /* already gone */ }
						fail(ERRORS.INVALID_STATE, 'The main session was replaced or the plugin was unloaded.');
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
		const heapBusy = { code: 'E_PROJECT_PAUSED', message: 'DSH memory is tight; creating member sessions is paused. Wait for memory to recover and retry.' };
		const activateMember = async (body, projectRuntime, beforeDelivery, inOrder, taskId, stillNeeded) => {
			if (heap.active) return { error: heapBusy, status: 409 };
			const project = projectRuntime.service.state.projects?.[projectRuntime.id];
			if (project?.blueprint && !blueprintGuardReady) return { error: { code: 'E_RUNTIME_UNAVAILABLE', message: 'The host has not registered the first-run trial tool gate' }, status: 503 };
			const member = projectRuntime.service.state.members?.[body.payload?.memberId];
			if (member === undefined) return { error: { code: 'E_NOT_FOUND', message: 'member not found' }, status: 404 };
			if (member.status === 'retired') return { error: { code: 'E_INVALID_STATE', message: 'member is retired' }, status: 409 };
			if (member.status === 'running' && body.payload?.force !== true) return { error: { code: 'E_INVALID_STATE', message: 'member is already running' }, status: 409 };
			// Fail-closed for projects without a directory: members must never run in the host default directory or plugin data directory
			// (projectCwd's dir fallback). Check the workspace explicitly rather than accepting the fallback.
			// Release the old handle before reseat — otherwise force on a directory-less project would kill the handle first then 409.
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
			// Session rebuild (reseat): when a member has a session and this run is force, first release the old session's
			// activation (the plugin holds only the startActivation receipt; cold recovery belongs to the manager), while the old DSH session itself is managed persistently
			// by the host and the plugin no longer holds or wakes it; the new session lands in the current project workspace. This is the only path to fix
			// historical "ledger-directory fallback cwd" stray sessions (session cwd is pinned at creation;
			// resume does not override it, and DSH provides no in-place cwd API).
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
				// Skill preparation does not take a creation slot. During queueing the project may pause, change directory, or already be bound by another path.
				const recheck = () => {
					if (stillNeeded?.() === false) return {skipped:true};
					beforeDelivery?.(projectRuntime);
					if (heap.active) return { error: heapBusy, status: 409 };
					const current = projectRuntime.service.state.members?.[member.id];
					if (!current || current.status === 'retired') return { error: { code: 'E_INVALID_STATE', message: 'member is retired' }, status: 409 };
					if (hosts.get(projectRuntime.id) !== parentInfo || current.sessionId !== member.sessionId || memberWorkspace(current, projectRuntime) !== effectiveDir ||
						projectRuntime.service.state.projects?.[projectRuntime.id]?.status === 'archived') {
						return { error: { code: 'E_CONFLICT', message: 'The session or project changed; refresh and retry.' }, status: 409 };
					}
					// The model may have been switched again during skill loading or concurrent queueing. Read the current route before actual start,
					// otherwise the new binding clears routeStale and pins the old model into the new session.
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
				// Keep the member config at initiation (including following host defaults), distinct from the config when childId arrives.
				const requestedRoute = projectRuntime.service.state.members[member.id].config ?? {};
				started = true;
				if (staleId !== null) diag?.append({ ev: 'member.reseat', memberId: member.id, oldSessionId: staleId, projectId: projectRuntime.id });
				const result = await runtime.activate(activationMember, {
					beforeRollback: releaseStart,
					beforeDelivery: beforeDelivery && (() => beforeDelivery(projectRuntime)),
					// #65: if activation carries images/files from a Human message, include them in the first message.
					prompt: messageContent(`${memberIdentity(promptMember)}\n\n${memoryContext(projectRuntime.service.state)}${typeof body.payload?.prompt === 'string'
						? body.payload.prompt
						: 'You have been added to AI Team. First read the project brief and inbox, then handle the task assigned to you.'}${skillContext}`, body.payload?.attachments),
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
				// Activation finishing after unload: release it directly, do not register (otherwise the handle stays in a cleared map).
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
				// Concurrency: a member is retired while activation is running, and bind rejects with retired. If we unconditionally
				// failMember here, retired would be overwritten as failed — retirement is terminal, and member.bind could revive the member
				// afterward. So record failure only for members still registered.
				if (error?.code === 'E_PROJECT_PAUSED') return { error: { code: error.code, message: error.message }, status: 409 };
				const currentStatus = projectRuntime.service.state.members?.[member.id]?.status;
				// Over the host concurrency cap: not a member failure — logging failed would make waker never call it again (the 9th member when a team exceeds 8
				// would be permanently parked on first activation). Keep the original state; the wake path queues it in deferredWakes capacity.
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
		// Send only invalidation notifications, keeping message bodies out of project-level event streams. Clients reread only the member being viewed.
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
		// Frame coalescing: one wake chain emits 2-4 ledger events, each fully recomputing board+quadrants
		// and broadcasting a whole frame, which is quadratic amplification. Coalesce by Project in a 250ms window into one snapshot frame;
		// the frame's event takes the window's last entry (client toasts still notify; the rev guard keeps idempotency).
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
		// Blueprint confirmation and normal creation share the in-flight request. After project registration completes, retries are handled by the persisted record.
		function createOnce(key, fingerprint, start) {
			const pending = projectCreations.get(key);
			if (pending) {
				if (pending.fingerprint !== fingerprint) fail(ERRORS.CONFLICT, 'The content of the same creation request changed', { status: 409 });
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
				// Only after registration are the workbench and startup recovery aware of it. Persist the confirmed members and first task first.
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
				if (disposed || booted === null) fail(ERRORS.INVALID_STATE, 'The Wenyuan Pavilion ledger is not ready yet.');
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
						const hint = `Use /ai-team ${input.action} --team <presetId> <goal> to choose a team.`;
						const summary = candidates.map(({ name, id, terms }) => `- ${name} (${id}) · ${terms.join(', ')}`).join('\n');
						fail(ERRORS.INVALID_ARGUMENT, summary ? `The goal matches multiple teams. ${hint}\n${summary}` : `The goal lacks a clear team clue. ${hint}`);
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
					// 0.2.3's WebServer passes Peer from the host auth scope; 0.2.2 checks through Connection.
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
										// A child workspace may be one level below the host watch root. Refresh actively, then confirm the winning path.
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
					// Talent market: talent available in the "Add Member" dialog (user-built preferred over bundled).
					if (req.method === 'GET' && url.pathname === '/ai-team/api/talents') {
						return send(res, { talents: listTalents(talentCatalog(diag)) });
					}
					// Step 3: official online catalog. Status / sync (npmmirror → jsDelivr, per-file sha256 verification then whole replacement) / clear (fall back to bundled).
					// Avatar: the runtime-fetched @suifei/hash-avatar from npm generates SVG locally. The UI address includes the library version (v=),
					// same version+params+image can be cached long; when the library version changes the address changes. A not-ready library returns 503 and the UI falls back to initials.
					if (req.method === 'GET' && url.pathname === '/ai-team/api/avatar/meta') {
						const lib = await avatarLib.ready(Number(url.searchParams.get('wait') ?? 0) || 0);
						return send(res, { package: AVATAR_PACKAGE, version: lib?.version ?? null, contract: lib?.contract ?? null, syncedAt: lib?.syncedAt ?? null, ready: lib !== null, options: avatarOptions(lib) });
					}
					if (req.method === 'GET' && url.pathname === '/ai-team/api/avatar.svg') {
						await avatarLib.ready();
						const q = url.searchParams;
						const svg = renderAvatarSvg(q.get('name') ?? '', { gender: q.get('gender'), age: q.get('age'), race: q.get('race'), art: q.get('art'), size: q.get('size') });
						if (svg === null) return send(res, { error: { code: 'E_UNAVAILABLE', message: `${AVATAR_PACKAGE} has not been fetched yet (offline or mirror unreachable)` } }, 503);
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
					// Team list (new-project team picker, team panel); defaultTeam is the default team from plugin settings.
					if (req.method === 'GET' && url.pathname === '/ai-team/api/teams') {
						return send(res, { teams: listTeams(talentCatalog(diag)), defaultTeam: config?.teamPreset || DEFAULT_TEAM, blueprintUseCases });
					}
					// Team building: pick people from talent to create a user team (write only to the user root; a name collision appends a number; rewriting requires overwrite).
					if (req.method === 'POST' && url.pathname === '/ai-team/api/teams') {
						const body = await readJson(req);
						const cat = talentCatalog(diag);
						let id = talentIdFrom(body?.id) || talentIdFrom(body?.name);
						if (id === '' && typeof body?.name === 'string' && body.name.trim() !== '') id = 'team-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
						if (id === '') return send(res, { error: { code: 'E_INVALID_ARGUMENT', message: 'A team needs a name' } }, 400);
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
						if (entry.source !== 'user') return send(res, { error: { code: 'E_READONLY', message: 'Built-in / online teams are read-only and cannot be deleted' } }, 409);
						deleteTeam(userCatalogDir(dshHome()), entry.id);
						diag?.append({ ev: 'team.delete', id: entry.id });
						return send(res, { ok: true });
					}
					// "Save as talent" draft: generated from the member's current role, duty (same decision as activation), personality, model, and skills; mark whether each skill is findable.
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
					// Installable skill list (each talent's bundled skills), for "install from existing".
					if (req.method === 'GET' && url.pathname === '/ai-team/api/skills-install') {
						return send(res, { skills: listInstallableSkills(talentCatalog(diag)) });
					}
					// Body of a talent's bundled skill (preview / read before fork).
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
					// Create / overwrite a user custom talent (write only to the user root; built-ins are read-only).
					if (req.method === 'POST' && url.pathname === '/ai-team/api/talents') {
						const body = await readJson(req);
						// Explicit id first, then derive from the name; when a name derives empty, generate a fallback id (names with no Latin letters can be created too).
						let id = talentIdFrom(body?.id) || talentIdFrom(body?.name);
						if (id === '' && typeof body?.name === 'string' && body.name.trim() !== '') id = 'talent-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
						if (id === '') return send(res, { error: { code: 'E_INVALID_ARGUMENT', message: 'A talent needs a name (used to generate the id)' } }, 400);
						// Creation never silently overwrites: a collision with an existing talent (including built-in) appends a number; rewriting an existing custom talent requires explicit overwrite.
						if (body?.overwrite !== true) id = uniqueTalentId(talentCatalog(diag), id);
						if (id === '') return send(res, { error: { code: 'E_INVALID_ARGUMENT', message: 'Cannot find an available talent id' } }, 400);
						try {
							const saved = writeTalent(userCatalogDir(dshHome()), id, body ?? {});
							diag?.append({ ev: 'talent.write', id, source: 'user' });
							return send(res, { ok: true, talent: { id: saved.id, source: saved.source, version: saved.version, name: saved.name, role: saved.role, duty: saved.duty, category: saved.category, tags: saved.tags, description: saved.description, personality: saved.personality, skills: saved.skills, model: saved.model } });
						} catch (error) {
							return send(res, { error: { code: 'E_INVALID_ARGUMENT', message: error.message } }, 400);
						}
					}
					// Delete a user custom talent (only under the user root).
					if (req.method === 'POST' && url.pathname === '/ai-team/api/talents/delete') {
						const body = await readJson(req);
						const cat = talentCatalog(diag);
						const t = cat.talents.get(talentIdFrom(body?.id ?? ''));
						if (t === undefined) return send(res, { error: { code: 'NOT_FOUND', message: 'talent not found' } }, 404);
						if (t.source !== 'user') return send(res, { error: { code: 'E_READONLY', message: 'Built-in / online talent is read-only and cannot be deleted; it can only be shadowed by a same-name custom talent' } }, 409);
						deleteTalent(userCatalogDir(dshHome()), t.id);
						diag?.append({ ev: 'talent.delete', id: t.id });
						return send(res, { ok: true });
					}
					// 2c: fork a built-in talent into an editable copy (same id, whole folder copied into the user root). Hired members read the copy on next activation; deleting the copy restores the built-in.
					const talentForkRoute = url.pathname.match(/^\/ai-team\/api\/talents\/([^/]+)\/fork$/);
					if (req.method === 'POST' && talentForkRoute !== null) {
						const t = talentCatalog(diag).talents.get(decodeURIComponent(talentForkRoute[1]));
						if (t === undefined) return send(res, { error: { code: 'NOT_FOUND', message: 'talent not found' } }, 404);
						if (t.source === 'user') return send(res, { error: { code: 'E_CONFLICT', message: 'This talent is already editable' } }, 409);
						const { forked } = forkTalent(userCatalogDir(dshHome()), t);
						diag?.append({ ev: 'talent.fork', id: t.id, forked });
						return send(res, { ok: true, forked, talent: listTalents(talentCatalog(diag)).find((x) => x.id === t.id) });
					}
					// 2c: skill "evolve" entry. Find the skill the member actually reads; if it is in a built-in talent, first fork the talent so the skill lands in a writable copy;
					// then privately message that member to follow SkillOpt's two steps (diagnose → change only the weakest dimension and submit candidate → reviewer blind review keep/revert).
					const evolveRoute = url.pathname.match(/^\/ai-team\/api\/projects\/([^/]+)\/members\/([^/]+)\/skills\/evolve$/);
					if (req.method === 'POST' && evolveRoute !== null) {
						const body = await readJson(req);
						const runtime = projectRuntime(decodeURIComponent(evolveRoute[1]));
						const member = runtime?.service?.state?.members?.[decodeURIComponent(evolveRoute[2])];
						if (member === undefined || member.kind !== 'agent') return send(res, { error: { code: 'NOT_FOUND', message: 'member not found' } }, 404);
						let found = await findSkill(memberSkillRoots(member, runtime, diag), body?.name);
						if (found === null) return send(res, { error: { code: 'E_INVALID_ARGUMENT', message: `Member "${member.name}" has no evolvable skill ${String(body?.name ?? '')} (role procedures belong to the team and are not evolved here)` } }, 400);
						let forked = false;
						const talent = typeof member.talent === 'string' ? talentCatalog(diag).talents.get(member.talent) : undefined;
						if (talent !== undefined && talent.source !== 'user' && found.root === talent.dir) {
							forked = forkTalent(userCatalogDir(dshHome()), talent).forked;
							found = await findSkill(memberSkillRoots(member, runtime, diag), found.name);
							if (found === null || found.root === talent.dir) return send(res, { error: { code: 'E_INTERNAL', message: 'Cannot find a writable skill copy after fork' } }, 500);
						}
						const message = [
							`Skill evolution: please optimize your skill "${found.name}", file ${found.path}.`,
							`1. Call skillopt_optimize (skillPath=${found.path}, without candidate) to get a diagnosis;`,
							'2. Rewrite the whole SKILL.md only for the weakest diagnosed dimension (keep failure branches and checkpoints, no more than 150% of the original), then call again with candidate;',
							'3. After the reviewer blind review, check the result with skillopt_jobs; keep if good, automatically revert if not. Change only this file and create no new cards.',
						].join('\n');
						await runtime.service.dispatch({ type: 'member.message', actor: { kind: 'human', memberId: HUMAN_ID }, projectId: runtime.id, payload: { memberId: member.id, body: message } });
						diag?.append({ ev: 'talent.skill.evolve', memberId: member.id, skill: found.name, path: found.path, forked });
						return send(res, { ok: true, skill: found.name, skillPath: found.path, forked, talent: talent?.id ?? null });
					}
					// Install a skill into a user talent: self-written (markdown) or forked from an existing talent (fromTalent + fromSkill).
					const talentSkillRoute = url.pathname.match(/^\/ai-team\/api\/talents\/([^/]+)\/skills$/);
					if (req.method === 'POST' && talentSkillRoute !== null) {
						const body = await readJson(req);
						const cat = talentCatalog(diag);
						const t = cat.talents.get(decodeURIComponent(talentSkillRoute[1]));
						if (t === undefined) return send(res, { error: { code: 'NOT_FOUND', message: 'talent not found' } }, 404);
						if (t.source !== 'user') return send(res, { error: { code: 'E_READONLY', message: 'Built-in / online talent is read-only; fork it into an editable copy first, then install the skill' } }, 409);
						let markdown = typeof body?.markdown === 'string' ? body.markdown : null;
						if (markdown === null && typeof body?.fromTalent === 'string' && typeof body?.fromSkill === 'string') {
							const src = cat.talents.get(body.fromTalent);
							if (src === undefined) return send(res, { error: { code: 'E_INVALID_ARGUMENT', message: 'Source talent does not exist' } }, 400);
							try { markdown = readSkillText(src.dir, body.fromSkill); } catch (error) { return send(res, { error: { code: 'E_INVALID_ARGUMENT', message: error.message } }, 400); }
						}
						// "Save as talent": find the body at the path where the source member actually reads skills (team procedure directories + member skill roots), and copy it into the new talent.
						if (markdown === null && typeof body?.fromProject === 'string' && typeof body?.fromMember === 'string') {
							const runtime = projectRuntime(body.fromProject);
							const member = runtime?.service?.state?.members?.[body.fromMember];
							if (member === undefined) return send(res, { error: { code: 'E_INVALID_ARGUMENT', message: 'Source member does not exist' } }, 400);
							const roots = [resolveTeam(cat, member.team ?? DEFAULT_TEAM, { diag }).dir, ...memberSkillRoots(member, runtime, diag)];
							markdown = await findSkillText(roots, body?.name);
							if (markdown === null) return send(res, { error: { code: 'E_INVALID_ARGUMENT', message: `Member "${member.name}" has no skill ${String(body?.name)} in any location it can read` } }, 400);
						}
						if (markdown === null) return send(res, { error: { code: 'E_INVALID_ARGUMENT', message: 'Requires markdown body, or fromTalent + fromSkill, or fromProject + fromMember' } }, 400);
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
					// "Reasoning effort" options for member model config: resolve on demand for the selected route (the catalog endpoint does not bear this cost).
					if (req.method === 'GET' && url.pathname === '/ai-team/api/model-efforts') {
						const efforts = await buildModelEfforts(
							serviceOf(ctx, 'llm'),
							url.searchParams.get('provider') ?? '',
							url.searchParams.get('model') ?? '',
						);
						return send(res, efforts, efforts.ok ? 200 : (efforts.error?.code === 'E_INVALID_ARGUMENT' ? 400 : 200));
					}
				// R-17 person aliases: view-layer binding (name → personId), file stored in the policy data
				// directory; aliases apply at aggregation, and unbound names fall back to same-name aggregation (a reversible path).
				const aliasesPath = join(booted.dataDir, 'people-aliases.json');
				const readAliases = () => {
					try {
						const parsed = JSON.parse(readFileSync(aliasesPath, 'utf8'));
						return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
					} catch {
						return null;
					}
				};
				// People pool: aggregate member identity/status/failure/task counts across project ledgers by "person"
				// (11-Management view and information architecture §2; read-only, reusing existing projections, no new data).
				if (req.method === 'GET' && url.pathname === '/ai-team/api/people') {
					const registryEntries = booted.registry.list();
					const people = aggregatePeople(registryEntries, [...booted.runtimes.values()], { aliases: readAliases() });
					return send(res, { ok: true, people });
				}
				// R-17 binding: merge a name into a personId (explicitly confirmed by the Human in the people pool).
				// Batch recovery entry: rebuild members that "failed due to runtime/provider unavailability" on the new runtime.
				// Such failures are unrelated to the task, but failed members are excluded by waker, so without manual rescue they never wake
				// (real case: that rc.2 activation all failed, 6 members went failed together).
				// #65: images/files go into DSH attachment storage (same store as the standard session composer) and return blocks usable in stream.post.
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
							// Batch recovery clicked by the Human: explicit intent, not limited by the auto-rebuild cooldown.
							const result = await activateMember({
								payload: {
									memberId: member.id,
									force: true,
									prompt: 'Runtime recovered and the session was rebuilt. First read the current state of tasks and thread, continue unfinished work, and do not repeat completed work.',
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
					// A read failure/corrupt file must not be treated as an empty table: that would overwrite the user's entire alias file.
					const existing = readAliases();
					if (existing === null && existsSync(aliasesPath)) {
						return send(res, { error: { code: 'E_UNREADABLE', message: 'people-aliases.json cannot be parsed; fix or delete the file before binding' } }, 409);
					}
					const aliases = existing ?? {};
					// Normalize to the view layer's bucket key: accept `person:<id>`, `name:<name>`, or a bare name.
					// Only after normalization does it align with aggregatePeople's bucket keys (a bare name once made two rows never merge,
					// while the UI still said "bound").
					const normalized = personId.startsWith('person:') || personId.startsWith('name:') ? personId : `name:${personId}`;
					aliases[memberName] = normalized;
					// Atomic write: write a temp file then rename; a half file makes the next read judge it corrupt.
					const tempPath = `${aliasesPath}.tmp`;
					writeFileSync(tempPath, JSON.stringify(aliases, null, 2) + '\n', 'utf8');
					renameSync(tempPath, aliasesPath);
					diag?.append({ ev: 'people.alias', name: memberName, personId });
					return send(res, { ok: true, aliases });
				}
					// Cross-project pending-acceptance queue (R-09): tasks in each project's q1 that need Human acceptance
					// (review/irreversible categories, reusing quadrantsView's existing projection).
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
					// Risk list (R-07): read-only projection of three risk kinds from the current project ledger (blocked/failed/stale decision).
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
					// Read session usage on demand; regular bootstrap does not load history.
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
					// Project weekly report (R-11): positive/negative dual-reading data faces of the same projection.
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
					// Task event history (R-18): read-only data face of the Human-side traceability entry.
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
								// Service probe (the skill evolution chain depends on tools.register + shell):
								// synchronously observable, avoiding the historical "silently not enabled" blind spot.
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
						// Projects that actually exist in the ledger (the registry's active may be detached from the ledger being served).
						const servedProjects = (runtime) => Object.keys(runtime?.service?.state?.projects ?? {});
						// An explicitly specified nonexistent project must return 404 and must not silently fall back to the active project —
						// otherwise after a project is deleted, old links/bookmarks to it quietly show another project's data.
						if (requested !== null && requestedRuntime === null) {
							return send(res, { error: { code: 'NOT_FOUND', message: `project ${requested} not found` } }, 404);
						}
						let bootstrapRuntime = requestedRuntime ?? currentRuntime();
						if (requested === null && servedProjects(bootstrapRuntime).length === 0 && servedProjects(booted?.runtime).length > 0) {
							bootstrapRuntime = booted.runtime;
						}
						// An implicit request uses the first project in that runtime's ledger; an explicitly passed nonexistent id is still reported
						// by service's strict validation (keeping audit repair; no more silent empty shell).
						const servedProjectId = servedProjects(bootstrapRuntime)[0] ?? bootstrapRuntime.id;
						const bootstrap = bootstrapRuntime.service.bootstrap(requested === null ? servedProjectId : bootstrapRuntime.id);
						const queue = deferredWakes.streamQueue(bootstrapRuntime.id);
						for (const entry of bootstrap.stream) {
							if (entry.delivery || !queue.has(entry.seq)) continue;
							entry.delivery = !bootstrap.project?.workspacePath ? 'workspace'
								: heap.active ? 'memory' : bootstrap.project.runState === 'stopped' ? 'paused' : queue.get(entry.seq);
						}
						// Cross-project inbox aggregation: other projects are read-only filtered from state.inbox (previously each project's entire
						// bootstrap was called — board+quadrants+threads all computed, O(projects × full view)/request).
						// 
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
							// Default "workspace" for the new-project dialog: the fresh-install default project also uses it, avoiding
							// creating a project with no workspace directory (members could only run in the plugin data directory).
							defaultWorkspace: booted.defaultWorkspace ?? '',
							// The directory input example must match the host platform: WSL/Linux wants /mnt/... form,
							// a Windows D:/... is just a filename with backslashes on POSIX.
							platform: hostPlatform(),
							workspaceExample: workspaceExample(),
							// First use: when the current project has no workspace yet, the UI must first let the user set one.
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
						// The people pool may still hold a pre-archive snapshot; old batch configuration must not modify archived projects.
						if (body.type === 'member.config.update' &&
							peopleProjectIsArchived(booted.registry.list().find((entry) => entry.id === runtime.id), runtime)) {
							return send(res, { error: { code: 'E_INVALID_STATE', message: 'project is archived' } }, 409);
						}
						// Archive protection is decided on the actual global list (registry is cross-project; service sees only
						// its own ledger; the old implementation deciding inside service made every archive wrongly rejected).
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
									return send(res, { error: { code: 'E_INVALID_ARGUMENT', message: 'Preview the trial blueprint first' } }, 400);
								}
								const fingerprint = blueprintFingerprint({ id, name, workspacePath, blueprint });
								if (preview) {
									diag.append({ ev: 'blueprint.previewed', id, useCase: blueprint.selected.kind, candidates: blueprint.candidates.filter((entry) => entry.work).length });
									return send(res, { ok: true, id, fingerprint, markdown: renderTeamBlueprint(blueprint) });
								}
								if (body.payload?.blueprintFingerprint !== fingerprint) {
									return send(res, { error: { code: 'E_CONFLICT', message: 'The answers were updated; preview and confirm the blueprint again' } }, 409);
								}
								const existing = projectRuntime(id)?.service.state.projects?.[id];
								if (existing) {
									const existingFingerprint = blueprintFingerprint({ id, name: existing.name, workspacePath: existing.workspacePath, blueprint: existing.blueprint });
									if (fingerprint !== existingFingerprint) return send(res, { error: { code: 'E_CONFLICT', message: 'The project for this blueprint already exists' } }, 409);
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
									return send(res, { error: { code: 'E_CONFLICT', message: 'The creation request is already used for other content, or its project is unavailable' } }, 409);
								}
								return send(res, { ok: true, project });
							}
							const start = () => activateProject(ids.project(), { ...input, teamPreset: teamPresetFor(config, diag, team), creationReceipt: receipt });
							const next = await (receipt ? createOnce(key, receipt.fingerprint, start) : start());
							return send(res, { ok: true, project: next.service.state.projects[next.id] });
						}
						if (body.type === 'project.blueprint.start' && runtime.service.state.projects?.[runtime.id]?.blueprint && !blueprintGuardReady) {
							return errorResponse(res, Object.assign(new Error('The host has not registered the first-run trial tool gate'), { code: 'E_RUNTIME_UNAVAILABLE', status: 503 }));
						}
						if (body.type === 'project.activate') {
							const target = body.payload?.projectId;
							if (typeof target !== 'string' || !booted.registry.list().some((project) => project.id === target)) {
								return send(res, { error: { code: 'NOT_FOUND', message: 'project not found' } }, 404);
							}
							const record = booted.registry.list().find((project) => project.id === target);
							// Pass workspacePath through: otherwise project/created in the ledger writes the workspace as empty,
							// and thereafter member activation for that project always E_WORKSPACE_REQUIRED.
							const next = await activateProject(target, record);
							return send(res, { ok: true, project: next.service.state.projects[target] ?? record });
						}
						// Rebuild releases the old handle first. During memory protection return before any release/unbind action.
						if (heap.active && ['project.team.renew','member.reseat'].includes(body.type)) {
							return send(res, { error: heapBusy }, 409);
						}
						if (body.type === 'member.activate') {
							const activated = await activateMember(body, runtime);
							if (activated.error !== undefined) return send(res, { error: activated.error }, activated.status ?? 409);
							broadcast(undefined);
							return send(res, activated);
						}
						// Member recovery sweep (independent of boot/tick): the subagent provider does not offer
						// continuable sessions, so a failed wake must rebuild the session — single member or all.
						// New team session (Human): create a new PMO session, rebuild each of the 7 members once under the new PMO, and archive the old PMO.
						// Purpose: the old PMO's child agent directory records all member relationships at creation and keeps them forever (official contract, no delete
						// API) — il2c's old PMO had 330 child agents attached due to historical self-heal rebuilds. Only allowed while the project is stopped.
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
								// Pass the card in the member's hands (and recent discussion) directly: rebuild = context cleared.
								const activeTaskOf = (target) => Object.values(runtime.service.state.tasks ?? {}).find((task) => task.tombstone !== true
									&& ['in_progress', 'pending_acceptance', 'pending'].includes(task.status)
									&& (task.assigneeId === target.id || task.ownerId === target.id))?.id ?? null;
								try {
									const activated = await activateMember({
										payload: {
											memberId: member.id,
											force: true,
											prompt: `The team session has been renewed (Human action; your previous conversation is not in this session). First read the current state of tasks and thread, then continue unfinished work under your name; the project is currently stopped, so wait for the Human to restart before acting.${describeTaskContext(runtime.service.state, activeTaskOf(member), { includeThread: true })}`,
										},
									}, runtime);
									results.push({ memberId: member.id, ok: activated.error === undefined, oldSessionId: before, newSessionId: activated.sessionId ?? null, error: activated.error ?? null });
								} catch (error) {
									results.push({ memberId: member.id, ok: false, oldSessionId: before, newSessionId: null, error: { code: 'E_RUNTIME', message: error?.message ?? String(error) } });
								}
							}
							// Old PMO: remove from the workspace and archive it so it no longer appears in the sidebar; its old child agents archive with the lineage.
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
												: 'The session was rebuilt (member recovery). First read the current state of tasks/thread and continue; do not repeat completed work.',
										},
									}, runtime);
									// After reseat the old session is no longer used: clear the selection log cache to avoid accumulation (leak) across rebuilds.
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
							// Archive must also land in the global registry: otherwise bootstrap still reports archived:false,
							// the project stays in the tree, and the "last active project" protection permanently fails for later archives.
							if (body.type === 'project.archive' && body.payload?.archived !== false) {
								try {
									booted.registry.setArchived(runtime.id, true);
								} catch (error) {
									diag.append({ ev: 'project.archive.registry.fail', projectId: runtime.id, message: error?.message ?? String(error) });
								}
								// The archived one is exactly the current active: booted must simultaneously point to the fallback chosen by the registry;
								// otherwise a bootstrap without arguments still lands on the archived runtime → the workbench becomes
								// UNREACHABLE directly, with no project tree to switch to after refresh, and only a host restart works.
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
							// After retiring/leaving, the resident subagent must be released: otherwise the activation handle is reclaimed only on force
							// rebuild or plugin unload, and the retired member's session stays in the process forever.
							if (body.type === 'member.retire' || body.type === 'member.leave') {
								await disposeMemberActivation(runtime, body.payload?.memberId, body.type);
							}
							send(res, { ok: true, ...result });
							// Wakes are planned only by the ledger event path (attachRuntime's onEvent): dispatch returns only the projection, no event,
							// so computing here again either yields no plan or wakes again with a different key than the event path.
							// Keep one implementation of the same capability.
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
			// First finish team creation and session roster operations, then close the ledger.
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
