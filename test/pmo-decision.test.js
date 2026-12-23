import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseDecisionAnswers } from '../lib/host/pmo.js';

test('an explicit recommendation wins over keyword scoring', () => {
	// B's description contains high-scoring keywords like complete/recommended, but the recommendation is A. Keyword scoring in the old implementation would pick B,
	// contradicting the recommendation written in the question.
	const answers = chooseDecisionAnswers([{
		id: 'q1',
		text: 'How far should the reimplementation go?',
		options: ['A. Minimal usable skeleton', 'B. Complete reimplementation (recommended)'],
		recommendation: 'suggest A: start with the minimum usable version and expand after validation',
	}]);
	assert.equal(answers[0].value, 'A. Minimal usable skeleton');
});

test('recommendation that names the option by full text still matches', () => {
	const answers = chooseDecisionAnswers([{
		id: 'q1',
		options: ['Personal use', 'Teaching others'],
		recommendation: 'Teaching others',
	}]);
	assert.equal(answers[0].value, 'Teaching others');
});

test('falls back to scoring when the recommendation matches no option', () => {
	const answers = chooseDecisionAnswers([{
		id: 'q1',
		options: ['Minimal skeleton', 'Complete core plan'],
		recommendation: 'You decide',
	}]);
	assert.equal(answers[0].value, 'Complete core plan');
});


test('explicit short recommendation matches a parenthetically annotated option', () => {
	const options = ['A (recommended): restart now and collect more', 'B: complete handling', 'C: keep waiting, not recommended'];
	assert.equal(chooseDecisionAnswers([{ options, recommendation: 'recommend A' }])[0].value, options[0]);
	const reordered = ['C: complete handling', 'A (minimal): trial run only', 'B: keep waiting, not recommended'];
	assert.equal(chooseDecisionAnswers([{ options: reordered, recommendation: 'recommend A' }])[0].value, reordered[1]);
});

test('negative recommendation never beats a non-negated fallback', () => {
	const positive = 'A (recommended): restart now and collect more';
	assert.equal(chooseDecisionAnswers([{ options: [positive, 'B: preview only', 'C: keep waiting — not recommended, no timeout mechanism will self-heal'] }])[0].value, positive);
	for (const negated of ['B: complete plan, not recommended', 'B: complete plan, not advised', 'B: complete plan, NOT recommended']) {
		assert.equal(chooseDecisionAnswers([{ options: [negated, 'A: preview'] }])[0].value, 'A: preview');
	}
});

test('labels do not influence fallback rankings and ordinary delivery priority remains', () => {
	for (const [low, high] of [['C', 'A'], ['A', 'C'], ['B', 'A']]) {
		const preferred = high + ': complete delivery';
		assert.equal(chooseDecisionAnswers([{ options: [low + ': minimal skeleton', preferred] }])[0].value, preferred);
	}
	const first = 'A: export the list first';
	assert.equal(chooseDecisionAnswers([{ options: [first, 'C: view the list'] }])[0].value, first);
});

test('a negated structured hint does not explicitly select the disfavored letter', () => {
	const options = ['A: complete delivery', 'B: defer'];
	assert.equal(chooseDecisionAnswers([{ options, recommendation: 'B is not recommended' }])[0].value, options[0]);
});
