import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadCatalog, resolveTeam, suggestTeamSupplements } from '../lib/domain/catalog.js';
import { ProjectRuntime } from '../lib/host/project-runtime.js';

test('ProjectRuntime owns one ledger and reopens the same Project', async (t) => {
	const root = mkdtempSync(join(tmpdir(), 'ai-team-runtime-'));
	t.after(() => rmSync(root, { recursive: true, force: true }));

	const first = await ProjectRuntime.open({ rootDir: root, projectId: 'p1' });
	assert.equal(first.ledger.projectId, 'p1');
	assert.equal(first.service.state.members.mem_human.kind, 'human');
	assert.equal(first.service.state.members.mem_lead.name, 'Moyuan');
	assert.equal(first.service.state.members.mem_ux.role, 'UX Designer');
	assert.equal(first.service.state.members.mem_biz.role, 'Business Analyst');
	assert.equal(first.service.state.members.mem_maker.name, 'Qinglan');
	assert.equal(first.service.state.members.mem_check.name, 'Baiyan');
	assert.equal(first.service.state.members.mem_lead.role, 'PMO Lead');
	assert.equal(first.service.state.members.mem_maker.role, 'Executor');
	assert.equal(first.service.state.members.mem_check.role, 'QA Acceptor');
	assert.equal(first.service.state.projects.p1.name, 'My Project');
	assert.equal(first.service.state.projects.p1.ownerMemberId, 'mem_lead');
	await first.service.dispatch({
		type: 'task.create',
		actor: { kind: 'human', memberId: 'mem_human' },
		projectId: 'p1',
		payload: { title: 'Persistent task', resultDefinition: 'done', ownerId: 'mem_human' },
	});
	first.close();

	const reopened = await ProjectRuntime.open({ rootDir: root, projectId: 'p1' });
	assert.equal(reopened.service.state.tasks[Object.keys(reopened.service.state.tasks)[0]].title, 'Persistent task');
	assert.equal(Object.keys(reopened.service.state.members).length, 7);
	reopened.close();

	const second = await ProjectRuntime.open({ rootDir: root, projectId: 'p2' });
	assert.equal(second.service.state.projects.p2.name, 'My Project');
	assert.equal(second.service.state.projects.p2.ownerMemberId, 'mem_lead');
	assert.equal(Object.keys(second.service.state.members).length, 7);
	assert.equal(Object.keys(second.service.state.tasks).length, 0);
	second.close();
});

test('legacy default names are upgraded once without touching custom names', async (t) => {
	const root = mkdtempSync(join(tmpdir(), 'ai-team-runtime-legacy-'));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const first = await ProjectRuntime.open({ rootDir: root, projectId: 'p3' });
	await first.service.dispatch({
		type: 'member.profile.update',
		actor: { kind: 'human', memberId: 'mem_human' },
		projectId: 'p3',
		payload: { memberId: 'mem_lead', name: '\u6c88\u821f' },
	});
	await first.service.dispatch({
		type: 'member.profile.update',
		actor: { kind: 'human', memberId: 'mem_human' },
		projectId: 'p3',
		payload: { memberId: 'mem_maker', name: 'My Own Name' },
	});
	first.close();
	const reopened = await ProjectRuntime.open({ rootDir: root, projectId: 'p3' });
	assert.equal(reopened.service.state.members.mem_lead.name, 'Moyuan');
	assert.equal(reopened.service.state.members.mem_maker.name, 'My Own Name');
	reopened.close();
});

test('a new project can finish seeding the confirmed roster after an initial write stopped', async (t) => {
	const root = mkdtempSync(join(tmpdir(), 'ai-team-runtime-seed-retry-'));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const projectId = 'prj_partial_roster';
	const catalog = loadCatalog();
	const docs = resolveTeam(catalog, 'docs');
	const { preset } = suggestTeamSupplements(catalog, docs, 'Organize documentation and run an interaction review', 6);
	const actor = { kind: 'human', memberId: 'mem_human' };
	const input = { rootDir: root, projectId, workspacePath: root, pmoAuto: false };
	const interrupted = await ProjectRuntime.open({ ...input, seed: false });
	await interrupted.service.dispatch({ type: 'member.add', actor, projectId, payload: { id: actor.memberId, name: 'You', kind: 'human' } });
	await interrupted.service.dispatch({ type: 'project.create', actor, projectId, payload: { name: 'Documentation Team', workspacePath: root, pmoAuto: false } });
	const lead = preset.team.members.find(({ id }) => id === preset.team.lead);
	await interrupted.service.dispatch({
		type: 'member.add', actor, projectId,
		payload: { id: lead.id, name: lead.name, role: lead.role, team: preset.id, talent: lead.talent.id },
	});
	interrupted.close();

	const retried = await ProjectRuntime.open({ ...input, teamPreset: preset, resumeInitialRoster: true });
	try {
		assert.equal(retried.service.state.projects[projectId].ownerMemberId, lead.id);
		assert.equal(retried.service.state.projects[projectId].pmoAuto, false);
		assert.equal(retried.ledger.events.filter(({ type }) => type === 'project/created').length, 1);
		assert.equal(retried.ledger.events.filter(({ type, payload }) => type === 'project/member-added' && payload.memberId === lead.id).length, 1);
		assert.equal(Object.values(retried.service.state.members).filter(({ kind }) => kind === 'agent').length, 6);
		assert.equal(retried.service.state.members.mem_ux_designer.talent, 'ux-designer');
	} finally {
		retried.close();
	}
	const registered = await ProjectRuntime.open({ ...input, teamPreset: docs });
	try {
		assert.equal(Object.values(registered.service.state.members).filter(({ kind }) => kind === 'agent').length, 6);
		assert.equal(registered.service.state.members.mem_ux_designer.talent, 'ux-designer');
	} finally {
		registered.close();
	}
});
