/**
 * Darwin Skill 9-dimension rubric (aligned with the authoritative alchaincyf/darwin-skill v2.1 definition):
 *
 *   Structure dimensions (59): 1 Frontmatter 7 / 2 Workflow Clarity 12 / 3 Failure-Mode Encoding 12 /
 *                    4 Checkpoint Design 6 / 5 Actionable Specificity 18 / 6 Resource Integration 4
 *   Effect dimensions (35): 7 Overall Architecture 12 / 8 Measured Performance 23
 *   Meta-skill (6): 9 Counterexamples & Blacklist 6
 *
 * Scoring: dimensions 1-7 and 9 are scored 1-10 × weight; dimension 8 (Measured Performance) is injected by the caller
 * (running test prompts) or scored as a dry run. Total = Σ(dimension score × weight) / 10, max 100.
 *
 * ⚠️ The absolute total is only for triage (which part is weakest), **never for keep/revert** —
 * the ±8 calibration noise across LLM judges would drown a conservative edit's real gain. keep/revert always uses
 * judge.js's paired same-judge majority.
 */

export const NINE_DIMENSIONS = Object.freeze([
	{ id: 1, name: 'Frontmatter Quality', weight: 7, group: 'structure' },
	{ id: 2, name: 'Workflow Clarity', weight: 12, group: 'structure' },
	{ id: 3, name: 'Failure-Mode Encoding', weight: 12, group: 'structure' },
	{ id: 4, name: 'Checkpoint Design', weight: 6, group: 'structure' },
	{ id: 5, name: 'Actionable Specificity', weight: 18, group: 'structure' },
	{ id: 6, name: 'Resource Integration', weight: 4, group: 'structure' },
	{ id: 7, name: 'Overall Architecture', weight: 12, group: 'effect' },
	{ id: 8, name: 'Measured Performance', weight: 23, group: 'effect' },
	{ id: 9, name: 'Counterexamples & Blacklist', weight: 6, group: 'meta' },
]);

/** Softening language (dim5 penalty): ≥3 occurrences deduct ≥3 points. */
const SOFT_WORDS = ['suggest', 'may consider', 'depending on the situation', 'exercise flexibility', 'as the situation dictates', 'as appropriate', 'try to'];
/** AI-flavored/filler words (dim7 penalty): 1 point deducted per occurrence. */
const FILLER_WORDS = ['in other words', 'needless to say', 'first of all', 'in conclusion', 'all in all'];
/** Failure-mode phrasing (dim3): explicit "if X → Y" branches, including triggers such as missing/empty/timeout. */
const FAILURE_PATTERNS = [
	/if[^\n]{0,60}(fail|missing|empty|absent|not exist|mismatch|timeout|error)/i,
	/backstop/i,
	/fallback/i,
	/error handling/i,
	/recover|recovery/i,
];
/** Explicit checkpoint markers (dim4): vague "if...suggest..." phrasing does not count. */
const CHECKPOINT_PATTERNS = [/🔴/, /🛑/, /CHECKPOINT/, /STOP/];
/** Counterexample/blacklist sections (dim9). */
const COUNTEREXAMPLE_PATTERNS = [/counterexample/i, /blacklist/i, /do not\b/i, /forbid|prohibit|never/i, /anti-pattern/i];

const clampScore = (value) => Math.max(1, Math.min(10, value));
// Count only **full matches**: `String.match` includes capture groups in the returned array, inflating the length
// (`/(a)(b)/g` returns 3 elements for one hit), systematically inflating dim3 scores.
const countMatches = (text, patterns) => patterns.reduce((total, pattern) => {
	const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
	const global = new RegExp(pattern.source, flags);
	let hits = 0;
	for (const _ of String(text).matchAll(global)) hits += 1;
	return total + hits;
}, 0);

/**
 * Static scoring (dims 1-7, 9). dim8 is injected by the caller (measured dim8 dry-run/real score).
 *
 * @param {string} text full SKILL.md text
 * @param {{dim8?: number, measured?: boolean, resourcePaths?: string[]}} [options]
 * @returns {{dimensions: Array<{id:number,name:string,weight:number,score:number,evidence:string}>, total:number, evaluated:boolean, triageOnly:boolean}}
 */
export function scoreSkillRubric(text, options = {}) {
	const source = typeof text === 'string' ? text : '';
	// NaN/Infinity would pass through clampScore (Math.min/max return NaN for NaN) → total becomes NaN.
	const dim8 = Number.isFinite(options.dim8) ? clampScore(options.dim8) : 5;
	const evidence = [];
	const scores = new Map();

	// dim1 Frontmatter: name/description/triggers/length/vague tail
	{
		const hasName = /^---\s*[\s\S]*?name:/m.test(source);
		const hasDescription = /^---\s*[\s\S]*?description:/m.test(source);
		const description = source.match(/description:\s*([^\n]+)/)?.[1] ?? '';
		const hasTriggers = /trigger|use case|when to use|when the user/i.test(description);
		const vagueTail = /(apply flexibly|judge case by case|as appropriate|depending on)/i.test(description.slice(-80));
		let score = 4;
		if (hasName) score += 2;
		if (hasDescription) score += 1;
		if (hasTriggers) score += 2;
		if (description.length > 0 && description.length <= 1024) score += 1;
		if (vagueTail) score -= 2;
		scores.set(1, clampScore(score));
		evidence.push(`dim1 frontmatter: name=${hasName} desc=${hasDescription} triggers=${hasTriggers} vagueTail=${vagueTail}`);
	}

	// dim2 workflow: numbered/headed step count
	{
		const steps = (source.match(/^\s{0,4}(\d+[.)]|#{2,4}\s*(Step|Phase)\s*\d)/gim) ?? []).length;
		const score = steps === 0 ? 3 : steps <= 2 ? 5 : steps <= 5 ? 7 : 9;
		scores.set(2, clampScore(score));
		evidence.push(`dim2 workflow steps=${steps}`);
	}

	// dim3 failure-mode encoding: explicit failure branches; positive-only flow loses points
	{
		const hits = countMatches(source, FAILURE_PATTERNS);
		const score = hits === 0 ? 2 : hits <= 2 ? 6 : hits <= 5 ? 8 : 9;
		scores.set(3, clampScore(score));
		evidence.push(`dim3 failure patterns=${hits}`);
	}

	// dim4 checkpoints: explicit markers (🔴/STOP/CHECKPOINT)
	{
		const hits = countMatches(source, CHECKPOINT_PATTERNS);
		const score = hits === 0 ? 2 : hits >= 3 ? 9 : 7;
		scores.set(4, clampScore(score));
		evidence.push(`dim4 explicit checkpoints=${hits}`);
	}

	// dim5 actionable specificity: soft-language penalty + concrete parameters/examples bonus
	{
		const soft = SOFT_WORDS.reduce((total, word) => total + (source.split(word).length - 1), 0);
		const concrete = (source.match(/```|`[^`\n]+`|--[a-z-]+|\d+(\.\d+)?(ms|s|px|%|KB|MB)/g) ?? []).length;
		let score = 6 + Math.min(3, Math.floor(concrete / 8));
		if (soft >= 3) score -= Math.min(5, soft);
		scores.set(5, clampScore(score));
		evidence.push(`dim5 softWords=${soft} concreteHints=${concrete}`);
	}

	// dim6 resource integration: whether references/scripts/assets references are actually reachable
	{
		const refs = (source.match(/(references|scripts|assets)\/[^\s)`"']+/g) ?? []).length;
		// Without resourcePaths you **must not** treat "reference count" as "reachable count": that would make any
		// text containing references/ always score 9 (self-certified reachable). Without a reachability list, use the "unverified"
		// neutral score and note it in the evidence.
		const hasKnown = Array.isArray(options.resourcePaths);
		const known = hasKnown ? options.resourcePaths.length : 0;
		const score = refs === 0
			? (hasKnown ? 6 : 5)
			: hasKnown
				? (known >= refs ? 9 : 6)
				: 6;
		scores.set(6, clampScore(score));
		evidence.push(`dim6 resource refs=${refs} reachable=${hasKnown ? known : 'unverified'}`);
	}

	// dim7 overall architecture: hierarchy + redundancy penalty
	{
		const headings = (source.match(/^#{1,4}\s+/gm) ?? []).length;
		const filler = FILLER_WORDS.reduce((total, word) => total + (source.split(word).length - 1), 0);
		let score = headings >= 5 ? 8 : headings >= 2 ? 6 : 4;
		score -= Math.min(4, filler);
		scores.set(7, clampScore(score));
		evidence.push(`dim7 headings=${headings} filler=${filler}`);
	}

	// dim8 measured performance: injected by the caller (measured only when measured=true)
	scores.set(8, dim8);

	// dim9 counterexamples and blacklist
	{
		const hits = countMatches(source, COUNTEREXAMPLE_PATTERNS);
		const score = hits === 0 ? 2 : hits >= 2 ? 9 : 7;
		scores.set(9, clampScore(score));
		evidence.push(`dim9 counterexamples=${hits}`);
	}

	const dimensions = NINE_DIMENSIONS.map((dimension) => ({
		...dimension,
		score: scores.get(dimension.id),
		evidence: evidence.find((line) => line.startsWith(`dim${dimension.id} `)) ?? '',
	}));
	const total = Math.round(dimensions.reduce((sum, dimension) => sum + dimension.score * dimension.weight, 0) / 10 * 10) / 10;
	return {
		dimensions,
		total,
		// When dim8 was not measured (dry run), mark it so triage scores are not mistaken for real effect.
		evaluated: options.measured === true,
		triageOnly: true,
	};
}

/** Produce a readable triage summary (for plain-text tool results). */
export function formatRubric(result) {
	const rows = result.dimensions.map((dimension) => `  dim${dimension.id} ${dimension.name.padEnd(12)} ${String(dimension.score).padStart(2)}/10 ×${String(dimension.weight).padStart(2)}  ${dimension.evidence}`);
	// weakest must use the same definition as weakestDimension: dim8 is measured performance and cannot be improved
	// by static rewriting; including it would point the optimization at a dimension that cannot move.
	const editable = result.dimensions.filter((dimension) => dimension.id !== 8);
	const weakest = (editable.length > 0 ? editable : result.dimensions)
		.reduce((worst, dimension) => (dimension.weight * (10 - dimension.score) > worst.weight * (10 - worst.score) ? dimension : worst));
	return [
		`[skillopt rubric] total=${result.total}/100${result.evaluated ? '' : ' (dim8 dry-run: NOT a measured effect score)'}`,
		'  ⚠️ absolute totals are TRIAGE-ONLY; keep/revert must use paired judge majority',
		...rows,
		`  weakest dim: ${weakest.name}`,
	].join('\n');
}
