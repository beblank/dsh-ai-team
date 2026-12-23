import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLedger } from '../lib/ledger/writer.js';
import { TeamService } from '../lib/host/service.js';
import { createTeamTool } from '../lib/host/member-tools.js';

// r09: in a meeting five members read the same thread head and answered at once.
// Only the first reply got through; the rest got E_STALE_REPLY, re-read, re-wrote
// and lost again (46 rejections in one round). Late replies are now posted and
// carry back what the author missed.

const human = { kind: 'human', memberId: 'h1' };

test('old pages and keyword searches reach the ledger only past the retained tail', async () => {
	const events = Array.from({ length: 510 }, (_, i) => ({
		id: 'e' + (i + 1), type: 'thread/posted', at: i, payload: { taskId: 't', entry: {
			seq: i + 1, body: [1, 5, 105].includes(i + 1) ? 'Review marker' : 'other',
		} },
	}));
	// Legacy flat entries can omit their sequence. The fold assigns the next sequence.
	delete events[0].payload.entry.seq;
	events[0].payload = { taskId: 't', body: 'Review marker' };
	const thread = { headSeq: 510, entries: events.slice(-500).map(e => e.payload.entry) };
	const state = { projects: { p: {} }, members: { m: { id: 'm', kind: 'agent', sessionId: 's' } }, threads: { t: thread } };
	let archiveReads = 0;
	const tool = createTeamTool({ getState: () => state, getEvents: () => { archiveReads++; return events; }, maxThreadEntries: 2 });
	const call = args => tool.execute({ action: 'thread', taskId: 't', ...args }, { agent: { id: 's' } });
	assert.deepEqual((await call({})).entries.map(e => e.seq), [509, 510]);
	assert.equal(archiveReads, 0);
	assert.deepEqual((await call({ offset: 500, baseSeq: 510 })).entries.map(e => e.seq), [9, 10]);
	const hit = await call({ query: 'MARKER', baseSeq: 105 });
	assert.deepEqual(hit.entries.map(e => e.seq), [5, 105]);
	const older = await call(hit.nextPage);
	assert.deepEqual(older.entries.map(e => e.seq), [1]);
	assert.equal(older.headSeq, 105);
	assert.equal(older.nextPage, undefined);
	assert.deepEqual((await call({ query: 'absent' })).entries, []);
	assert.deepEqual((await call({ query: 'marker', afterSeq: 5 })).entries.map(e => e.seq), [105]);
});

test('concurrent meeting replies all land; late ones get the entries they missed', async () => {
	const root = await mkdtemp(join(tmpdir(), 'ai-team-meeting-'));
	const ledger = openLedger({ dir: join(root, 'ledger'), projectId: 'prj_m', fsync: false });
	const service = new TeamService({ ledger });
	try {
		await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'h1', name: 'Human', kind: 'human' } });
		for (const id of ['lead', 'a2', 'a3']) {
			await service.dispatch({ type: 'member.add', actor: human, payload: { id, name: id, kind: 'agent' } });
			await service.dispatch({ type: 'member.bind', actor: human, payload: { memberId: id, sessionId: `s-${id}` } });
		}
		await service.dispatch({ type: 'project.create', actor: human, payload: { workspacePath: process.cwd(), name: 'M', ownerId: 'lead' } });
		const tool = createTeamTool({ getState: () => service.state, dispatch: (command) => service.dispatch(command) });
		const as = (id) => ({ agent: { id: `s-${id}` } });
		const created = await tool.execute({ action: 'create', title: 'Retrospective', resultDefinition: 'x', ownerId: 'lead' }, as('lead'));
		const taskId = created.task.id;

		const read = await tool.execute({ action: 'thread', taskId }, as('a2'));
		const replies = await Promise.all(['lead', 'a2', 'a3'].map((id) => tool.execute({ action: 'reply', taskId, baseSeq: read.headSeq, body: `${id}'s opinion` }, as(id))));
		assert.deepEqual(replies.map((reply) => reply.ok), [true, true, true]);
		assert.equal(service.state.threads[taskId].headSeq, 3);
		assert.deepEqual(service.state.threads[taskId].entries.map((entry) => entry.authorId), ['lead', 'a2', 'a3']);
		assert.equal(replies[0].missed, undefined, 'the first reply missed nothing');
		assert.deepEqual(replies[2].missed.map((entry) => entry.authorId), ['lead', 'a2']);
		assert.match(replies[2].note, /2 replies landed after you read/);

		// Your own earlier post is not reported as missed.
		const own = await tool.execute({ action: 'reply', taskId, baseSeq: 2, body: 'One more point' }, as('a3'));
		assert.deepEqual(own.missed, undefined);

		const paged = createTeamTool({ getState: () => service.state, dispatch: command => service.dispatch(command), maxThreadEntries: 2 });
		const call = args => paged.execute(args, as('a2'));
		const latest = await call({ action: 'thread', taskId, afterSeq: 1, baseSeq: 0 });
		assert.deepEqual(latest.entries.map(e => e.seq), [3, 4]);
		assert.equal(latest.headSeq, 4);
		const append = await tool.execute({ action: 'reply', taskId, body: 'Added during pagination', baseSeq: 4 }, as('lead'));
		const older = await call(latest.nextPage);
		assert.deepEqual(older.entries.map(e => e.seq), [2]);
		assert.equal(older.nextPage, undefined);
		assert.equal(older.headSeq, latest.headSeq);
		assert.deepEqual(await call(latest.nextPage), older);
		const posted = await call({ action: 'reply', taskId, baseSeq: older.headSeq, body: 'Finished reading' });
		assert.deepEqual(posted.missed.map(e => e.seq), [append.entry.seq]);
		const delta = await call({ action: 'thread', taskId, afterSeq: latest.headSeq });
		assert.deepEqual(delta.entries.map(e => e.seq), [5, 6]);
		assert.equal(delta.nextPage, undefined);
		for (const args of [{ offset: -1 }, { offset: 2 }, { offset: 2, baseSeq: 99 }]) {
			assert.equal((await call({ action: 'thread', taskId, ...args })).error.code, 'E_INVALID_ARGUMENT');
		}
	} finally {
		ledger.close();
		await rm(root, { recursive: true, force: true });
	}
});
