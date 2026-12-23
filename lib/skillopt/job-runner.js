/**
 * Host-side harvesting for optimization jobs: called once per PMO tick to apply one state-machine step to
 * real files/subagents/result records.
 *
 * Separated from jobs.js (pure logic); this module only does injected I/O, so tests can use in-memory implementations.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { extractAssistantText } from './subagent-text.js';
import { isChildSettled, planJobStep, readJob, writeJob, listJobs } from './jobs.js';
import { decideByMajority, judgeRecord, normalizeVoteCount, parseJudgeOutput, buildPairPrompt, voteFromParsed } from './judge.js';
import { validateCandidate } from './optimizer.js';
import { sha12 } from './proposal-store.js';

/** Observe an in-flight subagent: status + session events (synchronous, for the state machine). */
export function observeChild(ctx, childId, outputStart) {
	// Three fallback paths: agents (live agent) → subagents activation → sessions.
	const agent = ctx.get('agents')?.get?.(childId);
	if (agent !== undefined && agent !== null) {
		let events = [];
		try {
			events = agent.session?.snapshotEvents?.(outputStart) ?? [];
		} catch { /* session may be gone */ }
		return { status: agent.status ?? null, events, text: extractAssistantText(events) };
	}
	// A just-started subagent may not be in the agents registry: use the sessions service to read session events.
	const session = ctx.get('sessions')?.get?.(childId);
	if (session !== undefined && session !== null) {
		let events = [];
		try {
			events = session.snapshotEvents?.(outputStart) ?? [];
		} catch { /* session may be gone */ }
		return { status: null, events, text: extractAssistantText(events) };
	}
	// Completely unknown: must not be treated as done (TTL is the backstop); the caller keeps waiting.
	return { status: 'running', events: [] };
}

/**
 * Advance a job by one step.
 *
 * @param {object} input
 * @param {object} input.ctx DSH context
 * @param {string} input.projectDir
 * @param {object} input.job job record
 * @param {object} input.deps
 * @param {(name:string, spec:object)=>Promise<object>} input.deps.startChild start a subagent (returns {childId})
 * @param {(path:string, text:string)=>void} input.deps.writeText
 * @param {(path:string)=>string} input.deps.readText
 * @param {object} input.deps.vcs makeVcs result
 * @param {(line:string)=>Promise<void>} input.deps.appendResult
 * @param {(text:string)=>object} input.deps.score
 * @param {() => number} input.deps.now
 * @param {string} input.deps.provider
 * @param {object} input.deps.parent
 * @param {number} [input.deps.votes]
 * @param {(row:object)=>void} [input.deps.diag]
 * @returns {Promise<{job:object, changed:boolean}>}
 */
export async function stepJob(input) {
	const { ctx, projectDir, deps } = input;
	let job = input.job;
	const children = {};
	for (const childId of [job.generatorChildId, ...(job.judgeChildIds ?? [])].filter(Boolean)) {
		children[childId] = observeChild(ctx, childId, job.outputStart);
	}
	const plan = planJobStep(job, { children, now: deps.now() });
	if (plan.next === job.state && plan.actions.every((action) => action.type === 'await')) {
		return { job, changed: false };
	}
	for (const action of plan.actions) {
		if (action.type === 'fail') {
			await rollback({ deps, job, projectDir });
			job = { ...job, state: 'failed', error: action.payload?.reason ?? 'failed', updatedAt: deps.now() };
			await recordFail({ deps, job });
			deps.diag?.({ ev: 'skillopt.job.fail', jobId: job.id, reason: job.error });
			break;
		} else if (action.type === 'apply-candidate') {
			// Back up the baseline → write the candidate → validate (roll back if constraints are exceeded).
			const before = deps.readText(job.skillPath);
			const validation = validateCandidate({ before, after: action.payload?.text ?? '' });
			if (!validation.ok) {
				await rollback({ deps, job, projectDir });
				job = { ...job, state: 'failed', error: validation.reason, updatedAt: deps.now() };
				await recordFail({ deps, job });
				deps.diag?.({ ev: 'skillopt.job.fail', jobId: job.id, reason: validation.reason });
				break;
			}
			// Not every vcs adapter has backup (the git adapter does not): calling it blindly causes a TypeError and
			// the job stalls until TTL before failing.
			const backup = typeof deps.vcs?.backup === 'function' ? await deps.vcs.backup(job.skillPath, before) : null;
			job = { ...job, before, candidate: action.payload.text, backup };
			// Persist first, then change live: if it crashes midway, the job already has before/backup to roll back from;
			// doing it the other way (changing live first) leaves the skill on disk as an unverified candidate with no record.
			writeJob(projectDir, job);
			deps.writeText(job.skillPath, action.payload.text);
		} else if (action.type === 'start-judges') {
			const votes = normalizeVoteCount(deps.votes ?? 3);
			const parentInfo = typeof deps.ensureParent === 'function' ? await deps.ensureParent() : null;
			const parent = parentInfo?.agent ?? deps.parent;
			const judgeChildIds = [];
			const judgeOrders = [];
			for (let index = 0; index < votes; index++) {
				const order = Math.random() < 0.5 ? 'ab' : 'ba';
				const { prompt } = buildPairPrompt({ before: job.before, after: job.candidate, order });
				const child = await deps.startChild(`skillopt-judge-${job.id}-${index + 1}`, {
					provider: deps.provider,
					request: {
						cwd: projectDir,
						prompt: [{ type: 'text', text: prompt }],
						parent,
					},
					delivery: 'caller',
					signal: new AbortController().signal,
				});
				judgeChildIds.push(child.childId);
				judgeOrders.push({ childId: child.childId, order });
			}
			job = { ...job, state: 'judging', judgeChildIds, judgeOrders, updatedAt: deps.now() };
		} else if (action.type === 'finish') {
			const votes = [];
			for (const row of action.payload?.votes ?? []) {
				const mapping = (job.judgeOrders ?? []).find((entry) => entry.childId === row.childId);
				const parsed = parseJudgeOutput(row.text);
				const vote = voteFromParsed(parsed === null ? null : { ...parsed, aIsAfter: mapping?.order === 'ba' });
				votes.push({ childId: row.childId, vote, margin: parsed?.margin ?? null, reason: parsed?.reason ?? '' });
			}
			const decision = decideByMajority(votes.map((entry) => entry.vote));
			const kept = decision.verdict === 'keep';
			if (!kept) await rollback({ deps, job, projectDir });
			job = { ...job, state: 'done', decision: { ...decision, votes, kept }, updatedAt: deps.now() };
			const afterText = kept ? job.candidate : job.before;
			const beforeScore = deps.score(job.before)?.total ?? null;
			const afterScore = deps.score(afterText)?.total ?? null;
			const record = judgeRecord(decision);
			await deps.appendResult([
				new Date(deps.now()).toISOString().slice(0, 19),
				deps.vcs.kind === 'git' ? (job.commit ?? '-') : '-',
				job.skillName,
				String(beforeScore ?? '-'),
				String(afterScore ?? '-'),
				record.status,
				job.dimension ?? '-',
				record.note,
				'paired',
				sha12(job.candidate),
			].join('\t'));
			deps.diag?.({ ev: 'skillopt.job.done', jobId: job.id, verdict: decision.verdict, better: decision.better, worse: decision.worse, unparsed: decision.unparsed, kept });
		}
	}
	// Failed/done are terminal: plan was computed before the switch, and writing it back would turn a job just ruled dead
	// back into judging, then fake a record next round from a candidate that was never applied.
	const terminal = job.state === 'failed' || job.state === 'done';
	if (!terminal && plan.next !== job.state && plan.next !== 'failed') job = { ...job, state: plan.next, updatedAt: deps.now() };
	writeJob(projectDir, job);
	return { job, changed: true };
}

/** The failed terminal state must also produce a row (results.tsv ≡ jobs on-disk machine-judged row; 257-#60②). */
async function recordFail({ deps, job }) {
	await deps.appendResult([
		new Date(deps.now()).toISOString().slice(0, 19),
		'-',
		job.skillName ?? '-',
		'-',
		'-',
		'failed',
		job.dimension ?? '-',
		String(job.error ?? 'failed').replace(/[\t\r\n]+/g, ' '),
		'paired',
		typeof job.candidate === 'string' ? sha12(job.candidate) : '-',
	].join('\t'));
}

async function rollback({ deps, job, projectDir }) {
	if (job?.candidate === undefined || job?.before === undefined) return;
	// Before rolling back, confirm live is still **the candidate we wrote**: someone may have edited it during review,
	// and unconditionally writing the stale before back would overwrite that manual edit (and atomicity is out of the question).
	let current = null;
	try {
		current = deps.readText ? deps.readText(job.skillPath) : null;
	} catch {
		current = null;
	}
	if (typeof current === 'string' && sha12(current) !== sha12(job.candidate)) {
		deps.diag?.({ ev: 'skillopt.rollback.skipped', jobId: job.id, reason: 'live file changed since the candidate was applied' });
		return;
	}
	try {
		if (deps.vcs.kind === 'file' && typeof job.backup === 'string') {
			await deps.vcs.restore(job.skillPath, job.backup);
		} else {
			deps.writeText(job.skillPath, job.before);
		}
	} catch { /* best effort */ }
}

/** Harvest all pending jobs (tick entry). */
export async function reconcileJobs(input) {
	// Review-channel jobs (with reviewTaskId) are collected by skillopt_jobs and do not go through subagent reconcile:
	// otherwise reconcile would mark it inconclusive done before the reviewer replies.
	const jobs = listJobs(input.projectDir).filter((job) => (job.state === 'generating' || job.state === 'judging') && typeof job.reviewTaskId !== 'string');
	const results = [];
	for (const job of jobs) {
		results.push(await stepJob({ ...input, job }));
	}
	return results;
}

export { isChildSettled, readJob, writeJob };
