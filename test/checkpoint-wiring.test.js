/**
 * Checkpoint wiring tests: boot floor, periodic+close saves, lazy events,
 * corruption fallback and the projection tail caps (stream/threads).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { FOLD_STATE_VERSION, STREAM_TAIL_LIMIT, THREAD_ENTRIES_LIMIT } from '../lib/ledger/fold.js';
import { openLedger } from '../lib/ledger/writer.js';

const STREAM_DRAFT = (i) => ({
	type: 'stream/posted',
	actor: { kind: 'human', memberId: 'mem_human' },
	payload: { body: `message ${i}` },
});

test('checkpoint: saveEvery writes floors, reopen replays nothing, lazy events read on demand', async (t) => {
	const root = await mkdtemp(join(tmpdir(), 'aiteam-ckpt-'));
	t.after(async () => { await rm(root, { recursive: true, force: true }); });
	const dir = join(root, 'ledger');
	{
		const ledger = openLedger({ dir, projectId: 'prj_ckpt', fsync: false, checkpoint: { stateVersion: FOLD_STATE_VERSION, saveEvery: 50 } });
		for (let i = 0; i < 60; i++) await ledger.append(STREAM_DRAFT(i));
		// saveEvery floors at 50: appending the 50th record writes a floor checkpoint (debounce minimum).
		assert.ok(existsSync(join(dir, 'checkpoint.json')));
		const saved = JSON.parse(await readFile(join(dir, 'checkpoint.json'), 'utf8'));
		assert.equal(saved.stateVersion, FOLD_STATE_VERSION);
		assert.equal(saved.lastSeq, 50);
		ledger.close();
	}
	{
		// Reopen at parity: close already wrote the seq 60 floor -> zero tail replay, and lazy events still read the full history.
		const ledger = openLedger({ dir, projectId: 'prj_ckpt', fsync: false, checkpoint: { stateVersion: FOLD_STATE_VERSION, saveEvery: 50 } });
		assert.equal(ledger.recovery.source, 'primary');
		assert.equal(ledger.recovery.tailReplayed, 0);
		assert.equal(ledger.state.stream.length, 60);
		assert.equal(ledger.state.streamTotal, 60);
		assert.equal(ledger.events.length, 60, 'lazy events materialize the full history');
		// After appending, events keep growing and the checkpoint is flushed at parity on close.
		await ledger.append(STREAM_DRAFT(99));
		assert.equal(ledger.events.length, 61);
		ledger.close();
		const saved = JSON.parse(await readFile(join(dir, 'checkpoint.json'), 'utf8'));
		assert.equal(saved.lastSeq, 61);
	}
	{
		// Reopen again: the floor already has 61 records -> still zero tail replay.
		const ledger = openLedger({ dir, projectId: 'prj_ckpt', fsync: false, checkpoint: { stateVersion: FOLD_STATE_VERSION, saveEvery: 50 } });
		assert.equal(ledger.recovery.source, 'primary');
		assert.equal(ledger.recovery.tailReplayed, 0);
		ledger.close();
	}
});

test('checkpoint: corrupt file falls back to full replay with identical state', async (t) => {
	const root = await mkdtemp(join(tmpdir(), 'aiteam-ckpt-bad-'));
	t.after(async () => { await rm(root, { recursive: true, force: true }); });
	const dir = join(root, 'ledger');
	{
		const ledger = openLedger({ dir, projectId: 'prj_bad', fsync: false, checkpoint: { stateVersion: FOLD_STATE_VERSION, saveEvery: 10 } });
		for (let i = 0; i < 5; i++) await ledger.append(STREAM_DRAFT(i));
		ledger.close();
	}
	await readFile(join(dir, 'checkpoint.json'), 'utf8');
	{
		const { writeFile } = await import('node:fs/promises');
		await writeFile(join(dir, 'checkpoint.json'), '{ not json', 'utf8');
	}
	const ledger = openLedger({ dir, projectId: 'prj_bad', fsync: false, checkpoint: { stateVersion: FOLD_STATE_VERSION, saveEvery: 10 } });
	try {
		// primary is corrupted -> fall back to the last valid checkpoint backed up by saveCheckpoint.
		assert.equal(ledger.recovery.source, 'backup');
		assert.equal(ledger.state.streamTotal, 5);
		assert.equal(ledger.state.stream.length, 5);
		// After recovery, immediately write a clean floor.
		const saved = JSON.parse(await readFile(join(dir, 'checkpoint.json'), 'utf8'));
		assert.equal(saved.lastSeq, 5);
	} finally {
		ledger.close();
	}
});

test('fold caps: stream and thread entries stay bounded while headSeq/counts stay exact', async (t) => {
	const root = await mkdtemp(join(tmpdir(), 'aiteam-cap-'));
	t.after(async () => { await rm(root, { recursive: true, force: true }); });
	const dir = join(root, 'ledger');
	const ledger = openLedger({ dir, projectId: 'prj_cap', fsync: false });
	try {
		await ledger.append({
			type: 'project/member-added', actor: { kind: 'human', memberId: 'h1' },
			payload: { id: 'h1', name: 'Human', kind: 'human' },
		});
		await ledger.append({
			type: 'project/created', actor: { kind: 'human', memberId: 'h1' },
			payload: { id: 'prj_cap', name: 'Cap' },
		});
		const created = await ledger.append({
			type: 'task/created', actor: { kind: 'human', memberId: 'h1' }, projectId: 'prj_cap',
			payload: { id: 'tsk_cap1', title: 'Long discussion', resultDefinition: 'done', ownerId: 'h1' },
		});
		assert.equal(created.type, 'task/created');
		const taskId = Object.keys(ledger.state.tasks).at(-1);
		assert.equal(taskId, 'tsk_cap1');
		const total = STREAM_TAIL_LIMIT + 40;
		for (let i = 0; i < total; i++) {
			await ledger.append({ ...STREAM_DRAFT(i), projectId: 'prj_cap' });
			await ledger.append({
				type: 'thread/posted', actor: { kind: 'human', memberId: 'h1' }, projectId: 'prj_cap',
				payload: { taskId, entry: { seq: i + 1, authorId: 'h1', body: `reply ${i}`, at: Date.now() } },
			});
		}
		const state = ledger.state;
		assert.equal(state.streamTotal, total, 'total counter stays exact');
		assert.equal(state.stream.length, STREAM_TAIL_LIMIT, 'stream projection is capped');
		// stream and thread events are appended interleaved: the newest stream entry is the second-to-last ledger event.
		assert.equal(state.stream.at(-1).seq, state.lastSeq - 1, 'capped tail keeps the newest entries');
		const thread = state.threads[taskId];
		assert.equal(thread.headSeq, total, 'thread headSeq stays exact');
		assert.equal(thread.entries.length, THREAD_ENTRIES_LIMIT, 'thread entries are capped');
		assert.equal(thread.entries.at(-1).seq, total, 'capped thread keeps the newest entries');
	} finally {
		ledger.close();
	}
});

test('events stay unique when appends happen before the first events read', async (t) => {
	const root = await mkdtemp(join(tmpdir(), 'aiteam-dup-'));
	t.after(() => rm(root, { recursive: true, force: true }));
	const dir = join(root, 'ledger');
	{
		const ledger = openLedger({ dir, projectId: 'prj_dup', fsync: false, checkpoint: { stateVersion: FOLD_STATE_VERSION, saveEvery: 1000 } });
		for (let i = 0; i < 3; i++) await ledger.append(STREAM_DRAFT(i));
		ledger.close();
	}
	{
		// On reopen the checkpoint is at parity with the ledger -> events is lazily null. If append happens before readAll,
		// the just-written event is read and pushed again (seq would show 1,2,3,3,4).
		const ledger = openLedger({ dir, projectId: 'prj_dup', fsync: false, checkpoint: { stateVersion: FOLD_STATE_VERSION, saveEvery: 1000 } });
		await ledger.append(STREAM_DRAFT(9));
		await ledger.append(STREAM_DRAFT(10));
		const seqs = ledger.events.map((event) => event.seq);
		assert.deepEqual(seqs, [1, 2, 3, 4, 5]);
		assert.equal(new Set(ledger.events.map((event) => event.id)).size, 5);
		ledger.close();
	}
});
