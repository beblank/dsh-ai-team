import test from 'node:test';
import assert from 'node:assert/strict';
import { planTaskNudges } from '../lib/host/pmo.js';

import { canDeliverWake, planWakes } from '../lib/host/waker.js';
import { taskCard } from '../lib/host/views.js';

const MIN = 60_000;

test('a QA executor can hand off to Human without repeated PMO escalation; a new independent QA restores routing', () => {
	const qa = { id: 'qa', kind: 'agent', role: 'QA', status: 'idle' };
	const owner = { id: 'lead', kind: 'agent', duty: 'lead', status: 'idle' };
	const task = { id: 'task', ownerId: owner.id, assigneeId: qa.id, status: 'pending', blockedBy: [], qaRequired: true, updatedAt: 1_000_000, revision: 4 };
	const state = { tasks: { task }, members: { qa, lead: owner }, projects: { p: { ownerMemberId: owner.id } } };
	const wake = type => planWakes(state, { event: { type, payload: { taskId: task.id } } });
	assert.match(wake('pmo/dispatch')[0].prompt, /manually accepted/);
	task.status = 'pending_acceptance';
	task.claimHistory = [qa.id];
	const tick = () => planTaskNudges(task, { state, now: task.updatedAt + 61 * MIN });
	assert.equal(taskCard(state, task).needsHumanQa, true);
	assert.deepEqual(tick(), []);
	assert.deepEqual(wake('pmo/escalate'), []);
	assert.equal(canDeliverWake(state, { taskId: task.id, memberId: owner.id, reason: 'pmo_escalate' }), false);

	state.members.second = { ...qa, id: 'second' };
	assert.equal(taskCard(state, task).needsHumanQa, undefined);
	assert.deepEqual(tick(), ['review', 'escalate']);
	assert.deepEqual(wake('pmo/review').map(p => p.memberId), ['second']);
	assert.equal(canDeliverWake(state, { taskId: task.id, memberId: qa.id, reason: 'pmo_review' }), false);
	task.claimHistory.push('second');
	assert.equal(taskCard(state, task).needsHumanQa, true);
	task.status = 'done';
	assert.equal(taskCard(state, task).needsHumanQa, undefined);
});

/**
 * Drive the 60s PMO tick for `minutes` over one task, with the executor answering
 * every heartbeat in the Thread (r06: Guanlan replied to each heartbeat while the card
 * sat in_progress, waiting on a Thread @mention that wakes nobody).
 */
function simulate(task, minutes, { replyToHeartbeat = true } = {}) {
	const last = {};
	let threadAt = task.updatedAt;
	const fired = [];
	for (let minute = 1; minute <= minutes; minute += 1) {
		const now = task.updatedAt + minute * MIN;
		for (const kind of planTaskNudges(task, { threadAt, now, last })) {
			last[kind] = now;
			fired.push({ minute, kind });
			if (kind === 'heartbeat' && replyToHeartbeat) threadAt = now + 15_000;
		}
	}
	return fired;
}

test('heartbeat replies no longer mask a stalled in_progress task: stall at 30 min, escalate at 60 min', () => {
	const fired = simulate({ id: 't', status: 'in_progress', updatedAt: 1_000_000 }, 90);
	const at = (kind) => fired.filter((item) => item.kind === kind).map((item) => item.minute);
	// The reply lands 15 s after each heartbeat, so the next Thread-idle window
	// closes one tick later; none fire once the state clock passes 30 min.
	assert.deepEqual(at('heartbeat'), [10, 21], 'heartbeats stop once the state clock passes 30 min');
	assert.deepEqual(at('stall'), [30, 60, 90]);
	assert.deepEqual(at('escalate'), [60], 'the owner is called in after an hour without a state change');
});

test('heartbeats stay quiet while the executor keeps posting real Thread progress', () => {
	const task = { id: 't', status: 'in_progress', updatedAt: 0 + 1_000_000 };
	const last = {};
	// Thread post 2 min ago: not idle → no heartbeat at minute 12.
	assert.deepEqual(planTaskNudges(task, { threadAt: task.updatedAt + 10 * MIN, now: task.updatedAt + 12 * MIN, last }), []);
});

test('a state change resets both clocks', () => {
	const task = { id: 't', status: 'in_progress', updatedAt: 1_000_000 };
	const now = task.updatedAt + 5 * MIN;
	assert.deepEqual(planTaskNudges(task, { threadAt: null, now, last: {} }), []);
});

test('QA review reminders run on the submission clock and escalate hourly', () => {
	const fired = simulate({ id: 't', status: 'pending_acceptance', qaRequired: true, updatedAt: 1_000_000 }, 60);
	assert.deepEqual(fired.filter((item) => item.kind === 'review').map((item) => item.minute), [10, 20, 30, 40, 50, 60]);
	assert.deepEqual(fired.filter((item) => item.kind === 'escalate').map((item) => item.minute), [60]);
	assert.equal(fired.some((item) => item.kind === 'heartbeat' || item.kind === 'stall'), false);
});

test('a task with no timestamp is skipped', () => {
	assert.deepEqual(planTaskNudges({ id: 't', status: 'in_progress' }, { now: 10 * MIN }), []);
});
