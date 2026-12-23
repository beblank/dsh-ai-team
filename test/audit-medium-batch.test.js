import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LedgerWriter, openLedger } from '../lib/ledger/writer.js';
import { recoverCheckpoint } from '../lib/ledger/checkpoint.js';
import { applyEvent, initialState } from '../lib/ledger/fold.js';
import { TeamService } from '../lib/host/service.js';
import { formatSkillCatalog } from '../lib/runtime/skill-catalog.js';
import { scoreSkillRubric } from '../lib/skillopt/rubric.js';
import { readJob, writeJob } from '../lib/skillopt/jobs.js';
import { aggregatePeople } from '../lib/host/people-view.js';
import { nextRequestAttempt } from '../lib/runtime/failure-policy.js';
import { loadSkillContext } from '../lib/runtime/skill-loader.js';
import { installDiagSink } from '../lib/diaglog.js';

const human = { kind: 'human', memberId: 'mem_human' };

async function makeService(t, workspacePath = undefined) {
	const root = mkdtempSync(join(tmpdir(), 'aiteam-batch-'));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	// A project must have a workspace (enforced by the server); default to a real temp directory.
	const projectWorkspace = workspacePath === undefined ? join(root, 'ws') : workspacePath;
	if (projectWorkspace !== '') mkdirSync(projectWorkspace, { recursive: true });
	const ledger = openLedger({ dir: join(root, 'ledger'), projectId: 'prj_b', fsync: false });
	const service = new TeamService({ ledger });
	t.after(() => ledger.close?.());
	await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'mem_human', name: 'Human', kind: 'human' } });
	await service.dispatch({ type: 'project.create', actor: human, payload: { name: 'B', ownerId: 'mem_human', workspacePath: projectWorkspace } });
	return { service, root };
}

test('changing the project owner moves both ownerId and ownerMemberId', async (t) => {
	const { service } = await makeService(t);
	await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'mem_lead', name: 'Lead', kind: 'agent', role: 'PMO Lead' } });
	await service.dispatch({ type: 'project.owner.update', actor: human, projectId: 'prj_b', payload: { ownerMemberId: 'mem_lead' } });
	const project = service.state.projects.prj_b;
	assert.equal(project.ownerMemberId, 'mem_lead');
	// If ownerId stays on the former owner, isLead's OR check would let the former owner keep lead permission.
	assert.equal(project.ownerId, 'mem_lead');
});

test('skill catalog drops skills whose invocation.modelInvocable is false', async () => {
	const skills = {
		async list() {
			return [
				{ name: 'usable', description: 'ok', invocation: { modelInvocable: true, userInvocable: true } },
				{ name: 'human-only', description: 'hidden', invocation: { modelInvocable: false, userInvocable: true } },
			];
		},
	};
	const text = await formatSkillCatalog(skills, { cwd: 'E:/x' });
	assert.match(text, /usable/);
	assert.doesNotMatch(text, /human-only/);
});

test('a Human acceptance cannot skip the QA checklist', async (t) => {
	const { service } = await makeService(t);
	await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'mem_a', name: 'A', kind: 'agent', role: 'Executor' } });
	await service.dispatch({
		type: 'task.create', actor: human, projectId: 'prj_b',
		payload: { title: 'With checklist', resultDefinition: 'done', ownerId: 'mem_human', assigneeId: 'mem_a', qaRequired: true, qaChecklist: ['Runs through', 'Has logs'] },
	});
	const taskId = Object.keys(service.state.tasks)[0];
	await service.dispatch({ type: 'task.claim', actor: { kind: 'agent', memberId: 'mem_a' }, projectId: 'prj_b', payload: { taskId } });
	await service.dispatch({ type: 'task.submit', actor: { kind: 'agent', memberId: 'mem_a' }, projectId: 'prj_b', payload: { taskId, summary: 'done', evidence: ['x'] } });
	// The Human is the only reviewer in the UI: zero checks must be rejected rather than accepting the card outright.
	await assert.rejects(
		() => service.dispatch({ type: 'task.accept', actor: human, projectId: 'prj_b', payload: { taskId, checks: [] } }),
		/QA checklist item not verified|every QA checklist/,
	);
});

test('rubric counting is not inflated by capture groups', () => {
	const text = ['fix', 'verify', 'regression'].map((line) => `- ${line}: (a)(b)`).join('\n');
	const baseline = scoreSkillRubric(text, { dim8: 5 });
	// If capture groups counted as hits, one pattern would be counted 3 times and dim3 would be inflated.
	assert.equal(baseline.dimensions.find((item) => item.id === 3).score <= 10, true);
});

test('writeJob lands atomically and leaves no temp file behind', (t) => {
	const dir = mkdtempSync(join(tmpdir(), 'aiteam-jobs-'));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	writeJob(dir, { id: 'job_1', state: 'judging', createdAt: 1 });
	const files = readdirSync(join(dir, '.skillopt-sleep', 'jobs')).sort();
	assert.deepEqual(files, ['job_1.json'], 'no .tmp file may survive');
	assert.equal(readJob(dir, 'job_1').state, 'judging');
	// The content must be complete JSON (a half-written file makes the next tick report conflict failed).
	assert.deepEqual(JSON.parse(readFileSync(join(dir, '.skillopt-sleep', 'jobs', 'job_1.json'), 'utf8')).id, 'job_1');
});

test('concurrent claims by one member cannot both land', async (t) => {
	const { service } = await makeService(t);
	await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'mem_a', name: 'A', kind: 'agent', role: 'Executor' } });
	for (const title of ['A', 'B']) {
		await service.dispatch({
			type: 'task.create', actor: human, projectId: 'prj_b',
			payload: { title, resultDefinition: 'done', ownerId: 'mem_human', assigneeId: 'mem_a' },
		});
	}
	const ids = Object.keys(service.state.tasks);
	// Concurrent claims of two cards: INV-05 allows a member to hold only one in_progress card at a time.
	const results = await Promise.allSettled(ids.map((taskId) => service.dispatch({
		type: 'task.claim', actor: { kind: 'agent', memberId: 'mem_a' }, projectId: 'prj_b', payload: { taskId },
	})));
	const fulfilled = results.filter((row) => row.status === 'fulfilled').length;
	const inProgress = Object.values(service.state.tasks).filter((task) => task.status === 'in_progress').length;
	assert.equal(fulfilled, 1, 'exactly one claim may succeed');
	assert.equal(inProgress, 1, 'and exactly one task may be in_progress');
});

test('a takeover does not enter claimHistory (INV-07)', async (t) => {
	const { service } = await makeService(t);
	await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'mem_a', name: 'A', kind: 'agent', role: 'Executor' } });
	await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'mem_b', name: 'B', kind: 'agent', role: 'Executor' } });
	await service.dispatch({
		type: 'task.create', actor: human, projectId: 'prj_b',
		payload: { title: 'T', resultDefinition: 'done', ownerId: 'mem_human', assigneeId: 'mem_a' },
	});
	const taskId = Object.keys(service.state.tasks)[0];
	await service.dispatch({ type: 'task.claim', actor: { kind: 'agent', memberId: 'mem_a' }, projectId: 'prj_b', payload: { taskId } });
	await service.dispatch({
		type: 'member.takeover', actor: human, projectId: 'prj_b',
		payload: { fromMemberId: 'mem_a', toMemberId: 'mem_b', reason: 'Replace member' },
	});
	const task = service.state.tasks[taskId];
	assert.equal(task.assigneeId, 'mem_b');
	// If the successor were written into claimHistory, isReviewCandidate would permanently exclude them from acceptance candidates.
	assert.deepEqual(task.claimHistory, ['mem_a'], 'only claim enters claimHistory');
	assert.equal(task.takeoverHistory.length, 1);
	assert.equal(task.takeoverHistory[0].to, 'mem_b');
});

test('a retired member can be neither failed nor re-failed by a late LLM error', async (t) => {
	const { service } = await makeService(t);
	await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'mem_a', name: 'A', kind: 'agent', role: 'Executor' } });
	await service.dispatch({ type: 'member.retire', actor: human, projectId: 'prj_b', payload: { memberId: 'mem_a' } });
	assert.equal(service.state.members.mem_a.status, 'retired');
	await assert.rejects(
		() => service.dispatch({ type: 'member.fail', actor: human, projectId: 'prj_b', payload: { memberId: 'mem_a', reason: 'x' } }),
		/retired/,
	);
	// A late LLM failure: ignore it; never overwrite retired with failed (otherwise member.bind could revive the member).
	await service.recordMemberFailure('mem_a', { category: 'auth', message: 'late' }, 'prj_b');
	assert.equal(service.state.members.mem_a.status, 'retired');
});

test('a done job is never overwritten by a later failure', (t) => {
	const dir = mkdtempSync(join(tmpdir(), 'aiteam-jobs2-'));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	writeJob(dir, { id: 'job_d', state: 'judging', createdAt: 1 });
	writeJob(dir, { id: 'job_d', state: 'done', createdAt: 1, decision: { verdict: 'keep' } });
	// Concurrent votes: a late verdict may try to overwrite done with failed, which must be rejected.
	writeJob(dir, { id: 'job_d', state: 'failed', createdAt: 1, error: 'late' });
	const job = readJob(dir, 'job_d');
	assert.equal(job.state, 'done');
	assert.equal(job.decision.verdict, 'keep');
});

test('request attempts are counted per request window, not per member lifetime', () => {
	const store = new Map();
	const t0 = 1_000_000;
	assert.equal(nextRequestAttempt(store, 's1', t0), 1);
	assert.equal(nextRequestAttempt(store, 's1', t0 + 1000), 2);
	assert.equal(nextRequestAttempt(store, 's1', t0 + 2000), 3);
	// Window expired -> new request, budget resets (otherwise historical member failures would exhaust it early)
	assert.equal(nextRequestAttempt(store, 's1', t0 + 11 * 60_000), 1);
	// Different sessions do not affect each other
	assert.equal(nextRequestAttempt(store, 's2', t0 + 3000), 1);
});

test('member skills are found across several skill roots', async (t) => {
	const root = mkdtempSync(join(tmpdir(), 'aiteam-skillroots-'));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const projectDsh = join(root, 'project', '.dsh');
	const userDsh = join(root, 'userdsh');
	const dataDir = join(root, 'data');
	mkdirSync(join(projectDsh, 'skills', 'proj-skill'), { recursive: true });
	writeFileSync(join(projectDsh, 'skills', 'proj-skill', 'SKILL.md'), '---\nname: proj-skill\ndescription: Project skill.\n---\nBody', 'utf8');
	mkdirSync(join(userDsh, 'skills'), { recursive: true });
	writeFileSync(join(userDsh, 'skills', 'user-skill.md'), 'User skill body', 'utf8');
	const text = await loadSkillContext({ skills: ['proj-skill', 'user-skill'] }, [projectDsh, userDsh, dataDir]);
	assert.match(text, /proj-skill/);
	assert.match(text, /User skill body/);
});

test('a member failure still escalates when that member has its own pending decision', async (t) => {
	const { service } = await makeService(t);
	await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'mem_a', name: 'A', kind: 'agent', role: 'Executor' } });
	// A submitted a decision itself (ref.memberId is the "requester")
	await service.dispatch({
		type: 'decision.request', actor: { kind: 'agent', memberId: 'mem_a' }, projectId: 'prj_b',
		payload: { title: "A's question", questions: [{ text: 'Which one?', options: ['A', 'B'] }] },
	});
	const result = await service.recordMemberFailure('mem_a', { category: 'auth', message: 'bad key' }, 'prj_b');
	// The same field name once caused this escalation to be swallowed by A's own decision item
	assert.notEqual(result?.inboxItem ?? null, null, 'fatal failure must still produce an escalation item');
	assert.equal(result.inboxItem.ref.kind, 'member_failure');
});

test('a malformed alias value cannot crash the people view', () => {
	const registry = [{ id: 'p1', name: 'P1' }];
	const runtimes = [{ id: 'p1', service: { state: { projects: { p1: {} }, members: { a: { id: 'm1', name: 'A', kind: 'agent', status: 'idle' } }, tasks: {} } } }];
	assert.equal(aggregatePeople(registry, runtimes, { aliases: { A: 5 } }).length, 1);
	assert.equal(aggregatePeople(registry, runtimes, { aliases: { A: true } }).length, 1);
});

test('an explicit unknown ownerId is rejected, and prototype keys do not count as Tasks', async (t) => {
	const { service } = await makeService(t);
	await assert.rejects(
		() => service.dispatch({ type: 'task.create', actor: human, projectId: 'prj_b', payload: { title: 'T', resultDefinition: 'd', ownerId: 'ghost' } }),
		/not a Team member/,
	);
	await assert.rejects(
		() => service.dispatch({ type: 'task.create', actor: human, projectId: 'prj_b', payload: { title: 'T2', resultDefinition: 'd', blockedBy: ['constructor'] } }),
		/blockedBy/,
	);
});

test('a deleted Task cannot be used as a dependency', async (t) => {
	const { service } = await makeService(t);
	await service.dispatch({ type: 'task.create', actor: human, projectId: 'prj_b', payload: { title: 'A', resultDefinition: 'd' } });
	const first = Object.keys(service.state.tasks)[0];
	await service.dispatch({ type: 'task.delete', actor: human, projectId: 'prj_b', payload: { taskId: first } });
	// Delete leaves a tombstone and the dependency check only recognizes done -> pointing at it stays blocked forever.
	await assert.rejects(
		() => service.dispatch({ type: 'task.create', actor: human, projectId: 'prj_b', payload: { title: 'B', resultDefinition: 'd', blockedBy: [first] } }),
		/can never complete/,
	);
});

test('project.repair is Human-only and rebuilds the projection', async (t) => {
	const { service } = await makeService(t);
	await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'mem_a', name: 'A', kind: 'agent', role: 'Executor' } });
	await assert.rejects(
		() => service.dispatch({ type: 'project.repair', actor: { kind: 'agent', memberId: 'mem_a' }, projectId: 'prj_b', payload: {} }),
		/only Human/,
	);
	const result = await service.dispatch({ type: 'project.repair', actor: human, projectId: 'prj_b', payload: {} });
	assert.equal(typeof result.stateLastSeq, 'number');
	assert.equal(result.stateLastSeq, service.state.lastSeq ?? result.stateLastSeq);
});

test('stepJob does not require vcs.backup and freezes a failed job', async (t) => {
	const { stepJob } = await import('../lib/skillopt/job-runner.js');
	const dir = mkdtempSync(join(tmpdir(), 'aiteam-runner-'));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const skillPath = join(dir, 'SKILL.md');
	writeFileSync(skillPath, 'before text', 'utf8');
	const job = {
		id: 'job_r1', state: 'generating', skillPath, skillName: 'demo',
		createdAt: Date.now(), outputStart: 0, generatorChildId: 'gen',
	};
	// The git adapter has no backup: calling it blindly raises TypeError and the job stays stuck until TTL.
	const deps = {
		now: () => Date.now(),
		readText: (file) => (file === skillPath ? 'before text' : ''),
		writeText: () => {},
		vcs: { kind: 'git' },
		diag: () => {},
		votes: 1,
		ensureParent: null,
		startChild: async () => ({ childId: 'judge_1' }),
	};
	// stepJob observes subagents through ctx.get(serviceName): pass a fake ctx that returns a generator session.
	const child = { status: 'idle', snapshotEvents: () => [{ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'after text' }] } } }] };
	const ctx = { get: (name) => (name === 'sessions' ? { get: (id) => (id === 'gen' ? child : undefined) } : undefined) };
	const result = await stepJob({ ctx, job, projectDir: dir, deps });
	assert.equal(result.job.backup ?? null, null, 'a vcs without backup() must not throw');
	assert.equal(result.job.before, 'before text');
	assert.ok(['judging', 'failed'].includes(result.job.state), 'unexpected state: ' + result.job.state);
});

test('PMO auto-answer skips a decision item that has no structured questions', async (t) => {
	const { service } = await makeService(t);
	await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'mem_a', name: 'A', kind: 'agent', role: 'Executor' } });
	// Escalation items from fatal failures have no questions: auto-answering would resolve them and the Human would never see them.
	await service.recordMemberFailure('mem_a', { category: 'auth', message: 'bad key' }, 'prj_b');
	const items = Object.values(service.state.inbox ?? {}).filter((item) => item.type === 'decision_required');
	assert.equal(items.length, 1);
	assert.equal(Array.isArray(items[0].ref?.questions), false);
	const answered = await service.autoAnswerDecisions('prj_b');
	assert.deepEqual(answered, []);
	assert.equal(service.state.inbox[items[0].id].state, 'unread', 'the escalation must stay for Human');
});

test('recoverCheckpoint can write the checkpoint it just replayed', async (t) => {
	const dir = mkdtempSync(join(tmpdir(), 'aiteam-ckpt-'));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const writer = new LedgerWriter({ dir, projectId: 'prj_c', fsync: false, lock: false });
	t.after(() => writer.close());
	writer.open();
	await writer.append({ type: 'project/created', payload: { name: 'P' }, actor: { kind: 'human', memberId: 'h' }, projectId: 'prj_c' });
	await writer.append({ type: 'member/added', payload: { id: 'm1', name: 'A', kind: 'agent' }, actor: { kind: 'human', memberId: 'h' }, projectId: 'prj_c' });
	// The save:true branch previously threw E_CHECKPOINT_STATE_MISMATCH when state.lastSeq and the watermark disagreed.
	const out = recoverCheckpoint({ dir, writer, stateVersion: 3, initialState: initialState(), apply: applyEvent, save: true });
	assert.equal(out.state.lastSeq, out.lastSeq);
	assert.equal(out.saved !== null, true);
});

test('a junction inside the workspace cannot smuggle an outside report file', async (t) => {
	const root = mkdtempSync(join(tmpdir(), 'aiteam-link-'));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const outside = join(root, 'outside');
	const workspace = join(root, 'ws');
	mkdirSync(outside, { recursive: true });
	mkdirSync(workspace, { recursive: true });
	writeFileSync(join(outside, 'report.md'), ['## 6. Decisions', '| # | Question | Recommendation | Blocker |', '|---|---|---|---|', '| 1 | Choose A or B? | A | None |'].join('\n'), 'utf8');
	try {
		symlinkSync(outside, join(workspace, 'link'), 'junction');
	} catch (error) {
		if (!['EPERM', 'EACCES'].includes(error.code)) throw error;
		t.skip('junction not permitted');
		return;
	}

	const { service } = await makeService(t, workspace);
	await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'mem_a', name: 'A', kind: 'agent', role: 'Executor' } });
	await service.dispatch({ type: 'task.create', actor: human, projectId: 'prj_b', payload: { title: 'T', resultDefinition: 'd' } });
	const taskId = Object.keys(service.state.tasks)[0];
	await service.dispatch({
		type: 'thread.post', actor: { kind: 'agent', memberId: 'mem_a' }, projectId: 'prj_b',
		payload: { taskId, baseSeq: 0, body: `The report is at ${join(workspace, 'link', 'report.md')}; please decide, Human.` },
	});
	// Lexically "inside the workspace" but realpath points outside: must reject, otherwise any path can be read.
	const created = await service.backfillHumanMentions(workspace);
	assert.equal(created, 0);
});

test('startReview hands the card id to the caller before sending the requests', async (t) => {
	const { startReview } = await import('../lib/skillopt/review-runner.js');
	const cards = [];
	const service = {
		state: { members: { rev: { id: 'rev', name: 'Pingshenguan', kind: 'agent', role: 'Reviewer', status: 'idle' } } },
		async dispatch(command) {
			if (command.type === 'task.create') {
				return { task: { id: 'card_x' } };
			}
			if (command.type === 'member.message') {
				// Key assertion: when delivering a message, the caller must already have the card id
				assert.deepEqual(cards, ['card_x']);
				return { ok: true };
			}
			return { ok: true };
		},
		async addMember() { return { member: { id: 'rev' } }; },
	};
	const job = { id: 'job_1', skillName: 'demo', skillPath: 'x/SKILL.md', before: 'a', candidate: 'b' };
	const started = await startReview({
		service,
		projectRuntime: { id: 'prj_b' },
		job,
		actor: { kind: 'human', memberId: 'mem_human' },
		votes: 1,
		onCard: async (reviewTaskId) => { cards.push(reviewTaskId); },
	});
	assert.equal(started.reviewTaskId, 'card_x');
	// normalizeVoteCount raises 1 to 3: at least 3 votes (odd)
	assert.equal(started.orders.length, 3);
});

test('project.repair reports the accepted range and any seq gaps', async (t) => {
	const { service } = await makeService(t);
	const result = await service.dispatch({ type: 'project.repair', actor: human, projectId: 'prj_b', payload: {} });
	assert.ok(result.acceptedRange === null || typeof result.acceptedRange.to === 'number');
	assert.deepEqual(result.seqGaps, [], 'a healthy ledger has no gaps');
});

test('library failures reach the shared diagnostic sink and are written as .fail rows', async (t) => {	const dir = mkdtempSync(join(tmpdir(), 'aiteam-sink-'));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const rows = [];
	const remove = installDiagSink((row) => rows.push(row));
	t.after(() => remove());
	const { reportFail, isErrorEvent } = await import('../lib/diaglog.js');
	reportFail('job.overwrite.refused.fail', { jobId: 'j1', next: 'failed' }, '');
	assert.equal(rows.length, 1);
	assert.equal(rows[0].ev, 'job.overwrite.refused.fail');
	assert.equal(rows[0].jobId, 'j1');
	// The shipped default errors level keeps only .fail rows: library module failures must end with .fail to be visible.
	assert.equal(isErrorEvent(rows[0].ev), true);
	// No more writes after dispose
	remove();
	reportFail('job.overwrite.refused.fail', {}, '');
	assert.equal(rows.length, 1);
});
