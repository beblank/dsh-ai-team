/**
 * Darwin Skill 2.1's keep/revert criterion: **paired same-judge comparison + odd N majority vote**.
 *
 * Why not compare absolute scores: an LLM judge's absolute score lives in "the text × the judge's current calibration";
 * it is not a property of the text — the same unchanged text swings ±8 across judges, and a conservative edit's real gain
 * (+3~8) is drowned by calibration noise (the source of false reverts measured in darwin). paired makes the same
 * judge read both versions in one call, measure both with the same inaccurate scale, and cancel the error by subtraction
 * (within-judge cancellation).
 *
 * This module contains only protocol and pure functions: A/B randomization, prompt construction, majority decision, tie/margin aggregation.
 * The actual judge is an **independent subagent** (not self-editing/self-reviewing in the optimizer context) — injected by the caller.
 */

/** Cost cap of three calls (odd N): N must be odd, 3 by default, raised to 5 for near-ties. */
export const DEFAULT_JUDGE_VOTES = 3;

const VERDICTS = new Set(['better', 'worse', 'tie']);

/**
 * Blind-review prompt: do not tell the judge which version is the "new" one; show only both versions and the rubric criteria.
 * @param {{before: string, after: string, order: 'ab'|'ba'}} input
 * @returns {{prompt: string, mapping: {aIsAfter: boolean}}}
 */
export function buildPairPrompt({ before, after, order }) {
	const aIsAfter = order === 'ba';
	const versionA = aIsAfter ? after : before;
	const versionB = aIsAfter ? before : after;
	const prompt = [
		'You are an independent skill quality reviewer (judge). Compare only; do not rewrite any files.',
		'',
		'## Evaluation criteria (Darwin 9-dimension rubric)',
		'Structure: 1 Frontmatter quality 7 · 2 Workflow clarity 12 · 3 Failure-mode encoding 12 · 4 Checkpoint design 6 · 5 Actionable specificity 18 · 6 Resource integration 4',
		'Effect: 7 Overall architecture 12 · 8 Measured performance 23',
		'Meta: 9 Counterexamples & blacklist 6',
		'Note: entries that explicitly state failure branches (if X fails → Y), explicit checkpoints (🔴/STOP/CHECKPOINT), concrete parameters and examples, and counterexample lists are better;',
		'softening language (suggest/may consider/depending on the situation/exercise flexibility/as the situation dictates) and filler (in other words/needless to say/first of all/in conclusion) are penalties.',
		'',
		'## Version A',
		versionA,
		'',
		'## Version B',
		versionB,
		'',
		'Output exactly one JSON line: {"better":"A"|"B"|"tie","margin":"clear"|"slight","reason":"one-sentence reason"}',
	].join('\n');
	return { prompt, mapping: { aIsAfter } };
}

/**
 * Parse judge output: tolerate code fences and surrounding noise; recognize only better/margin/reason.
 * @param {string} output
 * @returns {{better: 'A'|'B'|'tie', margin: 'clear'|'slight', reason: string} | null}
 */
export function parseJudgeOutput(output) {
	const text = typeof output === 'string' ? output : '';
	// Try each JSON object in the text: a template echo/leading example makes the first `{...}` not the verdict,
	// and parsing only the first would yield null on valid output (dropping this vote).
	const readObjectAt = (start) => {
		let depth = 0;
		let inString = false;
		let escaped = false;
		for (let index = start; index < text.length; index += 1) {
			const char = text[index];
			if (inString) {
				if (escaped) escaped = false;
				else if (char === '\\') escaped = true;
				else if (char === '"') inString = false;
				continue;
			}
			if (char === '"') { inString = true; continue; }
			if (char === '{') depth += 1;
			else if (char === '}') {
				depth -= 1;
				if (depth === 0) return text.slice(start, index + 1);
			}
		}
		return null;
	};
	let found = null;
	for (let at = text.indexOf('{'), attempts = 0; at !== -1 && attempts < 20; at = text.indexOf('{', at + 1), attempts += 1) {
		const candidate = readObjectAt(at);
		if (candidate === null) continue;
		let row;
		try { row = JSON.parse(candidate); } catch { continue; }
		if (row?.better !== 'A' && row?.better !== 'B' && row?.better !== 'tie') continue;
		// Take the **last** valid verdict: models often echo the template or an example first, with the real verdict at the end.
		found = {
			better: row.better,
			margin: row.margin === 'clear' ? 'clear' : 'slight',
			reason: typeof row.reason === 'string' ? row.reason.slice(0, 300) : '',
			// Replies on the review channel carry orderId (which A/B order this vote belongs to); the judge channel has no
			// such field, so ignore it. Keeping it lets both channels share one parser.
			...(typeof row.orderId === 'string' && row.orderId !== '' ? { orderId: row.orderId } : {}),
		};
	}
	return found;
}

/**
 * Convert one judge output into a "is after no worse" vote (the basis for keep).
 * @param {{better:string, margin:string, aIsAfter:boolean}|null} parsed
 * @returns {'better'|'worse'|'tie'|null}
 */
export function voteFromParsed(parsed) {
	if (parsed === null || parsed === undefined) return null;
	if (parsed.better === 'tie') return 'tie';
	const afterIsA = parsed.aIsAfter === true;
	const afterWon = (parsed.better === 'A' && afterIsA) || (parsed.better === 'B' && !afterIsA);
	return afterWon ? 'better' : 'worse';
}

/**
 * Majority: keep iff better ≥ worse (including tie) — consistent with darwin Phase 2 Step 5.
 * Invalid votes (null) do not count; all invalid yields 'inconclusive' (must not adopt on that).
 *
 * Valid votes **must be a majority**: if only 1 better and 2 timeouts/unparseable out of 3, 1-0
 * is still "better ≥ worse" and would mark an almost-unverified change keep.
 * @param {Array<'better'|'worse'|'tie'|null>} votes
 * @param {{minValid?: number}} [options]
 * @returns {{verdict: 'keep'|'revert'|'inconclusive', better:number, worse:number, ties:number, valid:number, unparsed:number, required:number}}
 *   unparsed = votes with no usable score (unparseable output, timeout, missing vote), counted separately from "valid score but no improvement".
 */
export function decideByMajority(votes, options = {}) {
	const valid = votes.filter((vote) => vote === 'better' || vote === 'worse' || vote === 'tie');
	const better = valid.filter((vote) => vote === 'better').length;
	const worse = valid.filter((vote) => vote === 'worse').length;
	const ties = valid.filter((vote) => vote === 'tie').length;
	// Defaults to requiring ceil(n/2): at least 2 valid of 3 votes, at least 3 of 5.
	const required = Number.isSafeInteger(options.minValid)
		? Math.max(1, options.minValid)
		: Math.max(1, Math.ceil(Array.isArray(votes) ? votes.length / 2 : 1));
	const unparsed = (Array.isArray(votes) ? votes.length : 0) - valid.length;
	if (valid.length === 0) return { verdict: 'inconclusive', better, worse, ties, valid: 0, unparsed, required };
	if (valid.length < required) return { verdict: 'inconclusive', better, worse, ties, valid: valid.length, unparsed, required };
	return { verdict: better >= worse ? 'keep' : 'revert', better, worse, ties, valid: valid.length, unparsed, required };
}

/**
 * status and note for results.tsv (shared by three record writers). User 2026-11-21: when investigating scores, separate "score parse failure" from
 * "valid score but no improvement" — previously both wrote revert, so records could not tell whether review broke or the change was useless.
 * - keep: valid votes are a majority and better ≥ worse
 * - revert: valid votes are a majority and reviewers find no improvement (a real conclusion)
 * - inconclusive: too few valid votes, usually unparseable review output/timeout (review broke; not a conclusion about the change)
 * note appends "unparsed invalid votes/total votes" when there are invalid votes.
 * @param {{verdict:string, better:number, worse:number, valid:number, unparsed?:number}} decision
 * @returns {{status:'keep'|'revert'|'inconclusive', note:string}}
 */
export function judgeRecord(decision) {
	const status = decision?.verdict === 'keep' ? 'keep' : decision?.verdict === 'revert' ? 'revert' : 'inconclusive';
	const unparsed = Number.isSafeInteger(decision?.unparsed) ? decision.unparsed : 0;
	const total = (Number.isSafeInteger(decision?.valid) ? decision.valid : 0) + unparsed;
	const note = `${decision?.better ?? 0}-${decision?.worse ?? 0} ${status}${unparsed > 0 ? ` · unparsed ${unparsed}/${total}` : ''}`;
	return { status, note };
}

/** Validate the vote count: odd and ≥3 (close calls can go to 5). */
export function normalizeVoteCount(count) {
	const value = Number.isSafeInteger(count) ? count : DEFAULT_JUDGE_VOTES;
	if (value < 3) return 3;
	return value % 2 === 1 ? value : value + 1;
}

export { VERDICTS };
