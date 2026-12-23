/**
 * Two-phase async optimization jobs (tick-driven state machine).
 *
 * Why two phases: a plugin tool **cannot synchronously wait for a one-shot subagent inside execute** —
 * `activation.result` resolves when the host's subagent turn completes, while tool execution itself is inside
 * that same turn (measured: waiting 121s timed out with empty output). Therefore:
 *
 *   Phase 1 (tool call): start the generation subagent, write the job file, and return started immediately;
 *   Phase 2 (PMO tick): each tick check whether the in-flight subagent finished → take output → validate candidate →
 *     write file → start judge group → judges finish → majority → keep/revert → results.tsv.
 *
 * Job states: `generating` → `judging` → `done` | `failed`.
 * All pure logic + injected I/O, so tests can drive any tick sequence with an in-memory file system.
 */
import { reportFail } from '../diaglog.js';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const JOB_STATES = Object.freeze(['generating', 'judging', 'done', 'failed']);
const JOB_TTL_MS = 30 * 60 * 1000;

/** Job directory (inside the project; ignored/cleaned up with .skillopt-sleep). */
export function jobsDir(projectDir) {
	return join(projectDir, '.skillopt-sleep', 'jobs');
}

/** Read one job file (corrupt is treated as absent). */
export function readJob(projectDir, jobId) {
	try {
		return JSON.parse(readFileSync(join(jobsDir(projectDir), `${jobId}.json`), 'utf8'));
	} catch {
		return null;
	}
}

/** List all jobs (ascending by creation time). */
export function listJobs(projectDir) {
	const dir = jobsDir(projectDir);
	if (!existsSync(dir)) return [];
	const jobs = [];
	for (const name of readdirSync(dir)) {
		if (!name.endsWith('.json')) continue;
		try {
			jobs.push(JSON.parse(readFileSync(join(dir, name), 'utf8')));
		} catch (error) {
			// Silently skipping makes a "vanished job" impossible to investigate: keep the bad file on disk and log one warning line.
			reportFail('job.file.unreadable.fail', { file: name }, `[skillopt] skipping unreadable job file ${name}: ${error?.message ?? error}`);
		}
	}
	return jobs.sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
}

/** Write a job: write a temp file then rename, avoiding half-written JSON on process interruption. */
export function writeJob(projectDir, job) {
	const dir = jobsDir(projectDir);
	mkdirSync(dir, { recursive: true });
	const target = join(dir, `${job.id}.json`);
	// done is terminal and cannot be rolled back: with concurrent vote collection/harvesting, a late decision could take a completed job
	// and overwrite it as failed, after which TTL and statistics would use the wrong state.
	const existing = readJob(projectDir, job.id);
	if (existing !== null && existing.state === 'done' && job.state !== 'done') {
		reportFail('job.overwrite.refused.fail', { jobId: job.id, next: job.state }, `[skillopt] refusing to overwrite a done job ${job.id} with ${String(job.state)}`);
		return existing;
	}
	const temp = `${target}.tmp`;
	writeFileSync(temp, JSON.stringify(job, null, 2), 'utf8');
	renameSync(temp, target);
	return job;
}

/** Delete the job file (final cleanup for done/failed). */
export function removeJob(projectDir, jobId) {
	try { unlinkSync(join(jobsDir(projectDir), `${jobId}.json`)); } catch { /* already gone */ }
}

/**
 * Determine whether an in-flight subagent has finished.
 *
 * Key: **not finding a status does not mean done**. A just-started subagent may be temporarily
 * invisible in the host registry (agents.get returns undefined); keep waiting (TTL is the backstop),
 * otherwise it reports an "empty candidate" before the subagent has produced output. Only an explicit idle / end event /
 * events present with no status count as finished.
 *
 * @param {{status?: string|null, events?: Array}} observation
 * @returns {boolean}
 */
export function isChildSettled(observation) {
	const events = Array.isArray(observation?.events) ? observation.events : [];
	if (events.some((event) => event?.type === 'subagent/end' || event?.type === 'session/end')) return true;
	const status = observation?.status;
	if (status === 'idle') return true;
	if (status === 'running') return false;
	// Status unknown: events mean the session exists and may have produced output (TTL is the backstop without an end event).
	return events.length > 0;
}

/** Whether the job has timed out (TTL). */
export function isJobExpired(job, nowMs, ttlMs = JOB_TTL_MS) {
	return typeof job?.createdAt === 'number' && nowMs - job.createdAt > ttlMs;
}

/**
 * One state-machine decision step (pure function):
 * @param {object} job current job
 * @param {{children: Record<string, {status?:string, events?:Array}>, now: number}} observation
 * @returns {{next: string, actions: Array<{type:string, payload?:object}>, reason?: string}}
 *   actions.type: 'finish-keep'|'finish-revert'|'fail'|'start-judges'|'apply-candidate'|'await'
 */
export function planJobStep(job, observation) {
	const state = job?.state;
	if (state === 'done' || state === 'failed') return { next: state, actions: [], reason: 'terminal' };
	if (isJobExpired(job, observation.now)) {
		return { next: 'failed', actions: [{ type: 'fail', payload: { reason: 'job timeout' } }], reason: 'timeout' };
	}
	if (state === 'generating') {
		const child = observation.children?.[job.generatorChildId];
		if (!isChildSettled(child)) return { next: state, actions: [{ type: 'await' }], reason: 'generator running' };
		const text = typeof child?.text === 'string' ? child.text : '';
		if (text.trim() === '') {
			return { next: 'failed', actions: [{ type: 'fail', payload: { reason: 'generator returned an empty candidate' } }], reason: 'empty candidate' };
		}
		return { next: 'judging', actions: [{ type: 'apply-candidate', payload: { text } }, { type: 'start-judges' }], reason: 'generator settled' };
	}
	if (state === 'judging') {
		const votes = [];
		let allSettled = true;
		for (const childId of job.judgeChildIds ?? []) {
			const child = observation.children?.[childId];
			if (!isChildSettled(child)) { allSettled = false; continue; }
			votes.push({ childId, text: typeof child?.text === 'string' ? child.text : '' });
		}
		if (!allSettled) return { next: state, actions: [{ type: 'await' }], reason: 'judges running' };
		return { next: 'done', actions: [{ type: 'finish', payload: { votes } }], reason: 'judges settled' };
	}
	return { next: 'failed', actions: [{ type: 'fail', payload: { reason: `unknown state ${String(state)}` } }], reason: 'unknown state' };
}