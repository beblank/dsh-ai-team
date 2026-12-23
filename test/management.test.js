/**
 * Management-flow tests (docs/11): a project can be created with NO workspace
 * (lightweight entry), member activation on it fails closed with
 * E_WORKSPACE_REQUIRED, and the global people pool aggregates members across
 * projects by name.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { apply, name as pluginName, inject } from '../index.js';

test('workspace-less projects, activation gate and the global people pool', async (t) => {
	const routes = [];
	const root = await mkdtemp(join(tmpdir(), 'ai-team-mgmt-'));
	const previousHome = process.env.DSH_HOME;
	const previousProfile = process.env.DSH_PROFILE;
	process.env.DSH_HOME = root;
	process.env.DSH_PROFILE = 'mgmt';
	// Plugin runtime errors go to console.error: assertions do not see them, but they are real failures
	// (the 0.4.52 `reconciled is not defined` slipped through this way). After the whole flow ends
	// there must be none.
	const consoleErrors = [];
	const realConsoleError = console.error;
	const realConsoleWarn = console.warn;
	const capture = (...args) => { consoleErrors.push(args.map(String).join(' ')); };
	console.error = capture;
	console.warn = capture;
	t.after(() => {
		console.error = realConsoleError;
		console.warn = realConsoleWarn;
	});
	let disposeEffect = null;
	const ctx = {
		effect(fn) {
			disposeEffect = fn();
		},
		on() {
			return () => {};
		},
		get(id) {
			if (id === 'connection') return { requestRejection: () => undefined };
			if (id === 'webServer') {
				return { register(route) { routes.push(route); return () => {}; } };
			}
			if (id === 'permissionPresets') {
				return {
					catalog: () => ({ defaultPreset: 'danger-full-access', options: [], defaultOptions: [] }),
					resolve: () => ({ sandbox: 'danger-full-access', approval: 'never' }),
					set: () => {},
				};
			}
			if (id === 'sandboxPolicy') return { defaultMode: 'danger-full-access', overrideOf: () => 'danger-full-access' };
			return undefined;
		},
	};
	let server = null;
	try {
		apply(ctx);
		assert.equal(pluginName, 'ai-team');
		assert.deepEqual(inject, ['webServer', 'connection', 'permissionPresets', 'sandboxPolicy', 'tools', 'shell', 'agents', 'subagents', 'sessions', 'systemPrompt'], 'inject declares every service the plugin touches (cordis proxies need it)');
		const route = routes[0];
		server = createServer((req, res) => route.handler(req, res));
		await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
		const base = `http://127.0.0.1:${server.address().port}`;
		const post = async (path, body) => {
			const response = await fetch(base + path, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(body),
			});
			return { status: response.status, body: await response.json().catch(() => null) };
		};

		// Explicitly requesting a missing project must return 404: otherwise an old link silently shows another project after deletion.
		const missing = await fetch(`${base}/ai-team/api/bootstrap?project=prj_does_not_exist`);
		assert.equal(missing.status, 404);
		const missingBody = await missing.json().catch(() => null);
		assert.equal(missingBody?.error?.code, 'NOT_FOUND');
		// Creating a project requires a real existing directory (enforced by the server).
		const workspaceDir = await mkdtemp(join(tmpdir(), 'ai-team-mgmt-ws-'));

		// First install: the default project has **no** workspace, and the UI enters a "workspace required" state;
		// the host only provides a suggestion (config -> host cwd -> home directory) and does not write it for the user.
		const before = await (await fetch(`${base}/ai-team/api/bootstrap`)).json();
		assert.ok(before.project, 'bootstrap must return a project: ' + JSON.stringify(before).slice(0, 400));
		assert.equal(before.project.workspacePath ?? '', '', 'a fresh project must start without a workspace');
		assert.equal(before.setupRequired, true);
		assert.equal(typeof before.defaultWorkspace, 'string');
		const discussion = await post('/ai-team/api/projects/prj_main/commands', { type: 'stream.post', payload: { body: 'can chat even without a workspace' } });
		assert.equal(discussion.status, 200);
		const blocked = await post('/ai-team/api/projects/prj_main/commands', { type: 'member.activate', payload: { memberId: 'mem_lead' } });
		assert.equal(blocked.status, 409);
		assert.equal(blocked.body.error.code, 'E_WORKSPACE_REQUIRED');

		// Once the user sets a workspace, the first-run state must clear (otherwise the UI stays stuck on onboarding).
		const setWorkspace = await post('/ai-team/api/projects/prj_main/commands', {
			type: 'project.workspace.update',
			payload: { workspacePath: workspaceDir },
		});
		assert.equal(setWorkspace.status, 200, JSON.stringify(setWorkspace.body));
		const afterSetup = await (await fetch(`${base}/ai-team/api/bootstrap`)).json();
		assert.equal(afterSetup.project.workspacePath, workspaceDir);
		assert.equal(afterSetup.setupRequired, false, 'setup must clear once a workspace exists');

		// Creating a new project requires a workspace (a project that cannot be used must not be created).
		const noWorkspace = await post('/ai-team/api/projects/prj_main/commands', {
			type: 'project.create',
			payload: { name: 'Project without workspace', goal: 'should be rejected' },
		});
		assert.equal(noWorkspace.status, 400, JSON.stringify(noWorkspace.body));
		const withWorkspace = await post('/ai-team/api/projects/prj_main/commands', {
			type: 'project.create',
			payload: { name: 'Project with workspace', goal: 'ok', workspacePath: workspaceDir },
		});
		assert.equal(withWorkspace.status, 200, JSON.stringify(withWorkspace.body));
		assert.equal(withWorkspace.body.project.workspacePath, workspaceDir);

		// People pool: members with the same name are aggregated into one row across projects.
		const people = await (await fetch(`${base}/ai-team/api/people`)).json();
		assert.equal(people.ok, true);
		assert.ok(Array.isArray(people.people) && people.people.length > 0);
		const lead = people.people.find((person) => person.name === 'Moyuan');
		assert.ok(lead, 'default Lead appears in the pool');
		assert.deepEqual(lead.projects.map((row) => row.projectId).sort(), ['prj_main'].concat([withWorkspace.body.project.id]).sort());
		assert.ok(lead.projects.every((row) => row.activeTasks === 0));

		// Opening a new project seeds its member roster as usual (the data basis for each project's own sessions).
		const activate = await post('/ai-team/api/projects/prj_main/commands', {
			type: 'project.activate',
			payload: { projectId: withWorkspace.body.project.id },
		});
		assert.equal(activate.status, 200);
		const bootLite = await (await fetch(`${base}/ai-team/api/bootstrap?project=${withWorkspace.body.project.id}`)).json();
		assert.equal(bootLite.project.name, 'Project with workspace');
		assert.equal(bootLite.agents.length > 0, true, 'default roster seeded for the new project');
		// #103: after actual HTTP archiving, the people pool and stats no longer include the project, while the original project remains viewable.
		const archivedId = withWorkspace.body.project.id;
		const archivedPath = `/ai-team/api/projects/${archivedId}/commands`;
		const task = await post(archivedPath, { type: 'task.create', payload: {
			title: 'Task kept after archive', resultDefinition: 'Verify', ownerId: 'mem_lead',
		} });
		assert.equal(task.status, 200, JSON.stringify(task.body));
		const leadBefore = (await (await fetch(`${base}/ai-team/api/people`)).json()).people.find((person) => person.name === 'Moyuan');
		assert.ok(leadBefore.activeTasks > 0);
		const archive = await post(archivedPath, { type: 'project.archive', payload: {} });
		assert.equal(archive.status, 200, JSON.stringify(archive.body));
		const leadAfter = (await (await fetch(`${base}/ai-team/api/people`)).json()).people.find((person) => person.name === 'Moyuan');
		assert.deepEqual(leadAfter.projects.map((row) => row.projectId), ['prj_main']);
		assert.equal(leadAfter.activeTasks, 0);
		const history = await fetch(`${base}/ai-team/api/bootstrap?project=${archivedId}`);
		assert.equal(history.status, 200);
		const archivedView = await history.json();
		assert.equal(archivedView.project.id, archivedId);
		assert.equal(archivedView.project.archived, true);
		assert.ok(archivedView.tasks.some((row) => row.title === 'Task kept after archive'));
		const stale = await post(archivedPath, { type: 'member.config.update', payload: {
			memberId: 'mem_lead', patch: { model: 'test-model' }, reason: 'people pool model',
		} });
		assert.equal(stale.status, 409);
		assert.equal(stale.body.error.code, 'E_INVALID_STATE');
		// No plugin-level runtime errors are allowed in the normal flow.
		const runtimeErrors = consoleErrors.filter((line) => /\[ai-team\].*(failed|error)/i.test(line));
		assert.deepEqual(runtimeErrors, [], 'plugin must not log runtime errors during a healthy flow');
	} finally {
		server?.close();
		try { disposeEffect?.(); } catch { /* already disposed */ }
		process.env.DSH_HOME = previousHome;
		process.env.DSH_PROFILE = previousProfile;
		await rm(root, { recursive: true, force: true });
	}
});
