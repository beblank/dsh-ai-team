import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLedger } from '../lib/ledger/writer.js';
import { saveCheckpoint } from '../lib/ledger/checkpoint.js';
import { FOLD_STATE_VERSION } from '../lib/ledger/fold.js';
import { TeamService } from '../lib/host/service.js';
import { createTeamTool } from '../lib/host/member-tools.js';
import { describeWake } from '../lib/host/waker.js';

test('upgrade distinguishes the old implied off from an explicit opt-out in the ledger', async (t) => {
	const root = await mkdtemp(join(tmpdir(), 'handoff-upgrade-'));
	t.after(() => rm(root, { recursive: true, force: true }));
	for (const optedOut of [false, true]) {
		const projectId = 'prj_legacy';
		const dir = join(root, optedOut ? 'opt-out' : 'untouched');
		const options = { dir, projectId, fsync: false };
		const old = openLedger(options);
		await old.append({ type: 'project/created', projectId, actor: { kind: 'human' }, payload: { name: 'Old Project' } });
		if (optedOut) {
			for (const compactHandoff of [true, false]) {
				await old.append({ type: 'project/handoff-updated', projectId, actor: { kind: 'human' }, payload: { compactHandoff } });
			}
		}
		const state = structuredClone(old.state);
		state.projects[projectId].compactHandoff = false;
		await old.close();
		saveCheckpoint(dir, { stateVersion: 13, lastSeq: state.lastSeq, lastHash: state.lastHash, state });
		const upgraded = openLedger({ ...options, checkpoint: { stateVersion: FOLD_STATE_VERSION } });
		try {
			assert.equal(upgraded.state.projects[projectId].compactHandoff, !optedOut);
			assert.equal(upgraded.state.lastSeq, state.lastSeq);
		} finally {
			await upgraded.close();
		}
	}
});

test('compact handoff follows the project setting through real claims and replay', async () => {
	const dir = await mkdtemp(join(tmpdir(), 'project-handoff-'));
	const projectId = 'prj_a';
	const options = { dir, projectId, fsync: false };
	let ledger = openLedger(options);
	let service = new TeamService({ ledger });
	const human = { kind: 'human', memberId: 'h' };
	const worker = { kind: 'agent', memberId: 'w' };
	const command = (type, payload, actor = human) => service.dispatch({ type, payload, projectId, actor });
	const tool = createTeamTool({ getState: () => service.state, dispatch: cmd => service.dispatch(cmd) });
	const run = (args, sessionId = 'worker') => tool.execute(args, { agent: { id: sessionId }, projectId });
	let number = 0;
	const create = async (blockedBy = []) => (await command('task.create', { title: 'Delivery ' + ++number, resultDefinition: 'Accepted deliverables', blockedBy, ownerId: 'w' })).task;
	const claim = task => run({ action: 'claim', taskId: task.id, expectedRevision: task.revision });
	const inspectClaim = async task => {
		const claimed = await claim(task);
		assert.equal(claimed.ok, true, JSON.stringify(claimed.error));
		const sent = await run({ action: 'submit', taskId: task.id, expectedRevision: claimed.task.revision, summary: 'done', evidence: ['report'] });
		assert.equal(sent.ok, true);
		const reviewed = await run({ action: 'accept', taskId: task.id, expectedRevision: sent.task.revision, note: 'Verified' }, 'reviewer');
		assert.equal(reviewed.ok, true);
		return claimed;
	};
	const set = compactHandoff => command('project.handoff.update', { compactHandoff });
	try {
		for (const [id, kind] of [['h', 'human'], ['w', 'agent'], ['q', 'agent']]) await command('member.add', { id, kind, name: id });
		await command('member.bind', { memberId: 'w', sessionId: 'worker' });
		await command('member.bind', { memberId: 'q', sessionId: 'reviewer' });
		const created = await command('project.create', { workspacePath: dir, name: 'A', ownerId: 'h' });
		assert.equal(created.project.compactHandoff, true);
		assert.equal(service.bootstrap(projectId).project.compactHandoff, true);
		await assert.rejects(command('project.handoff.update', { compactHandoff: true }, worker), { code: 'E_UNAUTHORIZED' });
		await assert.rejects(set('false'), { code: 'E_INVALID_ARGUMENT' });
		const first = await create();
		const start = await claim(first);
		assert.equal(start.handoff, undefined);
		const proof = 'report.md ' + 'x'.repeat(500);
		const submit = await run({ action: 'submit', taskId: first.id, expectedRevision: start.task.revision, summary: 'ready', evidence: [proof] });
		const done = await run({ action: 'accept', taskId: first.id, expectedRevision: submit.task.revision, note: 'Independent review complete' }, 'reviewer');
		assert.equal(done.task.status, 'done');
		const next = await create([first.id]);
		const wake = { memberId: 'w', projectId, taskId: next.id, reason: 'task_assigned', prompt: 'claim' };
		assert.equal((await inspectClaim(next)).handoff.sources[0].taskId, first.id);
		await set(false);
		const original = describeWake(wake, service.state);
		await set(true);
		const seq = service.state.lastSeq;
		await set(true);
		assert.equal(service.state.lastSeq, seq);
		await ledger.close();
		ledger = openLedger(options);
		service = new TeamService({ ledger });
		assert.equal(service.state.projects[projectId].compactHandoff, true);
		assert.match(describeWake(wake, service.state), /returned by claim/);
		assert.doesNotMatch(describeWake({ ...wake, reason: 'review_requested' }, service.state), /returned by claim/);
		assert.doesNotMatch(describeWake({ ...wake, projectId: 'prj_b' }, service.state), /returned by claim/);
		const claimed = await inspectClaim(await create([first.id]));
		assert.equal(claimed.ok, true, JSON.stringify(claimed.error));
		const { handoff } = claimed;
		assert.equal(handoff.sources[0].taskId, first.id);
		assert.equal(handoff.sources[0].conclusion, 'Independent review complete');
		assert.ok(handoff.sources[0].evidence[0].endsWith('…'));
		const record = (await run({ action: 'tasks', taskId: first.id })).tasks[0];
		assert.equal(record.submission.evidence[0].label, proof);
		assert.equal(record.lastReview.note, handoff.sources[0].conclusion);
		assert.equal((await inspectClaim(await create())).handoff, undefined);
		await set(false);
		await ledger.close();
		ledger = openLedger(options);
		service = new TeamService({ ledger });
		assert.equal(service.bootstrap(projectId).project.compactHandoff, false);
		assert.equal(describeWake(wake, service.state), original);
		assert.equal((await inspectClaim(await create([first.id]))).handoff, undefined);
	} finally {
		await ledger.close();
		await rm(dir, { recursive: true, force: true });
	}
});
