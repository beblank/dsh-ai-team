import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHostSessionGate } from '../lib/runtime/host-session-gate.js';

const HOST = 'session-team-host-1';
// The host's closing notification shape (real il2c 11-19 host log seq4568): summary sentence + "Its closing message:" + the closing report body.
const notice = (from, body = `${from}'s closing report`, stopReason = 'completed') => ({
	role: 'user',
	content: [
		{ type: 'text', text: 'Background subagent agent-316 finished and will do no further work unless you send it more.' },
		{ type: 'text', text: 'Its closing message:' },
		{ type: 'text', text: `\n\n${body}` },
	],
	source: { kind: 'subagent-settled', form: 'notice', summary: 'Background subagent agent-316 finished and will do no further work unless you send it more.', stopReason, senderSessionId: from },
});
const say = (text) => ({ role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } });
const fromMember = (from, text) => ({ role: 'user', content: [{ type: 'text', text: 'Agent agent-6 sent a message: ' }, { type: 'text', text }], source: { kind: 'agent-message', form: 'relay', senderSessionId: from } });
const context = { role: 'user', content: [{ type: 'text', text: '<system-reminder>…' }], source: { kind: 'runtime-context' } };
const agentOf = (id, events = []) => ({ id, session: { header: { id }, snapshotEvents: () => events } });
const collect = async (stream) => { const chunks = []; for await (const chunk of stream) chunks.push(chunk); return chunks; };
const MODEL = Symbol('model');

function gate({ humanFails = false, memberFails = false } = {}) {
	const rows = [];
	const hooks = [];
	const forwardedHuman = [];
	const members = [];
	const g = registerHostSessionGate({
		on: (name, listener) => { hooks.push(name); return () => hooks.splice(hooks.indexOf(name), 1); },
		isHostSession: (id) => (id === HOST ? { projectId: 'prj_1' } : null),
		forwardHuman: async (projectId, text, attachments) => {
			if (humanFails) throw new Error('ledger closed');
			forwardedHuman.push(attachments.length > 0 ? [projectId, text, attachments] : [projectId, text]);
		},
		forwardMember: async (projectId, from, text) => {
			if (memberFails) throw new Error('no member');
			members.push([projectId, from, text]);
		},
		memberOf: (projectId, from) => ({ 'mem-a': { name: 'Moyuan', avatarUrl: 'C:/Users/me/.dsh/ai-team/avatars/ab12.svg' }, 'mem-b': { name: 'Xuance' } })[from] ?? null,
		diag: { append: (row) => rows.push(row) },
	});
	const run = (payload) => g.preStep(payload, () => Promise.resolve({ kind: 'enter', messages: payload.messages }));
	return { g, rows, hooks, human: forwardedHuman, members, run };
}

test('a host turn woken by member-settled notices shows each full closing report without a model request (il2c 11-19)', async () => {
	// il2c 11-17: the host woke on "subagent finished" notices and acted as the PMO itself (so the host model must not run);
	// il2c 11-19: after rejecting it, the host session was left with a row of "completed in 1s" notes and all the members' closing reports were lost.
	const { g, rows, hooks, human, members, run } = gate();
	assert.deepEqual(hooks, ['agent/pre-step', 'llm/stream']);
	const long = `## Six-way PMO escalation/inspection disposition report\n\n${'Per-card decision.'.repeat(2000)}\n| Card | Decision |\n|---|---|\n| #119 | Xuance restart |`;
	const decision = await run({ agent: agentOf(HOST), messages: [notice('mem-a', long), notice('mem-b'), context], turn: 7, step: 1 });
	assert.equal(decision.kind, 'enter');
	assert.equal(decision.messages.length, 3, 'new notices and runtime context enter the step as usual, and notices land in the host session');
	assert.deepEqual([human, members], [[], []]);
	assert.deepEqual(rows.map((row) => [row.ev, row.notices, row.replays]), [['host.turn.report', 2, 0]]);
	let modelCalled = false;
	const chunks = await collect(g.llmStream({ sessionId: HOST, messages: [] }, () => { modelCalled = true; return MODEL; }));
	assert.equal(modelCalled, false, 'no model request in this step');
	const text = chunks.filter((chunk) => chunk.type === 'text-delta').map((chunk) => chunk.text).join('');
	assert.equal(text, `![Moyuan](<C:/Users/me/.dsh/ai-team/avatars/ab12.svg>) **Moyuan** closing report (completed)\n\n${long}\n\n---\n\n**Xuance** closing report (completed)\n\nmem-b's closing report`, 'full closing report, not truncated');
	assert.deepEqual(chunks.at(-2), { type: 'block-end', index: 0, block: { type: 'text', text } });
	assert.deepEqual(chunks.at(-1), { type: 'finish', reason: { kind: 'stop' } });
	// The short-circuit is one-shot: the next call for the same session, other sessions, and auxiliary calls (compaction etc. with purpose) all go to the model as usual.
	assert.equal(g.llmStream({ sessionId: HOST }, () => MODEL), MODEL);
	g.dispose();
	assert.deepEqual(hooks, []);
});

test('notices replayed after a host restart are not shown again; a turn with only replays is rejected (il2c 11-19: 31 of 133)', async () => {
	const { g, rows, run } = gate();
	const earlier = notice('mem-a', '#124 submitted');
	const logged = [{ type: 'user/message', data: { role: 'user', content: earlier.content, source: earlier.source } }];
	const replayOnly = await run({ agent: agentOf(HOST, logged), messages: [notice('mem-a', '#124 submitted')], turn: 8, step: 1 });
	assert.equal(replayOnly.kind, 'reject');
	assert.deepEqual(rows.map((row) => [row.ev, row.notices, row.replays]), [['host.turn.blocked', 1, 1]]);
	const mixed = await run({ agent: agentOf(HOST, logged), messages: [notice('mem-a', '#124 submitted'), notice('mem-b', 'New report'), notice('mem-b', 'New report')], turn: 9, step: 1 });
	assert.equal(mixed.messages.length, 1, 'one copy per identical text in the same batch');
	const text = (await collect(g.llmStream({ sessionId: HOST }, () => MODEL))).find((chunk) => chunk.type === 'text-delta').text;
	assert.equal(text, '**Xuance** closing report (completed)\n\nNew report');
});

test('member lookup may be async (avatar library sync); if it throws the report still shows, headed by the subagent label', async () => {
	const rows = [];
	const g = registerHostSessionGate({
		isHostSession: () => ({ projectId: 'prj_1' }),
		forwardHuman: async () => {},
		forwardMember: async () => {},
		memberOf: async (projectId, from) => { if (from === 'bad') throw new Error('catalog broken'); return { name: 'Qinglan', avatarUrl: 'C:/a/Qinglan.svg' }; },
		diag: { append: (row) => rows.push(row) },
	});
	await g.preStep({ agent: agentOf(HOST), messages: [notice('ok', 'A'), notice('bad', 'B')], turn: 1, step: 1 }, () => Promise.resolve({ kind: 'enter', messages: [notice('ok', 'A'), notice('bad', 'B')] }));
	const text = (await collect(g.llmStream({ sessionId: HOST }, () => MODEL))).find((chunk) => chunk.type === 'text-delta').text;
	assert.equal(text, '![Qinglan](<C:/a/Qinglan.svg>) **Qinglan** closing report (completed)\n\nA\n\n---\n\n**agent-316** closing report (completed)\n\nB');
	assert.ok(rows.some((row) => row.ev === 'host.report.member.fail'));
});

test('a notice with no closing message still says who settled and how; auxiliary calls are never short-circuited', async () => {
	const { g, run } = gate();
	const failed = { role: 'user', content: [{ type: 'text', text: 'Background subagent 16ad9d4d failed before it finished.' }, { type: 'text', text: 'It left no closing message.' }], source: { kind: 'subagent-settled', form: 'notice', summary: 'Background subagent 16ad9d4d failed before it finished.', stopReason: 'error', senderSessionId: 'unknown' } };
	assert.equal((await run({ agent: agentOf(HOST), messages: [failed], turn: 1, step: 1 })).kind, 'enter');
	assert.equal(g.llmStream({ sessionId: HOST, purpose: 'compaction' }, () => MODEL), MODEL);
	assert.equal(g.llmStream({ sessionId: 'member-1' }, () => MODEL), MODEL);
	const text = (await collect(g.llmStream({ sessionId: HOST }, () => MODEL))).find((chunk) => chunk.type === 'text-delta').text;
	assert.equal(text, '**16ad9d4d** closing report (failed)\n\n(no closing report left)');
});

test('what Human types in the host session goes to the project main conversation, and the host model stays quiet (il2c 11-17 16:33)', async () => {
	// il2c 11-17 16:33: the Human sent "Continue" in "[il2c] Wenyuan Pavilion PMO"; the ledger had no Human message,
	// the autonomous-budget pause did not lift, and the host model could not handle it, leaving the Human to "click Moyuan's seat".
	const { rows, human, run } = gate();
	assert.equal((await run({ agent: agentOf(HOST), messages: [say('Continue'), context], turn: 197, step: 1 })).kind, 'reject');
	// With a new notice mixed in: the Human's words are still forwarded and do not enter host model history; only notices are presented in the step.
	const decision = await run({ agent: agentOf(HOST), messages: [say('Continue'), context, notice('mem-a')], turn: 198, step: 1 });
	assert.equal(decision.kind, 'enter');
	assert.deepEqual(decision.messages.map((message) => message.source.kind), ['runtime-context', 'subagent-settled']);
	assert.deepEqual(human, [['prj_1', 'Continue'], ['prj_1', 'Continue']]);
	assert.deepEqual(rows.map((row) => [row.ev, row.human, row.notices]), [['host.turn.blocked', 1, 0], ['host.turn.report', 1, 1]]);
});

test('a member writing to the host is relayed to the main conversation as that member (r38 E2E)', async () => {
	// r38: Guanlan used send_message to report to the host, "lead, please create cards from the goal", waking the host model.
	const { rows, members, run } = gate();
	const decision = await run({ agent: agentOf(HOST), messages: [fromMember('sess-biz', 'Status verified; ready to take a new Task at any time')], turn: 2, step: 1 });
	assert.equal(decision.kind, 'reject');
	assert.deepEqual(members, [['prj_1', 'sess-biz', 'Status verified; ready to take a new Task at any time']]);
	assert.equal(rows[0].members, 1);
});

test('a failed Human forward lets the host model answer instead of losing what Human said; a failed member relay is logged', async () => {
	const failedHuman = gate({ humanFails: true });
	assert.equal((await failedHuman.run({ agent: agentOf(HOST), messages: [say('Continue')], turn: 1, step: 1 })).kind, 'enter');
	assert.equal(failedHuman.rows[0].ev, 'host.human.forward.fail');
	const failedMember = gate({ memberFails: true });
	assert.equal((await failedMember.run({ agent: agentOf(HOST), messages: [fromMember('x', 'hi')], turn: 1, step: 1 })).kind, 'reject');
	assert.deepEqual(failedMember.rows.map((row) => row.ev), ['host.member.forward.fail', 'host.turn.blocked']);
});

test('images and files Human pastes into the DSH standard session reach the main conversation with the text (#65)', async () => {
	// #65: the DSH standard session input can paste images/drag files; 0.4.119 forwarded only text, so attachments were lost in relay.
	const { human, run } = gate();
	const image = { type: 'image', attachment: { attachmentId: 'img-1', mediaType: 'image/png', bytes: 10, width: 4, height: 3 } };
	const file = { type: 'file', attachment: { attachmentId: 'f-1', bytes: 20, name: 'spec.pdf' } };
	const withText = { role: 'user', content: [{ type: 'text', text: '@Xuance take a look at this image' }, image, file], source: { kind: 'user' } };
	const imageOnly = { role: 'user', content: [image], source: { kind: 'user' } };
	assert.equal((await run({ agent: agentOf(HOST), messages: [withText, imageOnly], turn: 3, step: 1 })).kind, 'reject');
	assert.deepEqual(human, [['prj_1', '@Xuance take a look at this image', [image, file]], ['prj_1', '', [image]]]);
});

test('concurrent closings that land in the next step of the same turn still render locally, reading only the event page needed to match notices', async () => {
	const { g, rows, run } = gate();
	const agent = agentOf(HOST);
	const prior = notice('mem-a','Old report');
	const current = notice('mem-b','New report');
	const reads = [];
	agent.session.seq = 500;
	agent.session.snapshotEvents = (from,to) => {
		reads.push([from,to]);
		return to === 500 ? [{type:'user/message',data:prior}] : [];
	};
	const payload = {agent,turn:3,step:2,messages:[prior,current,context]};
	assert.deepEqual((await run(payload)).messages,[current,context]);
	assert.equal(rows.at(-1).step,2);
	assert.equal(rows.at(-1).replays,1);
	const text = (await collect(g.llmStream({sessionId:HOST},()=>MODEL))).find(c=>c.type==='text-delta').text;
	assert.match(text,/New report/);
	assert.doesNotMatch(text,/Old report/);
	assert.equal((await run({...payload,step:3,messages:[prior]})).kind,'reject');
	assert.deepEqual(reads,[[372,500],[244,372],[116,244],[0,116],[372,500]]);
	const ctrl = new AbortController();
	await run({...payload,signal:ctrl.signal});
	ctrl.abort();
	assert.equal(g.llmStream({sessionId:HOST},()=>MODEL),MODEL,'release the unconsumed closing report on abort');
});

test('a member message arriving alone during closing presentation is forwarded once without requesting the host model', async () => {
	const { g, rows, members, run } = gate();
	const agent = agentOf(HOST);
	await run({ agent, turn: 3, step: 1, messages: [notice('mem-a')] });
	await collect(g.llmStream({ sessionId: HOST }, () => MODEL));
	const payload = { agent, turn: 3, step: 2, messages: [fromMember('mem-b', 'Re-verification passed')] };
	const decision = await g.preStep(payload, () => assert.fail('member forwarding must not enter the host model step'));
	assert.equal(decision.kind, 'reject');
	assert.deepEqual(members, [['prj_1', 'mem-b', 'Re-verification passed']]);
	assert.equal(rows.at(-1).step, 2);
	assert.equal(rows.at(-1).ev, 'host.turn.blocked');
});

test('the gate leaves member sessions and unrelated later steps alone', async () => {
	const { rows, human, members, run } = gate();
	assert.equal((await run({ agent: agentOf('member-1'), messages: [say('Hello'), notice('x'), fromMember('y', 'hi')], turn: 1, step: 1 })).kind, 'enter');
	assert.equal((await run({ agent: agentOf('member-1'), messages: [fromMember('y', 'hi')], turn: 1, step: 2 })).kind, 'enter');
	assert.equal((await run({ agent: agentOf(HOST), messages: [say('Add one more point')], turn: 1, step: 2 })).kind, 'enter');
	assert.deepEqual([human, members, rows], [[], [], []]);
});

test('index.js registers the gate for project host sessions, forwards through stream.post as Human or as the sending member, and disposes it', () => {
	const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
	const start = index.indexOf('registerHostSessionGate({');
	const wiring = index.slice(start, start + 4000);
	assert.match(wiring, /runtime\.service\.state\.hostSessionId === sessionId\) return \{ projectId: runtime\.id \}/);
	assert.match(wiring, /type: 'stream\.post', payload: \{ body, \.\.\.\(refs\.length > 0 \? \{ attachments: refs \} : \{\}\) \}, actor: \{ kind: 'human', memberId: HUMAN_ID \}/);
	assert.match(wiring, /entry\?\.sessionId === senderSessionId/);
	assert.match(wiring, /actor: \{ kind: 'agent', memberId: member\.id \}/);
	assert.match(wiring, /memberOf: async \(projectId, senderSessionId\) =>/);
	assert.match(wiring, /await avatarLib\.ready\(5000\);/, 'lazy avatar library sync: wait once, otherwise the first report on a fresh install has no avatar (r41 round 2)');
	assert.match(wiring, /avatarFile\(dshHome\(\), member\.name, member\.avatar \?\? talent\?\.avatar \?\? null\)/);
	assert.match(index, /hostSessionGate\.dispose\(\);/);
});
