/**
 * Management-view tests (docs/11): people aggregation over existing project
 * ledgers, and the no-workspace lightweight entry (create without a
 * workspace; member activation fails closed with E_WORKSPACE_REQUIRED).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregatePeople } from '../lib/host/people-view.js';

function fakeRuntime(id, projectName, { members = [], tasks = [] } = {}) {
	return {
		id,
		service: {
			state: {
				members: Object.fromEntries(members.map((member) => [member.id, member])),
				tasks: Object.fromEntries(tasks.map((task) => [task.id, task])),
			},
		},
	};
}

test('people pool aggregates the same person across projects with exact task counts', () => {
	const registry = [
		{ id: 'prj_a', name: 'Project A' },
		{ id: 'prj_b', name: 'Project B' },
	];
	const runtimes = [
		fakeRuntime('prj_a', 'Project A', {
			members: [
				{ id: 'a1', name: 'Qinglan', kind: 'agent', role: 'Executor', status: 'running' },
				{ id: 'h1', name: 'You', kind: 'human', role: 'Human', status: 'idle' },
			],
			tasks: [
				{ id: 't1', status: 'in_progress', ownerId: 'a1', assigneeId: 'a1', blockedBy: [], tombstone: false },
				{ id: 't2', status: 'pending', ownerId: 'a1', assigneeId: null, blockedBy: [], tombstone: false },
				{ id: 't3', status: 'done', ownerId: 'a1', assigneeId: null, blockedBy: [], tombstone: false },
			],
		}),
		fakeRuntime('prj_b', 'Project B', {
			members: [
				{ id: 'b1', name: 'Qinglan', kind: 'agent', role: 'Executor', status: 'failed', lastFailure: { category: 'rate_limit' } },
			],
			tasks: [
				{ id: 't1', status: 'pending_acceptance', ownerId: 'b1', assigneeId: null, blockedBy: [], tombstone: false },
			],
		}),
	];
	const people = aggregatePeople(registry, runtimes);
	assert.equal(people.length, 1, 'human members are excluded; same-name agent merges into one row');
	const person = people[0];
	assert.equal(person.name, 'Qinglan');
	assert.equal(person.role, 'Executor');
	assert.equal(person.projects.length, 2, 'one identity per project');
	assert.deepEqual(person.projects.map((row) => row.projectId), ['prj_a', 'prj_b']);
	assert.equal(person.projects[0].activeTasks, 3, 'owner + assignee positions count');
	assert.deepEqual(person.projects[0].activeTaskIds, ['t1', 't2'], 'task lists deduplicate positions');
	assert.deepEqual(person.projects[1].activeTaskIds, ['t1'], 'task IDs stay scoped to each project');
	assert.equal(person.projects[1].status, 'failed');
	assert.equal(person.projects[1].lastFailure.category, 'rate_limit');
	assert.equal(person.failures, 1);
	assert.equal(person.activeTasks, 4);
});

test('people pool tolerates empty ledgers and talent-pool members', () => {
	const people = aggregatePeople([{ id: 'p', name: 'P' }], [
		fakeRuntime('p', 'P', { members: [{ id: 'a9', name: 'Lao Zhou', kind: 'agent', role: '', status: 'retired', talentPool: true }] }),
	]);
	assert.equal(people.length, 1);
	assert.equal(people[0].projects[0].talentPool, true);
	assert.equal(people[0].activeTasks, 0);
	assert.deepEqual(aggregatePeople([], []), []);
});

test('a name-to-name alias actually merges the two rows', () => {
	const registry = [{ id: 'p1', name: 'P1' }];
	const runtimes = [{
		id: 'p1',
		service: { state: {
			projects: { p1: { id: 'p1', workspacePath: '' } },
			members: {
				a: { id: 'm1', name: 'Baiyan', kind: 'agent', status: 'idle' },
				b: { id: 'm2', name: 'Baiyan (old)', kind: 'agent', status: 'idle' },
			},
			tasks: {},
		} },
	}];
	const merged = aggregatePeople(registry, runtimes, { aliases: { 'Baiyan (old)': 'name:Baiyan' } });
	assert.equal(merged.length, 1, 'two names bound together must collapse into one row');
	assert.equal(merged[0].name, 'Baiyan');
});

test('a bare name alias from older data files is normalised, not dropped', () => {
	const registry = [{ id: 'p1', name: 'P1' }];
	const runtimes = [{
		id: 'p1',
		service: { state: {
			projects: { p1: { id: 'p1', workspacePath: '' } },
			members: {
				a: { id: 'm1', name: 'Baiyan', kind: 'agent', status: 'idle' },
				b: { id: 'm2', name: 'Old name', kind: 'agent', status: 'idle' },
			},
			tasks: {},
		} },
	}];
	assert.equal(aggregatePeople(registry, runtimes, { aliases: { 'Old name': 'Baiyan' } }).length, 1);
});

test('the merged row is named after the alias target, not the first member seen', () => {
	// Key point: the bound name comes first in traversal order. The old implementation built the row from "the first member's name",
	// so the merged "Old name -> Baiyan" row displayed as "Old name".
	const registry = [{ id: 'p1', name: 'P1' }];
	const runtimes = [{
		id: 'p1',
		service: { state: {
			projects: { p1: { id: 'p1', workspacePath: '' } },
			members: {
				a: { id: 'm1', name: 'Old name', kind: 'agent', status: 'idle' },
				b: { id: 'm2', name: 'Baiyan', kind: 'agent', status: 'idle' },
			},
			tasks: {},
		} },
	}];
	const rows = aggregatePeople(registry, runtimes, { aliases: { 'Old name': 'name:Baiyan' } });
	assert.equal(rows.length, 1);
	assert.equal(rows[0].name, 'Baiyan');
	assert.equal(rows[0].projects[0].memberIds.length, 2);
});

test('people pool excludes archived registry and ledger rows without mutating their data', () => {
	const common = { name: 'Qinglan', kind: 'agent' };
	const active = fakeRuntime('active', 'Work', {
		members: [{ ...common, id: 'm1' }],
		tasks: [{ id: 't1', status: 'pending', ownerId: 'm1', blockedBy: [] }],
	});
	const archived = fakeRuntime('archived', 'History', {
		members: [{ ...common, id: 'm1', lastFailure: { category: 'rate_limit' } }, { id: 'm2', name: 'Archived member', kind: 'agent' }],
		tasks: [{ id: 't2', status: 'pending', ownerId: 'm1', blockedBy: [] }],
	});
	const ledgerArchived = fakeRuntime('ledgerArchived', 'Ledger archived', {
		members: [{ id: 'm3', name: 'Ledger archived member', kind: 'agent' }],
	});
	ledgerArchived.service.state.projects = { ledgerArchived: { status: 'archived' } };
	const original = structuredClone([active, archived, ledgerArchived]);
	const rows = aggregatePeople([
		{ id: 'active', name: 'Work' },
		{ id: 'archived', name: 'History', archived: true },
		{ id: 'ledgerArchived', name: 'Ledger archived', archived: false },
	], [active, archived, ledgerArchived]);
	assert.deepEqual(rows.map((row) => row.name), ['Qinglan']);
	assert.deepEqual(rows[0].projects.map((project) => project.projectId), ['active']);
	assert.equal(rows[0].activeTasks, 1);
	assert.equal(rows[0].failures, 0);
	assert.deepEqual([active, archived, ledgerArchived], original);
});
