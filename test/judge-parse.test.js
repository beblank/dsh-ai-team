import test from 'node:test';
import assert from 'node:assert/strict';
import { decideByMajority, judgeRecord, parseJudgeOutput } from '../lib/skillopt/judge.js';
import { decideReviewVotes } from '../lib/skillopt/reviewer.js';

// User, 2026-11-21: when diagnosing scores, record "score parse failure" and "valid score without improvement" separately.
test('judge records separate unparseable votes (inconclusive) from a valid no-improvement verdict (revert)', () => {
	const noGain = decideByMajority(['worse', 'worse', 'better']);
	assert.equal(noGain.unparsed, 0);
	assert.deepEqual(judgeRecord(noGain), { status: 'revert', note: '1-2 revert' }, 'all three votes are valid and the judges say no improvement: a real verdict');
	const broken = decideByMajority([null, null, 'worse']);
	assert.equal(broken.unparsed, 2);
	assert.deepEqual(judgeRecord(broken), { status: 'inconclusive', note: '0-1 inconclusive · unparsed 2/3' }, 'two votes cannot be parsed: the review is broken, not a verdict on the change');
	const allBroken = decideByMajority([null, null, null]);
	assert.deepEqual(judgeRecord(allBroken), { status: 'inconclusive', note: '0-0 inconclusive · unparsed 3/3' });
	const keptDespiteOne = decideByMajority(['better', 'better', null]);
	assert.deepEqual(judgeRecord(keptDespiteOne), { status: 'keep', note: '2-0 keep · unparsed 1/3' }, 'adoption also records that one vote was invalid');
	// Review card: unparsable replies are skipped in parseReviewReplies and padded to the expected voter count as invalid votes.
	const review = decideReviewVotes([{ better: 'A', aIsAfter: true }], 3);
	assert.equal(review.verdict, 'inconclusive');
	assert.equal(review.unparsed, 2);
	assert.equal(judgeRecord(review).note, '1-0 inconclusive · unparsed 2/3');
});

test('a single surviving vote out of three cannot decide keep', () => {
	const result = decideByMajority(['better', null, null]);
	assert.equal(result.verdict, 'inconclusive', 'one valid vote is not a majority of three');
	assert.equal(result.required, 2);
});

test('two valid votes out of three decide normally', () => {
	assert.equal(decideByMajority(['better', 'better', null]).verdict, 'keep');
	assert.equal(decideByMajority(['worse', 'worse', null]).verdict, 'revert');
	// With 1 better / 1 worse out of two votes, better >= worse still holds
	assert.equal(decideByMajority(['better', 'worse', null]).verdict, 'keep');
});

test('five ballots need three valid votes', () => {
	assert.equal(decideByMajority(['better', 'better', null, null, null]).verdict, 'inconclusive');
	assert.equal(decideByMajority(['better', 'better', 'tie', null, null]).verdict, 'keep');
	assert.equal(decideByMajority(['better', 'better', 'tie', null, null]).required, 3);
});

test('parseJudgeOutput skips a template object echoed before the real verdict', () => {
	const output = [
		'Example format: {"better":"A","margin":"clear","reason":"one-line reason"}',
		'My conclusion:',
		'```json',
		'{"better":"B","margin":"slight","reason":"B has more specific checkpoints"}',
		'```',
	].join('\n');
	const parsed = parseJudgeOutput(output);
	assert.equal(parsed.better, 'B');
	assert.equal(parsed.margin, 'slight');
	assert.match(parsed.reason, /checkpoints/);
});

test('parseJudgeOutput tolerates braces inside strings and noise before the object', () => {
	const parsed = parseJudgeOutput('Preface { not JSON } conclusion {"better":"tie","reason":"used {} as explanation"} tail');
	assert.equal(parsed.better, 'tie');
	assert.equal(parsed.reason, 'used {} as explanation');
	assert.equal(parseJudgeOutput('no conclusion'), null);
});
