/**
 * Concurrency regression for checkpoint wiring: interleaved append batches
 * must never persist a checkpoint whose state lags its lastSeq ("silent
 * projection loss" on crash-reopen). The watermark is the fold-applied
 * prefix (state.lastSeq), not writer.head.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FOLD_STATE_VERSION } from '../lib/ledger/fold.js';
import { openLedger } from '../lib/ledger/writer.js';

const DRAFT = (i) => ({
	type: 'stream/posted',
	actor: { kind: 'human', memberId: 'mem_human' },
	payload: { body: `m${i}` },
});

test('interleaved batches: checkpoint state never lags its own lastSeq after crash-reopen', async (t) => {
	const root = await mkdtemp(join(tmpdir(), 'aiteam-ckpt-race-'));
	t.after(async () => { await rm(root, { recursive: true, force: true }); });
	const dir = join(root, 'ledger');
	{
		const ledger = openLedger({
			dir, projectId: 'prj_race', fsync: false,
			checkpoint: { stateVersion: FOLD_STATE_VERSION, saveEvery: 50 },
		});
		// Three concurrent batches (20 each): B can commit before A's facade continuation advances state
		// (the write queue only serializes the batches themselves); 60 cumulative records >= saveEvery 50 -> triggers between batches
		// a periodic save, which is exactly the race window. The old implementation persisted writer.head -> lastSeq=60 while
		// state could still be at 40.
		await Promise.all([
			ledger.appendMany(Array.from({ length: 20 }, (_, i) => DRAFT(i + 100))),
			ledger.appendMany(Array.from({ length: 20 }, (_, i) => DRAFT(i + 200))),
			ledger.appendMany(Array.from({ length: 20 }, (_, i) => DRAFT(i + 300))),
		]);
		// Simulate a crash: discard the instance without calling close and reopen (lock:false simulates taking over a stale lock).
	}
	const reopened = openLedger({
		dir, projectId: 'prj_race', fsync: false, lock: false,
		checkpoint: { stateVersion: FOLD_STATE_VERSION, saveEvery: 5 },
	});
	try {
		const saved = JSON.parse(await readFile(join(dir, 'checkpoint.json'), 'utf8'));
		// Watermark semantics: the checkpoint's lastSeq is self-consistent with the state it carries.
		assert.equal(saved.lastSeq, saved.state.lastSeq, 'checkpoint watermark == state progress');
		// The catch-up decision does not trust a lagging snapshot: the tail is really replayed.
		const head = reopened.headSeq;
		if (saved.lastSeq === head) {
			assert.equal(reopened.recovery.tailReplayed, 0);
		} else {
			assert.ok(reopened.recovery.tailReplayed > 0, 'stale checkpoint triggers a real tail replay');
		}
		// Key invariant: the projection after reopening must contain every ledger event (no silent loss).
		assert.equal(reopened.state.streamTotal, head, 'reopened projection covers every ledger event');
		assert.equal(reopened.state.stream.length, Math.min(500, head));
	} finally {
		reopened.close();
	}
});
