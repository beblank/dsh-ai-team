/**
 * Pending quick re-dispatch (R-14) tests:
 * - a pmo/dispatch event only wakes tasks still in pending (in_progress/done are not re-dispatched)
 * - responsible party = assignee first, owner fallback; retired/failed members are not woken
 * - the prompt carries re-dispatch semantics (claim and advance, do not silently wait)
 * - bucket participates in the key: dedupe within the same minute, re-dispatch allowed across minutes
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { planWakes } from '../lib/host/waker.js';
import { planDispatch } from '../lib/host/pmo.js';

const now = Date.now();

function stateWith({ taskStatus = 'pending', assigneeId = null, ownerStatus = undefined, assigneeStatus = undefined }) {
	return {
		lastSeq: 10,
		members: {
			h1: { id: 'h1', name: 'You', kind: 'human' },
			a1: { id: 'a1', name: 'Qinglan', kind: 'agent', status: ownerStatus },
			a2: { id: 'a2', name: 'Xuance', kind: 'agent', status: assigneeStatus },
		},
		tasks: {
			t1: { id: 't1', number: 1, title: 'Re-dispatch target', status: taskStatus, ownerId: 'a1', assigneeId, tombstone: false },
		},
	};
}

const dispatchEvent = (bucket = 7) => ({ type: 'pmo/dispatch', payload: { taskId: 't1', bucket } });

test('PMO re-dispatch avoids only write scopes reserved by this batch and does not block independent tasks', () => {
	const state = stateWith({assigneeId:'a2'});
	const task = state.tasks.t1;
	task.writeScopes = ['src/api/schema.js'];
	const options = {inTurn:()=>false,now};
	assert.equal(planDispatch(task,state,{...options,reservedScopes:['src/api/**']}),null);
	assert.equal(planDispatch(task,state,{...options,reservedScopes:['src/ui']}),'a2');
	assert.equal(planDispatch(task,state,options),'a2');
});

test('pmo/dispatch wakes the assignee (fallback owner) for a pending task', () => {
	const state = stateWith({ assigneeId: 'a2', ownerStatus: 'running', assigneeStatus: undefined });
	const wakes = planWakes(state, { event: dispatchEvent() }, {});
	assert.equal(wakes.length, 1);
	assert.equal(wakes[0].memberId, 'a2', 'assignee has priority over owner');
	assert.equal(wakes[0].reason, 'pmo_dispatch');
	assert.match(wakes[0].key, /^pmo_dispatch:t1:7:[^:]+:$/);
	assert.match(wakes[0].prompt, /is still pending/);
	assert.match(wakes[0].prompt, /claim/);
});

test('pmo/dispatch is a no-op for non-pending tasks and for retired/failed members', () => {
	for (const status of ['in_progress', 'pending_acceptance', 'done']) {
		const wakes = planWakes(stateWith({ taskStatus: status, ownerStatus: 'idle' }), { event: dispatchEvent() }, {});
		assert.equal(wakes.length, 0, `${status} must not be re-dispatched`);
	}
	const retired = planWakes(stateWith({ ownerStatus: 'retired' }), { event: dispatchEvent() }, {});
	assert.equal(retired.length, 0);
	const failed = planWakes(stateWith({ ownerStatus: 'failed' }), { event: dispatchEvent() }, {});
	assert.equal(failed.length, 0);
});

test('pmo/dispatch keys carry the bucket so a later minute can re-dispatch', () => {
	const state = stateWith({ ownerStatus: undefined });
	const first = planWakes(state, { event: dispatchEvent(100) }, {});
	const second = planWakes(state, { event: dispatchEvent(101) }, {});
	assert.equal(first[0].key, 'pmo_dispatch:t1:100:a1:');
	assert.equal(second[0].key, 'pmo_dispatch:t1:101:a1:');
	assert.notEqual(first[0].key, second[0].key, 'different minutes must produce distinct dedupe keys');
});

test('PMO preflight blocks infeasible claims and wakes the member when the blocker clears (#120)', () => {
	for (const [attributes, other] of [
		[{ blockedBy: ['t2'] }, { status: 'pending', assigneeId: null }],
		[{}, { status: 'in_progress', assigneeId: 'a2' }],
		[{}, { status: 'pending_acceptance', assigneeId: 'a2' }],
		[{ writeScopes: ['src/kb/x.js'] }, { status: 'in_progress', assigneeId: 'a1', writeScopes: ['src/kb'] }],
	]) {
		const state = stateWith({ assigneeId: 'a2', ownerStatus: 'idle', assigneeStatus: 'idle' });
		Object.assign(state.tasks.t1, attributes);
		state.tasks.t2 = { id: 't2', ...other };
		const options = { now, inTurn: () => false };
		const assigned = { type: 'task/assigned', payload: { taskId: 't1', assigneeId: 'a2' } };
		assert.equal(planDispatch(state.tasks.t1, state, options), null);
		assert.deepEqual(planWakes(state, { event: dispatchEvent() }), []);
		assert.deepEqual(planWakes(state, { event: assigned }), []);
		state.tasks.t2.status = 'done';
		assert.equal(planDispatch(state.tasks.t1, state, options), 'a2');
		assert.equal(planWakes(state, { event: dispatchEvent() })[0].memberId, 'a2');
		assert.equal(planWakes(state, { event: assigned })[0].memberId, 'a2');
	}
});

test('repeated dispatch attempts back off for the same recipient and allow a new assignee', () => {
	const state = stateWith({ assigneeId: 'a2', ownerStatus: 'idle', assigneeStatus: 'idle' });
	const options = { now, inTurn: () => false, last: { at: now - 60_000, count: 2, memberId: 'a2' } };
	assert.equal(planDispatch(state.tasks.t1, state, options), null);
	assert.equal(planDispatch(state.tasks.t1, state, { ...options, now: now + 60_000 }), 'a2');
	state.tasks.t1.assigneeId = 'a1';
	assert.equal(planDispatch(state.tasks.t1, state, options), 'a1');
});
