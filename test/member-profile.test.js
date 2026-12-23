import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLedger } from '../lib/ledger/writer.js';
import { ROSTER_BATCH_EVENT } from '../lib/ledger/fold.js';
import { TeamService } from '../lib/host/service.js';
import { buildAgentOptions } from '../lib/domain/member-config.js';

const PROJECT_ID = 'prj_test';

function temp(t) {
	const dir = mkdtempSync(join(tmpdir(), 'ai-team-profile-'));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	return dir;
}

test('a roster batch stages existing commands and leaves no partial change on validation or concurrent writes', async (t) => {
	const ledger = openLedger({ dir: temp(t), projectId: PROJECT_ID });
	const service = new TeamService({ ledger });
	const actor = { kind: 'human', memberId: 'mem_human' };
	const scope = { projectId: PROJECT_ID, actor };
	const group = { ...scope, correlationId: 'draft_1', verifyDraft() {} };
	const hire = { type: 'member.add', payload: { id: 'mem_copy', name: 'Copywriter colleague', role: 'Copywriter' } };
	try {
		await service.dispatch({ ...scope, type: 'member.add', payload: { id: actor.memberId, name: 'You', kind: 'human' } });
		await service.dispatch({ ...scope, type: 'project.create', payload: { name: 'Documentation', workspacePath: process.cwd() } });
		await service.dispatch({ ...scope, type: 'member.add', payload: { id: 'mem_editor', name: 'Editor', role: 'Editor' } });
		const before = ledger.head.seq;
		await assert.rejects(service.dispatchRoster({
			...group,
			commands: [hire, { type: 'member.profile.update', payload: { memberId: 'mem_missing', role: 'Coordinator' } }],
		}), { code: 'E_NOT_FOUND' });
		assert.equal(ledger.head.seq, before);
		assert.equal(service.state.members.mem_copy, undefined);

		const append = ledger.append.bind(ledger);
		ledger.append = async (event, options) => {
			if (event.type === ROSTER_BATCH_EVENT) {
				await append({
					...scope, type: 'stream/posted',
					payload: { kind: 'human_message', authorId: actor.memberId, body: 'Sync the interface spec' },
				});
			}
			return append(event, options);
		};
		await assert.rejects(service.dispatchRoster({
			...group,
			commands: [hire, { type: 'member.profile.update', payload: { memberId: 'mem_editor', role: 'Coordinator' } }],
		}), { code: 'E_REVISION' });
		assert.equal(ledger.head.seq, before + 1);
		assert.equal(service.state.members.mem_copy, undefined);
		assert.equal(service.state.members.mem_editor.role, 'Editor');
		assert.equal(ledger.events.some(({ type }) => type === ROSTER_BATCH_EVENT), false);
	} finally {
		ledger.close();
	}
});

test('member profile, self-evolution, talent pool and takeover are append-only', async (t) => {
	const dir = temp(t);
	const ledger = openLedger({ dir, projectId: PROJECT_ID });
	const service = new TeamService({ ledger });
	const human = { kind: 'human', memberId: 'h1' };
	const a1 = { kind: 'agent', memberId: 'a1' };
	const a2 = { kind: 'agent', memberId: 'a2' };

	await service.dispatch({ type: 'member.add', actor: human, projectId: PROJECT_ID, payload: { id: 'h1', name: 'You', kind: 'human', role: 'Human' } });
	await service.dispatch({ type: 'member.add', actor: human, projectId: PROJECT_ID, payload: { id: 'a1', name: 'Shenzhou', role: 'Lead' } });
	await service.dispatch({ type: 'member.add', actor: human, projectId: PROJECT_ID, payload: { id: 'a2', name: 'Linlan', role: 'Reviewer' } });
	await service.dispatch({ type: 'project.create', actor: human, projectId: PROJECT_ID, payload: { workspacePath: process.cwd(), name: 'P', goal: 'g', ownerId: 'a1' } });

	const updated = await service.dispatch({
		type: 'member.profile.update',
		actor: human,
		projectId: PROJECT_ID,
		payload: { memberId: 'a1', name: 'Shenzhou II', role: 'Lead + QA', personality: 'Re-run first, then conclude.' },
	});
	assert.equal(updated.member.name, 'Shenzhou II');
	assert.equal(updated.member.profileVersion, 2);
	assert.equal(service.state.members.a1.personality, 'Re-run first, then conclude.');
	const blankPersonality = await service.dispatch({
		type: 'member.profile.update',
		actor: human,
		projectId: PROJECT_ID,
		payload: { memberId: 'a1', name: 'Shenzhou III', personality: '' },
	});
	assert.equal(blankPersonality.member.name, 'Shenzhou III');
	assert.equal(blankPersonality.member.personality, 'Re-run first, then conclude.');

	const evolved = await service.dispatch({
		type: 'member.evolve',
		actor: a1,
		projectId: PROJECT_ID,
		payload: { personality: 'Re-run first, then conclude; write every failure into the evidence.' },
	});
	assert.equal(evolved.member.distillVersion, 1);
	assert.equal(evolved.member.profileVersion, 4);
	const distilled = await service.dispatch({
		type: 'member.distill',
		actor: human,
		projectId: PROJECT_ID,
		payload: { memberId: 'a1', personality: 'Re-run first, then conclude; QA first.', reason: 'Human re-distill' },
	});
	assert.equal(distilled.member.distillVersion, 2);
	assert.equal(distilled.member.profileVersion, 5);
	assert.match(distilled.member.personality, /QA first/);
	await assert.rejects(
		() => service.dispatch({ type: 'member.evolve', actor: a2, projectId: PROJECT_ID, payload: { memberId: 'a1', personality: 'x' } }),
		(error) => error.code === 'E_UNAUTHORIZED',
	);

	await service.dispatch({ type: 'member.note', actor: a1, projectId: PROJECT_ID, payload: { text: 'Read headSeq in the Thread first' } });
	await service.dispatch({ type: 'member.skill', actor: a1, projectId: PROJECT_ID, payload: { name: 'nuwa-skill' } });
	assert.deepEqual(service.state.members.a1.notes, ['Read headSeq in the Thread first']);
	assert.deepEqual(service.state.members.a1.skills, ['nuwa-skill']);
	await assert.rejects(
		() => service.dispatch({ type: 'member.note', actor: a2, projectId: PROJECT_ID, payload: { memberId: 'a1', text: 'x' } }),
		(error) => error.code === 'E_UNAUTHORIZED',
	);
	const task = await service.dispatch({
		type: 'task.create',
		actor: human,
		projectId: PROJECT_ID,
		payload: { title: 'Leftover task', resultDefinition: 'Thread has a conclusion', ownerId: 'a2' },
	});
	await service.dispatch({ type: 'task.claim', actor: a2, projectId: PROJECT_ID, payload: { taskId: task.task.id, expectedRevision: task.task.revision } });
	const left = await service.dispatch({ type: 'member.leave', actor: human, projectId: PROJECT_ID, payload: { memberId: 'a2' } });
	assert.equal(left.member.status, 'retired');
	assert.equal(left.member.talentPool, true);
	assert.equal(left.unfinishedTasks.length, 1);

	const rejoined = await service.dispatch({ type: 'member.rejoin', actor: human, projectId: PROJECT_ID, payload: { memberId: 'a2' } });
	assert.equal(rejoined.member.status, 'provisioning');
	assert.equal(rejoined.member.talentPool, false);
	const taken = await service.dispatch({ type: 'member.takeover', actor: human, projectId: PROJECT_ID, payload: { fromMemberId: 'a2', toMemberId: 'a1', reason: 'Original member left' } });
	assert.equal(taken.tasks.length, 1);
	const latest = service.state.tasks[task.task.id];
	assert.equal(latest.ownerId, 'a1');
	assert.equal(latest.assigneeId, 'a1');
	// INV-07: only claim enters claimHistory. Takeover used to write the successor in too, which permanently excluded
	// them from isReviewCandidate for this card; the takeover fact is recorded in takeoverHistory.
	assert.deepEqual(latest.claimHistory, ['a2']);
	assert.equal(latest.assigneeId, 'a1');
	assert.equal(latest.takeoverHistory[0].from, 'a2');

	assert.ok(ledger.events.some((event) => event.type === 'member/profile-updated'));
	assert.ok(ledger.events.some((event) => event.type === 'member/distilled'));
	assert.ok(ledger.events.some((event) => event.type === 'member/left-team'));
	assert.ok(ledger.events.some((event) => event.type === 'task/taken-over'));
});

test('claim and leave share the same task handoff order (#117)', async (t) => {
	for (const removal of ['member.leave', 'member.retire']) {
		for (const claimFirst of [true, false]) {
			await t.test(`${removal}, ${claimFirst ? 'claim first' : 'removal first'}`, async (scenario) => {
				const ledger = openLedger({ dir: temp(scenario), projectId: PROJECT_ID });
				const service = new TeamService({ ledger });
				const human = { kind: 'human', memberId: 'h1' };
				const agent = { kind: 'agent', memberId: 'a1' };
				const dispatch = (type, actor, payload) => service.dispatch({ type, actor, projectId: PROJECT_ID, payload });
				await dispatch('member.add', human, { id: 'h1', name: 'You', kind: 'human' });
				await dispatch('member.add', human, { id: 'a1', name: 'Leaving member' });
				await dispatch('member.add', human, { id: 'a2', name: 'Successor member' });
				await dispatch('project.create', human, { workspacePath: process.cwd(), name: 'Handoff', ownerId: 'h1' });
				const { task } = await dispatch('task.create', human, { title: 'Pending handoff', resultDefinition: 'Keep the original task' });
				const claim = () => dispatch('task.claim', agent, { taskId: task.id, expectedRevision: task.revision });
				const remove = () => dispatch(removal, human, { memberId: 'a1' });
				if (claimFirst) {
					const [, removed] = await Promise.all([claim(), remove()]);
					if (removal === 'member.leave') assert.deepEqual(removed.unfinishedTasks.map(({ id }) => id), [task.id]);
					const { tasks } = await dispatch('member.takeover', human, { fromMemberId: 'a1', toMemberId: 'a2' });
					assert.equal(tasks[0].id, task.id);
					assert.equal(tasks[0].status, 'in_progress');
					assert.equal(tasks[0].assigneeId, 'a2');
					assert.deepEqual(tasks[0].claimHistory, ['a1']);
				} else {
					await Promise.all([remove(), assert.rejects(claim(), { code: 'E_INVALID_STATE', message: /is retired/ })]);
					assert.equal(service.state.tasks[task.id].status, 'pending');
					assert.equal(service.state.tasks[task.id].assigneeId, null);
					assert.equal(ledger.events.some(({ type }) => type === 'task/claimed'), false);
				}
			});
		}
	}
});

test('a failed transfer keeps the member in the team until the remaining tasks can transfer', async (t) => {
	const ledger = openLedger({ dir: temp(t), projectId: PROJECT_ID });
	const service = new TeamService({ ledger });
	const actor = { kind: 'human', memberId: 'h1' };
	const dispatch = (type, payload) => service.dispatch({ type, actor, projectId: PROJECT_ID, payload });
	try {
		await dispatch('member.add', { id: 'h1', name: 'You', kind: 'human' });
		await dispatch('member.add', { id: 'a1', name: 'Leaving member' });
		await dispatch('member.add', { id: 'a2', name: 'Incoming member' });
		await dispatch('project.create', { workspacePath: process.cwd(), name: 'Handoff', ownerId: 'h1' });
		const { task: first } = await dispatch('task.create', { title: 'First card', ownerId: 'a1', resultDefinition: 'Keep the original task' });
		const { task: second } = await dispatch('task.create', { title: 'Second card', ownerId: 'a1', resultDefinition: 'Keep the original task' });
		const append = ledger.append.bind(ledger);
		ledger.append = (draft) => draft.type === 'task/taken-over' && draft.payload.taskId === second.id
			? Promise.reject(new Error('write interrupted')) : append(draft);
		const leave = () => dispatch('member.leave', { memberId: 'a1', successorId: 'a2' });
		await assert.rejects(leave(), /write interrupted/);
		assert.equal(service.state.members.a1.status, 'idle');
		assert.equal(service.state.tasks[first.id].ownerId, 'a2');
		assert.equal(service.state.tasks[second.id].ownerId, 'a1');
		assert.equal(ledger.events.some(({ type }) => type === 'member/left-team'), false);

		ledger.append = append;
		const after = await leave();
		assert.equal(after.member.status, 'retired');
		assert.deepEqual(after.transferredTasks.map(({ id }) => id), [second.id]);
		assert.equal(service.state.tasks[second.id].ownerId, 'a2');
		assert.deepEqual(ledger.events.filter(({ type }) => ['task/taken-over', 'member/left-team'].includes(type)).map(({ type }) => type),
			['task/taken-over', 'task/taken-over', 'member/left-team']);
	} finally {
		await ledger.close();
	}
});

test('a member can carry a reasoning level, and changing only that level does not rebuild the session', async (t) => {
	const dir = temp(t);
	const ledger = openLedger({ dir, projectId: PROJECT_ID });
	const service = new TeamService({ ledger });
	const human = { kind: 'human', memberId: 'h1' };
	await service.dispatch({ type: 'member.add', actor: human, projectId: PROJECT_ID, payload: { id: 'h1', name: 'You', kind: 'human', role: 'Human' } });
	await service.dispatch({ type: 'member.add', actor: human, projectId: PROJECT_ID, payload: { id: 'a1', name: 'Shenzhou', role: 'Lead' } });
	await service.dispatch({ type: 'project.create', actor: human, projectId: PROJECT_ID, payload: { workspacePath: process.cwd(), name: 'P', goal: 'g', ownerId: 'a1' } });

	const withModel = await service.dispatch({
		type: 'member.config.update',
		actor: human,
		projectId: PROJECT_ID,
		payload: { memberId: 'a1', patch: { provider: 'p1', model: 'm1' }, reason: 'test' },
	});
	assert.equal(withModel.routeChanged, true);
	assert.equal(service.state.members.a1.config.reasoningEffort, null);

	const withEffort = await service.dispatch({
		type: 'member.config.update',
		actor: human,
		projectId: PROJECT_ID,
		payload: { memberId: 'a1', patch: { provider: 'p1', model: 'm1', reasoningEffort: 'max' }, reason: 'test' },
	});
	assert.equal(service.state.members.a1.config.reasoningEffort, 'max');
	// Changing only the reasoning effort does not switch routes: provider/model are unchanged, so the session need not be rebuilt.
	assert.equal(withEffort.routeChanged, false);
	assert.deepEqual(buildAgentOptions(service.state.members.a1.config), { provider: 'p1', model: 'm1', reasoningEffort: 'max' });

	// Passing null clears it and returns to "follow the model default".
	await service.dispatch({
		type: 'member.config.update',
		actor: human,
		projectId: PROJECT_ID,
		payload: { memberId: 'a1', patch: { reasoningEffort: null }, reason: 'test' },
	});
	assert.equal(service.state.members.a1.config.reasoningEffort, null);
});
