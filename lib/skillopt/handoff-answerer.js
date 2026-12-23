/**
 * Auto-answers for the SkillOpt-Sleep handoff backend: when the nightly loop uses the handoff backend, the engine sends calls needing a model
 * answer into `<workspace>/.skillopt-sleep-handoff/pending.json` and stops with exit code 3,
 * waiting for someone to write each question's verbatim answer to `answers/<id>.md` and rerun the same command.
 * Without answers the nightly loop stops here forever (field case il2c: 10 questions waiting, result code stuck at 3).
 *
 * This module is driven by the PMO tick and answers as the reviewer:
 *   - one **one-shot** subagent per question (clean context) — the engine requires each question to be answered in a fresh context;
 *     a long-lived member session's history would pollute the held-out validation gate;
 *   - after collecting all answers, rerun the scheduled task's `<workspace>/.skillopt-sleep/run.ps1` (the same command
 *     that fires at 03:17, with output still going to cron.log); the engine resumes from the answers directory;
 *   - rerun each batch only once: once the engine consumes the answers it either changes the batch (or archives the handoff directory when done);
 *     an unchanged batch means the rerun made no progress, so log one stall line instead of rerunning repeatedly.
 *
 * Only injected I/O here (subagent start/observe, rerun, time) so tests can use in-memory implementations.
 */
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isChildSettled } from './jobs.js';
import { sha12 } from './proposal-store.js';

export const HANDOFF_DIR = '.skillopt-sleep-handoff';
const STATE_FILE = 'answerer.json';
const DEFAULT_CONCURRENCY = 3;
const DEFAULT_TTL_MS = 15 * 60 * 1000;
const DEFAULT_MAX_ATTEMPTS = 2;

/** Read pending.json and normalize to [{id, prompt, answerFile}]; null if absent or unreadable. */
export function readPendingCalls(workspace) {
	const dir = join(workspace, HANDOFF_DIR);
	const file = join(dir, 'pending.json');
	if (!existsSync(file)) return null;
	let doc;
	try {
		doc = JSON.parse(readFileSync(file, 'utf8'));
	} catch {
		return null;
	}
	const answersDir = typeof doc?.answers_dir === 'string' && doc.answers_dir !== '' ? doc.answers_dir : join(dir, 'answers');
	const calls = [];
	for (const row of Array.isArray(doc?.pending) ? doc.pending : []) {
		if (typeof row?.id !== 'string' || row.id === '' || typeof row?.prompt !== 'string') continue;
		const answerFile = typeof row.answer_file === 'string' && row.answer_file !== '' ? row.answer_file : join(answersDir, `${row.id}.md`);
		calls.push({ id: row.id, prompt: row.prompt, answerFile });
	}
	return calls;
}

function hasAnswer(file) {
	try {
		return statSync(file).size > 0;
	} catch {
		return false;
	}
}

function readState(dir) {
	try {
		const state = JSON.parse(readFileSync(join(dir, STATE_FILE), 'utf8'));
		return state !== null && typeof state === 'object' ? state : {};
	} catch {
		return {};
	}
}

/**
 * Advance one workspace's handoff answering by one step (tick entry).
 *
 * @param {object} input
 * @param {string} input.workspace project workspace (the nightly task's project)
 * @param {object} input.deps
 * @param {(label:string, request:{cwd:string, prompt:string}) => Promise<{childId:string, outputStart?:any}>} input.deps.startChild
 * @param {(childId:string, outputStart:any) => {status?:string|null, events?:Array, text?:string}} input.deps.observe
 * @param {(runScript:string) => Promise<{exitCode:number|null}>} input.deps.rerun
 * @param {() => number} input.deps.now
 * @param {(row:object) => void} [input.deps.diag]
 * @param {number} [input.deps.concurrency]
 * @param {number} [input.deps.ttlMs]
 * @param {number} [input.deps.maxAttempts]
 * @returns {Promise<{status:'idle'|'answering'|'rerun'|'stalled'|'blocked', answered:number, total:number}>}
 */
export async function stepHandoff({ workspace, deps }) {
	const calls = readPendingCalls(workspace);
	if (calls === null || calls.length === 0) return { status: 'idle', answered: 0, total: 0 };
	const dir = join(workspace, HANDOFF_DIR);
	const diag = deps.diag ?? (() => {});
	const now = deps.now();
	const concurrency = deps.concurrency ?? DEFAULT_CONCURRENCY;
	const ttlMs = deps.ttlMs ?? DEFAULT_TTL_MS;
	const maxAttempts = deps.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
	const batch = sha12(calls.map((call) => call.id).join('\n'));
	const saved = readState(dir);
	const state = saved.batch === batch ? saved : { batch, calls: {}, rerunAt: null, stalled: false };
	state.calls ??= {};
	const save = () => writeFileSync(join(dir, STATE_FILE), JSON.stringify(state, null, 2), 'utf8');

	let answered = 0;
	let running = 0;
	let exhausted = 0;
	for (const call of calls) {
		if (hasAnswer(call.answerFile)) {
			answered += 1;
			delete state.calls[call.id]?.childId;
			continue;
		}
		const entry = state.calls[call.id] ?? { attempts: 0 };
		state.calls[call.id] = entry;
		if (typeof entry.childId === 'string') {
			const seen = deps.observe(entry.childId, entry.outputStart ?? null);
			if (isChildSettled(seen)) {
				const text = String(seen?.text ?? '').trim();
				delete entry.childId;
				if (text !== '') {
					writeFileSync(call.answerFile, `${text}\n`, 'utf8');
					answered += 1;
					diag({ ev: 'skillopt.handoff.answered', workspace, id: call.id, chars: text.length });
					continue;
				}
				entry.attempts += 1;
				diag({ ev: 'skillopt.handoff.empty', workspace, id: call.id, attempts: entry.attempts });
			} else if (now - (entry.startedAt ?? now) > ttlMs) {
				delete entry.childId;
				entry.attempts += 1;
				diag({ ev: 'skillopt.handoff.timeout', workspace, id: call.id, attempts: entry.attempts });
			} else {
				running += 1;
				continue;
			}
		}
		if (entry.attempts >= maxAttempts) {
			exhausted += 1;
			continue;
		}
		if (running >= concurrency) continue;
		try {
			const child = await deps.startChild(`skillopt-reviewer-handoff-${call.id}`, {
				cwd: workspace,
				// Forward the question verbatim without any preamble: the engine's question includes its own output format requirements. In il2c night 7,
				// a line "output only the verbatim answer to this question" made replay questions repeat that instruction and made graded questions prepend
				// commentary before their JSON (judge-parse-failed), leaving the held-out score at 0.000 → 0.000.
				prompt: call.prompt,
			});
			entry.childId = child.childId;
			entry.outputStart = child.outputStart ?? null;
			entry.startedAt = now;
			running += 1;
			diag({ ev: 'skillopt.handoff.ask', workspace, id: call.id, childId: child.childId, attempt: entry.attempts + 1 });
		} catch (error) {
			entry.attempts += 1;
			diag({ ev: 'skillopt.handoff.ask.fail', workspace, id: call.id, message: error?.message ?? String(error) });
		}
	}

	const total = calls.length;
	if (answered < total) {
		save();
		if (exhausted > 0 && running === 0 && answered + exhausted === total) {
			if (state.blocked !== true) diag({ ev: 'skillopt.handoff.blocked', workspace, batch, unanswered: exhausted });
			state.blocked = true;
			save();
			return { status: 'blocked', answered, total };
		}
		return { status: 'answering', answered, total };
	}
	// All answered: rerun the same batch only once.
	if (state.rerunAt !== null && state.rerunAt !== undefined) {
		if (state.stalled !== true) {
			state.stalled = true;
			save();
			diag({ ev: 'skillopt.handoff.stalled', workspace, batch, rerunAt: state.rerunAt });
		}
		return { status: 'stalled', answered, total };
	}
	const runScript = join(workspace, '.skillopt-sleep', 'run.ps1');
	if (!existsSync(runScript)) {
		save();
		diag({ ev: 'skillopt.handoff.rerun.skip', workspace, reason: 'no scheduled run script' });
		return { status: 'stalled', answered, total };
	}
	state.rerunAt = now;
	save();
	diag({ ev: 'skillopt.handoff.rerun', workspace, batch, answers: total });
	try {
		const result = await deps.rerun(runScript);
		diag({ ev: 'skillopt.handoff.rerun.done', workspace, batch, exitCode: result?.exitCode ?? null });
	} catch (error) {
		diag({ ev: 'skillopt.handoff.rerun.fail', workspace, batch, message: error?.message ?? String(error) });
	}
	return { status: 'rerun', answered, total };
}
