/**
 * Darwin Phase 2 automatic optimization loop (hill-climbing) — plugin-side orchestration.
 *
 * One round = diagnose (largest weighted rubric gap) → generate improvement (independent generator, not judge) →
 * write → paired independent judge majority → keep or revert → record.
 *
 * Safety constraints (aligned with darwin and project discipline):
 * - one dimension per round (avoid multi-variable changes that cannot be attributed);
 * - size limit 150% (over the limit is rejected outright and never reaches the judge);
 * - ratchet by paired majority (absolute scores are triage only);
 * - versioning: use commit/revert when the project is a clean git repo, otherwise restore from .bak files;
 * - two consecutive rounds where every judge margin is slight/tie → stop at the ceiling (quit while ahead, HL-4).
 *
 * Pure logic is separated from I/O: all external actions (read/write/git/generate/judge/score/clock) are injected,
 * so tests can fully verify the loop with an in-memory file system.
 */
import { judgeRecord } from './judge.js';

export const DEFAULT_ROUNDS = 3;
const MAX_GROWTH = 1.5;

/**
 * Largest weighted gap (weight × (10 - score) / 10; ties go to the lower raw score).
 *
 * dim8 "Measured Performance" is excluded: it is decided by real runs of test prompts and cannot be improved by static rewriting;
 * selecting it would make the generator spin (a problem exposed by measurement). dim8 improvements go through the full_test flow.
 */
export function weakestDimension(rubric) {
	const scored = (rubric?.dimensions ?? []).filter((dimension) => Number.isFinite(dimension?.score) && dimension?.id !== 8);
	if (scored.length === 0) return null;
	return scored.reduce((worst, dimension) => {
		const gap = dimension.weight * (10 - dimension.score) / 10;
		const worstGap = worst.weight * (10 - worst.score) / 10;
		if (gap > worstGap) return dimension;
		if (gap === worstGap && dimension.score < worst.score) return dimension;
		return worst;
	});
}

/** Ceiling criterion: two consecutive rounds where every judge margin is slight/tie. */
export function isPlateau(recentMargins) {
	const lastTwo = recentMargins.slice(-2);
	return lastTwo.length === 2 && lastTwo.every((row) => row.every((margin) => margin === 'slight' || margin === 'tie'));
}

/** Static check of one round's candidate: must stay under the size limit and must actually change. */
export function validateCandidate({ before, after }) {
	if (typeof after !== 'string' || after.trim() === '') return { ok: false, reason: 'generator returned an empty candidate' };
	if (after === before) return { ok: false, reason: 'generator returned an unchanged candidate' };
	if (after.length > before.length * MAX_GROWTH) {
		return { ok: false, reason: `candidate exceeds 150% of the original size (${before.length} -> ${after.length}); trim before judging` };
	}
	return { ok: true, reason: '' };
}

/** results.tsv row (9 columns, matching the darwin format). */
export function resultRow({ timestamp, commit, skill, oldScore, newScore, status, dimension, note, evalMode }) {
	return [timestamp, commit, skill, oldScore, newScore, status, dimension, note, evalMode].join('\t');
}

export const RESULTS_HEADER = ['timestamp', 'commit', 'skill', 'old_score', 'new_score', 'status', 'dimension', 'note', 'eval_mode'].join('\t');

/**
 * Run the optimization loop for one skill.
 *
 * @param {object} input
 * @param {string} input.skillPath absolute path of the target SKILL.md
 * @param {string} [input.skillName] name used for records (default: the directory containing the file)
 * @param {number} [input.rounds] MAX_ROUNDS (default 3)
 * @param {(path:string)=>Promise<string>} input.readText
 * @param {(path:string, text:string)=>Promise<void>} input.writeText
 * @param {(text:string, options:{measured:boolean})=>object} input.score synchronous rubric score
 * @param {(input:{skillPath:string, before:string, dimension:object, round:number})=>Promise<string>} input.generate generate the full candidate text
 * @param {(input:{before:string, after:string, skillPath:string})=>Promise<{verdict:string, better:number, worse:number, ties:number, valid:number, votes:Array, errors:string[]}>} input.judge
 * @param {object} input.vcs `{kind:'git', commit:(message)=>Promise<string>, revert:()=>Promise<void>}` or `{kind:'file', backup:(path:string,text:string)=>Promise<string>, restore:(path:string,backup:string)=>Promise<void>}`
 * @param {(line:string)=>Promise<void>} [input.appendResult] append results.tsv (the implementation guarantees the header)
 * @param {() => number} [input.now]
 * @returns {Promise<{status:'completed'|'plateau'|'reverted'|'error', rounds:Array, finalScore:number|null, error?:string}>}
 */
export async function runOptimizeLoop(input) {
	const {
		skillPath, skillName, rounds = DEFAULT_ROUNDS, readText, writeText, score, generate, judge, vcs,
		appendResult, now = () => Date.now(),
	} = input;
	const name = skillName ?? skillPath.split(/[\\/]/).slice(-2, -1)[0] ?? skillPath;
	const history = [];
	const staleness = [];
	const stamp = () => new Date(now()).toISOString().slice(0, 19);
	try {
		for (let round = 1; round <= rounds; round++) {
			const before = await readText(skillPath);
			const baseline = score(before, { measured: false });
			const dimension = weakestDimension(baseline);
			if (dimension === null) {
				await appendResult?.(resultRow({ timestamp: stamp(), commit: '-', skill: name, oldScore: String(baseline?.total ?? '-'), newScore: '-', status: 'error', dimension: '-', note: 'rubric produced no scorable dimensions', evalMode: 'structural' }));
				return { status: 'error', rounds: history, finalScore: baseline?.total ?? null, error: 'no scorable dimensions' };
			}
			let candidate;
			try {
				candidate = await generate({ skillPath, before, dimension, round });
			} catch (error) {
				return { status: 'error', rounds: history, finalScore: baseline?.total ?? null, error: `generator failed: ${error?.message ?? error}` };
			}
			const validation = validateCandidate({ before, after: candidate });
			if (!validation.ok) {
				await appendResult?.(resultRow({ timestamp: stamp(), commit: '-', skill: name, oldScore: String(baseline.total), newScore: '-', status: 'skipped', dimension: dimension.name, note: validation.reason, evalMode: 'structural' }));
				continue;
			}
			// Versioning: record the baseline first, then write the candidate.
			let version = null;
			if (vcs?.kind === 'git') {
				try { version = await vcs.commit(`optimize ${name}: address dim${dimension.id} ${dimension.name}`); }
				catch { version = null; }
			} else if (vcs?.kind === 'file') {
				version = await vcs.backup(skillPath, before);
			}
			await writeText(skillPath, candidate);
			let verdict;
			try {
				verdict = await judge({ before, after: candidate, skillPath });
			} catch (error) {
				// Judge unavailable: roll back; never keep an unverified change.
				await restore(vcs, skillPath, before, version);
				return { status: 'error', rounds: history, finalScore: baseline.total, error: `judge unavailable: ${error?.message ?? error}` };
			}
			const margins = (verdict.votes ?? []).map((vote) => vote.margin ?? 'slight');
			staleness.push(margins);
			const kept = verdict.verdict === 'keep';
			if (!kept) {
				await restore(vcs, skillPath, before, version);
			} else if (vcs?.kind === 'git' && version !== null && typeof vcs.commitKept === 'function') {
				await vcs.commitKept(version);
			}
			const afterScore = kept ? score(candidate, { measured: false }) : baseline;
			history.push({
				round,
				dimension: `dim${dimension.id} ${dimension.name}`,
				verdict: verdict.verdict,
				better: verdict.better,
				worse: verdict.worse,
				ties: verdict.ties,
				margins,
				oldScore: baseline.total,
				newScore: afterScore?.total ?? null,
				kept,
			});
			await appendResult?.(resultRow({
				timestamp: stamp(),
				commit: version ?? '-',
				skill: name,
				oldScore: String(baseline.total),
				newScore: String(afterScore?.total ?? '-'),
				status: judgeRecord(verdict).status,
				dimension: `dim${dimension.id}`,
				note: `${judgeRecord(verdict).note}${verdict.errors?.length ? ` (${verdict.errors.join('; ')})` : ''}`,
				evalMode: 'paired',
			}));
			if (!kept) {
				return { status: 'reverted', rounds: history, finalScore: baseline.total };
			}
			if (isPlateau(staleness)) {
				return { status: 'plateau', rounds: history, finalScore: (await readText(skillPath)).length > 0 ? (score(await readText(skillPath), { measured: false })?.total ?? null) : null };
			}
		}
		const finalText = await readText(skillPath);
		return { status: 'completed', rounds: history, finalScore: score(finalText, { measured: false })?.total ?? null };
	} catch (error) {
		return { status: 'error', rounds: history, finalScore: null, error: error?.message ?? String(error) };
	}
}

async function restore(vcs, skillPath, before, version) {
	if (vcs?.kind === 'git') {
		try { await vcs.revert(); } catch { /* fall through to file restore */ }
		// Backstop: if git revert fails, overwrite with the in-memory baseline so no unverified change is left behind.
	}
	if (vcs?.kind === 'file' && version !== null && typeof vcs.restore === 'function') {
		try { await vcs.restore(skillPath, version); return; } catch { /* fall through */ }
	}
	if (vcs?.kind === 'git') {
		try { await vcs.writeBaseline?.(skillPath, before); } catch { /* last resort */ }
	}
}
