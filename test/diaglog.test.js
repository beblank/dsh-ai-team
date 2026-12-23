import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultDiagDir, isErrorEvent } from '../lib/diaglog.js';
import { homedir } from 'node:os';
import { join } from 'node:path';

test('the diagnostic dir follows DSH_HOME so isolated instances cannot pollute production', () => {
	// Real incident: when running tests with DSH_HOME pointed at a temp directory, diagnostic lines still went to the real
	// `~/.dsh/ai-team`, mixing fixture lines like `E:/definitely-not-existing-dir-xyz` into production logs.
	const previous = process.env.DSH_HOME;
	try {
		delete process.env.DSH_HOME;
		assert.equal(defaultDiagDir(), join(homedir(), '.dsh', 'ai-team'));

		const isolated = join(homedir(), 'aiteam-fake-home');
		process.env.DSH_HOME = isolated;
		assert.equal(defaultDiagDir(), join(isolated, 'ai-team'));
		assert.notEqual(defaultDiagDir(), join(homedir(), '.dsh', 'ai-team'));

		// Blank values are treated as unset (do not produce a root path like `/ai-team`).
		process.env.DSH_HOME = '   ';
		assert.equal(defaultDiagDir(), join(homedir(), '.dsh', 'ai-team'));
	} finally {
		if (previous === undefined) delete process.env.DSH_HOME;
		else process.env.DSH_HOME = previous;
	}
});

test('a benign flush on a closed handle is not an error event', () => {
	// After turn/end the handle is closed: downgraded to session.flush.skipped and should not appear at the shipped default level.
	assert.equal(isErrorEvent('session.flush.fail'), true);
	assert.equal(isErrorEvent('session.flush.skipped'), false);
});

test('self-heal outcomes stay visible at the shipped level', () => {
	// Like host.repair.ok: these are key evidence of whether recovery worked and must not appear only at the full level.
	assert.equal(isErrorEvent('host.repair.ok'), true);
	assert.equal(isErrorEvent('member.session.reused'), true);
	// Ordinary progress lines are still filtered (the errors level must not become full).
	assert.equal(isErrorEvent('dispatch.start'), false);
	assert.equal(isErrorEvent('ledger.open'), false);
});
