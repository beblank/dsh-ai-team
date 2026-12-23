import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { BLUEPRINT_ROLES, blueprintFingerprint, blueprintProgress, buildTeamBlueprint, renderTeamBlueprint } from '../lib/domain/team-blueprint.js';
import { ProjectRuntime, HUMAN_ID } from '../lib/host/project-runtime.js';
import { planWakes } from '../lib/host/waker.js';
import { blueprintToolDenial } from '../lib/runtime/stop-guard.js';

const { lead, executor, qa } = BLUEPRINT_ROLES;
const input = {
	business: 'produce technical documentation', goal: 'speed up pre-release organization', humanWork: 'I verify the technical conclusions', weeklyHours: 3,
	opportunities: [
		{ kind: 'followup', work: 'Extract follow-up items', minutes: 10, perWeek: 2 },
		{ kind: 'writing', work: 'Organize customer interview notes', minutes: 20, perWeek: 4 },
	],
};
const checksFor = (task) => task.qaChecklist.map((item) => ({ item, passed: true }));

test('blueprint excludes unmeasured alternatives and specifies three distinct roles with two for v1', () => {
	assert.throws(() => buildTeamBlueprint({ ...input, humanWork: '' }), { code: 'E_INVALID_ARGUMENT' });
	const blueprint = buildTeamBlueprint(input);
	assert.equal(blueprint.selected.kind, 'writing');
	assert.equal(blueprint.selected.baselinePerWeek, 80);
	assert.equal(blueprint.candidates.filter((entry) => !entry.work).length, 4);
	assert.deepEqual(blueprint.roles.filter((role) => role.v1).map((role) => role.id), [lead, executor]);
	assert.deepEqual(blueprint.roles.filter((role) => !role.v1).map((role) => role.id), [qa]);
	const markdown = renderTeamBlueprint(blueprint);
	assert.match(markdown, /Organize customer interview notes.*320 min/);
	assert.match(markdown, /Unknown.*Missing duration and frequency/);
	assert.match(markdown, /## Seven-day launch[\s\S]+## START HERE FIRST/);
	for (const role of blueprint.roles) {
		for (const part of ['job', 'input', 'process', 'quality', 'limits', 'tools', 'output', 'approval_gates']) {
			assert.ok(role.prompt.includes(`<${part}>`) && role.prompt.includes(`</${part}>`));
		}
	}
});

test('blueprint tool fence recognizes a child before its member session is bound', () => {
	const projectOf = (id) => id === 'pilot-parent' ? { projectId: 'prj_pilot', blueprint: true } : null;
	const agent = { id: 'new-child', session: { header: { parentSession: 'pilot-parent' } } };
	for (const name of ['bash', 'subagent', 'send_message', 'mcp_email']) {
		assert.equal(blueprintToolDenial({ name, agent }, projectOf).projectId, 'prj_pilot');
	}
	assert.equal(blueprintToolDenial({ name: 'team', agent }, projectOf), null);
	assert.equal(blueprintToolDenial({ name: 'bash', agent: { id: 'outside' } }, projectOf), null);
});

test('a manual review can finish the task but cannot certify the planned review handoff', () => {
	const task = { id: 'sample-1', number: 1, status: 'done', reviewerId: HUMAN_ID, blueprintRun: { manualMinutes: 20 }, qaRequired: true };
	const state = { tasks: { [task.id]: task }, members: { [qa]: { kind: 'agent' } } };
	const project = { blueprint: buildTeamBlueprint(input), blueprintMeasurement: { taskId: task.id, savedPerWeek: 60, humanMinutes: 5 }, blueprintV1Measurement: { humanMinutes: 10 } };
	assert.equal(blueprintProgress(state, project).stage, 'improve');
	assert.equal(blueprintProgress(state, project).needsRoleReview, true);
});

test('the pilot uses task and inbox events from dispatch through measurement, expansion and replay', async (t) => {
	const rootDir = await mkdtemp(join(tmpdir(), 'ai-team-blueprint-'));
	const projectId = 'prj_blueprint';
	const options = { rootDir, projectId, workspacePath: rootDir, blueprint: buildTeamBlueprint(input) };
	let runtime = await ProjectRuntime.open(options);
	t.after(async () => {
		runtime.close();
		await rm(rootDir, { recursive: true, force: true });
	});
	const send = (type, payload = {}, memberId = HUMAN_ID) => runtime.service.dispatch({
		type, payload, actor: { kind: memberId === HUMAN_ID ? 'human' : 'agent', memberId }, projectId,
	});
	const view = () => runtime.service.bootstrap(projectId);
	const state = () => runtime.service.state;
	const submit = (task, label) => send('task.submit', {
		taskId: task.id, expectedRevision: task.revision, summary: label, evidence: [{ kind: 'text', value: 'Material line 1' }],
	}, executor).then((result) => result.task);
	const accept = (task, reviewer) => send('task.accept', { taskId: task.id, expectedRevision: task.revision, checks: checksFor(task) }, reviewer);
	const measure = (task, humanMinutes) => send('project.blueprint.measure', { taskId: task.id, humanMinutes, confirmed: true });
	const expand = (task) => send('project.blueprint.expand', { taskId: task.id, confirmed: true });
	const taskOperations = (task) => ({ taskId: task.id, expectedRevision: task.revision });

	assert.deepEqual(view().agents.map((member) => member.id), [lead, executor]);
	assert.equal(view().planOptions, null, 'the initial pilot uses a dedicated flow and does not offer manual orchestration');
	assert.equal(view().project.pmoAuto, true);
	assert.equal(view().blueprint.stage, 'sample');
	await assert.rejects(send('member.add', { name: 'Bypass expansion', duty: 'qa' }), { code: 'E_INVALID_STATE' });
	await assert.rejects(send('task.create', { title: 'Start another task', resultDefinition: 'Change scope' }, lead), { code: 'E_UNAUTHORIZED' });
	await assert.rejects(send('stream.post', { body: 'Bypass the owner' }, executor), { code: 'E_UNAUTHORIZED' });
	await assert.rejects(send('project.blueprint.start', { sample: '', manualMinutes: 20 }), { code: 'E_INVALID_ARGUMENT' });
	const launch = { sample: 'Material line 1: the customer mentioned a document reviewable on Monday.', manualMinutes: 20 };
	const attempts = await Promise.allSettled([send('project.blueprint.start', launch), send('project.blueprint.start', launch)]);
	assert.deepEqual(attempts.map((attempt) => attempt.status), ['fulfilled', 'rejected']);
	let task = attempts[0].value.task;
	assert.equal(task.assigneeId, executor);
	assert.equal(view().tasks.length, 1);
	assert.match(view().tasks[0].resultDefinition, /reviewable on Monday/);
	const taskCreated = runtime.ledger.events.find((event) => event.type === 'task/created');
	assert.deepEqual(planWakes(state(), { event: taskCreated }).map((plan) => plan.memberId), [executor]);
	await assert.rejects(expand(task), { code: 'E_INVALID_STATE' });
	await assert.rejects(measure(task, 10), { code: 'E_INVALID_STATE' });

	const optionsTask = { taskId: task.id, decisionType: 'routine', questions: [{ text: 'Which part of the draft should be shown first?', options: ['A. Summary', 'B. Evidence'], recommendation: 'suggest B' }] };
	const { item: routine } = await send('decision.request', { title: 'Draft order', ...optionsTask }, lead);
	const { item: missing } = await send('decision.request', {
		taskId: task.id, title: 'Missing date', decisionType: 'routine', questions: ['Which day was the original meeting?'],
	}, lead);
	const { item: approval } = await send('decision.request', {
		taskId: task.id, title: 'Confirm external send', decisionType: 'routine',
		questions: [{ text: 'Can we send this to the customer?', options: ['A. Send', 'B. Keep draft'] }],
	}, lead);
	assert.equal(routine.ref.humanOnly, false);
	assert.equal(missing.ref.humanOnly, true);
	assert.equal(approval.ref.humanOnly, true);
	await send('project.pmo.update', { pmoAuto: false });
	assert.deepEqual(await runtime.service.autoAnswerDecisions(projectId), []);
	await send('project.pmo.update', { pmoAuto: true });
	const auto = await runtime.service.autoAnswerDecisions(projectId);
	assert.deepEqual(auto.map(({ item }) => [item.id, item.decision.answers[0].value]), [[routine.id, 'B. Evidence']]);
	assert.equal(state().inbox[approval.id].state, 'unread');
	assert.equal(state().inbox[missing.id].state, 'unread');
	await assert.rejects(send('task.claim', taskOperations(task), executor), { code: 'E_INVALID_STATE' });
	await send('decision.answer', { itemId: approval.id, answers: [{ id: 'q1', value: 'B. Keep draft' }] });
	await send('decision.answer', { itemId: missing.id, answers: [{ id: 'q1', value: 'Monday' }] });
	const acked = runtime.ledger.events.at(-1);
	assert.deepEqual(planWakes(state(), { event: acked }).map((plan) => plan.memberId), [lead, executor]);
	task = (await send('task.claim', taskOperations(task), executor)).task;
	for (let round = 1; round <= 3; round += 1) {
		task = await submit(task, `Draft ${round}`);
		const event = runtime.ledger.events.at(-1);
		assert.deepEqual(planWakes(state(), { event }).map((plan) => plan.memberId), [lead]);
		const changes = await send('task.request_changes', { ...taskOperations(task), note: 'Check the citations before resubmitting' }, lead);
		task = changes.task;
		if (round < 3) assert.equal(task.status, 'in_progress');
		else {
			assert.equal(changes.escalated, true);
			assert.equal(task.reviewRound, 2);
			assert.equal(changes.item.ref.humanOnly, true);
			assert.deepEqual(await runtime.service.autoAnswerDecisions(projectId), []);
			await assert.rejects(accept(task, lead), { code: 'E_INVALID_STATE' });
			await send('decision.answer', { itemId: changes.item.id, answers: [{ id: 'q1', value: 'I will verify the citations myself' }] });
		}
	}
	await assert.rejects(send('task.accept', { ...taskOperations(task), checks: [] }, lead), { code: 'E_INVALID_STATE' });
	task = (await accept(task, lead)).task;
	assert.equal((await measure(task, 22)).measurement.savedPerWeek, -8);
	assert.equal(view().blueprint.stage, 'improve');
	await assert.rejects(expand(task), { code: 'E_INVALID_STATE' });
	await assert.rejects(send('project.blueprint.start', { taskId: task.id, adjustment: '' }), { code: 'E_INVALID_ARGUMENT' });
	task = (await send('project.blueprint.start', { taskId: task.id, adjustment: 'List the original sources directly' })).task;
	task = (await send('task.claim', taskOperations(task), executor)).task;
	task = await submit(task, 'Draft with sources');
	task = (await accept(task, lead)).task;
	assert.equal((await measure(task, 10)).measurement.savedPerWeek, 40);
	await assert.rejects(send('project.blueprint.expand', { taskId: task.id, confirmed: false }), { code: 'E_INVALID_STATE' });
	await expand(task);
	assert.equal(view().blueprint.stage, 'rerun');
	assert.deepEqual(view().agents.map((member) => member.id), [lead, executor, qa]);
	task = (await send('project.blueprint.start', { taskId: task.id, manualMinutes: 9, sample: 'a different sample' })).task;
	assert.deepEqual(task.blueprintRun, launch);
	assert.equal(task.qaRequired, true);
	task = (await send('task.claim', taskOperations(task), executor)).task;
	task = await submit(task, 'Independently accepted draft');
	assert.deepEqual(planWakes(state(), { event: runtime.ledger.events.at(-1) }).map((plan) => plan.memberId), [qa]);
	await assert.rejects(accept(task, lead), { code: 'E_REVIEWER_NOT_ELIGIBLE' });
	task = (await accept(task, qa)).task;
	assert.equal((await measure(task, 7)).measurement.savedPerWeek, 52);
	const final = view().blueprint;
	assert.equal(final.stage, 'complete');
	assert.equal(final.v1Measurement.savedPerWeek, 40);
	runtime.close();
	runtime = await ProjectRuntime.open({ rootDir, projectId, workspacePath: rootDir });
	assert.deepEqual(view().blueprint, final);
	assert.equal(blueprintFingerprint(state().projects[projectId].blueprint), blueprintFingerprint(options.blueprint));
	assert.deepEqual(new Set(view().agents.map((member) => member.id)), new Set([lead, executor, qa]));
});

test('PMO advances one evidence-backed step at a time and respects manual mode, stops and approval', async (t) => {
	const rootDir = await mkdtemp(join(tmpdir(), 'ai-team-blueprint-pmo-'));
	const projectId = 'prj_blueprint_pmo';
	let runtime = await ProjectRuntime.open({ rootDir, projectId, workspacePath: rootDir, blueprint: buildTeamBlueprint(input) });
	t.after(async () => {
		runtime.close();
		await rm(rootDir, { recursive: true, force: true });
	});
	const send = (type, payload = {}, memberId = HUMAN_ID) => runtime.service.dispatch({
		type, payload, actor: { kind: memberId === HUMAN_ID ? 'human' : 'agent', memberId }, projectId,
	});
	const advance = () => runtime.service.autoAdvanceBlueprint(projectId);
	const view = () => runtime.service.bootstrap(projectId).blueprint;
	const review = async (task, reviewer) => {
		const claimed = (await send('task.claim', { taskId: task.id, expectedRevision: task.revision }, executor)).task;
		const submitted = (await send('task.submit', {
			taskId: task.id, expectedRevision: claimed.revision, summary: 'Verified the claims in the sample', evidence: [{ kind: 'text', value: 'First line of the sample' }],
		}, executor)).task;
		assert.equal(await advance(), null);
		return (await send('task.accept', { taskId: task.id, expectedRevision: submitted.revision, checks: checksFor(submitted) }, reviewer)).task;
	};

	assert.equal(await advance(), null);
	await send('project.pmo.update', { pmoAuto: false });
	const sample = { sample: 'First line of the sample', manualMinutes: 20 };
	await send('project.blueprint.prepare', sample);
	assert.equal(await advance(), null);
	assert.equal(view().samplePrepared, true);
	assert.equal(Object.keys(runtime.service.state.tasks).length, 0);
	await send('project.runState', { runState: 'stopped' });
	await send('project.pmo.update', { pmoAuto: true });
	runtime.close();
	runtime = await ProjectRuntime.open({ rootDir, projectId, workspacePath: rootDir });
	assert.equal(await advance(), null);
	assert.equal(view().samplePrepared, true);
	await send('project.runState', { runState: 'running' });
	const { item } = await send('decision.request', { title: 'Waiting for external approval', questions: ['Confirm whether to send to the customer'] }, lead);
	assert.equal(await advance(), null);
	assert.deepEqual(await runtime.service.autoAnswerDecisions(projectId), []);
	await send('decision.answer', { itemId: item.id, answers: [{ id: 'q1', value: 'Keep draft' }] });
	const dispatched = (await Promise.all([advance(), advance()])).filter(Boolean);
	assert.equal(dispatched.length, 1);
	const first = dispatched[0].task;
	assert.deepEqual(first.blueprintRun, sample);
	await assert.rejects(send('project.blueprint.recordTime', { taskId: first.id, humanMinutes: 0 }, lead), { code: 'E_UNAUTHORIZED' });

	await review(first, lead);
	assert.equal((await advance()).confirmation.reviewerId, lead);
	assert.equal(view().humanMinutes, null);
	assert.equal(await advance(), null);
	assert.equal(runtime.service.state.members[qa], undefined);
	await send('project.blueprint.recordTime', { taskId: first.id, humanMinutes: 10 });
	assert.equal((await advance()).measurement.savedPerWeek, 40);
	assert.equal((await advance()).member.id, qa);
	const rerun = (await advance()).task;
	assert.equal(rerun.qaRequired, true);
	assert.deepEqual(rerun.blueprintRun, sample);
	await review(rerun, qa);
	assert.equal((await advance()).confirmation.reviewerId, qa);
	await send('project.blueprint.recordTime', { taskId: rerun.id, humanMinutes: 12 });
	assert.equal((await advance()).measurement.savedPerWeek, 32);
	assert.equal(view().stage, 'improve');
	assert.equal(await advance(), null);
	await send('project.blueprint.prepare', { taskId: rerun.id, adjustment: 'Simplify unnecessary manual review steps' });
	assert.match((await advance()).task.resultDefinition, /Simplify unnecessary manual review steps/);
	const events = runtime.ledger.events;
	assert.deepEqual(events.filter((event) => event.type === 'project/blueprint-evidence' && event.payload.kind === 'confirmation')
		.map((event) => [event.actor.kind, event.actor.memberId, event.payload.evidence.reviewerId]), [['system', 'mem_pmo', lead], ['system', 'mem_pmo', qa]]);
	assert.equal(events.filter((event) => event.type === 'task/created' && event.actor.memberId === 'mem_pmo').length, 3);
});
