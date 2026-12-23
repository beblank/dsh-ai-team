import test from 'node:test';
import assert from 'node:assert/strict';
import { PMO_DISPATCH_LIMIT, planDispatch, planTaskNudges } from '../lib/host/pmo.js';
import { classifyLlmFailure, retryDecision } from '../lib/runtime/failure-policy.js';
import { FOLD_STATE_VERSION, applyEvent, initialState, isHumanIntent } from '../lib/ledger/fold.js';

// Defects confirmed after reviewing #18 (0.4.91 audit) one by one. Each was first quantified against the real il2c ledger (.ptc/rounds/r27).

const MINUTE = 60_000;
const now = 10_000_000;

const state = {
	members: {
		lead: { id: 'lead', kind: 'agent', status: 'running', sessionId: 's-lead' },
		maker: { id: 'maker', kind: 'agent', status: 'running', sessionId: 's-maker' },
		gone: { id: 'gone', kind: 'agent', status: 'retired', sessionId: 's-gone' },
		h1: { id: 'h1', kind: 'human' },
	},
};
const pending = { id: 't1', status: 'pending', ownerId: 'lead', assigneeId: 'maker' };
const idle = () => false;

test('pending re-dispatch judges busy by the live turn, not the ledger projection that never leaves running', () => {
	// In the ledger projection both are running (always so after session-bound) — the old check therefore never supplemented dispatch.
	assert.equal(planDispatch(pending, state, { inTurn: idle, now }), 'maker', 'assignee first');
	assert.equal(planDispatch({ ...pending, assigneeId: null }, state, { inTurn: idle, now }), 'lead', 'owner when unassigned');
	assert.equal(planDispatch(pending, state, { inTurn: (id) => id === 's-maker', now }), null, 'a member mid-turn is not interrupted');
	assert.equal(planDispatch({ ...pending, assigneeId: 'gone' }, state, { inTurn: idle, now }), null, 'retired members are not woken');
	assert.equal(planDispatch({ ...pending, status: 'in_progress' }, state, { inTurn: idle, now }), null);
	assert.equal(planDispatch({ ...pending, tombstone: true }, state, { inTurn: idle, now }), null);
});

test('re-dispatch uses a one-minute initial cooldown and a per-recipient limit', () => {
	const last = { at: now - 30_000, count: 1, memberId: 'maker' };
	assert.equal(planDispatch(pending, state, { inTurn: idle, now, last }), null, 'within the minute');
	assert.equal(planDispatch(pending, state, { inTurn: idle, now: last.at + MINUTE, last }), 'maker');
	assert.equal(planDispatch(pending, state, { inTurn: idle, now, last: { ...last, at: 0, count: PMO_DISPATCH_LIMIT } }), null, 'cap reached: stall/escalate take over');
});

test('a card awaiting acceptance is nudged for review whether or not it requires QA', () => {
	for (const qaRequired of [true, false]) {
		const task = { status: 'pending_acceptance', qaRequired, updatedAt: now - 15 * MINUTE };
		assert.deepEqual(planTaskNudges(task, { now }), ['review'], `qaRequired=${qaRequired}`);
		assert.deepEqual(planTaskNudges({ ...task, updatedAt: now - 5 * MINUTE }, { now }), [], 'not before 10 minutes');
	}
});

test('upper-case host failure codes are classified: billing codes stop, transient codes retry', () => {
	const quota = classifyLlmFailure({ code: 'QUOTA', message: 'quota exhausted' });
	assert.equal(quota.category, 'billing', 'codeOf() is upper-case; the billing pattern must be too');
	for (const code of ['SERVER', 'TIMEOUT', 'TRANSPORT', 'STREAM_CLOSED', 'EMPTY_RESPONSE']) {
		const failure = classifyLlmFailure({ code, message: 'upstream failure' });
		assert.equal(failure.retryable, true, `${code} without an HTTP status is transient`);
		assert.equal(retryDecision(failure, {}, 1).action, 'retry', `${code} retries the same route once`);
	}
	assert.equal(classifyLlmFailure({ code: 'SOMETHING_NEW', message: '?' }).category, 'unknown', 'unknown codes still stop');
});

test('editing settings is not a Human instruction: the autonomy budget and PMO news stay as they were', () => {
	assert.ok(FOLD_STATE_VERSION >= 8, 'fold semantics changed: old checkpoints must be refolded');
	const human = { kind: 'human', memberId: 'h1' };
	for (const type of ['member/profile-updated', 'member/config-updated', 'project/pmo-updated']) {
		assert.equal(isHumanIntent({ type, actor: human }), false, type);
	}
	assert.equal(isHumanIntent({ type: 'stream/posted', actor: human }), true, 'a Human message still is');
	assert.equal(isHumanIntent({ type: 'task/created', actor: human }), true);
	// Folding: after spending a budget of 2 rounds, editing a member profile once must not reset it.
	const spent = { ...initialState(), lastSeq: 5, pmoFreeWave: false, pmoRoundsUsed: 2, pmoNews: false, members: { a1: { id: 'a1', kind: 'agent', name: 'A', status: 'idle' } } };
	const next = applyEvent(spent, { seq: 6, type: 'member/profile-updated', actor: human, at: now, payload: { memberId: 'a1', patch: { personality: 'x' } } });
	assert.equal(next.pmoRoundsUsed, 2);
	assert.equal(next.pmoFreeWave, false);
	assert.equal(next.pmoNews, false);
	const direct = applyEvent(next, {seq:7,type:'member/message',actor:human,at:now,payload:{memberId:'a1',direct:true,body:'Explain this step'}});
	assert.equal(direct.pmoRoundsUsed,2);
	assert.equal(direct.pmoFreeWave,false);
	assert.equal(direct.pmoNews,false);
});
