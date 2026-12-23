import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import v8 from 'node:v8';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { apply } from '../index.js';
import { DEFAULT_PROMPTS } from '../lib/domain/team-prompts.js';
import { diagFileName } from '../lib/diaglog.js';
import { ProjectRegistry } from '../lib/host/project-registry.js';
import { ProjectRuntime } from '../lib/host/project-runtime.js';
import { ROSTER_BATCH_EVENT, TASK_BATCH_EVENT } from '../lib/ledger/fold.js';

// Two defects on the host boundary (2026-11-15 code review):
//   1. HTTP routes did not pass the Connection trust fence — any web page could send commands cross-site as the Human;
//   2. dispose before boot settled — the ledger lock stayed behind, permanently E_LOCKED for the next composition in the same process.

function makeCtx({ connection = { requestRejection: () => undefined }, commands } = {}) {
	const routes = [];
	let disposer = null;
	const ctx = {
		effect(fn) { disposer = fn(); },
		on() { return () => {}; },
		get(id) {
			if (id === 'connection') return connection ?? undefined;
			if (id === 'commands') return commands;
			if (id === 'webServer') return { register(route) { routes.push(route); return () => {}; } };
			if (id === 'permissionPresets') {
				return {
					catalog: () => ({ defaultPreset: 'danger-full-access', options: [], defaultOptions: [] }),
					resolve: () => ({ sandbox: 'danger-full-access', approval: 'never' }),
				};
			}
			if (id === 'sandboxPolicy') return { defaultMode: 'danger-full-access' };
			return undefined;
		},
	};
	return { ctx, routes, dispose: () => disposer?.() };
}

/** Drive the route handler directly (no socket). */
async function call(route, method, url, body, peer) {
	let status = 0;
	let text = '';
	let done;
	const finished = new Promise((resolve) => { done = resolve; });
	const res = {
		statusCode: 200,
		writableEnded: false,
		setHeader() {},
		writeHead(code) { this.statusCode = code; return this; },
		write(chunk) { text += chunk; return true; },
		end(chunk) { if (chunk !== undefined) text += chunk; status = this.statusCode; this.writableEnded = true; done(); },
		on() { return this; },
	};
	const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))];
	const req = {
		method,
		url,
		headers: { host: '127.0.0.1', 'content-type': 'application/json' },
		on() { return this; },
		async *[Symbol.asyncIterator]() { yield* chunks; },
	};
	await route.handler(req, res, peer);
	await finished;
	return { status, body: JSON.parse(text) };
}

async function withHome(fn) {
	const root = await mkdtemp(join(tmpdir(), 'ai-team-boundary-'));
	const previousHome = process.env.DSH_HOME;
	const previousProfile = process.env.DSH_PROFILE;
	process.env.DSH_HOME = root;
	process.env.DSH_PROFILE = 'test';
	try {
		await fn(root);
	} finally {
		if (previousHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = previousHome;
		if (previousProfile === undefined) delete process.env.DSH_PROFILE; else process.env.DSH_PROFILE = previousProfile;
		// Diagnostic logs are appended asynchronously; one line may still be in flight after dispose.
		await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
	}
}

test('when memory is tight at startup, reject activation and rebuild before creating or releasing sessions', async t => {
	t.mock.method(v8,'getHeapStatistics',()=>({used_heap_size:90,heap_size_limit:100}));
	await withHome(async () => {
		const host = makeCtx();
		apply(host.ctx,{diagLevel:'off'});
		const request = (path,body) => call(host.routes[0],body?'POST':'GET','/ai-team/api/'+path,body);
		try {
			assert.equal((await request('health')).body.heapPressure,true);
			const {body:state} = await request('bootstrap');
			assert.equal(state.heapPressure,true);
			for (const type of ['member.activate','member.reseat','project.team.renew']) {
				const result = await request('projects/'+state.project.id+'/commands',{type,payload:{memberId:state.agents[0].id,force:true}});
				assert.equal(result.status,409,type);
				assert.equal(result.body.error.code,'E_PROJECT_PAUSED',type);
			}
			assert.deepEqual((await request('session-next-input?session=s&trigger=open&sync=1')).body,{text:null});
		} finally { await host.dispose(); }
	});
});

test('team prompt settings are saved by profile, keep existing suggestions, prevent concurrent overwrites, and restore official defaults after restart', async () => {
	await withHome(async root => {
		const open = () => {
			const host = makeCtx();
			apply(host.ctx, {diagLevel:'off',predictionPrompt:'Existing setting'});
			return {close:host.dispose, request:body=>call(host.routes[0],body?'POST':'GET','/ai-team/api/prompts',body)};
		};
		let host = open();
		try {
			const {body:first} = await host.request();
			assert.deepEqual(first.defaults,DEFAULT_PROMPTS);
			assert.equal(first.values.prediction,'Existing setting');
			const request = changes=>host.request({revision:first.revision,changes});
			for(const changes of [{bogus:'x'},{report:' '},{qa:1},{executor:'x'.repeat(first.maxLength+1)},['one']]){
				assert.equal((await request(changes)).status,400);
			}
			const updated = await request({report:'Write three sentences only.',lead:'Verify the goal first.',prediction:null});
			assert.equal(updated.status,200);
			assert.equal(updated.body.values.prediction,DEFAULT_PROMPTS.prediction);
			assert.equal((await request({report:'Old window'})).status,409);
			const file = join(root,'ai-team','test','prompts.json');
			assert.deepEqual(JSON.parse(readFileSync(file,'utf8')),{report:'Write three sentences only.',lead:'Verify the goal first.',prediction:null});
			await host.close();
			host = open();
			assert.deepEqual((await host.request()).body,updated.body);
			const reset = await host.request({revision:updated.body.revision,changes:{lead:null,report:null}});
			assert.deepEqual(reset.body.values,DEFAULT_PROMPTS);
			await host.close();
			await writeFile(file,'{broken','utf8');
			host = open();
			assert.equal((await host.request()).status,503);
			assert.equal((await host.request({changes:{lead:null}})).status,503);
			assert.equal(readFileSync(file,'utf8'),'{broken');
		} finally { await host.close(); }
	});
});

test('the workspace reads sessions read-only for the current project and member, accepts no arbitrary session ID, and does not wake, infer, or borrow other sub-sessions', async () => {
	await withHome(async root => {
		const projectId = 'prj_main', memberId = 'mem_lead';
		const runtime = await ProjectRuntime.open({ rootDir: join(root, 'ai-team', 'test'), projectId, pmoAuto: false });
		try {
			await runtime.service.bindHostSession('team-host', projectId);
			await runtime.service.bindMemberSession({ projectId, actor: { kind: 'human', memberId: 'mem_human' } },
				{ memberId, sessionId: 'child' });
		} finally { runtime.close(); }
		const host = makeCtx();
		const reads = [];
		const header = { id: 'child', origin: 'subagent', parentSession: 'team-host' };
		const get = host.ctx.get;
		host.ctx.get = name => name === 'sessionPersistence' ? {
			stat: async id => { reads.push(['stat', id]); return { header, eventCount: 2 }; },
			open: async (id, mode) => {
				reads.push(['open', id, mode]);
				return { header, read: async () => ({ events: [
					{ type: 'system/message', seq: 0, data: { content: 'Not displayable' } },
					{ type: 'assistant/message', seq: 1, time: 42, data: { message: { content: 'Member reply' } } },
				] }), close: () => reads.push(['close']) };
			},
			list() { throw new Error('Must not scan the session library'); },
		} : get(name);
		apply(host.ctx, { diagLevel: 'off', suggestionMode: 'auto' });
		try {
			const route = host.routes[0];
			const path = '/ai-team/api/projects/prj_main/members/mem_lead/history';
			await call(route, 'GET', '/ai-team/api/health');
			reads.length = 0;
			const boot = await call(route, 'GET', '/ai-team/api/bootstrap');
			assert.ok(!JSON.stringify(boot.body).includes('Member reply'));
			assert.equal((await call(route, 'GET', path, undefined, { signal: { aborted: true } })).status, 401);
			for (const target of [path.replace(projectId, 'unknown'), path.replace(memberId, 'mem_human'),
				path.replace(memberId, '__proto__'), path.replace(memberId, 'unknown')]) {
				assert.equal((await call(route, 'GET', target)).status, 404);
			}
			const empty = await call(route, 'GET', path.replace(memberId, 'mem_check'));
			assert.deepEqual(empty.body, { projectId, memberId: 'mem_check', sessionId: null, messages: [], nextBefore: null });
			assert.deepEqual(reads, []);
			const page = await call(route, 'GET', path + '?session=unrelated');
			assert.equal(page.status, 200, JSON.stringify(page.body.error));
			assert.deepEqual(page.body, { projectId, memberId, sessionId: 'child', nextBefore: null,
				messages: [{ role: 'assistant', seq: 1, text: 'Member reply', at: 42 }] });
			assert.deepEqual(reads, [['stat', 'child'], ['open', 'child', 'read'], ['close']]);
			header.parentSession = 'unrelated';
			assert.equal((await call(route, 'GET', path)).status, 409);
			assert.deepEqual(reads.slice(3), [['stat', 'child']]);
		} finally { await host.dispose(); }
	});
});

test('turn events notify only subscribers, and logs are read only when the composer actually requests a suggestion', async () => {
	await withHome(async () => {
		const host = makeCtx();
		const get = host.ctx.get;
		const reads = [];
		let event;
		host.ctx.on = (name, listener) => {
			if (name === 'session/event') event = listener;
			return () => {};
		};
		host.ctx.get = name => name === 'sessionPersistence'
			? { stat: async id => { reads.push(id); return null; } } : get(name);
		apply(host.ctx, { diagLevel: 'off' });
		try {
			const route = host.routes[0];
			await call(route, 'GET', '/ai-team/api/bootstrap');
			reads.length = 0;
			let disconnect;
			const messages = [];
			const watch = { writeHead() {}, write(value) { messages.push(value); }, on(name, fn) { if (name === 'close') disconnect = fn; }, end() {} };
			await route.handler({ method: 'GET', url: '/ai-team/api/session-next-input?session=visible&watch=1', headers: { host: 'localhost' } }, watch);
			const end = { type: 'turn/end', data: { reason: { kind: 'completed' } } };
			for (const id of ['background', 'visible', 'ordinary']) {
				await event({ id, header: id === 'ordinary' ? {} : { origin: 'subagent' } }, end);
			}
			await delay(350);
			assert.deepEqual(reads, []);
			assert.deepEqual(messages, [': listening\n\n','data: null\n\n']);
			await call(route,'GET','/ai-team/api/session-next-input?session=visible&trigger=open&phase=first&sync=1');
			disconnect();
			await event({ id: 'visible', header: { origin: 'subagent' } }, end);
			await call(route, 'GET', '/ai-team/api/session-next-input?session=background&trigger=open');
			await delay(350);
			assert.deepEqual(reads, ['visible', 'background']);
		} finally {
			await host.dispose();
		}
	});
});

for (const mode of [undefined,'manual','auto']) test('ordinary sessions count opens, reopens, turn updates and explicit refreshes by mode #165 ' + (mode ?? 'default'),async()=>{
	await withHome(async()=>{
		const host=makeCtx(),get=host.ctx.get;
		let reads=0,calls=0;
		const events=[
			{type:'user/message',seq:1,data:{source:{kind:'user'},content:'Project goal'}},
			{type:'assistant/message',seq:2,data:{turn:1,message:{content:'Report'}}},
			{type:'turn/end',seq:3,data:{turn:1,reason:{kind:'completed'}}},
		];
		const services={
			sessionPersistence:{stat:async()=>{reads++;return {header:{},revision:'v1',eventCount:3};},
				open:async()=>({read:async()=>({events}),close(){}})},
			llm:{async *stream(){
				calls++;
				yield {type:'usage',usage:{inputTokens:11, outputTokens:7, cacheReadTokens:5, totalTokens:23}};
				yield {type:'finish',reason:{kind:'error'}};
			}},
			agentDefaultModel:{currentSelection:()=>({provider:'test',model:'local'})},
		};
		host.ctx.get=name=>services[name]??get(name);
		apply(host.ctx,{diagLevel:'off',suggestionMode:mode});
		try{
			const route=host.routes[0];
			await call(route,'GET','/ai-team/api/bootstrap');
			reads=0;
			const getHint=params=>call(route,'GET','/ai-team/api/session-next-input?session=s&trigger=open'+params);
			for(const params of ['&phase=first','','&phase=first&sync=1']){
				const reply=(await getHint(params)).body;
				if(mode==='manual')assert.deepEqual(reply,{text:null});
				if(!mode)assert.ok(reply.source==='local' && reply.text && !reply.refining);
			}
			if(mode==='manual')assert.equal(reads,0);
			if(mode==='auto')assert.ok(calls>0);
			else assert.equal(calls,0);
			await getHint('&history=full');
			assert.ok(calls>0);
			const {body}=await call(route,'GET','/ai-team/api/projects/prj_main/delivery-quality');
			assert.equal(body.directUsage.recent.length,calls);
			for(const row of body.directUsage.recent){
				assert.equal(row.session,'s');
				assert.equal(row.total,23);
				if(mode!=='auto')assert.equal(row.source,'manual');
			}
			assert.equal(body.week.usage,null, 'plugin usage must remain separately visible when there are no measurable turns');
		}finally{await host.dispose();}
	});
});

test('independent skill review and diagnostics recognize the registered preferred provider on hosts without list', async t => {
	await withHome(async root => {
		const host = makeCtx();
		const attempts = [];
		const providers = new Map([['spawn', { continuable: true }], ['custom', { continuable: true }]]);
		let judge;
		const live = join(root, 'original.txt');
		await writeFile(live, 'before', 'utf8');
		await writeFile(join(root, 'candidate.md'), 'after', 'utf8');
		await writeFile(join(root, 'manifest.json'), JSON.stringify({ live_skill_path: live }), 'utf8');
		host.ctx.shell = { execute: async () => ({ stdout: JSON.stringify({ latest_staging: root }) }) };
		host.ctx.tools = { register(tool) { if (tool.name === 'skillopt_judge') judge = tool; return () => {}; } };
		host.ctx.agentDefaultModel = { currentSelection: () => ({ provider: 'test', model: 'local' }) };
		host.ctx.agents = { create: async ({ sessionId }) => ({ agent: { id: sessionId } }) };
		host.ctx.subagents = {
			getProvider: name => providers.get(name),
			async startActivation({ provider }) {
				attempts.push(provider);
				if (!providers.has(provider)) throw new Error('NO_PROVIDER');
				return { result: Promise.resolve({ output: '{"better":"tie"}' }) };
			},
		};
		apply(host.ctx, { diagLevel: 'off', subagentProviderName: 'custom' });
		try {
			const route = host.routes[0];
			const workspace = await call(route, 'POST', '/ai-team/api/projects/prj_main/commands', {
				type: 'project.workspace.update', payload: { workspacePath: root },
			});
			assert.equal(workspace.status, 200);
			// A completed review does not need to wait for the two-minute timeout guard.
			t.mock.timers.enable({ apis: ['setTimeout'] });
			const verdict = await judge.execute({ project: root }, { agent: { id: 'ordinary' } });
			assert.deepEqual(attempts, ['custom', 'custom', 'custom']);
			assert.match(verdict, /tie=3 valid=3/);
			const health = (await call(route, 'GET', '/ai-team/api/health')).body.runtime;
			assert.deepEqual(health.providers, ['custom', 'spawn']);
			assert.deepEqual(health.providerCaps.map(p => [p.name, p.continuable]), [['custom', true], ['spawn', true]]);
			providers.delete('custom');
			assert.deepEqual((await call(route, 'GET', '/ai-team/api/bootstrap')).body.runtime.providers, ['spawn']);
		} finally {
			t.mock.timers.reset();
			await host.dispose();
		}
	});
});

test('a native user command confirms one team in its own workspace without starting PMO', async () => {
	await withHome(async (root) => {
		const workspace = join(root, 'session-workspace');
		const otherWorkspace = join(root, 'other-workspace');
		await Promise.all([mkdir(workspace), mkdir(otherWorkspace)]);
		let command;
		const host = makeCtx({ commands: { register(spec) { command = spec; return () => { command = undefined; }; } } });
		apply(host.ctx, { diagLevel: 'off' });
		try {
			assert.equal(command?.name, 'ai-team');
			const appState = async () => (await call(host.routes[0], 'GET', '/ai-team/api/bootstrap')).body;
			const before = await appState();
			const session = { id: 's-own', header: { cwd: workspace } };
			const invoke = (rawInput, current = session, signal = new AbortController().signal) =>
				command.handler({ agent: { session: current }, rawInput, signal });
			assert.equal((await invoke('create --team missing Organize documentation')).kind, 'error');
			assert.equal((await invoke('create Organize documentation', { id: 's-empty', header: {} })).kind, 'error');
			const first = await invoke('create --team docs Organize the API documentation');
			assert.equal(first.kind, 'success');
			assert.match(first.text, /Documentation Team/);
			const cancelled = /confirm (prj_[0-9A-Z]+)/.exec(first.text)[1];
			assert.equal((await invoke(`confirm ${cancelled}`, { id: 's-other', header: { cwd: workspace } })).kind, 'error');
			session.header.cwd = otherWorkspace;
			assert.equal((await invoke(`confirm ${cancelled}`)).kind, 'error');
			session.header.cwd = workspace;
			assert.equal((await invoke(`cancel ${cancelled}`)).kind, 'success');
			assert.equal((await invoke(`confirm ${cancelled}`)).kind, 'error');
			assert.deepEqual((await appState()).projects, before.projects);
			const ambiguous = await invoke('create --recommend Organize the API documentation and make a video');
			assert.equal(ambiguous.kind, 'error');
			assert.match(ambiguous.text, /Documentation Team/);
			assert.match(ambiguous.text, /Video Team/);
			assert.doesNotMatch(ambiguous.text, /Confirm with/);
			assert.match((await invoke('create --recommend Advance the work')).text, /The goal lacks a clear team clue/);
			for (const size of ['6 people', 'six people', '6 members']) {
				const mismatch = await invoke(`create --recommend Organize the API documentation, with ${size}`);
				assert.equal(mismatch.kind, 'error');
				assert.match(mismatch.text, /Goal requests 6 people, but Documentation Team \(docs\) has 5 people/);
				assert.doesNotMatch(mismatch.text, /Confirm with/);
			}
			assert.match((await invoke('create --team docs Organize the API documentation, with eleven people')).text, /Goal requests 11 people/);
			for (const size of ['0 people', '-2 people', '1.5 people', '0 person']) {
				assert.match((await invoke(`create --team docs Organize the API documentation, with ${size}`)).text, /Enter a positive whole number of people/);
			}
			const ordinaryGoal = await invoke('create --team docs Write a document about how to schedule 6 people');
			assert.equal(ordinaryGoal.kind, 'success', ordinaryGoal.text);
			assert.match(ordinaryGoal.text, /Roster  5 people\n/);
			const draft = await invoke('create --recommend Write a textbook, with six people');
			assert.match(draft.text, /Match basis  textbook/);
			assert.match(draft.text, /Roster  6 people \(requested 6\)/);
			const id = /confirm (prj_[0-9A-Z]+)/.exec(draft.text)[1];
			const aborted = AbortSignal.abort();
			assert.equal((await invoke(`confirm ${id}`, session, aborted)).kind, 'error');
			assert.deepEqual((await appState()).projects, before.projects);
			const results = await Promise.all([invoke(`confirm ${id}`), invoke(`confirm ${id}`)]);
			assert.deepEqual(results, [results[0], results[0]]);
			assert.equal(results[0].kind, 'success');
			assert.deepEqual(await invoke(`confirm ${id}`), results[0]);
			const after = await appState();
			assert.equal(after.projects.length, before.projects.length + 1);
			assert.equal(after.project.id, id);
			assert.equal(after.project.workspacePath.replaceAll('\\', '/'), workspace.replaceAll('\\', '/'));
			assert.equal(after.project.pmoAuto, false);
			assert.deepEqual(after.tasks, []);
			assert.equal(after.members.filter(({ kind }) => kind === 'agent').length, 6);
		} finally {
			await host.dispose();
			assert.equal(command, undefined);
		}
	});
});

test('a confirmed session team includes the evidenced supplement and rechecks its talent', async () => {
	await withHome(async (root) => {
		const workspace = join(root, 'api-docs');
		await mkdir(workspace);
		let command;
		const host = makeCtx({ commands: { register(spec) { command = spec; return () => {}; } } });
		apply(host.ctx, { diagLevel: 'off' });
		try {
			const session = { id: 's-supplement', header: { cwd: workspace } };
			const invoke = (rawInput) => command.handler({ agent: { session }, rawInput });
			const appState = async () => (await call(host.routes[0], 'GET', '/ai-team/api/bootstrap')).body;
			const baseline = await appState();
			const draftId = async (input) => {
				const draft = await invoke(input);
				assert.equal(draft.kind, 'success', draft.text);
				assert.match(draft.text, /Documentation Team \(docs\)/);
				assert.match(draft.text, /Roster  6 people \(requested 6\)/);
				assert.match(draft.text, /Zhiwei · UX Designer \(supplement basis  Experience, Interaction\)/);
				return /confirm (prj_[0-9A-Z]+)/.exec(draft.text)[1];
			};
			const ambiguity = await invoke('create --recommend Organize the API documentation, do an interaction experience review and independent acceptance, with six people');
			assert.equal(ambiguity.kind, 'error');
			assert.match(ambiguity.text, /Zhiwei · UX Designer/);
			assert.match(ambiguity.text, /Baiyan · QA Acceptor/);
			assert.doesNotMatch(ambiguity.text, /Confirm with/);
			const goal = 'Organize the API documentation, do an interaction experience review, with six people';
			const cancelled = await draftId(`create --recommend ${goal}`);
			assert.equal((await invoke(`cancel ${cancelled}`)).kind, 'success');
			const stale = await draftId(`create --recommend ${goal}`);
			const userTalent = join(root, 'ai-team', 'catalog', 'user', 'talents', 'ux-designer');
			await mkdir(userTalent, { recursive: true });
			const override = join(userTalent, 'talent.yml');
			await writeFile(override, 'version: 1.2.0\nname: New Zhiwei\nrole: UX Designer\nduty: executor\ntags: [Interaction]\n', 'utf8');
			const rejected = await invoke(`confirm ${stale}`);
			assert.equal(rejected.kind, 'error');
			assert.match(rejected.text, /match evidence changed/);
			assert.deepEqual((await appState()).projects, baseline.projects);
			await rm(override);
			const id = await draftId(`create --team docs ${goal}`);
			const [first, retry] = await Promise.all([invoke(`confirm ${id}`), invoke(`confirm ${id}`)]);
			assert.equal(first.kind, 'success', first.text);
			assert.deepEqual(first, retry);
			const after = await appState();
			assert.equal(after.projects.length, baseline.projects.length + 1);
			assert.equal(after.project.id, id);
			assert.equal(after.project.owner, 'mem_lead');
			assert.equal(after.project.pmoAuto, false);
			assert.deepEqual(after.tasks, []);
			assert.equal(after.members.filter(({ kind }) => kind === 'agent').length, 6);
			const extra = after.members.find(({ id }) => id === 'mem_ux_designer');
			assert.deepEqual([extra.talent, extra.role, extra.team], ['ux-designer', 'UX Designer', 'docs']);
		} finally {
			await host.dispose();
		}
	});
});

test('a session kickoff previews one verifiable sample and retries a failed project registration without a duplicate card', async (t) => {
	await withHome(async (root) => {
		const workspace = join(root, 'first-draft');
		await mkdir(workspace);
		let command;
		const host = makeCtx({ commands: { register(spec) { command = spec; return () => {}; } } });
		apply(host.ctx, { diagLevel: 'off' });
		try {
			const session = { id: 'kickoff-session', header: { cwd: workspace } };
			const invoke = (rawInput, current = session) => command.handler({ agent: { session: current }, rawInput });
			const state = async (project) => {
				const response = await call(host.routes[0], 'GET', project ? `/ai-team/api/bootstrap?project=${project}` : '/ai-team/api/bootstrap');
				assert.equal(response.status, 200, JSON.stringify(response.body));
				return response.body;
			};
			const original = await state();
			const ambiguous = await invoke('kickoff Write documentation and make a video');
			assert.equal(ambiguous.kind, 'error');
			assert.match(ambiguous.text, /kickoff --team <presetId>/);
			const plan = 'kickoff Organize the API documentation, do an interaction experience review, with six people';
			const preview = async () => {
				const proposed = await invoke(plan);
				assert.equal(proposed.kind, 'success', proposed.text);
				assert.match(proposed.text, /Documentation Team \(docs\)/);
				assert.match(proposed.text, /Roster  6 people \(requested 6\)/);
				assert.match(proposed.text, /First deliverable sample · Organize the API documentation.*→ Mohen \(mem_writer\)/);
				assert.match(proposed.text, /Independent QA.*Sources are traceable/);
				return /confirm (prj_[0-9A-Z]+)/.exec(proposed.text)[1];
			};
			const cancelled = await preview();
			assert.equal((await invoke(`cancel ${cancelled}`)).text, 'Kickoff draft cancelled.');
			assert.equal((await invoke(`confirm ${cancelled}`)).kind, 'error');
			const projectId = await preview();
			assert.equal((await invoke(`confirm ${projectId}`, { ...session, id: 'another-session' })).kind, 'error');
			assert.deepEqual((await state()).projects, original.projects);

			const realSave = ProjectRegistry.prototype.save;
			let failed = false;
			t.mock.method(ProjectRegistry.prototype, 'save', function () {
				if (!failed && this.list().some(({ id }) => id === projectId)) {
					failed = true;
					throw new Error('injected registry write failure');
				}
				return realSave.call(this);
			});
			assert.equal((await invoke(`confirm ${projectId}`)).kind, 'error');
			assert.equal(failed, true);
			assert.deepEqual((await state()).projects, original.projects);
			const file = join(root, 'ai-team', 'test', 'projects', projectId, 'ledger-000001.jsonl');
			const created = () => readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
				.filter(({ type }) => type === 'project/goals-planned' || type === 'task/created');
			const seeded = created();
			assert.equal(seeded.length, 1);
			assert.equal(seeded[0].type, 'project/goals-planned');
			assert.deepEqual(seeded[0].payload.changes.map(c => c.type), ['task/created']);
			assert.equal(seeded[0].correlationId, projectId);

			const [confirmed, repeated] = await Promise.all([invoke(`confirm ${projectId}`), invoke(`confirm ${projectId}`)]);
			assert.equal(confirmed.kind, 'success', confirmed.text);
			assert.deepEqual(repeated, confirmed);
			assert.match(confirmed.text, /first task #1/);
			const project = await state(projectId);
			assert.equal(project.projects.length, original.projects.length + 1);
			assert.equal(project.project.pmoAuto, false);
			assert.equal(project.members.filter(({ kind }) => kind === 'agent').length, 6);
			assert.equal(project.tasks.length, 1);
			const [task] = project.tasks;
			assert.deepEqual([task.id, task.ownerId, task.assigneeId, task.qaRequired], [seeded[0].payload.taskId, 'mem_lead', 'mem_writer', true]);
			assert.match(task.resultDefinition, /a short documentation sample covering its purpose/);
			assert.deepEqual(created(), seeded);
			const goal = 'Organize the "API" documentation\nKeep the original text, with 80 people';
			const jsonCommand = (options) => invoke('kickoff --json ' + JSON.stringify({ goal, team: 'docs', workingDir: workspace, ...options }));
			for (const options of [{ members: '5' }, { members: 6 }, { roster: [] }, { workingDir: root }]) {
				assert.equal((await jsonCommand(options)).kind, 'error');
			}
			const jsonDraft = JSON.parse((await jsonCommand({ members: 5 })).text);
			assert.equal(jsonDraft.goal, goal);
			assert.equal(jsonDraft.members.length, 5);
			assert.equal((await state()).projects.length, project.projects.length);
			const confirmJson = () => invoke('confirm ' + jsonDraft.draftId);
			const [first, retry] = await Promise.all([confirmJson(), confirmJson()]);
			assert.deepEqual(first, retry);
			const receipt = JSON.parse(first.text);
			const persisted = await state(jsonDraft.draftId);
			assert.deepEqual(receipt, { projectId: persisted.project.id, taskId: persisted.tasks[0].id });
			assert.equal(persisted.tasks.length, 1);
			assert.equal(persisted.goalProgress.goals[0].title, goal);
			const list = await invoke('kickoff --team docs 1. Verify the API\n2. Organize examples');
			assert.match(list.text, /Advance the numbered goals in order/);
			const listId = /confirm (prj_[0-9A-Z]+)/.exec(list.text)[1];
			const approved = await invoke('confirm ' + listId);
			assert.equal(approved.kind, 'success', approved.text);
			const planned = await state(listId);
			assert.deepEqual(planned.goalProgress.goals.map(goal => goal.title), ['Verify the API', 'Organize examples']);
			assert.equal(planned.goalProgress.focus, planned.tasks[0].id);
			assert.deepEqual(planned.tasks[1].blockedBy, [planned.tasks[0].id]);
		} finally {
			await host.dispose();
		}
	});
});

test('an empty board after delivery and notification to the lead no longer auto-advances across two restarts (#165)', async () => {
	await withHome(async root => {
		const projectId = 'prj_main';
		const runtime = await ProjectRuntime.open({ rootDir: join(root, 'ai-team', 'test'), projectId, pmoAuto: true, workspacePath: root });
		const actor = { kind: 'human', memberId: 'mem_human' };
		const dispatch = (type, payload) => runtime.service.dispatch({ projectId, actor, type, payload });
		try {
			const { task } = await dispatch('task.create', { title: 'Completed sample', resultDefinition: 'Has a record', ownerId: actor.memberId });
			const { task: claimed } = await dispatch('task.claim', { taskId: task.id, expectedRevision: task.revision });
			const { task: submitted } = await dispatch('task.submit', { taskId: task.id, expectedRevision: claimed.revision, summary: 'Done', evidence: ['Record'] });
			await dispatch('task.accept', { taskId: task.id, expectedRevision: submitted.revision });
			await runtime.service.recordWake('mem_lead', { ok: true, reason: 'wave_done' }, projectId);
		} finally { runtime.close(); }
		const diagLogDir = join(root, 'diagnostics');
		const ticks = () => readFileSync(join(diagLogDir, diagFileName()), 'utf8').trim().split('\n')
			.map(line => JSON.parse(line).ev).filter(ev => ev.startsWith('pmo.continue') || ev === 'pmo.tick.fail');
		for (let boot = 1; boot <= 2; boot++) {
			const host = makeCtx();
			apply(host.ctx, { diagLevel: 'full', diagLogDir });
			try {
				for (let i = 0; i < 150; i++) {
					await delay(20);
					try { if (ticks().length >= boot) break; }
					catch (error) { if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error; }
				}
			} finally { await host.dispose(); }
			assert.deepEqual(ticks(), Array(boot).fill('pmo.continue.quiet'));
		}
	});
});

test('after the QA retires, the workbench automatically assigns the task under review to another QA without a new submission or manual nudge', async () => {
	await withHome(async root => {
		const host = makeCtx();
		apply(host.ctx, {diagLevel:'off'});
		const read = async () => (await call(host.routes[0], 'GET', '/ai-team/api/bootstrap')).body.tasks[0];
		const send = async (type, payload) => {
			const {status, body} = await call(host.routes[0], 'POST', '/ai-team/api/projects/prj_main/commands', {type, payload});
			assert.equal(status, 200, type + ' ' + JSON.stringify(body.error));
			return body;
		};
		try {
			await send('project.workspace.update', {workspacePath:root});
			await send('member.add', {id:'backup', kind:'agent', name:'Backup QA', duty:'qa'});
			const {task} = await send('task.create', {title:'Verify sample', resultDefinition:'Attach verification results',
				ownerId:'mem_human', qaRequired:true, qaChecklist:['Has verification record']});
			const {task:claimed} = await send('task.claim', {taskId:task.id, expectedRevision:task.revision});
			await send('task.submit', {taskId:task.id, expectedRevision:claimed.revision, summary:'Verification complete', evidence:['Record']});
			const first = await read();
			const reviewers = ['mem_check', 'backup'];
			assert.ok(reviewers.includes(first.reviewTargetId));
			await send('member.retire', {memberId:first.reviewTargetId});
			let next = await read();
			for (let i = 0; i < 50 && !next.reviewTargetId; i++) {
				await delay(10);
				next = await read();
			}
			assert.equal(next.reviewTargetId, reviewers.find(id => id !== first.reviewTargetId));
			assert.equal(next.revision, first.revision);
		} finally { await host.dispose(); }
	});
});

test('opt-in staffing review samples pending work while PMO is off and keeps advice in diagnostics', async () => {
	await withHome(async (root) => {
		const projectId = 'prj_main';
		const submittedAt = Date.now() - 3600_000;
		let now = submittedAt;
		const runtime = await ProjectRuntime.open({ rootDir: join(root, 'ai-team', 'test'), projectId, pmoAuto: false,
			workspacePath: root, now: () => now });
		const actor = { kind: 'human', memberId: 'mem_human' };
		const dispatch = (type, payload) => runtime.service.dispatch({ projectId, actor, type, payload });
		let queued;
		try {
			await dispatch('member.leave', { memberId: 'mem_check' });
			const { task } = await dispatch('task.create', { title: 'Verify sample sources', ownerId: actor.memberId,
				resultDefinition: 'Explain the source of each sample', qaRequired: true, qaChecklist: ['Sources verifiable'] });
			const { task: claimed } = await dispatch('task.claim', { taskId: task.id, expectedRevision: task.revision });
			({ task: queued } = await dispatch('task.submit', { taskId: task.id, expectedRevision: claimed.revision, summary: 'Complete sample catalog', evidence: ['Local directory'] }));
			now = Date.now();
			({ task: queued } = await dispatch('task.reassign', { taskId: queued.id, ownerId: 'mem_lead', expectedRevision: queued.revision }));
			assert.deepEqual([queued.status, queued.submittedAt, queued.updatedAt], ['pending_acceptance', submittedAt, now]);
		} finally {
			runtime.close();
		}
		const diagLogDir = join(root, 'diagnostics');
		const host = makeCtx();
		apply(host.ctx, { diagLevel: 'full', diagLogDir, staffingReviewMinutes: 1 });
		try {
			const diagPath = join(diagLogDir, diagFileName());
			let report;
			for (let attempt = 0; attempt < 100 && !report; attempt += 1) {
				await delay(20);
				try {
					report = readFileSync(diagPath, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
						.find(({ ev }) => ev === 'pmo.staffing.review');
				} catch (error) {
					if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
				}
			}
			assert.ok(report, `no staffing review in ${diagPath}`);
			assert.deepEqual([report.projectId, report.pmoAuto, report.pendingAcceptance.count], [projectId, false, 1]);
			const waiting = Math.round((report.now - submittedAt) / 60_000);
			assert.deepEqual(report.pendingAcceptance, { count: 1, oldestMinutes: waiting, meanMinutes: waiting });
			assert.deepEqual(report.pendingAcceptanceWithoutReviewer.taskIds, [queued.id]);
			assert.ok(report.advice.some(({ role, taskIds }) => role === 'qa' && taskIds.includes(queued.id)));
			const response = await call(host.routes[0], 'GET', '/ai-team/api/bootstrap');
			assert.equal(response.status, 200);
			assert.equal(response.body.project.pmoAuto, false);
			assert.equal(response.body.inbox.filter(({ ref }) => ref?.kind === 'staffing_advice').length, 0);
			assert.equal(response.body.tasks.find(({ id }) => id === queued.id).revision, queued.revision);
		} finally {
			await host.dispose();
		}
	});
});

test('native roster drafts keep changes in one project and preserve original tasks during handoff', async () => {
	await withHome(async (root) => {
		const workspace = join(root, 'docs-workspace');
		const otherWorkspace = join(root, 'other-workspace');
		await Promise.all([mkdir(workspace), mkdir(otherWorkspace)]);
		let command;
		const host = makeCtx({ commands: { register(spec) { command = spec; return () => {}; } } });
		apply(host.ctx, { diagLevel: 'off' });
		try {
			const session = { id: 's-roster', header: { cwd: workspace } };
			const otherSession = { id: 's-other', header: { cwd: otherWorkspace } };
			const invoke = (rawInput, current = session) => command.handler({ agent: { session: current }, rawInput });
			const previewId = async (input, current = session) => {
				const result = await invoke(input, current);
				assert.equal(result.kind, 'success', result.text);
				return /confirm ((?:prj|draft)_[0-9A-Z]+)/.exec(result.text)[1];
			};
			const projectId = await previewId('create --team docs Organize documentation');
			assert.equal((await invoke(`confirm ${projectId}`)).kind, 'success');
			const otherId = await previewId('create --team docs Another project', otherSession);
			assert.equal((await invoke(`confirm ${otherId}`, otherSession)).kind, 'success');
			const appState = async () => (await call(host.routes[0], 'GET', `/ai-team/api/bootstrap?project=${projectId}`)).body;
			const write = async (type, payload) => {
				const response = await call(host.routes[0], 'POST', `/ai-team/api/projects/${projectId}/commands`, { type, payload });
				assert.equal(response.status, 200, JSON.stringify(response.body));
				return response.body;
			};
			const roster = await invoke('roster');
			assert.match(roster.text, /Organize documentation/);
			assert.match(roster.text, /mem_writer/);
			assert.doesNotMatch(roster.text, /Another project/);
			assert.equal((await invoke(`add ${otherId} copywriter`)).kind, 'error');
			assert.match((await invoke('talent copywriter')).text, /Miaobi/);
			const before = await appState();
			const multiple = await previewId(`adjust add a Miaobi to the team, and change Jiaoshu's role to Documentation Coordinator`);
			assert.equal((await invoke(`cancel ${multiple}`)).kind, 'success');
			assert.deepEqual((await appState()).members, before.members);
			const hire = await previewId('adjust add a Miaobi to the team');
			assert.equal((await invoke(`confirm ${hire}`, { id: 's-stranger', header: { cwd: workspace } })).kind, 'error');
			assert.deepEqual((await appState()).members, before.members);
			const hired = await Promise.all([invoke(`confirm ${hire}`), invoke(`confirm ${hire}`)]);
			assert.equal(hired[0].kind, 'success');
			assert.deepEqual(hired[1], hired[0]);
			const newMembers = (await appState()).members.filter(({ talent }) => talent === 'copywriter');
			assert.equal(newMembers.length, 1);
			assert.equal(newMembers[0].name, 'Miaobi');

			const roleChange = await previewId(`set-role ${projectId} mem_editor Documentation Coordinator`);
			assert.equal((await invoke(`cancel ${roleChange}`)).kind, 'success');
			assert.equal((await invoke(`confirm ${roleChange}`)).kind, 'error');
			const approvedRole = await previewId(`adjust ${projectId} change Jiaoshu's role to Documentation Coordinator`);
			assert.equal((await invoke(`confirm ${approvedRole}`)).kind, 'success');
			assert.equal((await appState()).members.find(({ id }) => id === 'mem_editor').role, 'Documentation Coordinator');

			const first = await write('task.create', { title: 'API conventions', ownerId: 'mem_writer', resultDefinition: 'Organize the conventions' });
			assert.equal((await invoke(`leave ${projectId} mem_writer`)).kind, 'error');
			assert.equal((await invoke(`leave ${projectId} mem_lead mem_editor`)).kind, 'error');
			const leaveInput = `adjust have Mohen hand off their tasks to Jiaoshu before leaving`;
			const stale = await previewId(leaveInput);
			const second = await write('task.create', { title: 'Documentation proofreading', ownerId: 'mem_writer', resultDefinition: 'Record proofreading results' });
			assert.match((await invoke(`confirm ${stale}`)).text, /regenerate the draft/);
			assert.notEqual((await appState()).members.find(({ id }) => id === 'mem_writer').status, 'retired');
			const approved = await previewId(leaveInput);
			const left = await invoke(`confirm ${approved}`);
			assert.equal(left.kind, 'success', left.text);
			assert.deepEqual(await invoke(`confirm ${approved}`), left);
			const after = await appState();
			assert.equal(after.members.find(({ id }) => id === 'mem_writer').status, 'retired');
			const tasks = after.tasks.filter(({ id }) => [first.task.id, second.task.id].includes(id));
			assert.equal(tasks.length, 2);
			assert.ok(tasks.every(({ ownerId }) => ownerId === 'mem_editor'));
			assert.equal(tasks.find(({ id }) => id === first.task.id).revision, first.task.revision + 1);
			assert.equal(tasks.find(({ id }) => id === second.task.id).revision, second.task.revision + 1);
			assert.equal(after.project.pmoAuto, false);
			const grouped = await invoke(`adjust change Jiaoshu's role to Document Reviewer, and remove Jiaoshu from the team`);
			assert.equal(grouped.kind, 'error');
			assert.match(grouped.text, /Multiple changes in this draft involve member/);
			await write('member.add', { name: 'Jiaoshu', role: 'Writing' });
			const duplicate = await invoke(`adjust change Jiaoshu's role to Document Editor`);
			assert.equal(duplicate.kind, 'error');
			assert.match(duplicate.text, /has multiple candidates/);
			const sameWorkspace = await previewId('create --team docs Second documentation project');
			assert.equal((await invoke(`confirm ${sameWorkspace}`)).kind, 'success');
			const needProject = await invoke('adjust add a Miaobi to the team');
			assert.match(needProject.text, /Multiple projects share this workspace/);
			assert.doesNotMatch(needProject.text, /Confirm with|Another project/);
		} finally {
			await host.dispose();
		}
	});
});

test('a grouped session roster confirmation keeps all changes together and revalidates the original cards', async () => {
	await withHome(async (root) => {
		const workspace = join(root, 'collab-adjust');
		await mkdir(workspace);
		let command;
		const host = makeCtx({ commands: { register(spec) { command = spec; return () => {}; } } });
		apply(host.ctx, { diagLevel: 'off' });
		try {
			const session = { id: 's-grouped-roster', header: { cwd: workspace } };
			const invoke = (rawInput) => command.handler({ agent: { session }, rawInput });
			const initialDraft = await invoke('create --team docs Organize the API documentation');
			const projectId = /confirm (prj_[0-9A-Z]+)/.exec(initialDraft.text)[1];
			assert.equal((await invoke(`confirm ${projectId}`)).kind, 'success');
			const appState = async () => (await call(host.routes[0], 'GET', `/ai-team/api/bootstrap?project=${projectId}`)).body;
			const addTask = async (title) => {
				const result = await call(host.routes[0], 'POST', `/ai-team/api/projects/${projectId}/commands`, {
					type: 'task.create', payload: { title, ownerId: 'mem_writer', resultDefinition: 'Complete the API description' },
				});
				assert.equal(result.status, 200, JSON.stringify(result.body));
				return result.body.task;
			};
			const initialTask = await addTask('Organize the API list');
			const original = await appState();
			const conflicting = await invoke('adjust have Mohen hand off their tasks to Jiaoshu before leaving, and remove Jiaoshu from the team');
			assert.equal(conflicting.kind, 'error');
			assert.match(conflicting.text, /The successor is also leaving in this draft/);
			assert.deepEqual((await appState()).members, original.members);

			const request = `adjust add a copywriter to the team, and change Jiaoshu's role to Documentation Coordinator, then have Mohen hand off their tasks to Jiaoshu before leaving`;
			const preview = async () => {
				const result = await invoke(request);
				assert.equal(result.kind, 'success', result.text);
				assert.match(result.text, /Add  Miaobi/);
				assert.match(result.text, /Role  Jiaoshu.*Documentation Coordinator/);
				assert.match(result.text, /Successor  Jiaoshu/);
				assert.match(result.text, /Organize the API list/);
				return /confirm (draft_[0-9A-Z]+)/.exec(result.text)[1];
			};
			const oldDraft = await preview();
			const newTask = await addTask('Add response examples');
			const stale = await invoke(`confirm ${oldDraft}`);
			assert.equal(stale.kind, 'error');
			assert.match(stale.text, /Members, talent, or tasks changed/);
			assert.deepEqual((await appState()).members, original.members);
			const draftId = await preview();
			assert.deepEqual((await appState()).members, original.members);
			const [first, repeat] = await Promise.all([invoke(`confirm ${draftId}`), invoke(`confirm ${draftId}`)]);
			assert.equal(first.kind, 'success', first.text);
			assert.deepEqual(repeat, first);
			assert.match(first.text, /Confirmed 3 roster adjustments/);
			assert.match(first.text, /handed off 2 original task/);
			const after = await appState();
			assert.equal(after.members.filter(({ talent }) => talent === 'copywriter').length, 1);
			assert.equal(after.members.find(({ id }) => id === 'mem_editor').role, 'Documentation Coordinator');
			assert.equal(after.members.find(({ id }) => id === 'mem_writer').status, 'retired');
			for (const task of [initialTask, newTask]) {
				const current = after.tasks.find(({ id }) => id === task.id);
				assert.equal(current.ownerId, 'mem_editor');
				assert.equal(current.revision, task.revision + 1);
			}
			const file = join(root, 'ai-team', 'test', 'projects', projectId, 'ledger-000001.jsonl');
			const entries = readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
			const recorded = entries.filter(({ type }) => type === ROSTER_BATCH_EVENT);
			assert.equal(recorded.length, 1);
			assert.equal(recorded[0].correlationId, draftId);
			assert.deepEqual(recorded[0].payload.changes.map(({ type }) => type), [
				'project/member-added', 'member/profile-updated', 'task/taken-over', 'task/taken-over', 'member/left-team',
			]);
		} finally {
			await host.dispose();
		}
	});
});

test('native task drafts create a complete batch and protect assignments against stale confirmations', async () => {
	await withHome(async (root) => {
		const workspace = join(root, 'session-tasks');
		await mkdir(workspace);
		let command;
		const host = makeCtx({ commands: { register(spec) { command = spec; return () => {}; } } });
		apply(host.ctx, { diagLevel: 'off' });
		try {
			const session = { id: 'task-session', header: { cwd: workspace } };
			const invoke = (rawInput, current = session) => command.handler({ agent: { session: current }, rawInput });
			const preview = async (input) => {
				const result = await invoke(input);
				assert.equal(result.kind, 'success', result.text);
				return { ...result, id: /confirm ((?:prj|draft)_[0-9A-Z]+)/.exec(result.text)[1] };
			};
			const { id: projectId } = await preview('create --team docs Organize the API documentation');
			assert.equal((await invoke(`confirm ${projectId}`)).kind, 'success');
			const appState = async () => (await call(host.routes[0], 'GET', `/ai-team/api/bootstrap?project=${projectId}`)).body;
			const commandsUrl = `/ai-team/api/projects/${projectId}/commands`;
			const projectBefore = await appState();
			const row = 'Organize the API list | Mohen | List requests and responses | Fields have sources; Examples verifiable';
			const batch = `task\n${row}\nReview terminology | mem_editor | Mark naming differences`;
			assert.equal((await invoke(`task\n${row}\nMissing staff | Unknown member | List evidence`)).kind, 'error');
			assert.match((await invoke(`task\n${row}\n${row}`)).text, /already exists/);
			assert.equal((await invoke('task Review documentation | Jiaoshu')).kind, 'error');
			const pending = await preview(batch);
			assert.match(pending.text, /Independent QA  Fields have sources; Examples verifiable/);
			assert.match(pending.text, /Review terminology → Jiaoshu \(mem_editor\)/);
			assert.deepEqual((await appState()).tasks, projectBefore.tasks);
			assert.equal((await invoke(`confirm ${pending.id}`, { ...session, id: 'another-session' })).kind, 'error');
			assert.equal((await invoke(`cancel ${pending.id}`)).text, 'Task draft cancelled.');
			assert.deepEqual((await appState()).tasks, projectBefore.tasks);
			const { id } = await preview(batch);
			const [first, repeat] = await Promise.all([invoke(`confirm ${id}`), invoke(`confirm ${id}`)]);
			assert.equal(first.kind, 'success', first.text);
			assert.deepEqual(repeat, first);
			const after = await appState();
			const tasks = after.tasks.sort((a, b) => a.number - b.number);
			assert.deepEqual(tasks.map(({ number, assigneeId, resultDefinition, qaRequired, qaChecklist }) =>
				[number, assigneeId, resultDefinition, qaRequired, qaChecklist]), [
				[1, 'mem_writer', 'List requests and responses', true, ['Fields have sources', 'Examples verifiable']],
				[2, 'mem_editor', 'Mark naming differences', false, []],
			]);
			assert.equal(after.project.pmoAuto, false);
			const [task] = tasks;
			const stale = await preview(`assign ${projectId} #${task.number} Jiaoshu`);
			const concurrent = await call(host.routes[0], 'POST', commandsUrl, {
				type: 'task.assign', payload: { taskId: task.id, expectedRevision: task.revision, assigneeId: 'mem_lead' },
			});
			assert.equal(concurrent.status, 200);
			assert.match((await invoke(`confirm ${stale.id}`)).text, /The project, assignee, or task changed/);
			assert.equal((await appState()).tasks.find(({ id }) => id === task.id).assigneeId, 'mem_lead');
			const reassignment = await preview(`assign #${task.number} Jiaoshu`);
			assert.equal((await invoke(`confirm ${reassignment.id}`)).kind, 'success');
			const reassigned = (await appState()).tasks.find(({ id }) => id === task.id);
			assert.deepEqual([reassigned.number, reassigned.revision, reassigned.assigneeId], [task.number, task.revision + 2, 'mem_editor']);
			const file = join(root, 'ai-team', 'test', 'projects', projectId, 'ledger-000001.jsonl');
			const events = readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
			const recorded = events.filter(({ type }) => type === TASK_BATCH_EVENT);
			assert.equal(recorded.length, 1);
			assert.equal(recorded[0].correlationId, id);
			assert.deepEqual(recorded[0].payload.changes.map(({ type, payload }) => [type, payload.taskId]), tasks.map(({ id }) => ['task/created', id]));
			assert.equal(events.filter(({ type }) => type === 'task/created').length, 0);
			assert.equal(events.filter(({ type, correlationId }) => type === 'task/assigned' && correlationId === reassignment.id).length, 1);
		} finally {
			await host.dispose();
		}
	});
});

test('failed project creation releases the ledger so the same project ID can retry', async () => {
	await withHome(async (root) => {
		const projectId = 'prj_retry_seed';
		const missingWorkspace = join(root, 'not-created');
		const input = { rootDir: root, projectId, projectName: 'Retry team creation', pmoAuto: false };
		await assert.rejects(ProjectRuntime.open({ ...input, workspacePath: missingWorkspace }), { code: 'E_INVALID_ARGUMENT' });
		const runtime = await ProjectRuntime.open({ ...input, workspacePath: root });
		try {
			assert.equal(runtime.service.state.projects[projectId].pmoAuto, false);
			assert.equal(runtime.ledger.events.filter(({ type }) => type === 'project/created').length, 1);
		} finally {
			runtime.close();
		}
	});
});

test('every route passes the connection trust fence; a rejected request changes nothing', async () => {
	await withHome(async () => {
		const trusted = makeCtx();
		apply(trusted.ctx);
		const before = await call(trusted.routes[0], 'GET', '/ai-team/api/health');
		assert.equal(before.status, 200, JSON.stringify(before.body));
		const projectId = before.body.projectId;
		const events = before.body.ledger.events;
		await trusted.dispose();

		for (const rejection of [401, 403]) {
			const fenced = makeCtx({ connection: { requestRejection: () => rejection } });
			apply(fenced.ctx);
			const read = await call(fenced.routes[0], 'GET', '/ai-team/api/bootstrap');
			assert.equal(read.status, rejection, 'reads are fenced too (DNS rebinding reads the board)');
			const write = await call(fenced.routes[0], 'POST', `/ai-team/api/projects/${projectId}/commands`, {
				type: 'stream.post', payload: { projectId, body: 'cross-site' },
			});
			assert.equal(write.status, rejection);
			assert.equal(write.body.error.code, rejection === 401 ? 'E_UNAUTHENTICATED' : 'E_FORBIDDEN');
			await fenced.dispose();
		}

		const missing = makeCtx({ connection: null });
		apply(missing.ctx);
		const unfenced = await call(missing.routes[0], 'GET', '/ai-team/api/health');
		assert.equal(unfenced.status, 503, 'no fence, no service: never fail open');
		assert.equal(unfenced.body.error.code, 'E_TRUST_FENCE_UNAVAILABLE');
		await missing.dispose();

		const after = makeCtx();
		apply(after.ctx);
		const check = await call(after.routes[0], 'GET', '/ai-team/api/health');
		assert.equal(check.body.ledger.events, events, 'no rejected command reached the ledger');
		await after.dispose();
	});
});

test('DSH 0.2.3 Web admission uses the host Peer and rejects absent or revoked Peers (#122)', async () => {
	await withHome(async () => {
		const admitted = makeCtx({ connection: { admit() { assert.fail('WebServer already authenticates'); } } });
		apply(admitted.ctx);
		const route = admitted.routes[0];
		assert.equal(route.auth, 'required');
		const lifetime = new AbortController();
		const peer = { signal: lifetime.signal };
		const before = await call(route, 'GET', '/ai-team/api/health', undefined, peer);
		assert.equal(before.status, 200, JSON.stringify(before.body));
		const { projectId, ledger } = before.body;

		lifetime.abort();
		const cases = [
			[peer, 401, 'E_UNAUTHENTICATED'],
			[undefined, 503, 'E_TRUST_FENCE_UNAVAILABLE'],
			[{}, 503, 'E_TRUST_FENCE_UNAVAILABLE'],
		];
		for (const [peer, status, code] of cases) {
			const read = await call(route, 'GET', '/ai-team/api/bootstrap', undefined, peer);
			assert.equal(read.status, status);
			assert.equal(read.body.error.code, code);
			const write = await call(route, 'POST', `/ai-team/api/projects/${projectId}/commands`, {
				type: 'stream.post', payload: { projectId, body: 'should not reach the ledger' },
			}, peer);
			assert.equal(write.status, status);
			assert.equal(write.body.error.code, code);
		}
		const activePeer = { signal: new AbortController().signal };
		const after = await call(route, 'GET', '/ai-team/api/health', undefined, activePeer);
		assert.equal(after.body.ledger.events, ledger.events);
		await admitted.dispose();
	});
});

test('a composition disposed before boot settles releases its ledgers and wires nothing', async () => {
	await withHome(async () => {
		// plugin_manager off -> on: the previous composition's boot was still in flight when it was disposed.
		const first = makeCtx();
		apply(first.ctx);
		await first.dispose();
		const second = makeCtx();
		apply(second.ctx);
		const result = await call(second.routes[0], 'GET', '/ai-team/api/health');
		assert.equal(result.status, 200, JSON.stringify(result.body));
		assert.equal(result.body.ok, true);
		await second.dispose();
	});
});

// GHSA-rw5w-8w2v-8rc5 root fix: not by naming endpoints one by one, but by extracting all interface paths from index.js source (=== literals and .match regexes);
// every path and method must return 401/403 when the fence rejects, and the fence must be consulted before any handling. Any endpoint added later
// or newly registered route that bypasses the fence makes this fail.
function everyApiPath() {
	const source = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
	const literals = [...source.matchAll(/url\.pathname === '([^']+)'/g)].map((m) => m[1]);
	const patterns = [...source.matchAll(/url\.pathname\.match\(\/\^(.+?)\$\/\)/g)].map((m) => m[1].replace(/\(\[\^\/\]\+\)/g, 'x1').replaceAll('\\/', '/'));
	return { literals: [...new Set(literals)], patterns: [...new Set(patterns)] };
}

test('GHSA-rw5w-8w2v-8rc5: every registered route and every API path in index.js is fenced before any handling, for every method', async () => {
	const { literals, patterns } = everyApiPath();
	assert.ok(literals.length >= 20 && patterns.length >= 8, `found ${literals.length} literal and ${patterns.length} pattern paths`);
	assert.ok(patterns.every((path) => path.startsWith('/ai-team/') && !/[\\()[\]^$]/.test(path)), patterns.join(' '));
	const paths = ['/ai-team', '/ai-team/', '/ai-team/client.js', '/ai-team/no-such-route', ...literals, ...patterns];
	await withHome(async () => {
		for (const rejection of [401, 403]) {
			let asked = 0;
			const fenced = makeCtx({ connection: { requestRejection() { asked += 1; return rejection; } } });
			apply(fenced.ctx);
			assert.ok(fenced.routes.length >= 1);
			for (const route of fenced.routes) {
				for (const path of paths) {
					for (const method of ['GET', 'POST', 'PUT', 'DELETE']) {
						const before = asked;
						const result = await call(route, method, `${path}?project=x1&name=x`, method === 'GET' ? undefined : { type: 'stream.post', payload: {} });
						assert.equal(result.status, rejection, `${method} ${path} must be rejected`);
						assert.equal(result.body.error.code, rejection === 401 ? 'E_UNAUTHENTICATED' : 'E_FORBIDDEN', `${method} ${path}`);
						assert.equal(asked - before, 1, `${method} ${path} asks the fence exactly once`);
					}
				}
			}
			await fenced.dispose();
		}
		// The fence service is absent: reject everything (503), do not allow.
		const missing = makeCtx({ connection: null });
		apply(missing.ctx);
		for (const route of missing.routes) {
			for (const path of paths) {
				const result = await call(route, 'POST', path, { type: 'stream.post', payload: {} });
				assert.equal(result.status, 503, `POST ${path} without a fence`);
				assert.equal(result.body.error.code, 'E_TRUST_FENCE_UNAVAILABLE');
			}
		}
		await missing.dispose();
	});
});
