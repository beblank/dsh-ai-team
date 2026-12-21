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

// 宿主边界上的两处缺陷（2026-11-15 代码审视）：
//   1. HTTP 路由不过 Connection 信任栅栏——任何网页都能跨站以 Human 身份发命令；
//   2. boot 落定前被卸载——账本锁残留，同进程下一次组合永久 E_LOCKED。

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

/** 直接驱动路由处理器（不起 socket）。 */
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
		// 诊断日志是异步追加，卸载后可能仍有一行在途。
		await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
	}
}

test('启动时内存紧张，在创建会话或释放旧会话前拒绝激活和重建', async t => {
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

test('团队提示词分配置保存，保留已有建议，防止并发覆盖，重启后恢复官方默认', async () => {
	await withHome(async root => {
		const open = () => {
			const host = makeCtx();
			apply(host.ctx, {diagLevel:'off',predictionPrompt:'已有设置'});
			return {close:host.dispose, request:body=>call(host.routes[0],body?'POST':'GET','/ai-team/api/prompts',body)};
		};
		let host = open();
		try {
			const {body:first} = await host.request();
			assert.deepEqual(first.defaults,DEFAULT_PROMPTS);
			assert.equal(first.values.prediction,'已有设置');
			const request = changes=>host.request({revision:first.revision,changes});
			for(const changes of [{bogus:'x'},{report:' '},{qa:1},{executor:'x'.repeat(first.maxLength+1)},['one']]){
				assert.equal((await request(changes)).status,400);
			}
			const updated = await request({report:'只写三句话。',lead:'先核对目标。',prediction:null});
			assert.equal(updated.status,200);
			assert.equal(updated.body.values.prediction,DEFAULT_PROMPTS.prediction);
			assert.equal((await request({report:'旧窗口'})).status,409);
			const file = join(root,'ai-team','test','prompts.json');
			assert.deepEqual(JSON.parse(readFileSync(file,'utf8')),{report:'只写三句话。',lead:'先核对目标。',prediction:null});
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

test('工作区按当前项目和成员只读会话，不接收任意会话 ID，不唤醒、不推理、不借用其他子会话', async () => {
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
					{ type: 'system/message', seq: 0, data: { content: '不可显示' } },
					{ type: 'assistant/message', seq: 1, time: 42, data: { message: { content: '成员回复' } } },
				] }), close: () => reads.push(['close']) };
			},
			list() { throw new Error('不得扫描会话库'); },
		} : get(name);
		apply(host.ctx, { diagLevel: 'off', suggestionMode: 'auto' });
		try {
			const route = host.routes[0];
			const path = '/ai-team/api/projects/prj_main/members/mem_lead/history';
			await call(route, 'GET', '/ai-team/api/health');
			reads.length = 0;
			const boot = await call(route, 'GET', '/ai-team/api/bootstrap');
			assert.ok(!JSON.stringify(boot.body).includes('成员回复'));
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
				messages: [{ role: 'assistant', seq: 1, text: '成员回复', at: 42 }] });
			assert.deepEqual(reads, [['stat', 'child'], ['open', 'child', 'read'], ['close']]);
			header.parentSession = 'unrelated';
			assert.equal((await call(route, 'GET', path)).status, 409);
			assert.deepEqual(reads.slice(3), [['stat', 'child']]);
		} finally { await host.dispose(); }
	});
});

test('回合事件只通知订阅者，输入框实际取建议时才读日志', async () => {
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

for (const mode of [undefined,'manual','auto']) test('普通会话打开、复开、回合更新和显式刷新按模式计量 #165 ' + (mode ?? 'default'),async()=>{
	await withHome(async()=>{
		const host=makeCtx(),get=host.ctx.get;
		let reads=0,calls=0;
		const events=[
			{type:'user/message',seq:1,data:{source:{kind:'user'},content:'项目目标'}},
			{type:'assistant/message',seq:2,data:{turn:1,message:{content:'汇报'}}},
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
			assert.equal(body.week.usage,null, '没有可计量回合时，插件用量仍须单独可见');
		}finally{await host.dispose();}
	});
});

test('独立技能评审和诊断在没有 list 的宿主上识别已注册的首选提供方', async t => {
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
			// 完成的评审不需等待长达两分钟的超时保护。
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
		const workspace = join(root, '会话工作目录');
		const otherWorkspace = join(root, '另一工作目录');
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
			assert.equal((await invoke('建队 --team missing 整理文档')).kind, 'error');
			assert.equal((await invoke('建队 整理文档', { id: 's-empty', header: {} })).kind, 'error');
			const first = await invoke('建队 --team docs 整理接口文档');
			assert.equal(first.kind, 'success');
			assert.match(first.text, /文档团队/);
			const cancelled = /确认 (prj_[0-9A-Z]+)/.exec(first.text)[1];
			assert.equal((await invoke(`确认 ${cancelled}`, { id: 's-other', header: { cwd: workspace } })).kind, 'error');
			session.header.cwd = otherWorkspace;
			assert.equal((await invoke(`确认 ${cancelled}`)).kind, 'error');
			session.header.cwd = workspace;
			assert.equal((await invoke(`取消 ${cancelled}`)).kind, 'success');
			assert.equal((await invoke(`确认 ${cancelled}`)).kind, 'error');
			assert.deepEqual((await appState()).projects, before.projects);
			const ambiguous = await invoke('建队 --recommend 整理接口文档并制作视频');
			assert.equal(ambiguous.kind, 'error');
			assert.match(ambiguous.text, /文档团队/);
			assert.match(ambiguous.text, /视频团队/);
			assert.doesNotMatch(ambiguous.text, /确认用/);
			assert.match((await invoke('建队 --recommend 推进工作')).text, /缺少明确的团队线索/);
			for (const size of ['6 个人', '六人', '６ 位成员']) {
				const mismatch = await invoke(`建队 --recommend 整理接口文档，配 ${size}`);
				assert.equal(mismatch.kind, 'error');
				assert.match(mismatch.text, /目标要求 6 人，文档团队（docs）有 5 人/);
				assert.doesNotMatch(mismatch.text, /确认用/);
			}
			assert.match((await invoke('建队 --team docs 整理接口文档，配十一人')).text, /目标要求 11 人/);
			for (const size of ['0 人', '-2 人', '1.5 人', '九九人']) {
				assert.match((await invoke(`建队 --team docs 整理接口文档，配 ${size}`)).text, /请填写正整数人数/);
			}
			const ordinaryGoal = await invoke('建队 --team docs 写一份关于怎么配 6 个人排班的文档');
			assert.equal(ordinaryGoal.kind, 'success', ordinaryGoal.text);
			assert.match(ordinaryGoal.text, /编制　5 人\n/);
			const draft = await invoke('建队 --recommend 编写培训教材，配六人');
			assert.match(draft.text, /匹配依据　教材/);
			assert.match(draft.text, /编制　6 人（目标 6 人）/);
			const id = /确认 (prj_[0-9A-Z]+)/.exec(draft.text)[1];
			const aborted = AbortSignal.abort();
			assert.equal((await invoke(`确认 ${id}`, session, aborted)).kind, 'error');
			assert.deepEqual((await appState()).projects, before.projects);
			const results = await Promise.all([invoke(`确认 ${id}`), invoke(`确认 ${id}`)]);
			assert.deepEqual(results, [results[0], results[0]]);
			assert.equal(results[0].kind, 'success');
			assert.deepEqual(await invoke(`确认 ${id}`), results[0]);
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
		const workspace = join(root, '接口文档');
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
				assert.match(draft.text, /文档团队（docs）/);
				assert.match(draft.text, /编制　6 人（目标 6 人）/);
				assert.match(draft.text, /知微 · UX 设计（补位依据　体验、交互）/);
				return /确认 (prj_[0-9A-Z]+)/.exec(draft.text)[1];
			};
			const ambiguity = await invoke('建队 --recommend 整理接口文档，做交互体验评审和独立验收，配六人');
			assert.equal(ambiguity.kind, 'error');
			assert.match(ambiguity.text, /知微 · UX 设计/);
			assert.match(ambiguity.text, /白砚 · 验收/);
			assert.doesNotMatch(ambiguity.text, /确认用/);
			const goal = '整理接口文档，做交互体验评审，配六人';
			const cancelled = await draftId(`建队 --recommend ${goal}`);
			assert.equal((await invoke(`取消 ${cancelled}`)).kind, 'success');
			const stale = await draftId(`建队 --recommend ${goal}`);
			const userTalent = join(root, 'ai-team', 'catalog', 'user', 'talents', 'ux-designer');
			await mkdir(userTalent, { recursive: true });
			const override = join(userTalent, 'talent.yml');
			await writeFile(override, 'version: 1.2.0\nname: 新知微\nrole: UX 设计\nduty: executor\ntags: [交互]\n', 'utf8');
			const rejected = await invoke(`确认 ${stale}`);
			assert.equal(rejected.kind, 'error');
			assert.match(rejected.text, /匹配证据已更新/);
			assert.deepEqual((await appState()).projects, baseline.projects);
			await rm(override);
			const id = await draftId(`建队 --team docs ${goal}`);
			const [first, retry] = await Promise.all([invoke(`确认 ${id}`), invoke(`确认 ${id}`)]);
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
			assert.deepEqual([extra.talent, extra.role, extra.team], ['ux-designer', 'UX 设计', 'docs']);
		} finally {
			await host.dispose();
		}
	});
});

test('a session kickoff previews one verifiable sample and retries a failed project registration without a duplicate card', async (t) => {
	await withHome(async (root) => {
		const workspace = join(root, '首发样稿');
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
			const ambiguous = await invoke('开工 编写文档和制作视频');
			assert.equal(ambiguous.kind, 'error');
			assert.match(ambiguous.text, /开工 --team 预设ID/);
			const plan = '开工 整理接口文档，做交互体验评审，配六人';
			const preview = async () => {
				const proposed = await invoke(plan);
				assert.equal(proposed.kind, 'success', proposed.text);
				assert.match(proposed.text, /文档团队（docs）/);
				assert.match(proposed.text, /编制　6 人（目标 6 人）/);
				assert.match(proposed.text, /首发样稿 · 整理接口文档,做交互体验评审 → 墨痕（mem_writer）/);
				assert.match(proposed.text, /独立验收.*出处可追溯/);
				return /确认 (prj_[0-9A-Z]+)/.exec(proposed.text)[1];
			};
			const cancelled = await preview();
			assert.equal((await invoke(`取消 ${cancelled}`)).text, '已取消开工草稿。');
			assert.equal((await invoke(`确认 ${cancelled}`)).kind, 'error');
			const projectId = await preview();
			assert.equal((await invoke(`确认 ${projectId}`, { ...session, id: 'another-session' })).kind, 'error');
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
			assert.equal((await invoke(`确认 ${projectId}`)).kind, 'error');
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

			const [confirmed, repeated] = await Promise.all([invoke(`确认 ${projectId}`), invoke(`确认 ${projectId}`)]);
			assert.equal(confirmed.kind, 'success', confirmed.text);
			assert.deepEqual(repeated, confirmed);
			assert.match(confirmed.text, /首发任务 #1/);
			const project = await state(projectId);
			assert.equal(project.projects.length, original.projects.length + 1);
			assert.equal(project.project.pmoAuto, false);
			assert.equal(project.members.filter(({ kind }) => kind === 'agent').length, 6);
			assert.equal(project.tasks.length, 1);
			const [task] = project.tasks;
			assert.deepEqual([task.id, task.ownerId, task.assigneeId, task.qaRequired], [seeded[0].payload.taskId, 'mem_lead', 'mem_writer', true]);
			assert.match(task.resultDefinition, /一小节文档样稿/);
			assert.deepEqual(created(), seeded);
			const goal = '整理 "接口" 文档\n保留原文，配 80 人';
			const jsonCommand = (options) => invoke('开工 --json ' + JSON.stringify({ goal, team: 'docs', workingDir: workspace, ...options }));
			for (const options of [{ members: '5' }, { members: 6 }, { roster: [] }, { workingDir: root }]) {
				assert.equal((await jsonCommand(options)).kind, 'error');
			}
			const jsonDraft = JSON.parse((await jsonCommand({ members: 5 })).text);
			assert.equal(jsonDraft.goal, goal);
			assert.equal(jsonDraft.members.length, 5);
			assert.equal((await state()).projects.length, project.projects.length);
			const confirmJson = () => invoke('确认 ' + jsonDraft.draftId);
			const [first, retry] = await Promise.all([confirmJson(), confirmJson()]);
			assert.deepEqual(first, retry);
			const receipt = JSON.parse(first.text);
			const persisted = await state(jsonDraft.draftId);
			assert.deepEqual(receipt, { projectId: persisted.project.id, taskId: persisted.tasks[0].id });
			assert.equal(persisted.tasks.length, 1);
			assert.equal(persisted.goalProgress.goals[0].title, goal);
			const list = await invoke('开工 --team docs 1. 核对接口\n2. 整理示例');
			assert.match(list.text, /按编号推进/);
			const listId = /确认 (prj_[0-9A-Z]+)/.exec(list.text)[1];
			const approved = await invoke('确认 ' + listId);
			assert.equal(approved.kind, 'success', approved.text);
			const planned = await state(listId);
			assert.deepEqual(planned.goalProgress.goals.map(goal => goal.title), ['核对接口', '整理示例']);
			assert.equal(planned.goalProgress.focus, planned.tasks[0].id);
			assert.deepEqual(planned.tasks[1].blockedBy, [planned.tasks[0].id]);
		} finally {
			await host.dispose();
		}
	});
});

test('已交付并通知主理人的空看板连续重启两次都不再自动推进（#165）', async () => {
	await withHome(async root => {
		const projectId = 'prj_main';
		const runtime = await ProjectRuntime.open({ rootDir: join(root, 'ai-team', 'test'), projectId, pmoAuto: true, workspacePath: root });
		const actor = { kind: 'human', memberId: 'mem_human' };
		const dispatch = (type, payload) => runtime.service.dispatch({ projectId, actor, type, payload });
		try {
			const { task } = await dispatch('task.create', { title: '完成样例', resultDefinition: '有记录', ownerId: actor.memberId });
			const { task: claimed } = await dispatch('task.claim', { taskId: task.id, expectedRevision: task.revision });
			const { task: submitted } = await dispatch('task.submit', { taskId: task.id, expectedRevision: claimed.revision, summary: '完成', evidence: ['记录'] });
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

test('验收人退役后，工作台自动把在审任务分给另一位 QA，无需新交单或手动催办', async () => {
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
			await send('member.add', {id:'backup', kind:'agent', name:'备用验收', duty:'qa'});
			const {task} = await send('task.create', {title:'核对样例', resultDefinition:'附验证结果',
				ownerId:'mem_human', qaRequired:true, qaChecklist:['有验证记录']});
			const {task:claimed} = await send('task.claim', {taskId:task.id, expectedRevision:task.revision});
			await send('task.submit', {taskId:task.id, expectedRevision:claimed.revision, summary:'验证完毕', evidence:['记录']});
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
			const { task } = await dispatch('task.create', { title: '核对样例来源', ownerId: actor.memberId,
				resultDefinition: '说明每个样例出处', qaRequired: true, qaChecklist: ['出处可复核'] });
			const { task: claimed } = await dispatch('task.claim', { taskId: task.id, expectedRevision: task.revision });
			({ task: queued } = await dispatch('task.submit', { taskId: task.id, expectedRevision: claimed.revision, summary: '完成样例目录', evidence: ['本地目录'] }));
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
		const workspace = join(root, '文档工作区');
		const otherWorkspace = join(root, '另一工作区');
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
				return /确认 ((?:prj|draft)_[0-9A-Z]+)/.exec(result.text)[1];
			};
			const projectId = await previewId('建队 --team docs 整理文档');
			assert.equal((await invoke(`确认 ${projectId}`)).kind, 'success');
			const otherId = await previewId('建队 --team docs 另一项目', otherSession);
			assert.equal((await invoke(`确认 ${otherId}`, otherSession)).kind, 'success');
			const appState = async () => (await call(host.routes[0], 'GET', `/ai-team/api/bootstrap?project=${projectId}`)).body;
			const write = async (type, payload) => {
				const response = await call(host.routes[0], 'POST', `/ai-team/api/projects/${projectId}/commands`, { type, payload });
				assert.equal(response.status, 200, JSON.stringify(response.body));
				return response.body;
			};
			const roster = await invoke('编制');
			assert.match(roster.text, /整理文档/);
			assert.match(roster.text, /mem_writer/);
			assert.doesNotMatch(roster.text, /另一项目/);
			assert.equal((await invoke(`增员 ${otherId} copywriter`)).kind, 'error');
			assert.match((await invoke('人才 copywriter')).text, /妙笔/);
			const before = await appState();
			const multiple = await previewId('调整 给团队加一位妙笔并把校书的岗位改为文档协调');
			assert.equal((await invoke(`取消 ${multiple}`)).kind, 'success');
			assert.deepEqual((await appState()).members, before.members);
			const hire = await previewId('调整 给团队加一位妙笔');
			assert.equal((await invoke(`确认 ${hire}`, { id: 's-stranger', header: { cwd: workspace } })).kind, 'error');
			assert.deepEqual((await appState()).members, before.members);
			const hired = await Promise.all([invoke(`确认 ${hire}`), invoke(`确认 ${hire}`)]);
			assert.equal(hired[0].kind, 'success');
			assert.deepEqual(hired[1], hired[0]);
			const newMembers = (await appState()).members.filter(({ talent }) => talent === 'copywriter');
			assert.equal(newMembers.length, 1);
			assert.equal(newMembers[0].name, '妙笔');

			const roleChange = await previewId(`改岗位 ${projectId} mem_editor 文档协调`);
			assert.equal((await invoke(`取消 ${roleChange}`)).kind, 'success');
			assert.equal((await invoke(`确认 ${roleChange}`)).kind, 'error');
			const approvedRole = await previewId(`调整 ${projectId} 把校书的岗位改为文档协调`);
			assert.equal((await invoke(`确认 ${approvedRole}`)).kind, 'success');
			assert.equal((await appState()).members.find(({ id }) => id === 'mem_editor').role, '文档协调');

			const first = await write('task.create', { title: '接口约定', ownerId: 'mem_writer', resultDefinition: '整理约定' });
			assert.equal((await invoke(`离队 ${projectId} mem_writer`)).kind, 'error');
			assert.equal((await invoke(`离队 ${projectId} mem_lead mem_editor`)).kind, 'error');
			const leaveInput = `调整 让墨痕把任务交给校书后离队`;
			const stale = await previewId(leaveInput);
			const second = await write('task.create', { title: '文档校对', ownerId: 'mem_writer', resultDefinition: '记录校对结果' });
			assert.match((await invoke(`确认 ${stale}`)).text, /重新生成草稿/);
			assert.notEqual((await appState()).members.find(({ id }) => id === 'mem_writer').status, 'retired');
			const approved = await previewId(leaveInput);
			const left = await invoke(`确认 ${approved}`);
			assert.equal(left.kind, 'success', left.text);
			assert.deepEqual(await invoke(`确认 ${approved}`), left);
			const after = await appState();
			assert.equal(after.members.find(({ id }) => id === 'mem_writer').status, 'retired');
			const tasks = after.tasks.filter(({ id }) => [first.task.id, second.task.id].includes(id));
			assert.equal(tasks.length, 2);
			assert.ok(tasks.every(({ ownerId }) => ownerId === 'mem_editor'));
			assert.equal(tasks.find(({ id }) => id === first.task.id).revision, first.task.revision + 1);
			assert.equal(tasks.find(({ id }) => id === second.task.id).revision, second.task.revision + 1);
			assert.equal(after.project.pmoAuto, false);
			const grouped = await invoke('调整 把校书的岗位改为文档复核并让校书离队');
			assert.equal(grouped.kind, 'error');
			assert.match(grouped.text, /多项调整涉及成员/);
			await write('member.add', { name: '校书', role: '写作' });
			const duplicate = await invoke('调整 把校书的岗位改为文档编辑');
			assert.equal(duplicate.kind, 'error');
			assert.match(duplicate.text, /有多个候选/);
			const sameWorkspace = await previewId('建队 --team docs 第二个文档项目');
			assert.equal((await invoke(`确认 ${sameWorkspace}`)).kind, 'success');
			const needProject = await invoke('调整 给团队加一位妙笔');
			assert.match(needProject.text, /同一工作区有多个项目/);
			assert.doesNotMatch(needProject.text, /确认用|另一项目/);
		} finally {
			await host.dispose();
		}
	});
});

test('a grouped session roster confirmation keeps all changes together and revalidates the original cards', async () => {
	await withHome(async (root) => {
		const workspace = join(root, '协作调整');
		await mkdir(workspace);
		let command;
		const host = makeCtx({ commands: { register(spec) { command = spec; return () => {}; } } });
		apply(host.ctx, { diagLevel: 'off' });
		try {
			const session = { id: 's-grouped-roster', header: { cwd: workspace } };
			const invoke = (rawInput) => command.handler({ agent: { session }, rawInput });
			const initialDraft = await invoke('建队 --team docs 整理接口文档');
			const projectId = /确认 (prj_[0-9A-Z]+)/.exec(initialDraft.text)[1];
			assert.equal((await invoke(`确认 ${projectId}`)).kind, 'success');
			const appState = async () => (await call(host.routes[0], 'GET', `/ai-team/api/bootstrap?project=${projectId}`)).body;
			const addTask = async (title) => {
				const result = await call(host.routes[0], 'POST', `/ai-team/api/projects/${projectId}/commands`, {
					type: 'task.create', payload: { title, ownerId: 'mem_writer', resultDefinition: '补齐接口说明' },
				});
				assert.equal(result.status, 200, JSON.stringify(result.body));
				return result.body.task;
			};
			const initialTask = await addTask('整理接口清单');
			const original = await appState();
			const conflicting = await invoke('调整 让墨痕把任务交给校书后离队，并让校书离队');
			assert.equal(conflicting.kind, 'error');
			assert.match(conflicting.text, /接手人也要离队/);
			assert.deepEqual((await appState()).members, original.members);

			const request = '调整 给团队加一位文案，并把校书的岗位改为文档协调，再让墨痕把任务交给校书后离队';
			const preview = async () => {
				const result = await invoke(request);
				assert.equal(result.kind, 'success', result.text);
				assert.match(result.text, /增员　妙笔/);
				assert.match(result.text, /岗位　校书.*文档协调/);
				assert.match(result.text, /接手人　校书/);
				assert.match(result.text, /整理接口清单/);
				return /确认 (draft_[0-9A-Z]+)/.exec(result.text)[1];
			};
			const oldDraft = await preview();
			const newTask = await addTask('补充响应样例');
			const stale = await invoke(`确认 ${oldDraft}`);
			assert.equal(stale.kind, 'error');
			assert.match(stale.text, /成员、人才或任务已变化/);
			assert.deepEqual((await appState()).members, original.members);
			const draftId = await preview();
			assert.deepEqual((await appState()).members, original.members);
			const [first, repeat] = await Promise.all([invoke(`确认 ${draftId}`), invoke(`确认 ${draftId}`)]);
			assert.equal(first.kind, 'success', first.text);
			assert.deepEqual(repeat, first);
			assert.match(first.text, /已确认 3 项编制调整/);
			assert.match(first.text, /交接了 2 张原任务/);
			const after = await appState();
			assert.equal(after.members.filter(({ talent }) => talent === 'copywriter').length, 1);
			assert.equal(after.members.find(({ id }) => id === 'mem_editor').role, '文档协调');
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
		const workspace = join(root, '会话建卡');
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
				return { ...result, id: /确认 ((?:prj|draft)_[0-9A-Z]+)/.exec(result.text)[1] };
			};
			const { id: projectId } = await preview('建队 --team docs 整理接口文档');
			assert.equal((await invoke(`确认 ${projectId}`)).kind, 'success');
			const appState = async () => (await call(host.routes[0], 'GET', `/ai-team/api/bootstrap?project=${projectId}`)).body;
			const commandsUrl = `/ai-team/api/projects/${projectId}/commands`;
			const projectBefore = await appState();
			const row = '整理接口清单 | 墨痕 | 列出请求与响应 | 字段有出处；样例可核对';
			const batch = `任务\n${row}\n复核术语 | mem_editor | 标出命名差异`;
			assert.equal((await invoke(`任务\n${row}\n缺少人员 | 未知成员 | 列出证据`)).kind, 'error');
			assert.match((await invoke(`任务\n${row}\n${row}`)).text, /already exists/);
			assert.equal((await invoke('任务 复核文档 | 校书')).kind, 'error');
			const pending = await preview(batch);
			assert.match(pending.text, /独立验收　字段有出处；样例可核对/);
			assert.match(pending.text, /复核术语 → 校书（mem_editor）/);
			assert.deepEqual((await appState()).tasks, projectBefore.tasks);
			assert.equal((await invoke(`确认 ${pending.id}`, { ...session, id: 'another-session' })).kind, 'error');
			assert.equal((await invoke(`取消 ${pending.id}`)).text, '已取消任务草稿。');
			assert.deepEqual((await appState()).tasks, projectBefore.tasks);
			const { id } = await preview(batch);
			const [first, repeat] = await Promise.all([invoke(`确认 ${id}`), invoke(`确认 ${id}`)]);
			assert.equal(first.kind, 'success', first.text);
			assert.deepEqual(repeat, first);
			const after = await appState();
			const tasks = after.tasks.sort((a, b) => a.number - b.number);
			assert.deepEqual(tasks.map(({ number, assigneeId, resultDefinition, qaRequired, qaChecklist }) =>
				[number, assigneeId, resultDefinition, qaRequired, qaChecklist]), [
				[1, 'mem_writer', '列出请求与响应', true, ['字段有出处', '样例可核对']],
				[2, 'mem_editor', '标出命名差异', false, []],
			]);
			assert.equal(after.project.pmoAuto, false);
			const [task] = tasks;
			const stale = await preview(`分派 ${projectId} #${task.number} 校书`);
			const concurrent = await call(host.routes[0], 'POST', commandsUrl, {
				type: 'task.assign', payload: { taskId: task.id, expectedRevision: task.revision, assigneeId: 'mem_lead' },
			});
			assert.equal(concurrent.status, 200);
			assert.match((await invoke(`确认 ${stale.id}`)).text, /任务已变化/);
			assert.equal((await appState()).tasks.find(({ id }) => id === task.id).assigneeId, 'mem_lead');
			const reassignment = await preview(`分派 #${task.number} 校书`);
			assert.equal((await invoke(`确认 ${reassignment.id}`)).kind, 'success');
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
		const input = { rootDir: root, projectId, projectName: '重试建队', pmoAuto: false };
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
		// plugin_manager 关→开：前一组合的 boot 还在途就被卸载。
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

// GHSA-rw5w-8w2v-8rc5 根治：不靠逐条点名，而是从 index.js 源码里取出全部接口路径（=== 字面量与 .match 正则），
// 每个路径、每种方法在栅栏拒绝时都必须回 401/403，且栅栏先于任何处理被问到。以后新增接口、
// 新注册的路由只要绕过栅栏，这条就会失败。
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
		// 栅栏服务缺席：同样全部拒绝（503），不放行。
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
