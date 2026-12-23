import test from 'node:test';
import assert from 'node:assert/strict';
import { createActivationBudget } from '../lib/runtime/activation-budget.js';

test('a reseat loop is capped inside the window and becomes visible', () => {
	// issue #1: a single "are you there?" ran for 7 hours and spawned 200+ subagents — failure -> rebuild -> failure with no ceiling.
	const budget = createActivationBudget({ limit: 3, windowMs: 60_000 });
	const start = 1_000_000;
	assert.equal(budget.take('mem_lead', start).allowed, true);
	assert.equal(budget.take('mem_lead', start + 1_000).allowed, true);
	assert.equal(budget.take('mem_lead', start + 2_000).allowed, true);
	const denied = budget.take('mem_lead', start + 3_000);
	assert.equal(denied.allowed, false);
	assert.equal(denied.count, 3);
	assert.equal(denied.limit, 3);

	// Budgets are per member
	assert.equal(budget.take('mem_coder', start + 3_000).allowed, true);
	// Read-only queries do not consume budget
	assert.equal(budget.peek('mem_lead', start + 3_000), 3);

	// Budget recovers after the window rolls over
	assert.equal(budget.take('mem_lead', start + 61_000).allowed, true);
});

test('reset clears one member and defaults are generous enough for real work', () => {
	const budget = createActivationBudget();
	const now = 5_000_000;
	for (let index = 0; index < 6; index += 1) {
		assert.equal(budget.take('mem_a', now + index).allowed, true, `take ${index}`);
	}
	assert.equal(budget.take('mem_a', now + 10).allowed, false);
	budget.reset('mem_a');
	assert.equal(budget.take('mem_a', now + 20).allowed, true);
	// Invalid ids pass through directly (not accounted)
	assert.equal(budget.take('', now).allowed, true);
});
