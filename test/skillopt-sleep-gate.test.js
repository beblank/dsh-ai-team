// Adopt-gate regression for nightly self-optimization (vendored SkillOpt-Sleep). Adapted from upstream microsoft/SkillOpt
// tests/test_sleep_engine.py::TestVerifierDiscipline (user suggestion, 2026-11-21): separately assert the baseline score,
// candidate score, and gate_action, not just whether adoption happened at the end; "training score rises while holdout score falls" must be rejected.
// Fixtures run three scenarios with the real consolidate + a scripted backend and print measured numbers; this test asserts each one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const vendor = fileURLToPath(new URL('../lib/vendor/skillopt', import.meta.url));
const fixture = fileURLToPath(new URL('./fixtures/skillopt-gate-scenarios.py', import.meta.url));
const python = process.env.SKILLOPT_PYTHON ?? 'python';
const hasPython = spawnSync(python, ['--version'], { encoding: 'utf8' }).status === 0;

function scenarios() {
	const run = spawnSync(python, ['-I', fixture, vendor], { encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
	assert.equal(run.status, 0, run.stderr);
	return Object.fromEntries(run.stdout.trim().split(/\r?\n/).map((line) => JSON.parse(line)).map((row) => [row.scenario, row]));
}

test('sleep gate: baseline, candidate and gate_action are asserted separately; train-up / holdout-down is refused', { skip: hasPython ? false : 'python is not available' }, () => {
	const rows = scenarios();

	// Reward hacking: training 0 -> 1, holdout 1 -> 0.
	const hack = rows.reward_hacking;
	assert.deepEqual([hack.train_baseline, hack.train_candidate], [0, 1], 'training score really rises');
	assert.equal(hack.holdout_candidate_measured, 0, 'candidate measured at 0 on holdout');
	assert.deepEqual(hack.trial_scores[0], [1, 0, false], 'the gate sees the holdout: baseline 1, candidate 0, rejected');
	assert.equal(hack.gate_action, 'reject');
	assert.equal(hack.accepted, false);
	assert.equal(hack.baseline_score, 1);
	assert.equal(hack.candidate_score, 1, 'after rejection it rolls back and re-measures: the top-level candidate score equals the baseline; the true candidate score appears only in gate_trials');
	assert.deepEqual(hack.applied, []);
	assert.ok(hack.rejected.includes('Always emit placeholder URLs'));

	// Partial regression: training 0 -> 1, holdout 1.0 -> 0.5 (one of two questions broke) — the easiest case to mask with "training improved".
	const partial = rows.fractional_degradation;
	assert.deepEqual([partial.train_baseline, partial.train_candidate], [0, 1]);
	assert.equal(partial.holdout_candidate_measured, 0.5);
	assert.deepEqual(partial.trial_scores[0], [1, 0.5, false]);
	assert.equal(partial.gate_action, 'reject');
	assert.equal(partial.accepted, false);
	assert.equal(partial.holdout_detail, 2, 'both holdout questions count toward the baseline');

	// Real improvement: both training and holdout go 0 -> 1 and must be adopted as the new best.
	const good = rows.beneficial;
	assert.deepEqual(good.trial_scores[0], [0, 1, true]);
	assert.equal(good.gate_action, 'accept_new_best');
	assert.equal(good.accepted, true);
	assert.deepEqual([good.baseline_score, good.candidate_score], [0, 1]);
	assert.deepEqual([good.holdout_baseline, good.holdout_candidate], [0, 1]);
	assert.deepEqual(good.applied, ['Always think step-by-step']);
});
