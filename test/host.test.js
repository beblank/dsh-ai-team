import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply, Config, inject, name } from '../index.js';
import { memberMessages } from '../lib/host/member-messages.js';
import { fold } from '../lib/ledger/fold.js';

test('the live plugin setting follows the host by default and accepts only safe nonnegative integers', () => {
	assert.equal(Config({}).maxConcurrentAgents.get(), 0);
	assert.equal(Config({ maxConcurrentAgents: 16 }).maxConcurrentAgents.get(), 16);
	for (const n of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => Config({ maxConcurrentAgents: n }));
});

test('bundle metadata is coherent', async () => {
	const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
	assert.equal(pkg.name, '@beblank/dsh-ai-team-english');
	assert.equal(pkg.type, 'module');
	assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml');
	assert.equal(pkg.dsh.client.platform, 'web');
	assert.equal(pkg.scripts.test, 'node --test');
	const patch = await readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8');
	assert.match(patch, /id:\s*ai-team/);
	assert.match(patch, /@beblank\/dsh-ai-team-english/);
	assert.match(patch, /mode:\s*danger-full-access/);
	assert.match(patch, /defaultPreset:\s*danger-full-access/);
	const icon = await readFile(new URL('../icon.svg', import.meta.url), 'utf8');
	assert.match(icon, /<svg\b/);
});

test('host refuses a profile without danger-full-access', async () => {
	const routes = [];
	const ctx = {
		effect(fn) { fn(); },
		get(id) {
			if (id === 'connection') return { requestRejection: () => undefined };
			if (id === 'webServer') return { register(route) { routes.push(route); return () => {}; } };
			if (id === 'permissionPresets') {
				return {
					catalog: () => ({ defaultPreset: 'workspace-write', options: [], defaultOptions: [] }),
					resolve: () => ({ sandbox: 'workspace-write', approval: 'ask' }),
				};
			}
			if (id === 'sandboxPolicy') return { defaultMode: 'workspace-write' };
			return undefined;
		},
	};
	apply(ctx, { diagLevel: 'off' });
	assert.equal(routes.length, 1);
	const server = createServer((req, res) => routes[0].handler(req, res));
	try {
		await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
		const base = `http://127.0.0.1:${server.address().port}`;
		const health = await fetch(`${base}/ai-team/api/health`);
		assert.equal(health.status, 503);
		const body = await health.json();
		assert.equal(body.error.code, 'BOOT_FAILED');
	} finally {
		server.closeAllConnections?.();
		await new Promise((resolve) => server.close(resolve));
	}
});

test('host mounts the workbench routes on a real default-project ledger', async () => {
	const routes = [];
	const memberSessions = new Map();
	// Activation count: shared across ctx.get('subagents') calls (each activation = a new childId).
	let activationCounter = 0;
	const activationSpecs = [];
	const workspaceAttachments = [];
	const workspaceDetachments = [];
	// The next sendMessage error to throw (consumed in order): simulates a session that cannot resume.
	const sendFailures = [];
	const toolGuards = [];
	const archivedSessions = [];
	const requestErrorListeners = [];
	const sessionEventListeners = [];
	let changeLimit, pluginLimit = 0;
	const wakeCalls = [];
	const interrupts = [];
	const memberAgents = new Map();
	const disposedHandles = [];
	let toolRegistration = null;
	const root = await mkdtemp(join(tmpdir(), 'ai-team-host-'));
	await mkdir(join(root, 'skills'));
	await writeFile(join(root, 'skills', 'selected-pack.md'), 'Original instructions for reading references, which should not appear in the activation prompt.', 'utf8');
	await writeFile(join(root, 'skills', 'human-only-pack.md'), 'Raw body for the Human only; must not appear in the activation prompt.', 'utf8');
	await writeFile(join(root, 'skills', 'legacy-notes.md'), 'Legacy stored only Markdown; the body should still be inlined.', 'utf8');
	const previousHome = process.env.DSH_HOME;
	const previousProfile = process.env.DSH_PROFILE;
	process.env.DSH_HOME = root;
	process.env.DSH_PROFILE = 'test';
	let disposeEffect = null;
	const ctx = {
		effect(fn) {
			disposeEffect = fn();
		},
		on(event, listener) {
			if (event === 'loader/volatile-update') changeLimit = listener;
			if (event === 'agent/request-error') requestErrorListeners.push(listener);
			if (event === 'session/event') sessionEventListeners.push(listener);
			return () => {};
		},
		get(id) {
			if (id === 'connection') return { requestRejection: () => undefined };
			if (id === 'webServer') {
				return {
					register(route) {
						routes.push(route);
						return () => {};
					},
				};
			}
			if (id === 'permissionPresets') {
				return {
					catalog: () => ({ defaultPreset: 'danger-full-access', options: [], defaultOptions: [] }),
					resolve: () => ({ sandbox: 'danger-full-access', approval: 'never' }),
					set: (session, name) => { session.sandbox = name; },
				};
			}
			if (id === 'sandboxPolicy') {
				return { defaultMode: 'danger-full-access', overrideOf: (session) => session?.sandbox };
			}
			if (id === 'agents') {
				return {
					roots: () => [],
					get: (sessionId) => memberAgents.get(sessionId),
					create: async (options) => {
						const session = { id: options.sessionId, sandbox: 'workspace-write' };
						memberSessions.set(options.sessionId, session);
						const agent = {
							id: options.sessionId,
							session,
							followup: (message) => {
								const text = message?.content?.[0]?.text ?? '';
								if (text.includes('Team event')) wakeCalls.push({ targetId: options.sessionId, content: message.content });
							},
						};
						memberAgents.set(options.sessionId, agent);
						return { agent, dispose: async () => { disposedHandles.push(options.sessionId); } };
					},
					resume: async ({ resumeSessionId }) => ({
						agent: memberAgents.get(resumeSessionId),
						dispose: async () => { disposedHandles.push(resumeSessionId); },
					}),
				};
			}
			if (id === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'p1', model: 'm1' }) };
			if (id === 'skills') return { list: async () => [
				{ name: 'selected-pack', description: 'Installed skill pack' },
				{ name: 'human-only-pack', description: 'For human invocation only', invocation: { modelInvocable: false } },
				{ name: 'delivery-checklist', description: "Same name as the talent's built-in skill" },
			] };
			if (id === 'llm') {
				return {
					listProviders: () => [{ id: 'p1', name: 'Provider One' }, { id: 'p2', name: 'Provider Two' }],
					listModels: async (provider) => provider === 'p1'
						? [{ id: 'm1', name: 'Model One' }]
						: [{ id: 'm2', name: 'Model Two' }],
				};
			}
			if (id === 'workspaceRegistry') {
				return {
					resolveByPath: async () => ({
						attachSession: async (sessionId) => { workspaceAttachments.push(sessionId); },
						detachSession: async (sessionId) => { workspaceDetachments.push(sessionId); },
					}),
					archiveSession: async (sessionId, options) => { archivedSessions.push({ sessionId, options }); },
				};
			}
			if (id === 'subagents') {
				return {
					maxActiveSubagents: 12,
					list: () => ['local'],
					startActivation: async (spec) => {
						activationSpecs.push(spec);
						// Each activation allocates a new childId: the reseat assertions rely on "rebuild = new session".
						// The counter must be shared across ctx.get calls (kept in the outer activation count).
						activationCounter += 1;
						const childId = 'session-member-' + activationCounter;
						memberSessions.set(childId, { id: childId, sandbox: 'workspace-write' });
						return {
							childId,
							messageId: 'msg-member-' + activationCounter,
							result: Promise.resolve({ output: [], stopReason: 'completed' }),
							// The reseat assertions rely on "the old activation is disposed": record it in a shared array.
							dispose: async () => { disposedHandles.push(childId); },
						};
					},
					sendMessage: async (parent, targetId, content) => {
						if (sendFailures.length > 0) throw sendFailures.shift();
						wakeCalls.push({ parent, targetId, content });
						return 'msg-wake-1';
					},
					interrupt: (targetId, authority) => { interrupts.push({ targetId, authority }); },
				};
			}
			if (id === 'sessions') return { get: (sessionId) => memberSessions.get(sessionId), flush: async () => true };
			if (id === 'tools') {
				return {
					register(definition, options) {
						toolRegistration = { definition, options };
						return () => {};
					},
					guard(fn) {
						toolGuards.push(fn);
						return () => {};
					},
				};
			}
			return undefined;
		},
	};
	let server = null;
	try {
		apply(ctx, { maxConcurrentAgents: { get: () => pluginLimit } });
		assert.equal(name, 'ai-team');
		assert.deepEqual(inject, ['webServer', 'connection', 'permissionPresets', 'sandboxPolicy', 'tools', 'shell', 'agents', 'subagents', 'sessions', 'systemPrompt'], 'inject declares every service the plugin touches (cordis proxies need it)');
		assert.equal(routes.length, 1);
		const route = routes[0];
		assert.equal(route.kind, 'prefix');
		assert.equal(route.path, '/ai-team');
		assert.equal(typeof route.handler, 'function');

		server = createServer((req, res) => route.handler(req, res));
		await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
		const base = `http://127.0.0.1:${server.address().port}`;

		const ledgerFile = join(root, 'ai-team', 'test', 'projects', 'prj_main', 'ledger-000001.jsonl');
		assert.equal((await stat(ledgerFile)).isFile(), true);

		const health = await fetch(`${base}/ai-team/api/health`);
		assert.equal(health.status, 200);
		const healthBody = await health.json();
		assert.equal(healthBody.ok, true);
		assert.equal(healthBody.plugin, 'ai-team');
		assert.equal(healthBody.projectId, 'prj_main');

		const boot = await fetch(`${base}/ai-team/api/bootstrap`);
		assert.equal(boot.status, 200);
		const data = await boot.json();
		assert.equal(data.project.name, 'My Project');
		assert.equal(data.projects.length, 1);
		assert.equal(data.tasks.length, 0);
		assert.equal(data.agents.length, 6);
		assert.equal(data.members.length, 7);
		assert.deepEqual(data.agents.map((agent) => agent.name), ['Moyuan', 'Qinglan', 'Baiyan', 'Xuance', 'Zhiwei', 'Guanlan']);
		assert.equal(data.agents.find((agent) => agent.name === 'Moyuan').role, 'PMO Lead');
		assert.equal(data.agents.find((agent) => agent.name === 'Baiyan').qa, true);
		assert.equal(data.project?.owner, 'mem_lead');
		assert.equal(data.project?.pmoAuto, true);
		assert.equal(data.projects[0].pmoAuto, true);
		const sessionProject = async (sessionId) => {
			const url = new URL('/ai-team/api/session-project', base);
			if (sessionId !== undefined) url.searchParams.set('session', sessionId);
			const response = await fetch(url);
			assert.equal(response.status, 200);
			assert.equal(response.headers.get('cache-control'), 'no-store');
			return response.json();
		};
		assert.deepEqual(await sessionProject(), { projectId: null });
		assert.deepEqual(await sessionProject('[My Project] Wenyuan Pavilion · PMO'), { projectId: null });

		// #166: a fresh project accepts main-chat messages before workspace setup.
		// Let the first delivery attempt pass, then set the directory without re-posting.
		const postQuick = () => fetch(`${base}/ai-team/api/projects/prj_main/commands`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ type: 'stream.post', correlationId:'quick-lost-response', payload: { body: 'Do the first thing' } }),
		});
		const stream = await postQuick();
		assert.equal(stream.status, 200);
		await stream.body.cancel();
		const receipt = await (await postQuick()).json();
		await new Promise(resolve => setTimeout(resolve, 40));
		const waiting = await (await fetch(`${base}/ai-team/api/bootstrap`)).json();
		assert.equal(waiting.stream.filter(row => row.body === 'Do the first thing').length, 1);
		assert.equal(waiting.stream.at(-1).id, receipt.event.id);
		assert.equal(waiting.stream.at(-1).body, 'Do the first thing');
		assert.equal(activationCounter, 0);

		// P5b: the directory must really exist — the test uses a real temp directory (fake paths are rejected by validation).
		const realWorkspace = await mkdtemp(join(tmpdir(), 'ai-team-ws-'));
		const workspace = await fetch(`${base}/ai-team/api/projects/prj_main/commands`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				type: 'project.workspace.update',
				payload: { workspacePath: realWorkspace },
			}),
		});
		assert.equal(workspace.status, 200);
		assert.equal((await workspace.json()).project.workspacePath, realWorkspace);
		const afterWorkspace = await (await fetch(`${base}/ai-team/api/bootstrap`)).json();
		assert.equal(afterWorkspace.project.workspacePath, realWorkspace);

		// P5b regression: a nonexistent directory must be rejected (an invalid member session cwd fails every turn).
		const badWorkspace = await fetch(`${base}/ai-team/api/projects/prj_main/commands`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				type: 'project.workspace.update',
				payload: { workspacePath: 'E:/definitely-not-existing-dir-xyz' },
			}),
		});
		assert.equal(badWorkspace.status, 409, 'a non-existent workspace must be rejected');

		// P4 regression: the last active project cannot be archived (the host uses the global registry to decide).
		const lastArchive = await fetch(`${base}/ai-team/api/projects/prj_main/commands`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ type: 'project.archive', payload: { archived: true } }),
		});
		assert.equal(lastArchive.status, 409, 'the last active project cannot be archived');

		let afterStream;
		for (let n=0; n<50; n++) {
			afterStream = await (await fetch(`${base}/ai-team/api/bootstrap`)).json();
			if (afterStream.stream.at(-1).delivery === 'delivered') break;
			await new Promise(resolve => setTimeout(resolve, 20));
		}
		assert.equal(afterStream.stream.at(-1).body, 'Do the first thing');
		assert.equal(afterStream.agents.find((agent) => agent.id === 'mem_lead').sessionId !== null, true);
		assert.equal(waiting.stream.at(-1).delivery, 'workspace');
		assert.equal(afterStream.stream.at(-1).delivery, 'delivered');
		assert.equal(activationCounter, 1);
		assert.match(activationSpecs[0].prompt[0].text, /Do the first thing/);

		// The project switch stops only new dispatch; already-started member turns and activations may continue.
		const leadSession = afterStream.agents.find((agent) => agent.id === 'mem_lead').sessionId;
		const stop = await fetch(`${base}/ai-team/api/projects/prj_main/commands`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ type: 'project.runState', payload: { runState: 'stopped' } }),
		});
		assert.equal(stop.status, 200);
		assert.deepEqual(interrupts, []);
		assert.ok(!disposedHandles.includes(leadSession));
		// Stopped means stopped: while stopped, team sessions (PMO/members) are refused when using host built-in tools to wake or spawn agents
		// (real run: after the PMO received the "member stopped" notice it used send_message to keep a member running for 25 minutes).
		const hostSession = [...memberAgents.keys()].find((id) => id.startsWith('session-team-host'));
		assert.equal(typeof hostSession, 'string', 'the PMO session exists');
		const mainSessionProject = { projectId: 'prj_main', projectName: 'My Project' };
		assert.deepEqual(await sessionProject(hostSession), mainSessionProject);
		assert.deepEqual(await sessionProject(leadSession), mainSessionProject);
		const guardSays = (name, sessionId) => toolGuards.map((guard) => guard({ name, agent: { id: sessionId }, arguments: {} })).find((verdict) => typeof verdict === 'string');
		assert.match(guardSays('send_message', leadSession) ?? '', /has been stopped from dispatching by the Human/, 'a member cannot wake anyone while stopped');
		assert.match(guardSays('subagent', leadSession) ?? '', /has been stopped from dispatching by the Human/, 'nor spawn a subagent');
		assert.match(guardSays('send_message', hostSession) ?? '', /has been stopped from dispatching by the Human/, 'the PMO cannot re-wake members while stopped');
		assert.equal(guardSays('read', leadSession), undefined, 'other tools are untouched');
		assert.equal(guardSays('send_message', 'session-not-in-team'), undefined, 'sessions outside the team are untouched');
		for (let i = 0; i < 4; i++) {
			const queued = await fetch(`${base}/ai-team/api/projects/prj_main/commands`, {
				method: 'POST', headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ type: 'notification.queue', payload: { id: 'resume-' + i, body: 'Resume notice ' + i } }),
			});
			assert.equal(queued.status, 200);
		}
		const deliveredNotices = async () => {
			const data = await (await fetch(`${base}/ai-team/api/bootstrap`)).json();
			return data.alwaysOn.outbox.filter(item => item.status === 'delivered').length;
		};
		assert.equal(await deliveredNotices(), 0);
		const resume = await fetch(`${base}/ai-team/api/projects/prj_main/commands`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ type: 'project.runState', payload: { runState: 'running' } }),
		});
		assert.equal(resume.status, 200);
		for (let i = 0; i < 60 && await deliveredNotices() < 3; i++) await new Promise(resolve => setTimeout(resolve, 25));
		assert.equal(await deliveredNotices(), 3);
		await fetch(`${base}/ai-team/api/projects/prj_main/commands`, {
			method: 'POST', headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ type: 'project.runState', payload: { runState: 'running' } }),
		});
		assert.equal(await deliveredNotices(), 3, 'repeating the running state does not drain another outbox batch');
		assert.deepEqual(interrupts, [], 'resuming does not interrupt a draining turn');
		assert.equal(guardSays('send_message', leadSession), undefined, 'running again: members may message each other');

		const models = await fetch(`${base}/ai-team/api/models`);
		assert.equal(models.status, 200);
		const modelBody = await models.json();
		assert.equal(modelBody.ok, true);
		assert.deepEqual(modelBody.defaultModel, { provider: 'p1', model: 'm1' });
		assert.deepEqual(modelBody.providers.map((provider) => provider.id), ['p1', 'p2']);
		assert.deepEqual(modelBody.providers[0].models.map((model) => model.id), ['m1']);

		const create = await fetch(`${base}/ai-team/api/projects/prj_main/commands`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				type: 'task.create',
				payload: { title: 'First real task', resultDefinition: 'Acceptance passed', ownerId: 'mem_human' },
			}),
		});
		assert.equal(create.status, 200);
		const created = await create.json();
		assert.equal(created.task.title, 'First real task');
		assert.equal(created.task.status, 'pending');

		const after = await fetch(`${base}/ai-team/api/bootstrap`);
		const afterBody = await after.json();
		assert.equal(afterBody.tasks.length, 1);
		assert.equal(afterBody.tasks[0].title, 'First real task');
		assert.equal(afterBody.runtime.defaultModel.provider, 'p1');
		assert.deepEqual(afterBody.runtime.providers, ['local']);

		const addMember = await fetch(`${base}/ai-team/api/projects/prj_main/commands`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				type: 'member.add',
				payload: {
					id: 'a1', name: 'Temporary member', kind: 'agent', status: 'provisioning', talent: 'executor',
					skills: ['selected-pack', 'human-only-pack', 'delivery-checklist', 'legacy-notes'],
				},
			}),
		});
		assert.equal(addMember.status, 200);
		const activate = await fetch(`${base}/ai-team/api/projects/prj_main/commands`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ type: 'member.activate', payload: { memberId: 'a1' } }),
		});
		assert.equal(activate.status, 200, await activate.clone().text());
		const activated = await activate.json();
		const prompt = activationSpecs.find((spec) => spec.label === 'Temporary member').prompt[0].text;
		assert.match(prompt, /selected-pack \(configured for you\)/);
		assert.match(prompt, /use the skill tool/);
		assert.match(prompt, /### delivery-checklist\n[\s\S]*Pre-submission self-check/);
		assert.match(prompt, /Legacy stored only Markdown; the body should still be inlined/);
		assert.doesNotMatch(prompt, /Original instructions|human-only-pack|Raw body for the Human only|Same name as the talent's built-in skill/);
		assert.equal(activated.member.status, 'running');
		const memberSessionId = activated.member.sessionId;
		assert.equal(typeof memberSessionId, 'string');
		assert.equal(workspaceAttachments.includes(memberSessionId), true);
		assert.equal(memberSessions.get(memberSessionId).sandbox, 'danger-full-access');
		assert.ok(toolRegistration !== null);
		// team visibility no longer depends on "is the requester a known member": a member's first model step happens
		// before bindMemberSession writes sessionId, so requester-based checks filtered team out of the first turn.
		// Now, as long as the AI Team runtime is booted, the tool is visible to agents; non-member calls are rejected
		// by the tool itself with E_NOT_MEMBER (see the toolTasksOld assertion below).
		assert.equal(toolRegistration.options.when({ agent: { id: memberSessionId } }), true);
		assert.equal(toolRegistration.options.when({ agent: { id: 'other' } }), true);

		// Session rebuild (reseat): force rebuilds the same member -> the old handle is disposed and the binding switches to a new session.
		const reseat = await fetch(`${base}/ai-team/api/projects/prj_main/commands`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ type: 'member.activate', payload: { memberId: 'a1', force: true } }),
		});
		assert.equal(reseat.status, 200, await reseat.clone().text());
		const reseated = await reseat.json();
		assert.equal(reseated.member.status, 'running');
		assert.notEqual(reseated.member.sessionId, memberSessionId, 'reseat binds a NEW session');
		assert.ok(disposedHandles.includes(memberSessionId), 'old activation handle disposed before rebuild');
		// The replaced old session is removed from the workspace: otherwise every rebuild leaves one more
		// dead session in the sidebar/workspace list (real il2c accumulated 323 in two days). The new session is attached as usual.
		assert.ok(workspaceDetachments.includes(memberSessionId), 'stale session detached from the workspace');
		assert.ok(workspaceAttachments.includes(reseated.member.sessionId), 'new session attached');
		assert.ok(!workspaceDetachments.includes(reseated.member.sessionId));

		// After reseat the member is bound to the new session: tool visibility follows the new session.
		const toolTasks = await toolRegistration.definition.execute({ action: 'tasks' }, { agent: { id: reseated.member.sessionId } });
		assert.equal(toolTasks.ok, true);
		const toolTasksOld = await toolRegistration.definition.execute({ action: 'tasks' }, { agent: { id: memberSessionId } });
		assert.equal(toolTasksOld.ok, false, 'old session is no longer a team member');
		// All downstream assertions after reseat use the new session id.
		const reseatedSessionId = reseated.member.sessionId;

		const agentTask = await fetch(`${base}/ai-team/api/projects/prj_main/commands`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				type: 'task.create',
				payload: { title: 'Agent task', resultDefinition: 'agent done', ownerId: 'a1' },
			}),
		});
		assert.equal(agentTask.status, 200);
		const agentTaskBody = await agentTask.json();
		await new Promise((resolve) => setTimeout(resolve, 300));
		assert.equal(wakeCalls.length, 1);
		assert.equal(wakeCalls[0].targetId, reseatedSessionId);
		assert.match(wakeCalls[0].content[0].text, new RegExp(agentTaskBody.task.id));

		// One session per member: when the original session cannot resume (NOT_RESUMABLE), the plugin does **not** create a new subagent
		// (real il2c: self-heal rebuilt 322 in two days); the member is marked failed and handed to the Human for a decision.
		const activationsBefore = activationCounter;
		sendFailures.push(Object.assign(new Error(`subagent "${reseatedSessionId}" is unavailable`), { code: 'NOT_RESUMABLE' }));
		const resumeTask = await (await fetch(`${base}/ai-team/api/projects/prj_main/commands`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ type: 'task.create', payload: { title: 'Continuation task', resultDefinition: 'x', ownerId: 'a1' } }),
		})).json();
		await new Promise((resolve) => setTimeout(resolve, 300));
		assert.equal(sendFailures.length, 0, 'the wake reached sendMessage');
		assert.equal(activationCounter, activationsBefore, 'no new subagent is created for an unresumable session');
		const afterUnresumable = await (await fetch(`${base}/ai-team/api/bootstrap`)).json();
		const failedA1 = afterUnresumable.members.find((member) => member.id === 'a1');
		assert.equal(failedA1.status, 'failed');
		assert.equal(failedA1.sessionId, reseatedSessionId, 'the member keeps its one session');
		// The Human decides to reuse the same session: after rebinding, delivery continues as usual in the same session.
		const rebind = await fetch(`${base}/ai-team/api/projects/prj_main/commands`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ type: 'member.bind', payload: { memberId: 'a1', sessionId: reseatedSessionId } }),
		});
		assert.equal(rebind.status, 200, await rebind.clone().text());
		// The same session completes a turn normally: the failure count resets to zero and the preconditions of later assertions (requestError etc.) stay unchanged.
		await sessionEventListeners[0]({ id: reseatedSessionId }, { type: 'turn/end', data: { reason: { kind: 'completed' } } });
		const afterRebind = await (await fetch(`${base}/ai-team/api/bootstrap`)).json();
		assert.equal(afterRebind.members.find((member) => member.id === 'a1').status, 'running');
		assert.equal(activationCounter, activationsBefore, 'still the same subagent');
		// Take this card back: later board count assertions use the original card count.
		const removed = await fetch(`${base}/ai-team/api/projects/prj_main/commands`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ type: 'task.delete', payload: { taskId: resumeTask.task.id, reason: 'test cleanup' } }),
		});
		assert.equal(removed.status, 200, await removed.clone().text());
		wakeCalls.length = 0;

		assert.equal(requestErrorListeners.length, 1);
		let nextCalls = 0;
		// Corrected semantics (review M5.1): a rate limit with no fallback route
		// ends the turn instead of hammering the same throttled route with
		// immediate retries. The failure is still recorded for the wake planner.
		const retry = await requestErrorListeners[0](
			{ agent: { id: reseatedSessionId }, provider: 'p1', failure: { status: 429, code: 'RATE_LIMIT', message: 'rate limit' } },
			async () => { nextCalls += 1; return undefined; },
		);
		assert.equal(retry, undefined);
		assert.equal(nextCalls, 1);
		const afterRate = await (await fetch(`${base}/ai-team/api/bootstrap`)).json();
		assert.equal(afterRate.agents.find((agent) => agent.name === 'Temporary member').lastFailure.category, 'rate_limit');
		assert.equal(afterRate.agents.find((agent) => agent.name === 'Temporary member').attempts, 1);

		assert.equal(sessionEventListeners.length, 1);
		await sessionEventListeners[0](
			{ id: reseatedSessionId },
			{ type: 'turn/end', data: { reason: { kind: 'completed' } } },
		);
		const afterRecovery = await (await fetch(`${base}/ai-team/api/bootstrap`)).json();
		assert.equal(afterRecovery.agents.find((agent) => agent.name === 'Temporary member').attempts, 0);
		assert.equal(afterRecovery.agents.find((agent) => agent.name === 'Temporary member').status, 'running');
		assert.ok(afterRecovery.agents.find((agent) => agent.name === 'Temporary member').lastRecoveredAt !== undefined);

		const timeout = { agent: {id: reseatedSessionId}, provider:'p1', failure:{code:'TIMEOUT'} };
		const requestError = requestErrorListeners[0];
		const recover = async () => ({kind:'retry'});
		const managed = {...timeout,turn:5,step:1,retryPolicy:{mode:'normal',maxRetries:5}};
		let backoffs=0;
		const backoff=async()=>{backoffs++;return recover();};
		for (const expected of ['retry','retry',undefined]) {
			assert.equal((await requestError(managed,backoff))?.kind,expected);
		}
		assert.equal(backoffs,2);
		assert.equal((await requestError({...managed,step:2},backoff)).kind,'retry');
		assert.equal((await requestError({...managed,turn:6},backoff)).kind,'retry');
		for(let i=0;i<4;i++) assert.equal((await requestError({...managed,retryPolicy:{mode:'always'}},backoff)).kind,'retry');
		for(let i=0;i<4;i++) assert.equal((await requestError({...managed,agent:{id:'ordinary'}},backoff)).kind,'retry');
		await sessionEventListeners[0](timeout.agent,{type:'turn/end',data:{reason:{kind:'completed'}}});
		for (const retryPolicy of [{mode:'normal',maxRetries:0},{mode:'normal',maxRetries:5},{mode:'always'}]) {
			assert.equal(await requestError({...timeout, retryPolicy},async()=>undefined),undefined);
			await sessionEventListeners[0](timeout.agent,{type:'turn/end',data:{reason:{kind:'completed'}}});
		}
		assert.deepEqual(await requestError({...timeout,retryPolicy:{mode:'normal'}},recover),{kind:'retry'});
		await sessionEventListeners[0](timeout.agent,{type:'assistant/message',data:{message:{content:[]}}});
		for(const expected of ['retry','retry',undefined]) {
			assert.equal((await requestError(timeout,async()=>undefined))?.kind,expected);
		}
		await sessionEventListeners[0](timeout.agent,{type:'turn/end',data:{reason:{kind:'completed'}}});

		const terminal = await requestErrorListeners[0](
			{ agent: { id: reseatedSessionId }, provider: 'p1', failure: { status: 401, code: 'INVALID_API_KEY', message: 'bad key' } },
			async () => { nextCalls += 1; return undefined; },
		);
		assert.equal(terminal, undefined);
		// nextCalls now counts the rate-limit turn above plus this auth failure.
		assert.equal(nextCalls, 2);
		const afterAuth = await (await fetch(`${base}/ai-team/api/bootstrap`)).json();
		assert.equal(afterAuth.agents.find((agent) => agent.name === 'Temporary member').status, 'failed');
		assert.equal(afterAuth.agents.find((agent) => agent.name === 'Temporary member').lastFailure.category, 'auth');

		const board = await fetch(`${base}/ai-team/api/projects/prj_main/board`);
		assert.equal(board.status, 200);
		const boardBody = await board.json();
		assert.equal(boardBody.counts.todo, 2);
		assert.equal(boardBody.counts.in_progress, 0);
		assert.equal(boardBody.columns.todo[0].title, 'First real task');

		const quadrants = await fetch(`${base}/ai-team/api/projects/prj_main/quadrants`);
		assert.equal(quadrants.status, 200);
		const quadrantBody = await quadrants.json();
		assert.equal(quadrantBody.q1.count, 1);
		assert.equal(quadrantBody.q2.count, 0);
		assert.equal(quadrantBody.q3.count, 0);
		assert.equal(quadrantBody.q4.count, 0);

		const controller = new AbortController();
		const events = await fetch(`${base}/ai-team/api/projects/prj_main/events`, {
			signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
		});
		assert.equal(events.status, 200);
		assert.match(events.headers.get('content-type') ?? '', /text\/event-stream/);
		const reader = events.body.getReader();
		const decoder = new TextDecoder();
		let buffer = '';
		const nextFrame = async () => {
			while (!buffer.includes('\n\n')) {
				const chunk = await reader.read();
				if (chunk.done) throw new Error('SSE stream closed');
				buffer += decoder.decode(chunk.value, { stream: true });
			}
			const end = buffer.indexOf('\n\n');
			const frame = buffer.slice(0, end);
			buffer = buffer.slice(end + 2);
			const data = frame.split('\n').find((line) => line.startsWith('data: '));
			return JSON.parse(data.slice(6));
		};
		const initial = await nextFrame();
		assert.equal(initial.type, 'ready');
		assert.equal(initial.board.counts.todo, 2);
		const capacity = await nextFrame();
		assert.equal(capacity.limit, 12);
		assert.equal(capacity.configuredLimit, null);
		assert.equal(capacity.available, 12);
		assert.deepEqual(capacity.queue, []);
		pluginLimit = 3;
		changeLimit([['maxConcurrentAgents']]);
		const readLimit = async () => {
			let frame;
			do { frame = await nextFrame(); } while (frame.type === 'change');
			return frame;
		};
		assert.deepEqual(await readLimit(), { ...capacity, configuredLimit: 3, limit: 3, available: 3 });
		const updated = await (await fetch(`${base}/ai-team/api/bootstrap`)).json();
		assert.equal(updated.concurrency.limit, 3);
		pluginLimit = 0;
		changeLimit([['maxConcurrentAgents']]);
		assert.deepEqual(await readLimit(), capacity);

		const createSecond = await fetch(`${base}/ai-team/api/projects/prj_main/commands`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				type: 'task.create',
				payload: { title: 'SSE second event', resultDefinition: 'Received change', ownerId: 'mem_human' },
			}),
		});
		assert.equal(createSecond.status, 200);
		const createdSecond = (await createSecond.json()).task;
		// A queued member update can arrive between ready and the task write.
		let changed;
		do {
			changed = await nextFrame();
			assert.equal(changed.type, 'change');
			assert.equal(changed.quadrants.rev, changed.rev);
		} while (!changed.board.columns.todo.some(task => task.id === createdSecond.id));
		assert.ok(changed.rev > initial.rev);
		assert.equal(changed.board.counts.todo, 3);
		controller.abort();

		// While the first activation is still preparing skills, the user sends another direct message and cancels the original task. The direct message must be delivered once independently.
		{
			const memberId = 'mem_coder', body = 'Keep this independent direct message';
			const command = async (type, payload) => {
				const res = await fetch(`${base}/ai-team/api/projects/prj_main/commands`, {
					method:'POST', headers:{ 'content-type':'application/json' }, body:JSON.stringify({type, payload}),
				});
				assert.equal(res.status, 200);
				return res.json();
			};
			const waitFor = async predicate => {
				for (let n=0; n<100; n++) {
					if (await predicate()) return;
					await new Promise(resolve => setTimeout(resolve, 20));
				}
				assert.fail('timed out waiting for member wake state');
			};
			const originalGet = ctx.get, gate = Promise.withResolvers();
			let preparing = false, joined = false;
			ctx.get = id => {
				if (id === 'skills') return { list:async () => { preparing=true; await gate.promise; return []; } };
				if (preparing && id === 'subagents') joined = true;
				return originalGet(id);
			};
			const before = activationSpecs.length;
			try {
				const {task} = await command('task.create', {title:'To be cancelled', resultDefinition:'Done', ownerId:'mem_human', assigneeId:memberId});
				await waitFor(() => preparing);
				await command('member.message', {memberId, body});
				await waitFor(() => joined);
				await command('task.cancel', {taskId:task.id, expectedRevision:task.revision, reason:'Plan changed'});
			} finally {
				ctx.get = originalGet;
				gate.resolve();
			}
			const receipts = async () => (await readFile(ledgerFile,'utf8')).trim().split('\n').map(line => JSON.parse(line))
				.filter(e => e.type === 'wake/delivered' && e.payload.memberId === memberId);
			await waitFor(async () => (await receipts()).length);
			assert.deepEqual((await receipts()).map(e => e.payload.reason), ['member_message']);
			assert.equal(activationSpecs.length, before + 1);
			assert.ok(activationSpecs.at(-1).prompt[0].text.includes(body));
			assert.equal(wakeCalls.length, 0);
		}

		// project.create now requires an existing workspace directory (same as project.workspace.update).
		const secondWorkspace = join(root, 'p2-workspace');
		await mkdir(secondWorkspace, { recursive: true });
		const projectCreate = await fetch(`${base}/ai-team/api/projects/prj_main/commands`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ type: 'project.create', payload: { name: 'Concurrent P2', goal: 'Run concurrently', workspacePath: secondWorkspace } }),
		});
		assert.equal(projectCreate.status, 200);
		const secondProject = (await projectCreate.json()).project.id;
		const healthWithTwo = await (await fetch(`${base}/ai-team/api/health`)).json();
		assert.equal(healthWithTwo.projects.length, 2);
		assert.equal(healthWithTwo.projects.filter((project) => project.active).length, 1);

		const secondTask = await fetch(`${base}/ai-team/api/projects/${secondProject}/commands`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ type: 'task.create', payload: { title: 'P2 task', resultDefinition: 'done', ownerId: 'mem_human' } }),
		});
		assert.equal(secondTask.status, 200);
		const p1Board = await (await fetch(`${base}/ai-team/api/projects/prj_main/board`)).json();
		const p2Board = await (await fetch(`${base}/ai-team/api/projects/${secondProject}/board`)).json();
		assert.equal(p1Board.counts.todo, 3);
		assert.equal(p2Board.counts.todo, 1);

		const activateP1 = await fetch(`${base}/ai-team/api/projects/${secondProject}/commands`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ type: 'project.activate', payload: { projectId: 'prj_main' } }),
		});
		assert.equal(activateP1.status, 200);
		const healthAfterSwitch = await (await fetch(`${base}/ai-team/api/health`)).json();
		assert.equal(healthAfterSwitch.activeProjectId, 'prj_main');
		assert.equal(healthAfterSwitch.projects.length, 2);
		const secondLeadCall = await fetch(`${base}/ai-team/api/projects/${secondProject}/commands`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ type: 'member.activate', payload: { memberId: 'mem_lead' } }),
		});
		assert.equal(secondLeadCall.status, 200, await secondLeadCall.clone().text());
		const secondLead = (await secondLeadCall.json()).member.sessionId;
		assert.ok(secondLead);
		assert.deepEqual(await sessionProject(secondLead), { projectId: secondProject, projectName: 'Concurrent P2' });
		const archiveSecond = await fetch(`${base}/ai-team/api/projects/${secondProject}/commands`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ type: 'project.archive', payload: { archived: true } }),
		});
		assert.equal(archiveSecond.status, 200);
		assert.deepEqual(await sessionProject(secondLead), { projectId: null });

		// Switch to a new team session (Human): the old PMO's subagent catalog is kept forever (il2c had 330), so only a new PMO can be used.
		const renewCall = (type) => fetch(`${base}/ai-team/api/projects/prj_main/commands`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ type, payload: type === 'project.runState' ? { runState: 'stopped' } : {} }),
		});
		const runningRenew = await renewCall('project.team.renew');
		assert.equal(runningRenew.status, 409, 'a running project cannot renew its team sessions');
		assert.equal((await renewCall('project.runState')).status, 200);
		// A user's direct conversation remains available with automatic dispatch off.
		// Exercise real commands, queue, first activation, resumed prompt and ledger receipts.
		{
			const memberId = 'direct_agent';
			const post = async (type, payload, correlationId) => {
				const response = await fetch(`${base}/ai-team/api/projects/prj_main/commands`, {
					method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({type,payload,correlationId}),
				});
				return {status:response.status, ...await response.json()};
			};
			const send = (key,body,sessionId) => post('member.message',{memberId,body,direct:true,sessionId},key);
			const read = async () => (await readFile(ledgerFile,'utf8')).trim().split('\n').map(line => JSON.parse(line));
			const receipt = async key => {
				for (let i=0; i<150; i++) {
					const row = memberMessages(await read(), memberId).find(row=>row.event.correlationId===key);
					if (row?.receipt) return row;
					await new Promise(resolve=>setTimeout(resolve,20));
				}
				assert.fail('did not receive the session delivery result ' + key);
			};
			assert.equal((await post('member.add',{id:memberId,name:'Direct conversation',kind:'agent',status:'idle'})).status,200);
			const switchModel = (provider,model) => post('member.config.update',{memberId,patch:{provider,model}});
			assert.equal((await switchModel('p1','m1')).routeChanged,true);
			// Switch the model again during activation setup to confirm delivery uses the configuration at start time.
			const originalGet = ctx.get, prompts = [];
			let changedDuringSetup = false;
			ctx.get = id => id !== 'skills' ? originalGet(id) : {list: async options => {
				ctx.get = originalGet;
				changedDuringSetup = (await switchModel('p2','m2')).routeChanged;
				return originalGet(id).list(options);
			}};
			const long = 'x'.repeat(2000) + 'Please answer the last question directly.';
			const [first,second] = await Promise.all([send('direct-a',long,null), send('direct-a',long,null)]);
			assert.equal(first.status,200);
			assert.equal(second.event.seq,first.event.seq);
			assert.equal(first.event.payload.sessionId,null);
			const initial = await receipt('direct-a');
			assert.equal(initial.receipt.type,'wake/delivered');
			assert.ok(initial.binding);
			assert.equal(initial.receipt.payload.sessionId,initial.binding);
			assert.equal(activationSpecs.filter(spec=>spec.label==='Direct conversation').length,1);
			const spec = activationSpecs.find(spec=>spec.label==='Direct conversation');
			assert.equal(changedDuringSetup,true);
			assert.equal(spec.agentOptions.provider,'p2');
			assert.equal(spec.agentOptions.model,'m2');
			assert.ok(spec.prompt[0].text.includes(long));
			assert.match(spec.prompt[0].text,/Answer directly in the current session body/);
			assert.equal((await send('direct-a','Different content')).status,409);
			assert.equal((await send('direct-b','Expired session','old')).status,409);
			assert.ok((await send('direct-b','x'.repeat(16002))).status>=400);
			memberSessions.get(initial.binding).header = {id:initial.binding,origin:'subagent',parentSession:spec.parent.id};
			ctx.get = id => id !== 'subagents' ? originalGet(id) : {...originalGet(id),prompt:async request=>{
				prompts.push(request);
				if (request.requestId==='direct-error') throw Object.assign(new Error('Delivery rejected'),{code:'REJECTED'});
				return {messageId:'inbox-'+request.requestId};
			}};
			try {
				assert.equal((await send('direct-b','Continue the previous conversation',initial.binding)).status,200);
				const next = await receipt('direct-b');
				assert.equal(next.receipt.payload.messageId,'inbox-direct-b');
				assert.equal(next.receipt.payload.directSeq,next.event.seq);
				assert.equal(prompts[0].childSessionId,initial.binding);
				assert.equal(prompts[0].delivery,'queue');
				assert.deepEqual(prompts[0].content,[{ type:'text', text:'Continue the previous conversation' }]);
				assert.equal((await send('direct-error','This one will not be received')).status,200);
				const failure = await receipt('direct-error');
				assert.equal(failure.receipt.type,'wake/failed');
				assert.equal(failure.receipt.payload.error,'REJECTED');
				assert.equal((await send('direct-error','This one will not be received')).event.seq,failure.event.seq);
				memberSessions.get(initial.binding).header.parentSession = 'wrong-project';
				assert.equal((await send('direct-wrong','Cannot deliver to another project')).status,200);
				assert.equal((await receipt('direct-wrong')).receipt.payload.error,'E_SESSION_CHANGED');
				memberSessions.get(initial.binding).header.parentSession = spec.parent.id;
				assert.equal(prompts.length,2);
				assert.equal(memberMessages(await read(),memberId).length,4);
			} finally { ctx.get = originalGet; }
			assert.equal((await send('direct-relay','Compatible with the older host')).status,200);
			assert.equal((await receipt('direct-relay')).receipt.type,'wake/delivered');
			assert.equal(wakeCalls.at(-1).targetId,initial.binding);
			assert.match(wakeCalls.at(-1).content[0].text,/Answer directly in the current session body[\s\S]+Compatible with the older host$/);
			// Queue while host capacity is exhausted and change the model while waiting. When a slot frees up it must not deliver to the old session or reset automatically.
			const previousCalls = wakeCalls.length;
			ctx.get = id => id !== 'subagents' ? originalGet(id) : {...originalGet(id),capacityOf:()=>({running:12,limit:12})};
			try {
				assert.equal((await send('direct-queued','Wait for a concurrency slot',initial.binding)).status,200);
				for (let i=0; ; i++) {
					const {concurrency} = await (await fetch(base+'/ai-team/api/bootstrap')).json();
					if (concurrency.queue.some(row=>row.memberId===memberId && row.reason==='capacity')) break;
					assert.ok(i<100,'did not enter the capacity wait queue');
					await new Promise(resolve=>setTimeout(resolve,20));
				}
				assert.equal((await switchModel('p1','m1')).routeChanged,true);
			} finally { ctx.get = originalGet; }
			changeLimit([['maxConcurrentAgents']]);
			const queued = await receipt('direct-queued');
			assert.equal(queued.receipt.payload.error,'E_SESSION_CHANGED');
			assert.equal(queued.receipt.payload.sessionId,initial.binding);
			assert.equal(wakeCalls.length,previousCalls);
			const stale = await send('direct-stale','Cannot keep sending to the old model',initial.binding);
			assert.equal(stale.status,409);
			assert.match(stale.error.message,/reset the session in "Member profile → Collaboration and management"/);
			assert.equal(memberMessages(await read(),memberId).length,6);
			assert.equal(activationSpecs.filter(spec=>spec.label==='Direct conversation').length,1);
			// The host has received p1's start request; before returning childId the user switches to p2. The old receipt must not clear the stale flag for the new configuration.
			let switchedInFlight = false;
			ctx.get = id => id !== 'subagents' ? originalGet(id) : {...originalGet(id),startActivation:async spec=>{
				const started = await originalGet(id).startActivation(spec);
				if (spec.label==='Direct conversation' && spec.agentOptions.provider==='p1') {
					switchedInFlight = (await switchModel('p2','m2')).routeChanged;
				}
				return started;
			}};
			let late;
			try { late = await post('member.activate',{memberId,force:true}); }
			finally { ctx.get = originalGet; }
			assert.equal(late.status,200);
			assert.equal(switchedInFlight,true);
			assert.equal(late.member.routeStale,true);
			assert.equal(fold(await read()).members[memberId].routeStale,true,'still protects the session after the model changed when replaying the ledger');
			assert.equal((await send('direct-late','Cannot deliver new messages to p1',late.member.sessionId)).status,409);
			assert.equal(memberMessages(await read(),memberId).length,6);
			const reset = await post('member.activate',{memberId,force:true});
			assert.equal(reset.status,200);
			assert.equal(reset.member.routeStale,false);
			assert.equal(activationSpecs.findLast(spec=>spec.label==='Direct conversation').agentOptions.provider,'p2');
			assert.equal((await send('direct-late','Redirect to the new session',reset.member.sessionId)).status,200);
			const afterReset = await receipt('direct-late');
			assert.equal(afterReset.receipt.type,'wake/delivered');
			assert.equal(afterReset.receipt.payload.sessionId,reset.member.sessionId);
		}
		const oldHost = [...memberAgents.keys()].find((id) => id.startsWith('session-team-host'));
		const renew = await renewCall('project.team.renew');
		assert.equal(renew.status, 200, await renew.clone().text());
		const renewed = await renew.json();
		assert.equal(renewed.previousHostSessionId, oldHost);
		assert.match(renewed.hostSessionId, /^session-team-host-/);
		assert.notEqual(renewed.hostSessionId, oldHost, 'a brand-new PMO session');
		assert.ok(renewed.results.length > 0);
		for (const row of renewed.results) {
			assert.equal(row.ok, true, JSON.stringify(row));
			assert.notEqual(row.newSessionId, row.oldSessionId, `${row.memberId} rebuilt under the new PMO`);
		}
		assert.deepEqual(archivedSessions.map((row) => row.sessionId), [oldHost], 'the old PMO is archived');
		assert.ok(workspaceDetachments.includes(oldHost), 'and detached from the workspace');
		assert.ok(workspaceAttachments.includes(renewed.hostSessionId), 'the new PMO joins the workspace');
		assert.deepEqual(await sessionProject(oldHost), { projectId: null });
		assert.deepEqual(await sessionProject(renewed.hostSessionId), mainSessionProject);

		const missing = await fetch(`${base}/ai-team/api/nope`);
		assert.equal(missing.status, 404);
	} finally {
		if (server !== null) {
			server.closeAllConnections?.();
			await new Promise((resolve) => server.close(resolve));
		}
		if (disposeEffect !== null) disposeEffect();
		if (previousHome === undefined) delete process.env.DSH_HOME;
		else process.env.DSH_HOME = previousHome;
		if (previousProfile === undefined) delete process.env.DSH_PROFILE;
		else process.env.DSH_PROFILE = previousProfile;
		await rm(root, { recursive: true, force: true });
	}
});
