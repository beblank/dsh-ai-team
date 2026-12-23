import test from 'node:test';
import assert from 'node:assert/strict';
import { blocksActivation, probeProviderRegistration } from '../lib/runtime/subagent-probe.js';

test('a host without list() is unknown, not empty — activation must not be blocked (rc.2 regression)', () => {
	// Real run (issue #1): 0.2.2-rc.2 removed SubagentRuntime.list(),
	// so the old probe `typeof list === 'function' ? list() : []` treated missing capability as an empty state -> always 503.
	const rc2 = { startActivation() {}, registerProvider() {}, getProvider() {}, listDescendants() {} };
	assert.equal(probeProviderRegistration(rc2), 'unknown');
	assert.equal(blocksActivation('unknown'), false);

	// A list() throw is likewise treated as unavailable.
	assert.equal(probeProviderRegistration({ list() { throw new Error('cordis transport'); } }), 'unknown');
});

test('rc.1-style introspection still distinguishes empty from ready', () => {
	assert.equal(probeProviderRegistration({ list: () => ['local'] }), 'ready');
	assert.equal(probeProviderRegistration({ list: () => [] }), 'empty');
	assert.equal(blocksActivation('empty'), true);
	assert.equal(blocksActivation('ready'), false);
});

test('a missing service is reported separately and never pretends to be ready', () => {
	assert.equal(probeProviderRegistration(undefined), 'no-service');
	assert.equal(probeProviderRegistration(null), 'no-service');
	// no-service is handled by the caller's existing E_RUNTIME_UNAVAILABLE branch; the probe neither blocks nor allows.
	assert.equal(blocksActivation('no-service'), false);
});
