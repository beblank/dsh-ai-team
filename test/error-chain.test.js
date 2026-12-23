import test from 'node:test';
import assert from 'node:assert/strict';
import { describeCauseChain } from '../lib/runtime/error-chain.js';

test('renders the cause chain with codes, innermost last', () => {
	// Real shape: the outer NOT_RESUMABLE only says "is unavailable"; the real cause is on cause.
	const inner = Object.assign(new Error('failed to read stored session "abc": ENOENT'), { code: 'SESSION_QUERY_PERSISTENCE_FAILED' });
	const outer = Object.assign(new Error('subagent "abc" is unavailable'), { code: 'NOT_RESUMABLE', cause: inner });
	const text = describeCauseChain(outer);
	assert.match(text, /SESSION_QUERY_PERSISTENCE_FAILED: failed to read stored session "abc": ENOENT/);
	assert.equal(text.includes('is unavailable'), false, 'the outer message is already logged separately');
});

test('walks several levels and stops at the depth limit', () => {
	let error = new Error('root');
	for (let depth = 0; depth < 6; depth += 1) {
		error = Object.assign(new Error(`level-${depth}`), { cause: error });
	}
	const text = describeCauseChain(error);
	// The outer message (level-5) is not in the chain; only its cause is flattened, up to 4 levels.
	assert.equal(text.split(' ← ').length, 4);
	assert.match(text, /^level-4 ← level-3 ← level-2 ← level-1$/);
});

test('survives cycles, missing causes and non-error payloads', () => {
	const a = new Error('a');
	const b = Object.assign(new Error('b'), { cause: a });
	a.cause = b; // cycle
	assert.ok(describeCauseChain(a).length > 0);
	assert.equal(describeCauseChain(new Error('no cause')), null);
	assert.equal(describeCauseChain(undefined), null);
	assert.equal(describeCauseChain(null), null);
	// Non-Error causes (strings/objects seen in the SDK) must render as well
	assert.equal(describeCauseChain({ message: 'x', cause: { message: 'plain' } }), 'plain');
});

test('a busy write handle is classified separately from other wake failures', () => {
	// Real root cause: write handle not released -> persistence refuses to acquire the read lease -> cold recovery always fails.
	// Classified as wake.session-busy (not .fail, so no spam), and the rebuild path is unchanged.
	const inner = Object.assign(new Error('session "x" is already owned by an active write handle'), { code: 'SESSION_PERSISTENCE_OWNED' });
	const outer = Object.assign(new Error('subagent "x" is unavailable'), { code: 'NOT_RESUMABLE', cause: inner });
	const chain = describeCauseChain(outer);
	const busy = typeof chain === 'string' && /active write handle/i.test(chain);
	assert.equal(busy, true);
	// Other causes must not be misclassified as a busy handle
	const other = Object.assign(new Error('subagent "y" is unavailable'), { code: 'NOT_RESUMABLE', cause: new Error('no supported continuation state') });
	assert.equal(/active write handle/i.test(String(describeCauseChain(other))), false);
});
