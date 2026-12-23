import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLedger } from '../lib/ledger/writer.js';
import { TeamService } from '../lib/host/service.js';

const human = { kind: 'human', memberId: 'h1' };
const a1 = { kind: 'agent', memberId: 'a1' };
const a2 = { kind: 'agent', memberId: 'a2' };

test('TeamService blocks duplicate tasks and a second claim while QA is pending', async () => {
	const root = await mkdtemp(join(tmpdir(), 'ai-team-guards-'));
	const ledger = openLedger({ dir: join(root, 'ledger'), projectId: 'prj_guard', fsync: false });
	const service = new TeamService({ ledger });
	try {
		await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'h1', name: 'Human', kind: 'human' } });
		await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'a1', name: 'Executor', kind: 'agent' } });
		await service.dispatch({ type: 'member.bind', actor: human, payload: { memberId: 'a1', sessionId: 's1' } });
		await service.dispatch({ type: 'project.create', actor: human, payload: { workspacePath: process.cwd(), name: 'Guard', ownerId: 'a1' } });
		const first = await service.dispatch({
			type: 'task.create', actor: human, projectId: 'prj_guard',
			payload: { title: 'T1', resultDefinition: 'done', ownerId: 'a1', assigneeId: 'a1' },
		});
		const claimed = await service.dispatch({
			type: 'task.claim', actor: a1, projectId: 'prj_guard',
			payload: { taskId: first.task.id, expectedRevision: first.task.revision },
		});
		await service.dispatch({
			type: 'task.submit', actor: a1, projectId: 'prj_guard',
			payload: { taskId: first.task.id, expectedRevision: claimed.task.revision, summary: 'ok', evidence: ['e'] },
		});
		const second = await service.dispatch({
			type: 'task.create', actor: human, projectId: 'prj_guard',
			payload: { title: 'T2', resultDefinition: 'done', ownerId: 'a1', assigneeId: 'a1' },
		});
		await assert.rejects(
			() => service.dispatch({ type: 'task.claim', actor: a1, projectId: 'prj_guard', payload: { taskId: second.task.id, expectedRevision: second.task.revision } }),
			(error) => error.code === 'E_CONFLICT' && error.message.includes('awaiting acceptance'),
		);
		await service.dispatch({
			type: 'task.accept', actor: human, projectId: 'prj_guard',
			payload: { taskId: first.task.id, expectedRevision: service.state.tasks[first.task.id].revision, note: 'accepted' },
		});
		const claimedSecond = await service.dispatch({
			type: 'task.claim', actor: a1, projectId: 'prj_guard',
			payload: { taskId: second.task.id, expectedRevision: second.task.revision },
		});
		assert.equal(claimedSecond.task.status, 'in_progress');
		await assert.rejects(
			() => service.dispatch({ type: 'task.create', actor: human, projectId: 'prj_guard', payload: { title: 'T2', resultDefinition: 'done', ownerId: 'a1' } }),
			(error) => error.code === 'E_CONFLICT' && error.message.includes('same title'),
		);
		await assert.rejects(
			() => service.dispatch({ type: 'task.create', actor: human, projectId: 'prj_guard', payload: { title: 'QA', resultDefinition: 'done', ownerId: 'a1', qaRequired: true } }),
			(error) => error.code === 'E_INVALID_ARGUMENT' && error.message.includes('qaChecklist'),
		);
	} finally {
		ledger.close();
		await rm(root, { recursive: true, force: true });
	}
});

test('quick dispatch reuses only the same human request after concurrent retries and ledger reopen', async () => {
	const dir = await mkdtemp(join(tmpdir(), 'ai-team-quick-'));
	const projectId = 'prj_retry';
	const open = () => openLedger({ dir, projectId, fsync: false });
	let ledger = open();
	try {
		const service = new TeamService({ ledger });
		for (const id of ['h1', 'h2', 'a1']) {
			await service.dispatch({ type: 'member.add', actor: human, payload: { id, kind: id === 'a1' ? 'agent' : 'human', name: id } });
		}
		await service.dispatch({ type: 'project.create', actor: human, payload: { workspacePath: process.cwd(), name: 'Retry', ownerId: 'a1' } });
		const messages = [];
		ledger.onEvent = event => { if (event.type === 'stream/posted') messages.push(event.id); };
		const file = attachmentId => ({ type: 'file', attachment: { attachmentId, bytes: 24, name: 'input.txt' } });
		const payload = { body: 'Organize materials and review', attachments: [file('doc')] };
		const request = { type: 'stream.post', actor: human, projectId, correlationId: 'quick-retry', payload };
		const [first, second] = await Promise.all([service.dispatch(request), service.dispatch(structuredClone(request))]);
		assert.deepEqual(messages, [first.event.id], 'one event reaches the wake planner');
		assert.deepEqual(second, first);
		assert.equal(first.event.correlationId, request.correlationId);
		for (const edit of [{ body: 'Another matter' }, { attachments: [file('other')] }, { parentEventId: first.event.id }]) {
			await assert.rejects(service.dispatch({ ...request, payload: { ...payload, ...edit } }), { code: 'E_CONFLICT' });
		}
		await assert.rejects(service.dispatch({ ...request, projectId: 'prj_other' }));
		await assert.rejects(service.dispatch({ ...request, actor: { kind: 'human', memberId: 'a1' } }), { code: 'E_UNAUTHORIZED' });
		assert.deepEqual(messages, [first.event.id]);
		const another = await service.dispatch({ ...request, actor: { kind: 'human', memberId: 'h2' } });
		assert.notEqual(another.event.id, first.event.id);
		await service.dispatch({ ...request, correlationId: 'quick-new' });
		for (let i=0; i<2; i++) await service.dispatch({ ...request, correlationId: undefined });
		assert.equal(messages.length, 5, 'independent and ordinary messages with identical text are never merged');
		ledger.close();
		ledger = open();
		const retry = await new TeamService({ ledger }).dispatch({ ...request, payload: { attachments: [file('doc')], body: payload.body } });
		assert.deepEqual(retry, first, 'a retry is matched by its input, independent of object field order');
		assert.equal(ledger.state.stream.length, 5);
	} finally {
		ledger.close();
		await rm(dir, { recursive: true, force: true });
	}
});

test('TeamService drives a real ledger from project setup to accepted task and thread', async () => {
	const root = await mkdtemp(join(tmpdir(), 'ai-team-service-'));
	const ledger = openLedger({ dir: join(root, 'ledger'), projectId: 'prj_test', fsync: false });
	const service = new TeamService({ ledger });
	try {
		await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'h1', name: 'Human', kind: 'human' } });
		await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'a1', name: 'Shenzhou', kind: 'agent', role: 'Architect' } });
		await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'a2', name: 'Linlan', kind: 'agent', role: 'QA Acceptor' } });
		const bound = await service.dispatch({
			type: 'member.bind',
			actor: human,
			payload: { memberId: 'a1', sessionId: 'session-a1' },
		});
		assert.equal(bound.member.status, 'running');
		assert.equal(service.state.members.a1.sessionId, 'session-a1');
		assert.equal(service.state.members.a1.status, 'running');
		await service.dispatch({
			type: 'project.create',
			actor: human,
			payload: { name: 'Main-Dev', goal: 'Clean up the regressions', ownerId: 'a1', workspacePath: process.cwd() },
		});
		await service.bindHostSession('session-host');
		assert.equal(service.state.hostSessionId, 'session-host');
		await service.dispatch({ type: 'project.owner.update', actor: human, projectId: 'prj_test', payload: { ownerMemberId: 'a1', reason: 'Lead' } });
		assert.equal(service.state.projects.prj_test.ownerMemberId, 'a1');
		const stream = await service.dispatch({ type: 'stream.post', actor: human, projectId: 'prj_test', payload: { body: 'Clean up the regressions' } });
		assert.equal(stream.entry.body, 'Clean up the regressions');
		assert.equal(service.state.stream.at(-1).body, 'Clean up the regressions');
		const config = await service.dispatch({
			type: 'member.config.update',
			actor: human,
			projectId: 'prj_test',
			payload: { memberId: 'a1', patch: { provider: 'p1', model: 'm1', maxTokens: 4096 }, reason: 'default model' },
		});
		assert.equal(config.config.model, 'm1');
		assert.equal(config.config.configVersion, 1);
		assert.equal(service.state.members.a1.config.model, 'm1');
		await assert.rejects(
			() => service.dispatch({ type: 'member.config.update', actor: a1, projectId: 'prj_test', payload: { memberId: 'a1', patch: { model: 'm2' } } }),
			(error) => error.code === 'E_UNAUTHORIZED',
		);
		const leadUpdate = await service.dispatch({
			type: 'member.config.update',
			actor: a1,
			projectId: 'prj_test',
			payload: { memberId: 'a2', patch: { provider: 'p2', model: 'm2' }, reason: 'Lead fallback' },
		});
		assert.equal(leadUpdate.config.model, 'm2');

		const failure = await service.recordMemberFailure('a2', {
			category: 'rate_limit', attempt: 1, retryable: true, provider: 'p2', model: 'm2', nextAction: 'retry',
		});
		assert.equal(failure.member.status, 'idle');
		assert.equal(service.state.members.a2.lastFailure.category, 'rate_limit');
		const recovered = await service.recordMemberRecovery('a2', 2, { model: 'm2' });
		assert.equal(recovered.member.status, 'running');
		assert.equal(service.state.members.a2.status, 'running');
		const authFailure = await service.recordMemberFailure('a2', {
			category: 'auth', attempt: 1, retryable: false, provider: 'p2', model: 'm2', nextAction: 'stop', message: 'invalid key',
		});
		assert.equal(authFailure.member.status, 'failed');
		assert.ok(authFailure.inboxItem !== null);
		const decisions = Object.values(service.state.inbox).filter((item) => item.requiresDecision);
		assert.equal(decisions.length, 1);
		assert.equal(decisions[0].ref.memberId, 'a2');
		await service.recordMemberRecovery('a2', 1, { model: 'm2' });

		const created = await service.dispatch({
			type: 'task.create',
			actor: human,
			projectId: 'prj_test',
			payload: { title: 'Fix the login regression', resultDefinition: 'All gates green', ownerId: 'a1' },
		});
		assert.equal(created.task.status, 'pending');
		const taskId = created.task.id;
		const claimed = await service.dispatch({
			type: 'task.claim',
			actor: a1,
			projectId: 'prj_test',
			payload: { taskId, expectedRevision: created.task.revision },
		});
		assert.equal(claimed.task.status, 'in_progress');
		const submitted = await service.dispatch({
			type: 'task.submit',
			actor: a1,
			projectId: 'prj_test',
			payload: {
				taskId,
				expectedRevision: claimed.task.revision,
				summary: 'Fixed',
				evidence: [{ kind: 'path', value: 'test.log' }],
			},
		});
		assert.equal(submitted.task.status, 'pending_acceptance');

		const posted = await service.dispatch({
			type: 'thread.post',
			actor: a2,
			projectId: 'prj_test',
			payload: { taskId, baseSeq: 0, body: 'I will re-run the gates first.' },
		});
		assert.equal(posted.thread.headSeq, 1);
		assert.equal(service.state.threads[taskId].headSeq, 1);
		const mention = await service.dispatch({
			type: 'thread.post',
			actor: a2,
			projectId: 'prj_test',
			payload: { taskId, baseSeq: 1, body: 'Human decision needed: whether to expand scope.' },
		});
		assert.equal(mention.entry.authorId, 'a2');
		assert.equal(
			Object.values(service.state.inbox ?? {}).some((item) => item.memberId === 'h1' && item.ref?.taskId === taskId && item.ref?.entrySeq === mention.entry.seq),
			false,
		);
		assert.equal(await service.backfillHumanMentions(), 0);
		const decision = await service.dispatch({
			type: 'decision.request',
			actor: a1,
			projectId: 'prj_test',
			payload: { title: 'Needs a decision', taskId, questions: [{ text: 'Scope?', options: ['A', 'B'] }, 'When?'] },
		});
		assert.equal(decision.item.ref.questions.length, 2);
		assert.equal(decision.item.ref.questions[0].options.length, 2);
		const answered = await service.dispatch({
			type: 'decision.answer',
			actor: human,
			projectId: 'prj_test',
			payload: { itemId: decision.item.id, answers: [{ id: 'q1', value: 'A' }, { id: 'q2', value: 'This week' }] },
		});
		assert.equal(answered.item.state, 'resolved');
		assert.match(answered.entry.body, /Scope\?: A/);

		const accepted = await service.dispatch({
			type: 'task.accept',
			actor: a2,
			projectId: 'prj_test',
			payload: { taskId, expectedRevision: submitted.task.revision, note: 'Gate re-run passed' },
		});
		assert.equal(accepted.task.status, 'done');
		assert.equal(service.state.tasks[taskId].status, 'done');
		assert.equal(service.state.tasks[taskId].reviewerId, 'a2');

		const boot = service.bootstrap('prj_test', taskId);
		assert.equal(boot.projects.length, 1);
		assert.equal(boot.projects[0].name, 'Main-Dev');
		assert.equal(boot.tasks.length, 1);
		assert.equal(boot.tasks[0].status, 'done');
		assert.equal(boot.thread.headSeq, 3);
		assert.equal(boot.threads[taskId].headSeq, 3);
		assert.equal(boot.agents.length, 2);

		const converted = await service.dispatch({
			type: 'task.convert',
			actor: human,
			projectId: 'prj_test',
			payload: {
				sourceEventIds: [posted.entry.eventId ?? 'str_1'],
				title: 'Add one regression evidence item',
				doneCriteria: 'Evidence in Thread',
				ownerId: 'a1',
			},
		});
		assert.equal(converted.task.originRefs.length, 1);
		assert.equal(service.state.tasks[converted.task.id].originRefs.length, 1);
		assert.deepEqual(service.state.followers, {});

		const failed = await service.dispatch({ type: 'member.fail', actor: human, payload: { memberId: 'a2', reason: 'session lost' } });
		assert.equal(failed.member.status, 'failed');
		assert.equal(service.state.members.a2.failure, 'session lost');
		const retired = await service.dispatch({ type: 'member.retire', actor: human, payload: { memberId: 'a2' } });
		assert.equal(retired.member.status, 'retired');
		assert.equal(service.state.members.a2.status, 'retired');
	} finally {
		ledger.close();
		await rm(root, { recursive: true, force: true });
	}
});

test('command validation rejects duplicate ids, forged assignees, missing workspaces and cross-member acks', async () => {
	const root = await mkdtemp(join(tmpdir(), 'ai-team-validation-'));
	const ledger = openLedger({ dir: join(root, 'ledger'), projectId: 'prj_val', fsync: false });
	const service = new TeamService({ ledger });
	const rejects = (promise, code) => assert.rejects(promise, (error) => error.code === code);
	try {
		await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'h1', name: 'Human', kind: 'human' } });
		await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'a1', name: 'Executor', kind: 'agent' } });

		// A duplicate id would overwrite the existing member (losing sessionId/config)
		await rejects(service.dispatch({ type: 'member.add', actor: human, payload: { id: 'a1', name: 'Impostor' } }), 'E_CONFLICT');
		// A non-string id would be dropped by fold while still returning success
		await rejects(service.dispatch({ type: 'member.add', actor: human, payload: { id: 5, name: 'Number' } }), 'E_INVALID_ARGUMENT');
		// An out-of-enum status disagrees with the projection
		await rejects(service.dispatch({ type: 'member.add', actor: human, payload: { id: 'a9', name: 'Strange state', status: 'bogus' } }), 'E_INVALID_ARGUMENT');

		// Validate the workspace before the first create: the project does not exist yet, so the workspace check is reachable.
		await rejects(
			service.dispatch({ type: 'project.create', actor: human, payload: { name: 'V3', ownerId: 'a1', workspacePath: 'Z:/definitely-not-here-audit' } }),
			'E_INVALID_ARGUMENT',
		);
		await service.dispatch({ type: 'project.create', actor: human, payload: { workspacePath: process.cwd(), name: 'V', ownerId: 'a1' } });
		// A ledger's projectId is fixed; another create must conflict rather than overwrite the project
		await rejects(service.dispatch({ type: 'project.create', actor: human, payload: { workspacePath: process.cwd(), name: 'V2', ownerId: 'a1' } }), 'E_CONFLICT');

		const task = await service.dispatch({
			type: 'task.create', actor: human, projectId: 'prj_val',
			payload: { title: 'T', resultDefinition: 'done', ownerId: 'a1' },
		});
		// A ghost assignee would make real members' claims always hit E_ALREADY_CLAIMED
		await rejects(
			service.dispatch({ type: 'task.assign', actor: human, projectId: 'prj_val', payload: { taskId: task.task.id, expectedRevision: task.task.revision, assigneeId: 'ghost' } }),
			'E_INVALID_ARGUMENT',
		);

		const decision = await service.dispatch({
			type: 'decision.request', actor: human, projectId: 'prj_val',
			payload: { title: 'Which option', questions: [{ id: 'q1', text: 'Go with A or B?' }] },
		});
		const itemId = decision.item?.id ?? decision.id;
		assert.equal(typeof itemId, 'string');
		// Members cannot resolve the Human's decision items
		await rejects(
			service.dispatch({ type: 'inbox.ack', actor: a1, projectId: 'prj_val', payload: { itemId, disposition: 'done' } }),
			'E_UNAUTHORIZED',
		);
		// With the right owner, ack succeeds and the decision enters the projection
		const acked = await service.dispatch({
			type: 'inbox.ack', actor: human, projectId: 'prj_val',
			payload: { itemId, disposition: 'done', decision: { answers: [{ id: 'q1', value: 'A' }], note: '' } },
		});
		assert.equal(acked.item.state, 'resolved');
		assert.deepEqual(service.state.inbox[itemId].decision.answers, [{ id: 'q1', value: 'A' }]);
	} finally {
		ledger.close?.();
		await rm(root, { recursive: true, force: true });
	}
});

test('member.config.update cannot widen its own allow-list', async () => {
	const root = await mkdtemp(join(tmpdir(), 'ai-team-policy-'));
	const ledger = openLedger({ dir: join(root, 'ledger'), projectId: 'prj_pol', fsync: false });
	const service = new TeamService({ ledger, memberConfigPolicy: { allowedModels: ['m1'] } });
	try {
		await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'h1', name: 'Human', kind: 'human' } });
		await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'a1', name: 'Executor', kind: 'agent' } });
		await service.dispatch({ type: 'project.create', actor: human, payload: { workspacePath: process.cwd(), name: 'P', ownerId: 'a1' } });
		await assert.rejects(
			() => service.dispatch({ type: 'member.config.update', actor: human, projectId: 'prj_pol', payload: { memberId: 'a1', patch: { model: 'm2' } } }),
			(error) => error.code === 'E_CONFIG_POLICY',
		);
		// Key regression: an embedded policy in the request cannot widen the allow-list
		await assert.rejects(
			() => service.dispatch({
				type: 'member.config.update', actor: human, projectId: 'prj_pol',
				payload: { memberId: 'a1', patch: { model: 'm2' }, policy: { allowedModels: ['m1', 'm2'] } },
			}),
			(error) => error.code === 'E_CONFIG_POLICY',
		);
	} finally {
		ledger.close?.();
		await rm(root, { recursive: true, force: true });
	}
});

test('bootstrap rejects an unknown project and every decision question must be answered', async () => {
	const root = await mkdtemp(join(tmpdir(), 'ai-team-bootstrap-'));
	const ledger = openLedger({ dir: join(root, 'ledger'), projectId: 'prj_boot', fsync: false });
	const service = new TeamService({ ledger });
	try {
		await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'h1', name: 'Human', kind: 'human' } });
		await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'a1', name: 'Executor', kind: 'agent' } });
		await service.dispatch({ type: 'project.create', actor: human, payload: { workspacePath: process.cwd(), name: 'B', ownerId: 'a1' } });

		// Same rule as board/quadrants: an unknown projectId must error rather than return an empty shell
		assert.throws(() => service.bootstrap('nope'), (error) => error.code === 'E_NOT_FOUND');

		const decision = await service.dispatch({
			type: 'decision.request', actor: human, projectId: 'prj_boot',
			payload: { title: 'Two questions', questions: [{ id: 'q1', text: 'A or B?' }, { id: 'q2', text: 'When?' }] },
		});
		const itemId = decision.item?.id ?? decision.id;
		assert.equal(typeof itemId, 'string');

		await assert.rejects(
			() => service.dispatch({
				type: 'decision.answer', actor: human, projectId: 'prj_boot',
				payload: { itemId, answers: [{ id: 'q1', value: 'A' }] },
			}),
			(error) => error.code === 'E_INVALID_ARGUMENT' && /missing: q2/.test(error.message),
		);
		await assert.rejects(
			() => service.dispatch({
				type: 'decision.answer', actor: human, projectId: 'prj_boot',
				payload: { itemId, answers: [{ id: 'q1', value: 'A' }, { id: 'q2', value: 'Now' }, { id: 'q9', value: '?' }] },
			}),
			(error) => error.code === 'E_INVALID_ARGUMENT' && /unknown question/.test(error.message),
		);
		const answered = await service.dispatch({
			type: 'decision.answer', actor: human, projectId: 'prj_boot',
			payload: { itemId, answers: [{ id: 'q1', value: 'A' }, { id: 'q2', value: 'Now' }] },
		});
		assert.equal(answered.item.state, 'resolved');
	} finally {
		ledger.close?.();
		await rm(root, { recursive: true, force: true });
	}
});

test('bootstrap stream entries carry the author name the client renders', async () => {
	const root = await mkdtemp(join(tmpdir(), 'ai-team-stream-'));
	const ledger = openLedger({ dir: join(root, 'ledger'), projectId: 'prj_stream', fsync: false });
	const service = new TeamService({ ledger });
	try {
		await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'h1', name: 'Human', kind: 'human' } });
		await service.dispatch({ type: 'project.create', actor: human, payload: { name: 'S', ownerId: 'h1', workspacePath: root } });
		await service.dispatch({ type: 'stream.post', actor: human, projectId: 'prj_stream', payload: { body: 'Hello' } });
		const boot = service.bootstrap('prj_stream');
		const last = boot.stream[boot.stream.length - 1];
		assert.equal(last.body, 'Hello');
		// The client reads item.author; the ledger only has authorId, so the projection must fill it in, otherwise the author is always "—".
		// The client reads an object contract: { kind, name }\n		assert.equal(last.author.name, 'Human');\n		assert.equal(last.author.kind, 'human');
	} finally {
		ledger.close?.();
		await rm(root, { recursive: true, force: true });
	}
});
