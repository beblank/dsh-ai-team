import test from 'node:test';
import assert from 'node:assert/strict';
import { pairedReviewer, reviewPairs } from '../lib/domain/policy.js';
import { planWakes } from '../lib/host/waker.js';
import { createTeamTool } from '../lib/host/member-tools.js';

// User, 2026-11-20: pair developers and QA 1:1; with only 1 QA, everyone is paired with them in a queue.
const agent = (id, role, createdAt, extra = {}) => ({ id, name: id, kind: 'agent', status: 'idle', role, createdAt, ...extra });
function team(members, tasks = {}) {
	return {
		projects: { p1: { id: 'p1', ownerMemberId: 'lead' } },
		members: Object.fromEntries([agent('lead', 'PMO Lead', '2026-01-01', { duty: 'lead' }), ...members].map((m) => [m.id, m])),
		tasks,
	};
}
const pending = (id, assigneeId, extra = {}) => ({ id, title: id, status: 'pending_acceptance', assigneeId, claimHistory: [assigneeId], ownerId: 'lead', qaRequired: false, revision: 3, ...extra });
const pairsOf = (state) => Object.fromEntries(reviewPairs(state));

test('pairs developers with QA by join order: 1:1 when equal, all to the single QA, evenly when fewer; the lead is never paired', () => {
	const two = team([agent('dev1', 'Engineer', '2026-01-02'), agent('dev2', 'Engineer', '2026-01-03'), agent('qa1', 'QA Acceptor', '2026-01-04'), agent('qa2', 'QA Tester', '2026-01-05')]);
	assert.deepEqual(pairsOf(two), { dev1: 'qa1', dev2: 'qa2' });
	const single = team([agent('dev1', 'Engineer', '2026-01-02'), agent('dev2', 'Executor', '2026-01-03'), agent('ux', 'UX Designer', '2026-01-04'), agent('qa1', 'QA Acceptor', '2026-01-05')]);
	assert.deepEqual(pairsOf(single), { dev1: 'qa1', dev2: 'qa1', ux: 'qa1' }, 'only 1 QA: everyone pairs with them');
	const fewer = team([agent('d1', 'Engineer', '1'), agent('d2', 'Engineer', '2'), agent('d3', 'Engineer', '3'), agent('q1', 'QA Acceptor', '4'), agent('q2', 'QA Acceptor', '5')]);
	assert.deepEqual(pairsOf(fewer), { d1: 'q1', d2: 'q2', d3: 'q1' });
	assert.equal(reviewPairs(team([agent('d1', 'Engineer', '1')])).size, 0, 'no pairing when there is no QA');
	// duty: qa (like Fact Checker, whose role name does not contain QA) also counts as QA.
	assert.deepEqual(pairsOf(team([agent('d1', 'Engineer', '1'), agent('fact', 'Fact Checker', '2', { duty: 'qa' })])), { d1: 'fact' });
});

test('adding a developer or a QA appends to the queue: existing developers keep their reviewer when a developer joins', () => {
	const before = team([agent('dev1', 'Engineer', '1'), agent('qa1', 'QA Acceptor', '2'), agent('qa2', 'QA Acceptor', '3')]);
	assert.deepEqual(pairsOf(before), { dev1: 'qa1' });
	const joined = team([agent('dev1', 'Engineer', '1'), agent('qa1', 'QA Acceptor', '2'), agent('qa2', 'QA Acceptor', '3'), agent('dev2', 'Engineer', '9')]);
	assert.deepEqual(pairsOf(joined), { dev1: 'qa1', dev2: 'qa2' }, 'the new developer pairs with the next QA; dev1 stays unchanged');
	const failed = team([agent('dev1', 'Engineer', '1'), agent('dev2', 'Engineer', '2', { status: 'failed' }), agent('qa1', 'QA Acceptor', '3', { status: 'retired' }), agent('qa2', 'QA Acceptor', '4')]);
	assert.deepEqual(pairsOf(failed), { dev1: 'qa2' }, 'members not on duty do not participate in pairing');
});

test('the paired QA reviews; if the pair cannot (touched the card, not active), the old ranking takes over', () => {
	const base = [agent('dev1', 'Engineer', '1'), agent('dev2', 'Engineer', '2'), agent('qa1', 'QA Acceptor', '3'), agent('qa2', 'QA Acceptor', '4')];
	const state = team(base, { t1: pending('t1', 'dev1'), t2: pending('t2', 'dev2') });
	assert.equal(pairedReviewer(state, state.tasks.t1).id, 'qa1');
	assert.equal(pairedReviewer(state, state.tasks.t2).id, 'qa2', 'previously it always called the first-ranked qa1 while qa2 was idle');
	const touched = team(base, { t2: pending('t2', 'dev2', { claimHistory: ['qa2', 'dev2'] }) });
	assert.equal(pairedReviewer(touched, touched.tasks.t2).id, 'qa1', 'the partner touched this card: fall back to the original ranking');
	const busyOut = team([...base.slice(0, 3), agent('qa2', 'QA Acceptor', '4', { status: 'failed' })], { t2: pending('t2', 'dev2') });
	assert.equal(pairedReviewer(busyOut, busyOut.tasks.t2).id, 'qa1');
	assert.equal(pairedReviewer(state, undefined), undefined);
});

test('waker: submit and the PMO review nudge both wake only the paired QA (no longer every QA on qaRequired cards)', () => {
	const members = [agent('dev1', 'Engineer', '1'), agent('dev2', 'Engineer', '2'), agent('qa1', 'QA Acceptor', '3'), agent('qa2', 'QA Acceptor', '4')];
	const state = team(members, { t2: pending('t2', 'dev2', { qaRequired: true }) });
	const submitted = planWakes(state, { event: { type: 'task/submitted', seq: 7, payload: { taskId: 't2' } } }, {});
	assert.deepEqual(submitted.filter((plan) => plan.reason === 'review_requested').map((plan) => plan.memberId), ['qa2']);
	const nudged = planWakes(state, { event: { type: 'pmo/review', payload: { taskId: 't2', bucket: 42 } } }, {});
	assert.deepEqual(nudged.map((plan) => [plan.memberId, plan.reason]), [['qa2', 'pmo_review']], 'with two QAs, a card is no longer reviewed by both at the same time');
	// Only 1 QA: all developer cards queue for them.
	const single = team([agent('dev1', 'Engineer', '1'), agent('dev2', 'Engineer', '2'), agent('qa1', 'QA Acceptor', '3')], { t1: pending('t1', 'dev1'), t2: pending('t2', 'dev2') });
	for (const taskId of ['t1', 't2']) {
		assert.deepEqual(planWakes(single, { event: { type: 'pmo/review', payload: { taskId, bucket: 1 } } }, {}).map((plan) => plan.memberId), ['qa1']);
	}
});

test('team members action shows each developer reviewer pair', async () => {
	const state = team([agent('dev1', 'Engineer', '1', { sessionId: 's-dev1' }), agent('dev2', 'Engineer', '2'), agent('qa1', 'QA Acceptor', '3')]);
	const tool = createTeamTool({ getState: () => state, dispatch: async () => ({}) });
	const view = await tool.execute({ action: 'members' }, { agent: { id: 's-dev1' } });
	assert.equal(view.ok, true, JSON.stringify(view));
	const byId = Object.fromEntries(view.members.map((member) => [member.id, member.reviewerId]));
	assert.deepEqual(byId, { lead: null, dev1: 'qa1', dev2: 'qa1', qa1: null });
});
