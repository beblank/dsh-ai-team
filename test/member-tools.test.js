import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLedger } from '../lib/ledger/writer.js';
import { TeamService } from '../lib/host/service.js';
import { createTeamTool } from '../lib/host/member-tools.js';

const human = { kind: 'human', memberId: 'h1' };

test('the team tool reads, claims, submits, threads and accepts through real TeamService', async () => {
	const root = await mkdtemp(join(tmpdir(), 'ai-team-tool-'));
	const ledger = openLedger({ dir: join(root, 'ledger'), projectId: 'prj_test', fsync: false });
	const service = new TeamService({ ledger });
	try {
		await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'h1', name: 'Human', kind: 'human' } });
		await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'a1', name: 'Shenzhou', kind: 'agent' } });
		await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'a2', name: 'Linlan', kind: 'agent' } });
		await service.dispatch({ type: 'member.bind', actor: human, payload: { memberId: 'a1', sessionId: 's1' } });
		await service.dispatch({ type: 'member.bind', actor: human, payload: { memberId: 'a2', sessionId: 's2' } });
		await service.dispatch({ type: 'project.create', actor: human, payload: { workspacePath: process.cwd(), name: 'P', ownerId: 'a1' } });
		const created = await service.dispatch({
			type: 'task.create', actor: human, projectId: 'prj_test',
			payload: { title: 'T', resultDefinition: 'done', ownerId: 'a1' },
		});
		const tool = createTeamTool({ getState: () => service.state, dispatch: (command) => service.dispatch(command) });
		const exec = (sessionId) => ({ agent: { id: sessionId } });

		const tasks = await tool.execute({ action: 'tasks' }, exec('s1'));
		assert.equal(tasks.ok, true);
		assert.equal(tasks.tasks[0].id, created.task.id);

		const leadCreate = await tool.execute({
			action: 'create', title: 'Card created by Lead', resultDefinition: 'a2 claims and completes', ownerId: 'a2',
		}, exec('s1'));
		assert.equal(leadCreate.ok, true);
		assert.equal(leadCreate.task.status, 'pending');
		assert.equal(leadCreate.task.owner, 'Linlan');
		const a2Claim = await tool.execute({
			action: 'claim', taskId: leadCreate.task.id, expectedRevision: leadCreate.task.revision,
		}, exec('s2'));
		assert.equal(a2Claim.ok, true);
		assert.equal(a2Claim.task.status, 'in_progress');

		const claim = await tool.execute({
			action: 'claim', taskId: created.task.id, expectedRevision: created.task.revision,
		}, exec('s1'));
		assert.equal(claim.ok, true);
		assert.equal(claim.task.status, 'in_progress');

		const submission = { action: 'submit', taskId: created.task.id, expectedRevision: claim.task.revision };
		for (const args of [
			{ summary: '', body: 'ignored fallback', evidence: ['test.log'] },
			{ body: 'done', evidence: '   ' },
			{ body: 'done', evidence: ['\n', {}] },
			{ evidence: ['test.log'] },
		]) {
			const rejected = await tool.execute({ ...submission, ...args }, exec('s1'));
			assert.equal(rejected.error.code, 'E_INVALID_ARGUMENT');
			assert.equal(service.state.tasks[created.task.id].revision, claim.task.revision);
		}
		const supplied = { ...submission, body: 'done', evidence: 'test.log' };
		const stale = await tool.execute({ ...supplied, expectedRevision: claim.task.revision - 1 }, exec('s1'));
		assert.equal(stale.error.code, 'E_REVISION');
		const wrongMember = await tool.execute(supplied, exec('s2'));
		assert.equal(wrongMember.error.code, 'E_UNAUTHORIZED');
		assert.equal(service.state.tasks[created.task.id].status, 'in_progress');
		const proof = 'test.log\n  expected:  green';
		const submit = await tool.execute({ ...submission, body: 'done', evidence: proof }, exec('s1'));
		assert.equal(submit.task.submission.summary, 'done');
		assert.deepEqual(submit.task.submission.evidence, [{ label: proof, ref: '' }]);
		assert.equal(submit.ok, true);
		assert.equal(submit.task.status, 'pending_acceptance');
		assert.equal(service.state.tasks[created.task.id].reviewTargetId, null, 'a2 is still executing a different task');
		assert.equal(submit.task.reviewQueued, true);
		assert.deepEqual(JSON.parse(JSON.stringify(submit)),submit,'DSH needs an entirely JSON-compatible tool receipt while waiting');
		const delivered = await tool.execute({
			action:'submit', taskId:leadCreate.task.id, expectedRevision:a2Claim.task.revision, body:'Done', evidence:'result.log',
		}, exec('s2'));
		assert.equal(delivered.ok, true);
		await service.assignPendingReviews('prj_test');
		assert.equal(service.state.tasks[created.task.id].reviewTargetId, 'a2');

		const thread = await tool.execute({ action: 'thread', taskId: created.task.id }, exec('s2'));
		assert.equal(thread.ok, true);
		assert.equal(thread.headSeq, 0);
		const reply = await tool.execute({
			action: 'reply', taskId: created.task.id, baseSeq: thread.headSeq, body: 'Re-run passed',
		}, exec('s2'));
		assert.equal(reply.ok, true);
		assert.equal(reply.headSeq, 1);

		const accept = await tool.execute({
			action: 'accept', taskId: created.task.id, expectedRevision: submit.task.revision, note: 'ok',
		}, exec('s2'));
		assert.equal(accept.ok, true);
		assert.equal(accept.task.status, 'done');
		// With only the lead and an executor, there is no independent reviewer for the executor's own card. Let the Human accept it first, then test the newly added QA below.
		await service.dispatch({type:'task.accept',actor:human,projectId:'prj_test',payload:{
			taskId:leadCreate.task.id,expectedRevision:delivered.task.revision,note:'Check result.log',confirmed:true,
		}});

		const selfReview = await tool.execute({
			action: 'requestChanges', taskId: created.task.id, expectedRevision: accept.task.revision, note: 'x',
		}, exec('s1'));
		assert.equal(selfReview.ok, false);
		// s1 is the lead: the lead does not accept/return others' output, so it is rejected before the state check.
		assert.equal(selfReview.error.code, 'E_REVIEWER_NOT_ELIGIBLE');

		const info = await tool.execute({ action: 'member', memberId: 'a2' }, exec('s1'));
		assert.equal(info.ok, true);
		assert.equal(info.member.name, 'Linlan');
		const note = await tool.execute({ action: 'note', text: 'Read the Thread before replying' }, exec('s1'));
		assert.equal(note.ok, true);
		assert.deepEqual(note.member.notes, ['Read the Thread before replying']);
		const skill = await tool.execute({ action: 'skill', skill: 'nuwa-skill' }, exec('s1'));
		assert.equal(skill.ok, true);
		assert.deepEqual(skill.member.skills, ['nuwa-skill']);
		const recall = await tool.execute({ action: 'recall', query: 'Thread' }, exec('s1'));
		assert.equal(recall.ok, true);
		assert.ok(recall.hits.some((hit) => hit.kind === 'note' && hit.text.includes('Thread')));
		const distilled = await tool.execute({
			action: 'distill', memberId: 'a2', personality: 'Re-check evidence first; run the gates first.', reason: 'Lead distill',
		}, exec('s1'));
		assert.equal(distilled.ok, true);
		assert.equal(distilled.member.distillVersion, 1);
		assert.match(distilled.member.personality, /gates/);

		await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'a3', name: 'Baiyan', kind: 'agent', role: 'QA Acceptor' } });
		await service.dispatch({ type: 'member.bind', actor: human, payload: { memberId: 'a3', sessionId: 's3' } });
		const qaTask = await service.dispatch({
			type: 'task.create', actor: human, projectId: 'prj_test',
			payload: { title: 'QA task', resultDefinition: 'qa pass', ownerId: 'a1', qaRequired: true, qaChecklist: ['check one'] },
		});
		const qaClaim = await tool.execute({ action: 'claim', taskId: qaTask.task.id, expectedRevision: qaTask.task.revision }, exec('s1'));
		assert.equal(qaClaim.ok, true);
		const qaSubmit = await tool.execute({
			action: 'submit', taskId: qaTask.task.id, expectedRevision: qaClaim.task.revision, summary: 'ready', body: 'unused', evidence: ['qa.log'],
		}, exec('s1'));
		assert.equal(qaSubmit.ok, true);
		assert.equal(qaSubmit.task.submission.summary, 'ready');
		const review = { action: 'accept', taskId: qaTask.task.id, expectedRevision: qaSubmit.task.revision };
		const typo = [{ item: 'check  one', passed: true }];
		for (const checks of [typo, [], [{ item: 'check one', passed: true }, { item: 'check one', passed: true }]]) {
			const rejected = await tool.execute({ ...review, checks }, exec('s3'));
			assert.equal(rejected.ok, false);
			assert.deepEqual(rejected.error.details.qaChecklist, ['check one']);
			rejected.error.details.qaChecklist.pop();
		}
		const staleReview = await tool.execute({ ...review, expectedRevision: qaClaim.task.revision, checks: typo }, exec('s3'));
		assert.equal(staleReview.error.code, 'E_REVISION');
		assert.equal(staleReview.error.details?.qaChecklist, undefined);
		const failed = await tool.execute({ ...review, checks: [{ item: 'check one', passed: false }] }, exec('s3'));
		assert.equal(failed.ok, false);
		assert.equal(failed.error.details?.qaChecklist, undefined);
		const pending = await tool.execute({ action: 'tasks', taskId: qaTask.task.id }, exec('s3'));
		assert.equal(pending.tasks[0].status, 'pending_acceptance');
		assert.equal(pending.tasks[0].revision, qaSubmit.task.revision);
		const qaAccept = await tool.execute({
			action: 'accept', taskId: qaTask.task.id, expectedRevision: qaSubmit.task.revision,
			note: 'checklist passed', checks: [{ item: 'check one', passed: true }],
		}, exec('s3'));
		assert.equal(qaAccept.ok, true);
		assert.equal(qaAccept.task.status, 'done');

		const notMember = await tool.execute({ action: 'tasks' }, exec('other'));
		assert.equal(notMember.ok, false);
		assert.equal(notMember.error.code, 'E_NOT_MEMBER');
	} finally {
		ledger.close();
		await rm(root, { recursive: true, force: true });
	}
});
