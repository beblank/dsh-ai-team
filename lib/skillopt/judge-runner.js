/**
 * Independent judge runner: start **one-shot review subagents** through DSH's subagent, the same idea as darwin's
 * "spawn an independent subagent"; the subagent has a clean context and does not take part in optimization, naturally eliminating
 * the optimism bias of "editing and judging its own work".
 *
 * Each judge performs one A/B blind review (order randomized) and outputs one JSON line; this module
 * aggregates them into a paired majority verdict.
 */
import { buildPairPrompt, decideByMajority, normalizeVoteCount, parseJudgeOutput, voteFromParsed } from './judge.js';
import { awaitActivationText } from './subagent-text.js';
import { activationSpec } from '../runtime/activation-spec.js';
import { withMemberStart } from '../runtime/member-starts.js';

const JUDGE_TIMEOUT_MS = 120_000;

/**
 * Start N independent judge subagents for paired comparison.
 *
 * @param {object} input
 * @param {string} input.before full text before the change
 * @param {string} input.after full text after the change
 * @param {object} input.subagents ctx.get('subagents')
 * @param {ReturnType<typeof import('../runtime/member-starts.js').createMemberStartQueue>} [input.memberStarts]
 * @param {object} input.parent parent Agent (the plugin's parentInfo.agent)
 * @param {string} input.provider subagent provider name
 * @param {string} input.cwd judge subagent working directory
 * @param {number} [input.votes] odd vote count (default 3; near-ties can be raised to 5)
 * @param {() => number} [input.random] injected randomness (for tests; defaults to Math.random)
 * @returns {Promise<{verdict:'keep'|'revert'|'inconclusive', better:number, worse:number, ties:number, valid:number, votes:Array, errors:string[]}>}
 */
export async function judgePair(input) {
	const {
		before, after, subagents, memberStarts, parent, provider, cwd,
		votes: requestedVotes, random = Math.random,
	} = input;
	if (typeof before !== 'string' || typeof after !== 'string') {
		throw new TypeError('judgePair needs before/after text');
	}
	if (typeof subagents?.startActivation !== 'function' || parent === undefined) {
		throw new Error('judge unavailable: subagent service or parent agent missing');
	}
	const votes = normalizeVoteCount(requestedVotes);
	const rows = [];
	const errors = [];
	for (let index = 0; index < votes; index++) {
		const order = random() < 0.5 ? 'ab' : 'ba';
		const { prompt, mapping } = buildPairPrompt({ before, after, order });
		let activation = null;
		try {
			const spec = activationSpec({
				provider,
				label: `skillopt-judge-${index + 1}`,
				request: { cwd, prompt: [{ type: 'text', text: prompt }], parent },
				delivery: 'caller',
				signal: new AbortController().signal,
			});
			activation = await withMemberStart(memberStarts, 'skill', () => subagents.startActivation(spec));
			const text = await awaitActivationText(activation, { timeoutMs: JUDGE_TIMEOUT_MS });
			const parsed = parseJudgeOutput(text);
			const vote = voteFromParsed(parsed === null ? null : { ...parsed, aIsAfter: mapping.aIsAfter });
			if (vote === null) errors.push(`judge ${index + 1}: unparseable output`);
			rows.push({ index: index + 1, order, vote, reason: parsed?.reason ?? '', margin: parsed?.margin ?? null });
		} catch (error) {
			errors.push(`judge ${index + 1}: ${error?.message ?? String(error)}`);
			rows.push({ index: index + 1, order, vote: null, reason: '', margin: null });
		} finally {
			try { await activation?.dispose?.(); } catch { /* already gone */ }
		}
	}
	const decision = decideByMajority(rows.map((row) => row.vote));
	return { ...decision, votes: rows, errors };
}
