// Team progress discipline: do not attach actions to clock times, do not call off early, do not let personalities grow without bound.
// Positive/negative examples all come from real il2c sessions (.ptc/rounds/r35, 7413 assistant replies; broad-rule false positives were excluded one by one).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { detectDeferral, deferralCorrection, registerTeamDiscipline, TEAM_DISCIPLINE_TEXT } from '../lib/runtime/deferral-guard.js';

test('default reporting leads with the result; engineering habits check a sample, look for counterexamples, change direction, and clean up', () => {
	for (const pattern of [/State the result in the first sentence/,/sample IDs/,/plain language/,/how big the impact is/,/manually check one known sample/,/counterexamples/,/two rounds without new evidence/,/the root/,/clean up only temporary files created in this session/]) {
		assert.match(TEAM_DISCIPLINE_TEXT, pattern);
	}
});
import { PERSONALITY_LIMIT, checkPersonality } from '../lib/domain/member-profile.js';
import { openLedger } from '../lib/ledger/writer.js';
import { TeamService } from '../lib/host/service.js';
import { planWakes, describeWake } from '../lib/host/waker.js';

const DEFERRALS = [
	'All six meeting opinions are injected into the loading surface, and the reviewer has agreed on a 03:17 natural phase decision point tonight (cron.log carries the 11-17 phase run => the nightly loop is fully closed; if there are still zero runs => escalate to the "delivery/trigger phase" recheck — I will also watch the result tomorrow morning).',
	'52h without runs because the 11-15 early-morning window Harness was offline and skipped runs, not because the entry went dead. Recovery shape=tonight natural phase, no manual fix needed.',
	'The two times on the books - tonight 03:17: nightly-loop natural phase decision point (reviewer on watch)',
	'After done I will leave a complete closing summary; you can read the conclusion directly tomorrow morning.',
	'Leave it for now and wait until 22:00 to run everything together.',
	'We will re-run it tonight and check the result.',
];

const NOT_DEFERRALS = [
	'Baiyan was woken at 23:03:05 and is re-checking right now.',
	'The wake was dispatched at 02:44:39 (#102).',
	'If there are no votes by 02:59 I will follow up by name.',
	'You do not need to watch at night; 268 wave card creation is normal rolling.',
	'The nightly loop has been stalled for about 52h (all three anchors frozen since 11-14).',
	'Board last tick at 11-16 03:05:01+08, 12min before the 03:17 trigger point.',
	'Under the single-tick commit closure rule the window converges — I will not intervene proactively.',
	'Check CI every 2 minutes, watch for at most 20 minutes, switch routes on timeout.',
];

test('detectDeferral catches actions hung on a clock time and ignores narration of past times', () => {
	for (const text of DEFERRALS) assert.notEqual(detectDeferral(text), null, `should flag: ${text}`);
	for (const text of NOT_DEFERRALS) assert.equal(detectDeferral(text), null, `should not flag: ${text}`);
	assert.equal(detectDeferral(''), null);
	assert.equal(detectDeferral(undefined), null);
	assert.match(detectDeferral(DEFERRALS[0]).phrase, /03:17 natural phase/);
});

test('the correction quotes the phrase and leaves an exit for a real clock dependency', () => {
	const text = deferralCorrection('03:17 natural phase decision point');
	assert.match(text, /03:17 natural phase decision point/);
	assert.match(text, /run it manually now/);
	assert.match(text, /real clock/);
});

function harness({ stopped = false } = {}) {
	const sections = [];
	const listeners = new Map();
	const diag = [];
	const team = new Map([['s-host', { projectId: 'prj', stopped }], ['s-member', { projectId: 'prj', stopped }]]);
	const guard = registerTeamDiscipline({
		systemPrompt: {
			section: (section) => { sections.push(section); return () => sections.splice(sections.indexOf(section), 1); },
			getSectionOrder: (name) => (name === 'TEAM_POLICY' ? 600 : 0),
		},
		on: (name, listener) => { listeners.set(name, listener); return () => listeners.delete(name); },
		teamProjectOf: (sessionId) => team.get(sessionId) ?? null,
		diag: { append: (row) => diag.push(row) },
		newId: () => 'm-1',
	});
	const agent = (id, parentSession) => {
		const steers = [];
		return { id, steers, steer: (message) => steers.push(message), session: { header: { parentSession } } };
	};
	const say = (sessionId, text, parentSession) => guard.observe({ id: sessionId, header: { parentSession } }, { type: 'assistant/message', data: { message: { content: [{ type: 'reasoning', text: 'Talk about it later tonight' }, { type: 'text', text }] } } });
	return { guard, sections, listeners, diag, agent, say };
}

test('the discipline section reaches team sessions only: the PMO host and members, not the Human chat', () => {
	const { sections, guard } = harness();
	assert.equal(sections.length, 1);
	const [section] = sections;
	assert.equal(section.order, 600);
	assert.equal(section.interpolate, false);
	assert.equal(section.text({ agent: { id: 's-host' } }), TEAM_DISCIPLINE_TEXT);
	assert.equal(section.text({ agent: { id: 's-member' } }), TEAM_DISCIPLINE_TEXT);
	assert.equal(section.text({ agent: { id: 's-someone-else' } }), '');
	assert.equal(section.text({}), '');
	// The first turn of member activation: the ledger has not recorded sessionId yet, so recognize it via the parent session (PMO host); PMO-spawned temporary subagents likewise.
	assert.equal(section.text({ agent: { id: 's-new-child', session: { header: { parentSession: 's-host' } } } }), TEAM_DISCIPLINE_TEXT);
	assert.equal(section.text({ agent: { id: 's-other-child', session: { header: { parentSession: 's-human-chat' } } } }), '');
	assert.match(TEAM_DISCIPLINE_TEXT, /attaching actions to clock times/);
	assert.match(TEAM_DISCIPLINE_TEXT, /Do not call off early/);
	guard.dispose();
	assert.equal(sections.length, 0, 'dispose removes the section');
});

test('completed work and explicit refusals to wait do not hide another clock deferral', () => {
	for (const report of [
		'Anchor check ran and the artifact is delivered; no need to wait for tomorrow morning.',
		'Do not wait until tomorrow morning; the machine already passed.',
		'No need to wait until tonight: the loop no longer burns any seat.',
		'On the lead side there is no need to wait until tonight for an executable increment; only events remain.',
		'No need to wait until 03:17; self-verification is complete.',
	]) assert.equal(detectDeferral(report), null, report);
	for (const plan of ['Anchor done; the next card will be verified tomorrow.', 'No new increment tonight; look at the results tomorrow morning.', 'Cannot avoid waiting until tomorrow morning.']) {
		assert.ok(detectDeferral(plan), plan);
	}
});

test('a team turn that ends on a clock deferral is steered once, in the same turn', async () => {
	const { listeners, diag, agent, say } = harness();
	const stopping = listeners.get('agent/turn-stopping');
	assert.equal(typeof stopping, 'function');
	const host = agent('s-host');
	say('s-host', DEFERRALS[0]);
	await stopping({ agent: host, turn: 7 });
	assert.equal(host.steers.length, 1);
	const [message] = host.steers;
	assert.equal(message.role, 'user');
	assert.deepEqual(message.source, { kind: 'ai-team' });
	assert.match(message.content[0].text, /03:17 natural phase/);
	assert.equal(diag.at(-1).ev, 'team.deferral.steered');
	// After the model responds and ends the same turn again: allow it (it may have stated a real clock dependency).
	await stopping({ agent: host, turn: 7 });
	assert.equal(host.steers.length, 1);
	// The next turn is evaluated again.
	await stopping({ agent: host, turn: 8 });
	assert.equal(host.steers.length, 2);
});

test('no steering without a deferral, outside the team, after turn/start resets, or when the project is stopped', async () => {
	const { listeners, guard, agent, say } = harness();
	const stopping = listeners.get('agent/turn-stopping');
	const member = agent('s-member');
	say('s-member', 'Step 5 is done; now running the final gate.');
	await stopping({ agent: member, turn: 1 });
	assert.equal(member.steers.length, 0);
	const outsider = agent('s-human-chat');
	say('s-human-chat', DEFERRALS[0]);
	await stopping({ agent: outsider, turn: 1 });
	assert.equal(outsider.steers.length, 0, 'the Human’s own chat is not governed');
	const child = agent('s-pmo-child', 's-host');
	say('s-pmo-child', DEFERRALS[0], 's-host');
	await stopping({ agent: child, turn: 1 });
	assert.equal(child.steers.length, 1, 'a subagent spawned by the PMO is team work too');
	say('s-member', DEFERRALS[0]);
	guard.observe({ id: 's-member' }, { type: 'turn/start' });
	await stopping({ agent: member, turn: 2 });
	assert.equal(member.steers.length, 0, 'a new turn forgets the previous reply');

	const stoppedTeam = harness({ stopped: true });
	const host = stoppedTeam.agent('s-host');
	stoppedTeam.say('s-host', DEFERRALS[0]);
	await stoppedTeam.listeners.get('agent/turn-stopping')({ agent: host, turn: 1 });
	assert.equal(host.steers.length, 0, 'a stopped project is not pushed to act');
});

test('SkillOpt one-shot children of the PMO get neither the discipline section nor a correction', async () => {
	// Real il2c run: the handoff answer subagent's question quoted the session text "tonight or tomorrow"; after a correction was inserted
	// it went off to call skillopt_status and its answer was invalidated.
	const { guard, sections, listeners, agent, say } = harness();
	const stopping = listeners.get('agent/turn-stopping');
	const [section] = sections;
	guard.observe({ id: 's-answer', header: { parentSession: 's-host' } }, { type: 'subagent/descriptor', data: { label: 'skillopt-reviewer-handoff-846de7a7f7d2943d' } });
	assert.equal(section.text({ agent: { id: 's-answer', session: { header: { parentSession: 's-host' } } } }), '');
	const answerer = agent('s-answer', 's-host');
	say('s-answer', DEFERRALS[0], 's-host');
	await stopping({ agent: answerer, turn: 1 });
	assert.equal(answerer.steers.length, 0);
	// The host registers directly at startup (insurance for when the descriptor event was not observed).
	guard.exempt('s-judge');
	const judge = agent('s-judge', 's-host');
	say('s-judge', DEFERRALS[0], 's-host');
	await stopping({ agent: judge, turn: 1 });
	assert.equal(judge.steers.length, 0);
	// Other PMO subagents remain governed as before.
	guard.observe({ id: 's-wave', header: { parentSession: 's-host' } }, { type: 'subagent/descriptor', data: { label: 'moyuan-tail267' } });
	assert.equal(section.text({ agent: { id: 's-wave', session: { header: { parentSession: 's-host' } } } }), TEAM_DISCIPLINE_TEXT);
});

test('a host without systemPrompt still gets the turn-stopping guard and records the gap', () => {
	const diag = [];
	const listeners = new Map();
	registerTeamDiscipline({ on: (name, listener) => { listeners.set(name, listener); return () => {}; }, teamProjectOf: () => null, diag: { append: (row) => diag.push(row) }, newId: () => 'x' });
	assert.equal(diag[0].ev, 'team.discipline.section.unavailable.fail');
	assert.equal(typeof listeners.get('agent/turn-stopping'), 'function');
});

test('personality is capped: evolve must rewrite, not append', async () => {
	assert.equal(checkPersonality('  Define results first, then split Tasks.  ').personality, 'Define results first, then split Tasks.');
	assert.equal(checkPersonality('').ok, false);
	const long = 'x'.repeat(PERSONALITY_LIMIT + 1);
	const verdict = checkPersonality(long);
	assert.equal(verdict.ok, false);
	assert.match(verdict.reason, /Rewrite the whole personality/);

	const root = await mkdtemp(join(tmpdir(), 'ai-team-personality-'));
	const ledger = openLedger({ dir: join(root, 'ledger'), projectId: 'prj_p', fsync: false });
	try {
		const human = { kind: 'human', memberId: 'h1' };
		const agent = { kind: 'agent', memberId: 'coder' };
		const service = new TeamService({ ledger });
		await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'h1', name: 'Human', kind: 'human' } });
		await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'lead', name: 'Moyuan', kind: 'agent', role: 'PMO Lead' } });
		await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'coder', name: 'Xuance', kind: 'agent', role: 'Engineer' } });
		await service.dispatch({ type: 'project.create', actor: human, payload: { workspacePath: process.cwd(), name: 'P', ownerId: 'lead' } });
		await assert.rejects(
			service.dispatch({ type: 'member.evolve', actor: agent, projectId: 'prj_p', payload: { personality: long } }),
			(error) => error.code === 'E_INVALID_ARGUMENT' && /limit is 600/.test(error.message),
		);
		await service.dispatch({ type: 'member.evolve', actor: agent, projectId: 'prj_p', payload: { personality: 'Read the result definition first, then act; back every conclusion with measured evidence.' } });
		assert.equal(service.state.members.coder.personality, 'Read the result definition first, then act; back every conclusion with measured evidence.');
		await assert.rejects(
			service.dispatch({ type: 'member.distill', actor: human, projectId: 'prj_p', payload: { memberId: 'coder', personality: long } }),
			(error) => error.code === 'E_INVALID_ARGUMENT',
		);

		// An already overlong personality (written before the upgrade): the retrospective prompt states the count and asks for a condensed rewrite.
		await service.dispatch({ type: 'member.profile.update', actor: human, projectId: 'prj_p', payload: { memberId: 'coder', personality: 'z'.repeat(2386) } });
		const created = await service.dispatch({ type: 'task.create', actor: human, projectId: 'prj_p', payload: { title: 'Sorting', resultDefinition: 'x', ownerId: 'lead', assigneeId: 'coder' } });
		const claimed = await service.dispatch({ type: 'task.claim', actor: agent, projectId: 'prj_p', payload: { taskId: created.task.id, expectedRevision: created.task.revision } });
		const submitted = await service.dispatch({ type: 'task.submit', actor: agent, projectId: 'prj_p', payload: { taskId: created.task.id, expectedRevision: claimed.task.revision, summary: 'ok', evidence: ['node t.js'] } });
		await service.dispatch({ type: 'task.accept', actor: human, projectId: 'prj_p', payload: { taskId: created.task.id, expectedRevision: submitted.task.revision } });
		const reflection = planWakes(service.state, { event: { type: 'task/accepted', payload: { taskId: created.task.id }, seq: service.state.lastSeq } }, {})
			.find((plan) => plan.reason === 'reflection_requested');
		const prompt = describeWake(reflection, service.state);
		assert.match(prompt, /Your personality is currently 2386 characters, over the 600-character limit/);
		assert.match(prompt, /rewrite the whole paragraph rather than append/);
	} finally {
		ledger.close();
		await rm(root, { recursive: true, force: true });
	}
});

test('the discipline section tells members that background jobs die with the turn, that PMO auto means no waiting for a go, and what plain language excludes', () => {
	// il2c 11-17: the lead started a background batch and ended the turn with "wait for the batch to finish, then continue"; 34ms after the turn ended the batch was torn down;
	// reports said "270 cards opened, waiting for the Human's order"; member profiles accumulated hundreds of code names like "knife/seat/announce/pat/leg".
	assert.match(TEAM_DISCIPLINE_TEXT, /Background tasks do not survive the turn/);
	assert.match(TEAM_DISCIPLINE_TEXT, /Do not end the turn to "wait for the batch to finish"/);
	assert.match(TEAM_DISCIPLINE_TEXT, /without waiting for the Human to order "start the next wave"/);
	assert.match(TEAM_DISCIPLINE_TEXT, /"knife", "seat", "pat", "leg", "announce"/);
	assert.match(TEAM_DISCIPLINE_TEXT, /personalities, and notes follow the same rules/);
});
