import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PMO_STAFFING_BASE, planIdleStaffing } from '../lib/host/pmo.js';
import { planWakes } from '../lib/host/waker.js';

// User, 2026-11-20: assign as many tasks as there are developers who can work, to stay timely; newly added people get new tasks from the PMO promptly.
const MIN = 60_000;
const agent = (id, role, createdAt, extra = {}) => ({ id, name: id, kind: 'agent', status: 'idle', role, createdAt, ...extra });
const task = (id, number, extra = {}) => ({ id, number, title: `Card ${number}`, status: 'pending', assigneeId: null, ownerId: 'lead', claimHistory: [], blockedBy: [], revision: 1, ...extra });
function team(members, tasks) {
	return {
		projects: { p1: { id: 'p1', ownerMemberId: 'lead' } },
		members: Object.fromEntries([agent('lead', 'PMO Lead', '0', { duty: 'lead' }), agent('qa1', 'QA Acceptor', '9'), ...members].map((m) => [m.id, m])),
		tasks: Object.fromEntries(tasks.map((t) => [t.id, t])),
	};
}
const idleNow = (state, extra = {}) => planIdleStaffing(state, { now: 100 * MIN, inTurn: () => false, ...extra });

test('idle developers each get a distinct claimable card in join order; the rest go to the lead to split new work', () => {
	const state = team(
		[agent('dev1', 'Engineer', '1'), agent('dev2', 'Engineer', '2'), agent('dev3', 'Executor', '3'), agent('busy', 'Engineer', '4')],
		[task('t1', 1), task('t2', 2, { blockedBy: ['t9'] }), task('t3', 3), task('t9', 9, { status: 'in_progress', assigneeId: 'busy' })],
	);
	const plan = idleNow(state);
	assert.deepEqual(plan.claims, [{ memberId: 'dev1', taskId: 't1' }, { memberId: 'dev2', taskId: 't3' }], 't2 cannot be claimed while its dependency is unfinished');
	assert.deepEqual(plan.spare, ['dev3']);
	assert.equal(plan.repeats, 0);
});

test('a dispatch batch skips write conflicts, later independent cards are still assigned, and members waiting for a release no longer nudge the lead to split cards', () => {
	const state = team([agent('a','Engineer','1'),agent('b','Engineer','2'),agent('c','Engineer','3')], [
		task('first',1,{writeScopes:['src/auth/**']}),
		task('wait',2,{writeScopes:['SRC/Auth/login.js']}),
		task('other',3,{writeScopes:['src/other.js']}),
	]);
	const original = structuredClone(state);
	const plan = idleNow(state);
	assert.deepEqual(plan.claims, [{memberId:'a',taskId:'first'},{memberId:'b',taskId:'other'}]);
	assert.deepEqual(plan.spare, []);
	const wakes = planWakes(state, {event:{type:'pmo/staffing', payload:plan}});
	assert.deepEqual(wakes.map(wake => [wake.memberId, wake.reason]), [['a','pmo_claim'],['b','pmo_claim']]);
	assert.deepEqual(state,original,'planning does not claim early or rewrite the board');
	for (const {taskId,memberId} of plan.claims) Object.assign(state.tasks[taskId],{status:'in_progress',assigneeId:memberId});
	assert.equal(idleNow(state),null,'the conflicting card is still waiting for its write scope to be released');
	state.tasks.first.status='pending_acceptance';
	assert.deepEqual(idleNow(state).claims,[{memberId:'c',taskId:'wait'}]);
});

test('not idle: lead, QA, a developer holding any open card (incl. awaiting acceptance), one in a turn, failed members; empty board is left to continue/wave_done', () => {
	const members = [
		agent('dev1', 'Engineer', '1', { sessionId: 's1' }), agent('dev2', 'Engineer', '2'), agent('dev3', 'Engineer', '3'), agent('gone', 'Engineer', '4', { status: 'failed' }),
	];
	const state = team(members, [task('t1', 1, { status: 'pending_acceptance', assigneeId: 'dev2' }), task('t2', 2, { status: 'in_progress', assigneeId: 'dev3' })]);
	assert.deepEqual(idleNow(state, { inTurn: (id) => id === 's1' }), null, 'dev1 is in a turn, dev2 awaits acceptance, dev3 is working, gone has failed');
	assert.deepEqual(idleNow(state).spare, ['dev1']);
	assert.equal(idleNow(team(members, [task('t1', 1, { status: 'done' })])), null, 'no open card: leave it to the empty-board continuation logic');
});

test('a turn triggered by dispatch cannot reset the count, and no more dispatch is added when only acceptance remains', () => {
	const state = team([agent('a', 'Engineer', '1', { sessionId: 'sa' }), agent('b', 'Engineer', '2')], [task('t', 1)]);
	const { signature } = idleNow(state);
	const last = { at: 100 * MIN, signature, repeats: 2 };
	assert.equal(planIdleStaffing(state, { now: 500 * MIN, inTurn: id => id === 'sa', last }), null);
	state.tasks.t.status = 'pending_acceptance';
	assert.equal(idleNow(state), null);
});

test('a new member is picked up at the next tick; unchanged staffing stops after two retries', () => {
	const before = team([agent('dev1', 'Engineer', '1')], [task('t1', 1, { status: 'in_progress', assigneeId: 'dev1' })]);
	assert.equal(idleNow(before), null);
	const joined = team([agent('dev1', 'Engineer', '1'), agent('newbie', 'Engineer', '5')], [task('t1', 1, { status: 'in_progress', assigneeId: 'dev1' })]);
	const first = planIdleStaffing(joined, { now: 100 * MIN, inTurn: () => false, last: { at: 99.5 * MIN, signature: 'older', repeats: 0 } });
	assert.equal(first, null, 'even when the situation changes, wait at least 1 minute');
	const fresh = planIdleStaffing(joined, { now: 101 * MIN, inTurn: () => false, last: { at: 99.5 * MIN, signature: 'older', repeats: 0 } });
	assert.deepEqual(fresh.spare, ['newbie']);
	let last = { at: 101 * MIN, signature: fresh.signature, repeats: 0 };
	const fired = [];
	for (let minute = 102; minute <= 400; minute += 1) {
		const plan = planIdleStaffing(joined, { now: minute * MIN, inTurn: () => false, last });
		if (plan === null) continue;
		fired.push(minute - last.at / MIN);
		last = { at: minute * MIN, signature: plan.signature, repeats: plan.repeats };
	}
	assert.deepEqual(fired, [10, 20]);
	joined.tasks.t1.revision = 7;
	assert.equal(planIdleStaffing(joined, { now: 401 * MIN, inTurn: () => false, last }).repeats, 0);
	assert.equal(PMO_STAFFING_BASE, 10 * MIN);
});

test('waker: claims wake each idle developer for their card; spare developers wake the lead with names and review pairs', () => {
	const state = team([agent('dev1', 'Engineer', '1'), agent('dev2', 'Engineer', '2'), agent('dev3', 'Executor', '3')], [task('t1', 1), task('t2', 2, { status: 'in_progress', assigneeId: 'x' })]);
	const plans = planWakes(state, { event: { type: 'pmo/staffing', payload: { claims: [{ memberId: 'dev1', taskId: 't1' }, { memberId: 'dev2', taskId: 't2' }], spare: ['dev3'], bucket: 7 } } }, {});
	assert.deepEqual(plans.map((plan) => [plan.memberId, plan.reason, plan.taskId]), [['dev1', 'pmo_claim', 't1'], ['lead', 'pmo_staffing', null]], 't2 is no longer pending: do not ask for a claim');
	assert.match(plans[0].prompt, /team tool to claim it/);
	assert.match(plans[1].prompt, /dev3 \(Executor, id dev3, review partner qa1\)/);
	assert.match(plans[1].prompt, /assigneeId/);
	assert.deepEqual(planWakes(state, { event: { type: 'pmo/staffing', payload: { claims: [], spare: [], bucket: 7 } } }, {}), []);
});

test('index.js runs staffing every PMO tick before the active-board return, throttled per project', () => {
	const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
	const at = index.indexOf('const staffing = planIdleStaffing(projectRuntime.service.state,');
	assert.ok(at > 0);
	assert.match(index.slice(at, at + 250), /last: pmoLastStaffing\.get\(projectRuntime\.id\)/);
	assert.ok(at < index.indexOf('// Prune per-task clock entries'), 'before the "return when there is an active card" check');
	const stop = index.indexOf("project.runState === 'stopped') return;", index.indexOf('const pmoTick ='));
	assert.ok(stop > 0 && at > stop, 'after the stop gate');
	assert.match(index.slice(at, at + 900), /type: 'pmo\/staffing', payload: \{ claims: staffing\.claims, spare: staffing\.spare/);
});
