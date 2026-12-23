import test from 'node:test';
import assert from 'node:assert/strict';
import { describeSubagentProviders, isRuntimeUnavailableFailure, resolveSubagentProviderName } from '../lib/runtime/subagent-provider.js';

test('rc.2 has no list(), so the provider name comes from getProvider(spawn)', () => {
	// Real run: `(subagents.list?.() ?? [])[0]` was always undefined on rc.2, so activation immediately
	// failed with E_RUNTIME_UNAVAILABLE: no subagent provider or parent Agent is available.
	const rc2 = {
		registerProvider() {},
		getProvider: (name) => (name === 'spawn' ? { name: 'spawn' } : undefined),
		startActivation() {},
	};
	assert.equal(resolveSubagentProviderName(rc2), 'spawn');
	assert.equal(resolveSubagentProviderName(rc2, ''), 'spawn');
	// A different name configured by the user is accepted as long as the host actually registered it.
	assert.equal(resolveSubagentProviderName(rc2, 'custom'), 'spawn', 'an unregistered configured name must fall back to an available candidate');
});

test('rc.1 enumerates providers and prefers the first one', () => {
	const rc1 = {
		list: () => ['local', 'spawn'],
		getProvider: () => ({ name: 'x' }),
	};
	assert.equal(resolveSubagentProviderName(rc1), 'local');
	assert.equal(resolveSubagentProviderName(rc1, 'spawn'), 'spawn', 'configuration takes priority over enumeration order');
	// Still provide an available name when list() throws
	const flaky = { list: () => { throw new Error('boom'); }, getProvider: (n) => (n === 'spawn' ? {} : undefined) };
	assert.equal(resolveSubagentProviderName(flaky), 'spawn');
});

test('no subagent service or no verification means no invented provider', () => {
	assert.equal(resolveSubagentProviderName(undefined), undefined);
	assert.equal(resolveSubagentProviderName(null), undefined);
	// No getProvider at all: do not return undefined arbitrarily; let startActivation report the real error
	assert.equal(resolveSubagentProviderName({ list: () => ['only'] }), 'only');
	assert.equal(resolveSubagentProviderName({ getProvider: () => undefined }), undefined);
});

test('diagnostics list only host-confirmed providers, and old versions without a query API still report the real enumeration result', () => {
	for (const service of [undefined, {}, { list: () => [] }, { list() { throw new Error('not ready'); } },
		{ getProvider: () => null }, { getProvider() { throw new Error('not ready'); } }]) {
		assert.deepEqual(describeSubagentProviders(service, 'custom'), { providers: [], providerCaps: [] });
	}
	const legacy = { list: () => ['local', '', 'local', undefined] };
	assert.deepEqual(describeSubagentProviders(legacy, 'custom').providers, ['local']);
});

test('diagnostics follow activation order, recognize old and new continuation contracts, skip invalid entries, and query each name only once', () => {
	const calls = [];
	const providers = {
		local: { prepareContinuable() {} },
		spawn: { continuable: true, capabilities: { agentPreset: true }, inheritsParentContext: false },
		custom: { continuable: false, prepareContinuable() {}, start() {} },
	};
	const service = {
		list: () => ['broken', 'local', 'missing', 'custom', 'spawn'],
		getProvider(name) {
			calls.push(name);
			if (name === 'broken') throw new Error('missing');
			return providers[name];
		},
	};
	const info = describeSubagentProviders(service, ' custom ');
	assert.deepEqual(calls, ['custom', 'broken', 'local', 'missing', 'spawn']);
	assert.deepEqual(info.providers, ['custom', 'local', 'spawn']);
	assert.deepEqual(info.providerCaps.map(p => [p.continuable, p.start]), [[false, true], [true, false], [true, false]]);
	assert.equal(info.providerCaps[2].inheritsParentContext, false);
	assert.equal(info.providerCaps[2].capabilities.agentPreset, true);
	calls.length = 0;
	assert.equal(resolveSubagentProviderName(service, 'custom'), 'custom');
	assert.deepEqual(calls, ['custom']);
});

test('only runtime-unavailable failures qualify for the automatic rescue', () => {
	const runtimeFail = { status: 'failed', lastFailure: { category: 'unknown', message: 'no subagent provider or parent Agent is available' } };
	assert.equal(isRuntimeUnavailableFailure(runtimeFail), true);
	const codeFail = { status: 'failed', lastFailure: { category: 'E_RUNTIME_UNAVAILABLE', message: '' } };
	assert.equal(isRuntimeUnavailableFailure(codeFail), true);
	// Other failures do not auto-revive: missing keys, rate limits, and task failures all need human judgment
	assert.equal(isRuntimeUnavailableFailure({ status: 'failed', lastFailure: { category: 'auth', message: 'no API key' } }), false);
	assert.equal(isRuntimeUnavailableFailure({ status: 'running', lastFailure: runtimeFail.lastFailure }), false);
	assert.equal(isRuntimeUnavailableFailure({ status: 'failed', lastFailure: null }), false);
	assert.equal(isRuntimeUnavailableFailure(null), false);
});
