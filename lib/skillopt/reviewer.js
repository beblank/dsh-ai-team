/**
 * Review channel: darwin's "independent judge" becomes a **dedicated reviewer member** in the plugin —
 * an agent member with role='Reviewer' that takes no tasks, only does A/B blind review, and posts the
 * structured verdict to a review card (thread) with the team tool; the plugin reads replies from the ledger.
 *
 * Why not a one-shot subagent: tool execute cannot read startActivation's output
 * (result does not settle; agents/sessions are both invisible). The member channel is existing and
 * already verified in the plugin (thousands of wake.delivered).
 */
import { decideByMajority, normalizeVoteCount, parseJudgeOutput } from './judge.js';

export const REVIEWER_ROLE = 'Reviewer';
export const REVIEWER_NAME = 'Review Officer';

/** Review prompt (blind-compare two versions; output one JSON line). */
export function buildReviewRequest({ before, after, order, jobId, taskId, baseSeq = 0, orderId = 'v1' }) {
	const aIsAfter = order === 'ba';
	const versionA = aIsAfter ? after : before;
	const versionB = aIsAfter ? before : after;
	const card = typeof taskId === 'string' && taskId !== '' ? taskId : '<taskId>';
	const verdict = `{"orderId":"${orderId}","better":"A","margin":"clear","reason":"one-sentence reason"}`;
	return [
		`[Skill blind review ${jobId}] You are an independent reviewer. Only compare; do not modify any files.`,
		'',
		'Criteria (Darwin 9 dimensions): Structure — Frontmatter quality/workflow clarity/failure-mode encoding/checkpoint design/actionable specificity/resource integration; Effect — overall architecture/measured performance; Meta — counterexamples and blacklist.',
		'Bonus: explicit failure branches (if X fails → Y), explicit checkpoints (🔴/STOP/CHECKPOINT), concrete parameters and examples, and a counterexample list.',
		'Penalties: softening language (suggest/may consider/depending on the situation/exercise flexibility/as the situation dictates) and filler (in other words/needless to say/first of all/in conclusion).',
		'',
		'## Version A',
		versionA,
		'',
		'## Version B',
		versionB,
		'',
		'## How to submit your verdict (must use the team tool, two steps)',
		'1) Read the review card\'s current headSeq: call the team tool',
		`   {"action":"thread","taskId":"${card}"}`,
		'2) Reply with the headSeq you got (put only one JSON line in body, **with orderId exactly as given**):',
		`   {"action":"reply","taskId":"${card}","baseSeq":${baseSeq},"body":"${verdict.replace(/"/g, '\\"')}"}`,
		`Note: action must be "reply" (not thread.post); parameter names are taskId / baseSeq / body; the orderId in body must be "${orderId}" because the plugin uses it to map this vote to the A/B order; without it the vote cannot be counted. The initial baseSeq is usually ${baseSeq}; if step 1 returns a different headSeq, use that headSeq.`,
		'Do nothing else besides this one team reply.',
	].join('\n');
}

/**
 * Extract the reviewer member's votes from the review card's thread entries.
 * @param {Array<{authorId:string, body:string}>} entries
 * @param {string} reviewerId
 * @returns {Array<{vote:'better'|'worse'|'tie'|null, margin:string, reason:string, aIsAfter:boolean}>}
 */
export function parseReviewReplies(entries, reviewerId) {
	const votes = [];
	for (const entry of Array.isArray(entries) ? entries : []) {
		if (entry?.authorId !== reviewerId) continue;
		const parsed = parseJudgeOutput(entry.body ?? '');
		if (parsed === null) continue;
		// Each vote's A/B order is fixed at delivery; it cannot be recovered from the reply, so the caller aligns by delivery order.
		votes.push({ ...parsed });
	}
	return votes;
}

/**
 * Majority decision (map votes back to the after version by delivery order).
 * @param {Array<{better:string, margin:string, aIsAfter:boolean}>} votes
 * @returns {{verdict:'keep'|'revert'|'inconclusive', better:number, worse:number, ties:number, valid:number}}
 */
export function decideReviewVotes(votes, expected = 0) {
	const mapped = votes.map((vote) => {
		if (vote.better === 'tie') return 'tie';
		const afterWon = (vote.better === 'A' && vote.aIsAfter === true) || (vote.better === 'B' && vote.aIsAfter === false);
		return afterWon ? 'better' : 'worse';
	});
	// The threshold uses the **expected vote count**, not votes received: the latter would make required=1 at 2/3 votes,
	// letting one vote decide. This matches decideByMajority's minimum-valid-votes contract.
	const options = Number.isSafeInteger(expected) && expected > 0
		? { minValid: Math.max(1, Math.ceil(expected / 2)) }
		: {};
	// Unparseable replies were already skipped in parseReviewReplies: pad to the expected vote count with invalid votes so they are recorded as unparsed.
	while (Number.isSafeInteger(expected) && mapped.length < expected) mapped.push(null);
	return decideByMajority(mapped, options);
}

/** Number of deliveries needed for review (odd, default 3). */
export function reviewVoteCount(value) {
	return normalizeVoteCount(value);
}
