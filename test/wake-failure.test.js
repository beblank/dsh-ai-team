import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyWakeFailure, isMalformedTurnError } from '../lib/runtime/wake-failure.js';
import { describeCauseChain } from '../lib/runtime/error-chain.js';

test('a busy write handle is a known condition, not an unknown failure', () => {
	// Real shape: outer NOT_RESUMABLE, with cause saying the session is still held by an active write handle.
	const outer = Object.assign(new Error('subagent "x" is unavailable'), {
		code: 'NOT_RESUMABLE',
		cause: Object.assign(new Error('session "x" is already owned by an active write handle'), { code: 'SESSION_PERSISTENCE_OWNED' }),
	});
	assert.equal(classifyWakeFailure(describeCauseChain(outer)), 'wake.session-busy');
});

test('every other cause still counts as a real failure', () => {
	const cases = [
		Object.assign(new Error('subagent "y" is unavailable'), { cause: new Error('no supported continuation state') }),
		Object.assign(new Error('subagent "z" is unavailable'), { cause: new Error('subagent "z" has no agent preset projection') }),
		new Error('plain failure without a cause'),
	];
	for (const error of cases) {
		assert.equal(classifyWakeFailure(describeCauseChain(error)), 'wake.fail', error.message);
	}
	assert.equal(classifyWakeFailure(null), 'wake.fail');
	assert.equal(classifyWakeFailure(undefined), 'wake.fail');
	// Recognize only "active write handle"; do not false-positive on unrelated text
	assert.equal(classifyWakeFailure('session closed by a write handle timeout'), 'wake.fail');
});

test('a truncated tool-call argument is recognised as a retryable turn failure', () => {
	// Real incident (2026-11-13): the team call was cut off right after `{"action": "tasks", "qaChecklist": `.
	const real = {
		kind: 'error',
		error: {
			message: 'Tool call "team": Unexpected end of JSON input\n\nReceived arguments:\n{"action": "tasks", "qaChecklist": ',
			code: 'MALFORMED_RESPONSE',
		},
	};
	assert.equal(isMalformedTurnError(real), true);
	// Recognize only the structured code or this symptom: other turn errors (cancellation, rate limit, max tokens) must not resume.
	assert.equal(isMalformedTurnError({ kind: 'error', error: { code: 'RATE_LIMITED', message: 'slow down' } }), false);
	assert.equal(isMalformedTurnError({ kind: 'aborted', reason: { kind: 'user' } }), false);
	assert.equal(isMalformedTurnError({ kind: 'max-tokens' }), false);
	assert.equal(isMalformedTurnError(null), false);
	assert.equal(isMalformedTurnError(undefined), false);
	// Also recognize it with no code when the symptom matches (error shapes differ across host versions).
	assert.equal(isMalformedTurnError({ kind: 'error', error: { message: 'Unexpected end of JSON input' } }), true);
});
