import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { repairArchivedHosts, repairOnce } from '../lib/runtime/host-repair.js';

/** A runtime whose member sessions hang from a host Session. */
function runtimeWith(hostSessionId, memberSessionIds) {
	return {
		service: {
			state: {
				hostSessionId,
				members: Object.fromEntries(memberSessionIds.map((id, index) => [`mem_${index}`, { id: `mem_${index}`, sessionId: id }])),
			},
		},
	};
}

test('unarchives the host that a member lineage hangs from', async () => {
	const unarchived = [];
	const diag = [];
	const repaired = await repairArchivedHosts({
		runtimes: [runtimeWith(undefined, ['m1'])],
		sessions: { get: () => ({ header: { id: 'm1', origin: 'subagent', parentSession: 'host-1' } }) },
		workspaceRegistry: { unarchiveSession: async (id) => { unarchived.push(id); } },
		diag: { append: (row) => diag.push(row) },
	});
	// Member sessions are themselves in victims: they may have been archived separately.
	assert.deepEqual(repaired, ['m1', 'host-1']);
	assert.deepEqual(unarchived, ['m1', 'host-1']);
});

test('asks for the persisted host too and never touches unrelated sessions', async () => {
	const unarchived = [];
	const repaired = await repairArchivedHosts({
		runtimes: [runtimeWith('host-2', [])],
		sessions: { get: () => ({ header: { parentSession: 'host-5' } }) },
		workspaceRegistry: { unarchiveSession: async (id) => { unarchived.push(id); } },
	});
	// Only touch ids the plugin knows are parent sessions; unarchiveSession is a no-op for unarchived ids,
	// so there is no need to read archivedSessionIds first (an undocumented API).
	assert.deepEqual(repaired.sort(), ['host-2']);
	assert.deepEqual(unarchived, ['host-2']);
});

test('defers instead of giving up when the registry is not active yet', async () => {
	// workspaceRegistry becomes active only after sessionPersistence and history bootstrap;
	// returning null leaves the caller "not repaired" and retries on the next tick.
	assert.equal(await repairArchivedHosts({
		runtimes: [runtimeWith('host-3', [])],
		workspaceRegistry: {},
	}), null);
});

test('a failing unarchive is reported and the sweep keeps going', async () => {
	const diag = [];
	const repaired = await repairArchivedHosts({
		runtimes: [runtimeWith('host-4', ['m4'])],
		sessions: { get: () => ({ header: { parentSession: 'host-5' } }) },
		workspaceRegistry: {
			unarchiveSession: async (id) => { if (id === 'host-4') throw new Error('registry busy'); },
		},
		diag: { append: (row) => diag.push(row) },
	});
	assert.deepEqual(repaired, ['m4', 'host-5']);
	assert.equal(diag.some((row) => row.ev === 'host.unarchive.fail' && row.sessionId === 'host-4'), true);
});

test('the success row survives the shipped errors level', async () => {
	// The shipped default level=errors keeps only allowlisted events. If `host.repair.ok` is not allowlisted,
	// whether archiving repair ran can never be determined from logs (the real run had only the boot line deferred.fail).
	const { isErrorEvent } = await import('../lib/diaglog.js');
	assert.equal(isErrorEvent('host.repair.ok'), true);
	assert.equal(isErrorEvent('host.unarchive.fail'), true);
});


test('concurrent repair calls share one run; a run that did not finish the repair is retried next time (il2c hot reload: 3 × host.repair.ok)', async () => {
	let runs = 0;
	let done = false;
	let release;
	const gate = repairOnce(async () => { runs += 1; await new Promise((resolve) => { release = resolve; }); }, () => done);
	const calls = [gate(), gate(), gate()];
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(runs, 1, 'three concurrent paths run only once');
	release();
	await Promise.all(calls);
	// First attempt did not repair (registry not ready, done still false): the next call retries.
	const retry = gate();
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(runs, 2);
	done = true;
	release();
	await retry;
	await gate();
	assert.equal(runs, 2, 'does not run again once repaired');
});

test('index.js routes every repair call through repairOnce', () => {
	const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
	assert.match(index, /const repairArchivedHosts = repairOnce\(async \(\) => \{/);
	assert.match(index, /\}, \(\) => hostRepaired\);/);
});
