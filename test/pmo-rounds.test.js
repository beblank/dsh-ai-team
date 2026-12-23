import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLedger } from '../lib/ledger/writer.js';
import { TeamService } from '../lib/host/service.js';

// Issue #1 regression: after one "are you there?" the team kept inventing the next batch of Tasks without limit and ran for 7 hours.
// Bounded autonomy: one "wave" = a new batch of Tasks members create after the board empties (the PMO timer and the lead reusing the same definition after collecting results).
// The first batch after each Human action is the Human instruction itself and does not count; after that, at most cap batches.
// Real r06b run: when only pmo_continue was gated, the lead autonomously continued C1/C2/C4 4 seconds after the pause.

const human = { kind: 'human', memberId: 'h1' };
const lead = { kind: 'agent', memberId: 'a1' };

async function withService({ cap = 1 } = {}, run) {
	const root = await mkdtemp(join(tmpdir(), 'ai-team-pmo-rounds-'));
	const dir = join(root, 'ledger');
	let ledger = openLedger({ dir, projectId: 'prj_r', fsync: false });
	const reopen = () => {
		ledger.close();
		ledger = openLedger({ dir, projectId: 'prj_r', fsync: false });
		return new TeamService({ ledger, pmoMaxRounds: cap });
	};
	try {
		const service = new TeamService({ ledger, pmoMaxRounds: cap });
		await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'h1', name: 'Human', kind: 'human' } });
		await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'a1', name: 'Lead', kind: 'agent' } });
		await service.dispatch({ type: 'project.create', actor: human, payload: { workspacePath: process.cwd(), name: 'R', ownerId: 'a1' } });
		await run(service, reopen);
	} finally {
		ledger.close();
		await rm(root, { recursive: true, force: true });
	}
}

let serial = 0;
/** A member opens a wave (one card) and cancels it, returning the board to idle. */
async function leadWave(service) {
	serial += 1;
	const created = await service.dispatch({
		type: 'task.create', actor: lead, projectId: 'prj_r',
		payload: { title: `T${serial}`, resultDefinition: 'done', ownerId: 'a1' },
	});
	await service.dispatch({ type: 'task.cancel', actor: lead, projectId: 'prj_r', payload: { taskId: created.task.id, reason: 'wave done' } });
	return created;
}

const pauseNotes = (service) => service.state.stream.filter((entry) => entry.authorId === 'mem_pmo');

test('after one Human action the first wave is free, then exactly cap waves, then E_PMO_PAUSED', async () => {
	await withService({ cap: 2 }, async (service) => {
		await leadWave(service); // the batch from the Human instruction
		assert.equal(service.state.pmoRoundsUsed ?? 0, 0);
		await leadWave(service);
		await leadWave(service);
		assert.equal(service.state.pmoRoundsUsed, 2);
		await assert.rejects(() => leadWave(service), (error) => error.code === 'E_PMO_PAUSED');
		await assert.rejects(() => leadWave(service), (error) => error.code === 'E_PMO_PAUSED');
		const notes = pauseNotes(service);
		assert.equal(notes.length, 1, 'the pause is announced exactly once');
		assert.equal(notes[0].kind, 'milestone', 'a PMO note must never look like a Human instruction');
		assert.match(notes[0].body, /paused/);
	});
});

test('a busy board is one wave: more cards in the same wave never consume a round', async () => {
	await withService({ cap: 0 }, async (service) => {
		const first = await service.dispatch({ type: 'task.create', actor: lead, projectId: 'prj_r', payload: { title: 'A', resultDefinition: 'x', ownerId: 'a1' } });
		await service.dispatch({ type: 'task.create', actor: lead, projectId: 'prj_r', payload: { title: 'B', resultDefinition: 'x', ownerId: 'a1' } });
		await service.dispatch({ type: 'task.create', actor: lead, projectId: 'prj_r', payload: { title: 'C', resultDefinition: 'x', ownerId: 'a1' } });
		assert.equal(service.state.pmoRoundsUsed ?? 0, 0);
		assert.ok(first.task.id);
	});
});

test('the PMO timer and the lead share one budget: pmoGate refuses once waves are used up', async () => {
	await withService({ cap: 1 }, async (service) => {
		assert.equal((await service.pmoGate('prj_r')).admitted, true, 'free wave still unused');
		await leadWave(service);
		assert.equal((await service.pmoGate('prj_r')).admitted, true, 'one autonomous wave left');
		await leadWave(service);
		const gate = await service.pmoGate('prj_r');
		assert.equal(gate.admitted, false);
		assert.equal(gate.announcedNow, true);
		assert.equal((await service.pmoGate('prj_r')).announcedNow, false, 'silent after the first notice');
		await assert.rejects(() => leadWave(service), (error) => error.code === 'E_PMO_PAUSED');
		assert.equal(pauseNotes(service).length, 1);
	});
});

test('only a Human action renews the budget; agent stream posts do not', async () => {
	await withService({ cap: 0 }, async (service) => {
		await leadWave(service);
		await assert.rejects(() => leadWave(service), (error) => error.code === 'E_PMO_PAUSED');
		await service.dispatch({ type: 'stream.post', actor: lead, payload: { body: 'I will continue' } });
		await assert.rejects(() => leadWave(service), (error) => error.code === 'E_PMO_PAUSED');
		await service.dispatch({ type: 'stream.post', actor: human, payload: { body: 'write 3 sorting algorithms in js' } });
		await leadWave(service);
		await assert.rejects(() => leadWave(service), (error) => error.code === 'E_PMO_PAUSED');
		assert.equal(pauseNotes(service).length, 2, 'each renewed budget announces its own pause once');
	});
});

test('Human-created tasks are never refused', async () => {
	await withService({ cap: 0 }, async (service) => {
		await leadWave(service);
		await assert.rejects(() => leadWave(service), (error) => error.code === 'E_PMO_PAUSED');
		const created = await service.dispatch({ type: 'task.create', actor: human, projectId: 'prj_r', payload: { title: 'H', resultDefinition: 'x', ownerId: 'a1' } });
		assert.equal(created.task.status, 'pending');
	});
});

test('the budget survives a host restart (folded from the ledger)', async () => {
	await withService({ cap: 1 }, async (service, reopen) => {
		await leadWave(service);
		await leadWave(service);
		const restarted = reopen();
		assert.equal(restarted.state.pmoRoundsUsed, 1);
		assert.equal(restarted.state.pmoFreeWave, false);
		await assert.rejects(() => leadWave(restarted), (error) => error.code === 'E_PMO_PAUSED');
	});
});
