/**
 * Headless render E2E (client factory → full workbench tree evaluation).
 *
 * Rationale: `node --check` cannot catch shorthand-property references to
 * undefined identifiers (e.g. `{ onOpenProfile, }` where the Workbench scope
 * only has `openProfile`) — such code is syntactically valid but throws
 * ReferenceError at first render, exactly the production failure this test
 * guards against. This test executes every component function body and every
 * element-props expression of the main workbench path with a behavior-faithful
 * React mock, so any undefined identifier in the render path fails here.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const now = Date.now();
const BOOTSTRAP = {
	ok: true,
	revision: 42,
	projects: [{ id: 'prj_t', name: '测试项目', workspacePath: 'E:/works/demo' }, { id: 'prj_other', name: '另一个项目', workspacePath: 'E:/works/other' }, { id: 'archived', name: '归档项目', archived: true }],
	project: { id: 'prj_t', name: '测试项目', workspacePath: 'E:/works/demo' },
	agents: [
		{ id: 'a1', name: '青岚', role: '执行', status: 'running', config: { model: 'glm-x', contextWindow: 128000 }, configVersion: 3 },
		{ id: 'a2', name: '墨渊', role: '复核', status: 'failed', lastFailure: { category: 'billing', message: '余额不足' } },
	],
	humanMemberId: 'h1',
	stream: [
		{ id: 's1', type: 'agent_message', at: now - 60000, author: { name: '青岚', kind: 'agent' }, body: '已认领任务并开始执行。', taskIds: ['t1', 't3', 't4', 't5'] },
		{ id: 's2', type: 'human_message', at: now - 30000, author: { name: '你', kind: 'human' }, body: '请优先处理高风险项。' },
		// #65：带图片与文件的 Human 消息（渲染 MessageAttachments）。
		{ id: 's3', seq: 3, projectId: 'prj_t', type: 'human_message', at: now - 20000, author: { name: '你', kind: 'human' }, body: '@青岚 看下这张图', mentions: ['a1'], attachments: [
			{ type: 'image', attachment: { attachmentId: 'img-1', mediaType: 'image/png', bytes: 10, width: 4, height: 3, name: '报错.png' } },
			{ type: 'file', attachment: { attachmentId: 'f-1', bytes: 2048, name: 'spec.pdf' } },
		] },
	],
	tasks: [
		{ id: 't1', number: 1, title: '实现登录页', status: 'in_progress', ownerId: 'a1', assigneeId: 'a1', assignee: '青岚', revision: 3, blockedBy: [], irreversible: false, createdAt: now - 3600000, updatedAt: now - 60000, replies: 2, summary: '登录页初稿' },
		{ id: 't2', number: 2, title: '数据迁移脚本', status: 'pending_acceptance', ownerId: 'h1', assigneeId: 'a2', revision: 5, blockedBy: [], qaRequired: true, needsHumanQa: true, irreversible: true, createdAt: now - 7200000, updatedAt: now - 120000, replies: 4, summary: '迁移脚本待验收' },
		{ id: 't3', number: 3, title: '评审文档', status: 'done', ownerId: 'a2', assigneeId: 'a2', revision: 8, blockedBy: ['t1'], blocked: false, irreversible: false, createdAt: now - 86400000, updatedAt: now - 3600000, replies: 1 },
		{ id: 't4', number: 4, title: '等待迁移验收', status: 'pending', blockedBy: ['t2'], blocked: true },
		{ id: 't5', number: 5, title: '根据评审交付', status: 'pending', blockedBy: ['t3'], blocked: false },
	],
	inbox: [
		{ id: 'i1', memberId: 'h1', type: 'decision_required', requiresDecision: true, state: 'unread', createdAt: now - 25 * 3600000, ackedAt: null, projectName: '测试项目', ref: { title: '迁移脚本验收', taskId: 't2', category: 'billing', memberName: '墨渊', questions: [{ id: 'q1', text: '是否通过验收？', options: ['通过', '打回'], recommendation: '通过' }] } },
		{ id: 'i2', memberId: 'h1', type: 'decision_required', requiresDecision: true, state: 'done', createdAt: now - 96 * 3600000, ackedAt: now - 90 * 3600000, projectName: '测试项目', ref: { title: '历史决策', taskId: 't3', questions: [] } },
		// 加人建议（il2c 2026-11-20）：停摆的验收人给「查看」，每张卡一个按钮；旧条目没有卡号时按序号写。
		{ id: 'i3', memberId: 'h1', type: 'decision_required', requiresDecision: true, state: 'read', createdAt: now - 3600000, ackedAt: now - 1800000, projectName: '测试项目', ref: { kind: 'staffing_advice', action: 'recover', memberIds: ['a2'], taskIds: ['t2', 't9'], taskNumbers: { t2: 2 }, taskId: 't2', title: '建议恢复停摆的验收：2 张卡待验收已等 555 分钟', memberName: 'PMO' } },
	],
	quadrants: {
		rev: 42, generatedAt: now,
		q1: { count: 1, items: [{ kind: 'task', category: 'review', taskId: 't2', taskNumber: 2, title: '数据迁移脚本' }] },
		q2: { count: 1, items: [{ kind: 'task', category: 'work', taskId: 't1', taskNumber: 1, title: '实现登录页' }] },
		q3: { count: 0, items: [] },
		q4: { count: 1, items: [{ kind: 'task', category: 'done', taskId: 't3', taskNumber: 3, title: '评审文档' }] },
	},
	threads: {
		t1: { taskId: 't1', headSeq: 2, entries: [
			{ seq: 1, author: '青岚', authorId: 'a1', body: '认领了', at: now - 60000 },
			{ seq: 2, author: '你', authorId: 'h1', body: '加油', at: now - 30000 },
		] },
	},
	follows: {},
	notes: {},
	modelCatalog: { providers: [{ id: 'prov', name: 'Prov', models: [{ id: 'm1', name: 'Model One' }], modelCount: 1 }] },
};
const MODELS = { ok: true, providers: BOOTSTRAP.modelCatalog.providers };
const PENDING = { ok: true, rows: [
	{ taskId: 't2', taskNumber: 2, title: '数据迁移脚本', category: 'irreversible', projectId: 'prj_t', projectName: '测试项目' },
]};
const RISKS = { ok: true, risks: { rev: 42, generatedAt: now, blocked: [], failures: [], staleDecisions: [{ itemId: 'i1', title: '迁移脚本验收', taskId: 't2', waitingHours: 25 }], counts: { blocked: 0, failures: 0, staleDecisions: 1 } } };
const PEOPLE = { ok: true, people: [
	{ name: '青岚', role: '执行', projects: [{ projectId: 'prj_t', projectName: '测试项目', status: 'running', memberIds: ['a1'], activeTaskIds: ['t1'], sessionId: 'x', talentPool: false, attempts: 0, lastFailure: null, activeTasks: 2, inProgress: 2, pendingAcceptance: 0, pending: 0, blocked: 0 }], failures: 0, activeTasks: 2 },
]};

function makeReact() {
	// hooks slots persist per component function across render passes,
	// mirroring React's state persistence between renders. A per-component
	// cursor emulates the hook call-order contract: render N reads the same
	// slot indexes that render N-1 wrote, never a fresh initial value.
	const slotsByComponent = new Map();
	const effectSlots = new WeakMap();
	let currentSlots = null;
	let currentComponentType = null;
	const createElement = (type, props = null, ...children) => {
		// HTML forbids nested <button>; a misplaced closer silently reparents
		// sibling buttons as children (user-visible as one giant button box).
		const containsButton = (node) => {
			if (node === null || node === undefined) return false;
			if (Array.isArray(node)) return node.some(containsButton);
			if (typeof node !== 'object') return false;
			if (node.type === 'button') return true;
			if (Array.isArray(node.children)) return node.children.some(containsButton);
			if (node.children !== undefined) return containsButton(node.children);
			return false;
		};
		if (type === 'button' && children.some(containsButton)) {
			throw new Error('E2E nested-button guard: a <button> rendered with another <button> inside — check the element closers');
		}
		if (type !== null && typeof type === 'function') {
			const prev = currentSlots;
			const prevType = currentComponentType;
			let slots = slotsByComponent.get(type);
			if (!slots) { slots = { items: [], cursor: 0 }; slotsByComponent.set(type, slots); }
			slots.cursor = 0;
			slots.effectCursor = 0;
			currentSlots = slots;
			currentComponentType = type;
			if (process.env.RENDER_DEBUG && type.name === 'Workbench') {
				console.error('[dbg] Workbench render entry, slot0 =', JSON.stringify(slots.items[0] && slots.items[0].value));
			}
			let output;
			try {
				const fullProps = { ...(props ?? {}), children: children.length <= 1 ? children[0] : children };
				if (type.prototype && type.prototype instanceof React.Component) {
					const instance = new type(fullProps);
					output = instance.render();
				} else {
					output = type(fullProps);
				}
			} finally {
				currentSlots = prev;
				currentComponentType = prevType;
				// React #310 guard: hooks count must be constant across renders
				// of the same component (a hook added after an early-return
				// branch crashes real React on the data-arrive re-render).
				if (slots.prevHookCount !== undefined && slots.cursor > slots.prevHookCount) {
					throw new Error(`E2E #310 guard: ${type.name || 'component'} rendered ${slots.cursor} hooks after ${slots.prevHookCount} on the previous pass — hooks must not appear after early returns`);
				}
				slots.prevHookCount = Math.max(slots.prevHookCount ?? 0, slots.cursor);
			}
			return { type: type.name || 'Anonymous', props, children: [output] };
		}
		return { type: typeof type === 'string' ? type : 'host', props, children };
	};
	const React = {
		createElement,
		__debugSlots: (componentName) => {
			for (const [fn, slots] of slotsByComponent) {
				if (fn.name === componentName) return slots.items.map((entry, i) => {
					const raw = entry === null || entry === undefined ? null : ('value' in entry ? entry.value : entry.current);
					return `[${i}]=${JSON.stringify(raw === undefined ? null : raw).substring(0, 50)}`;
				});
			}
			return null;
		},
		Component: class Component { constructor(props) { if (props) this.props = props; } },
		useState(initial) {
			const slot = currentSlots.cursor++;
			// 与 React 一致：函数形式的初值（惰性初始化）只在首次调用并取其返回值。
			if (slot >= currentSlots.items.length) currentSlots.items.push({ value: typeof initial === 'function' ? initial() : initial });
			const entry = currentSlots.items[slot];
			const set = (next) => {
				entry.value = typeof next === 'function' ? next(entry.value) : next;
				if (process.env.RENDER_DEBUG) console.error('[dbg] set slot', slot, '=', String(entry.value).substring(0, 60));
			};
			return [entry.value, set];
		},
		useRef(initial) {
			const slot = currentSlots.cursor++;
			if (slot >= currentSlots.items.length) currentSlots.items.push({ current: initial });
			return currentSlots.items[slot];
		},
		useEffect(fn, deps) {
			const key = currentComponentType;
			const index = currentSlots.effectCursor++;
			let list = effectSlots.get(key);
			if (!list) { list = []; effectSlots.set(key, list); }
			const prev = list[index];
			if (deps && prev?.deps?.length === deps.length && deps.every((dep, i) => Object.is(dep, prev.deps[i]))) return;
			prev?.cleanup?.();
			list[index] = { deps, cleanup: fn() };
		},
		useMemo(fn) { return fn(); },
		useCallback(fn) { return fn(); },
		useLayoutEffect(fn) { fn(); return () => {}; },
	};
	return React;
}

test('opening an active session offers an editable first suggestion and protects the draft from late refinement',async()=>{
	const source=await readFile(new URL('../client.js',import.meta.url),'utf8');
	for (const draft of ['', '已有草稿']) {
		const React=makeReact(), requests=[], inserts=[];
		React.useCallback=fn=>fn;
		let definition,overlay,css,revision=1;
		vm.runInNewContext(source,{
			window:{__ModuleLoader__:{load:v=>{definition=v;}}},
			document:{createElement:()=>({dataset:{}}),head:{append(tag){css=tag.textContent;}}},AbortController,clearTimeout,
			fetch:(url,{signal})=>new Promise(resolve=>requests.push({url,signal,reply:v=>resolve({ok:true,json:async()=>v})})),
		});
		definition.factory(()=>React).apply({
			effect(fn){fn();},locale:{register(){},bind:()=>key=>key},get:()=>undefined,
			slots:{inject(name,fn){fn();},register(opts,fn){if(opts.id==='ai-team-next-input')overlay=fn;}},
		});
		assert.match(css,/\.at-session-tools \{[^}]*inset-inline:0;[^}]*margin-inline:auto;[^}]*opacity:\.5;/);
		assert.match(css,/\.at-session-tools:is\(:hover,:focus-within\)[^{]*\{ opacity:1;/);
		const inputActions={captureInsertion:()=>({start:0,end:draft.length,draftRev:revision}),
			insertText:(value,span)=>{inserts.push({value,start:span.start,end:span.end});return true;}};
		const render=()=>overlay({sessionId:'s',inputActions,
			useSession:s=>s({openState:'open',blank:false,running:true,pendingSubmissions:[]}),
			useInput:s=>s({draft:revision===1?draft:'正在打字',draftRev:revision,phase:'plain',attachmentIds:[],occurrences:[]})}).children[0];
		const initial=render();
		if(draft)assert.equal(initial,null);
		else {
			const tools=initial.children[1];
			assert.equal(tools.props.className,'at-session-tools');
			assert.equal(tools.children[1].props.disabled,true);
			assert.equal(tools.children[2].props.disabled,true);
			assert.equal(tools.children[3].props['aria-label'],'refreshNextInput');
		}
		assert.match(requests[0].url,/trigger=open&phase=first$/);
		if (!draft) assert.equal(render()?.props.role,'status');
		requests[0].reply({seq:3,text:'核对表头',refining:true});
		await new Promise(resolve=>setImmediate(resolve));
		const ghost=render();
		assert.equal(ghost.children[0]?.children[0]??null,draft?null:'核对表头');
		assert.match(ghost.children[1].children[0].props.title,/核对表头/);
		assert.equal(ghost.children[1].children[0].props.className,'at-session-accept');
		assert.equal(ghost.children[1].children[1].props.title,'engineeringPending');
		assert.equal(ghost.children[1].children[1].props['aria-busy'],true);
		if(draft) {
			ghost.children[1].children[0].props.onClick();
			assert.deepEqual(inserts,[{value:'核对表头',start:draft.length,end:draft.length}]);
		}
		revision++;
		assert.equal(render(),null);
		assert.equal(requests.length,2);
		assert.match(requests[1].url,/trigger=open$/);
		assert.equal(requests[0].signal.aborted,true);
		requests[1].reply({seq:3,text:'细化后的提议'});
		await new Promise(resolve=>setImmediate(resolve));
		assert.equal(render(),null);
	}
});

test('native suggestions follow the host placeholder election, including queue steering and blocked input',async()=>{
	const source=await readFile(new URL('../client.js',import.meta.url),'utf8');
	const React=makeReact(), inserts=[], requests=[], listeners=new Set();
	React.useCallback=fn=>fn;
	React.useLayoutEffect=React.useEffect;
	const slot='conversation.input.placeholder';
	let definition,overlay,entry;
	vm.runInNewContext(source,{
		window:{__ModuleLoader__:{load:v=>{definition=v;}}},
		document:{hidden:false,createElement:()=>({dataset:{}}),head:{append(){}}},AbortController,clearTimeout,
		fetch:async url=>{
			requests.push(url);
			return {ok:true,json:async()=>({seq:7,text:'核对表头',followups:['抽查三行']})};
		},
	});
	definition.factory(()=>React).apply({
		effect(fn){fn();},locale:{register(){},bind:()=>key=>key},
		slots:{
			spec:name=>name===slot?{kind:'chain'}:undefined,
			inject(name,fn){fn();},
			register(opts,fn){
				if(opts.id==='ai-team-next-input')overlay=fn;
				if(opts.name!==slot)return;
				assert.equal(entry,undefined);
				entry={select:opts.select,fn};
				return ()=>{entry=undefined;};
			},
		},
	});
	const card={
		addEventListener(name,fn,capture){assert.equal(name,'keydown');assert.equal(capture,true);listeners.add(fn);},
		removeEventListener(name,fn){listeners.delete(fn);},
	};
	const input={phase:'plain',draft:'',draftRev:3,attachmentIds:[],occurrences:[],queue:[{}]};
	const inputActions={captureInsertion:()=>({draftRev:3}),insertText(text,span){inserts.push([text,span.draftRev]);return true;}};
	const render=()=>overlay({sessionId:'s',inputActions,
		useSession:s=>s({openState:'open',blank:false,running:true,pendingSubmissions:[]}),useInput:s=>s(input)}).children[0];
	function mount() {
		const matched=entry.select({sessionId:'s'});
		const span=entry.fn({matched});
		assert.equal(span.type,'span');
		assert.deepEqual(span.children,['核对表头']);
		const node={textContent:matched,isConnected:true,closest:q=>q==='[data-composer-card]'?card:null};
		span.props.ref(node);
		return ()=>{node.isConnected=false;span.props.ref(null);};
	}
	const tab=(mods={})=>{
		let taken=false;
		for (const key of listeners) key({key:'Tab',target:{closest:()=>card},preventDefault(){taken=true;},stopPropagation(){},...mods});
		return taken;
	};
	render();
	await new Promise(resolve=>setImmediate(resolve));
	// DSH omits the chain entirely while the queue can be steered.
	assert.equal(render(),null);
	assert.equal(entry.select({sessionId:'other'}),null);
	assert.equal(tab(),false);
	input.queue=[];
	const block=mount();
	const ghost=render();
	assert.equal(ghost.children[0],null,'native text is never duplicated in the overlay');
	const tools=ghost.children[1].children;
	assert.equal(tools[0].props.className,'at-session-accept');
	assert.equal(tools[1].props.disabled,false);
	assert.equal(listeners.size,1);
	assert.equal(tab({shiftKey:true}),false);
	assert.equal(tab({isComposing:true}),false);
	// Unavailable input unmounts the chain. Even a stale handler must not accept.
	block();
	tools[0].props.onClick();
	assert.equal(tab(),false);
	assert.equal(render(),null);
	assert.equal(listeners.size,0);
	assert.deepEqual(inserts,[]);
	mount();
	render();
	assert.equal(tab(),true);
	assert.deepEqual(inserts,[['核对表头',3]]);
	render();
	assert.equal(entry,undefined);
	assert.equal(listeners.size,0);
	assert.equal(requests.length,1);
});

test('a mounted composer reads the flushed turn, including a late report, and leaves edits alone',async()=>{
	const source=await readFile(new URL('../client.js',import.meta.url),'utf8');
	const React=makeReact(),requests=[];
	React.useCallback=fn=>fn;
	let definition,overlay,stream,busy=false,draft='',revision=1,visibility;
	const document={hidden:true,createElement:()=>({dataset:{}}),head:{append(){}},
		addEventListener(type,fn){if(type==='visibilitychange')visibility=fn;}};
	vm.runInNewContext(source,{
		window:{__ModuleLoader__:{load:v=>{definition=v;}}},
		document,AbortController,clearTimeout,
		EventSource:class {constructor(url){assert.match(url,/session=s&watch=1/);stream=this;} close(){}},
		fetch:(url,{signal})=>new Promise(resolve=>requests.push({url,signal,reply:data=>resolve({ok:true,json:async()=>data})})),
	});
	definition.factory(()=>React).apply({
		effect(fn){fn();},locale:{register(){},bind:()=>key=>key},get:()=>undefined,
		slots:{inject(name,fn){fn();},register(opts,fn){if(opts.id==='ai-team-next-input')overlay=fn;}},
	});
	const inserted=[];
	const inputActions={captureInsertion:()=>({draftRev:revision}),insertText:text=>{inserted.push(text);return true;}};
	const render=()=>overlay({sessionId:'s',inputActions,
		useSession:sel=>sel({openState:'open',blank:false,running:busy,pendingSubmissions:[]}),
		useInput:sel=>sel({draft,draftRev:revision,phase:'plain',attachmentIds:[],occurrences:[]})}).children[0];
	render();
	assert.equal(requests.length,0);
	assert.equal(stream,undefined);
	document.hidden=false;visibility();render();
	busy=true;render();
	assert.ok(requests[0].signal.aborted);
	busy=false;render();
	assert.match(requests[1].url,/trigger=open&phase=first&sync=1$/);
	stream.onmessage({data:'7'});render();
	assert.ok(requests[1].signal.aborted);
	requests[1].reply({seq:3,text:'旧汇报'});
	requests[2].reply({seq:6,text:'给我两行开馆时间。'});
	await new Promise(resolve=>setImmediate(resolve));
	assert.equal(render().children[0].children[0],'给我两行开馆时间。');
	draft='我正在写';revision++;render();stream.onmessage({data:'9'});render();
	assert.equal(requests.length,3);
	draft='';revision++;render();
	requests[3].reply({text:null});
	await new Promise(resolve=>setImmediate(resolve));
	const refresh=render().children[1].children[3];
	assert.equal(refresh.props['aria-label'],'refreshNextInput');
	refresh.props.onClick();render();
	assert.match(requests[4].url,/trigger=open&phase=first&sync=1&history=full$/);
	const pending=render().children[1].children[3];
	assert.equal(pending.props['aria-busy'],true);
	pending.props.onClick();render();
	assert.ok(requests[4].signal.aborted);
	requests[5].reply({seq:11,text:'刷新后的建议',followups:['对比两列','核对原始记录'],reasons:['确认差异','排除录入错误'],review:{phases:[{start:1,end:2,goal:'核对'}]}});
	requests[4].reply({seq:10,text:'过期结果'});
	await new Promise(resolve=>setImmediate(resolve));
	assert.equal(render().children[0].children[0],'刷新后的建议');
	const tools=render().children[1].children;
	assert.equal(tools[1].props['aria-label'],'followupAction · 2');
	assert.equal(tools[2].props['aria-label'],'humanIntentReview');
	assert.equal(tools[3].props['aria-busy'],false);
	assert.equal(render().children[3].props.role,'dialog');
	const panel=render().children.find(c=>c?.props?.role==='dialog');
	assert.equal(panel.props.popover,'auto');
	assert.equal(panel.children[2].children[0].children[0],'preferredAction');
	assert.equal(panel.children[3].children[2].children[0],'排除录入错误');
	assert.deepEqual(inserted,[]);
	panel.children[3].props.onClick();
	assert.deepEqual(inserted,['核对原始记录']);
});

test('session header keeps the board shortcut scoped to the current session', async () => {
	const source = await readFile(new URL('../client.js', import.meta.url), 'utf8');
	const React = makeReact();
	const lookups = [];
	const panels = [];
	let definition, renderHeader;
	vm.runInNewContext(source, {
		window: { __ModuleLoader__: { load(value) { definition = value; } } },
		document: { createElement: () => ({ dataset: {}, remove() {} }), head: { append() {} } },
		AbortController,
		fetch: (url, options) => new Promise((resolve) => lookups.push({
			sessionId: new URL(url, 'http://local').searchParams.get('session'),
			signal: options.signal,
			resolve: (project) => resolve({ ok: true, json: async () => project }),
		})),
		console,
	});
	definition.factory(() => React).apply({
		effect(fn) { fn(); },
		locale: { register() {}, bind: () => (key) => key },
		get: (service) => service === 'layout' ? { selectPanel: (id) => panels.push(id) } : undefined,
		slots: {
			inject(name, register) { register(); },
			register(options, render) {
				if (options.id === 'ai-team-board') renderHeader = render;
			},
		},
	});
	const render = (sessionId, running = false) => renderHeader({ sessionId, useSession: (select) => select({ running }) }).children[0];
	const flush = () => new Promise((resolve) => setImmediate(resolve));

	assert.equal(render('old-session'), null);
	assert.equal(render('ordinary-session'), null);
	assert.equal(lookups[0].signal.aborted, true);
	lookups[0].resolve({ projectId: 'prj_old', projectName: '旧项目' });
	lookups[1].resolve({ projectId: null });
	await flush();
	assert.equal(render('ordinary-session'), null);
	assert.equal(render('old-session'), null, 'an aborted lookup must not supply a shortcut when a session is revisited');

	assert.equal(render('member/session', true), null);
	assert.equal(lookups.at(-1).sessionId, 'member/session');
	lookups.at(-1).resolve({ projectId: 'prj_other', projectName: '另一个项目' });
	await flush();
	const button = render('member/session', true);
	assert.equal(button.type, 'button');
	assert.equal(button.props['aria-label'], 'sessionProjectBoard');
	assert.equal(button.props['data-running'], true);
	button.props.onClick();
	assert.deepEqual(panels, ['ai-team']);
	assert.equal(render('ordinary-session'), null, 'changing sessions hides the previous shortcut immediately');
});

function byClass(tree, className) {
	const found = [];
	const visit = (node) => {
		if (Array.isArray(node)) { node.forEach(visit); return; }
		if (node === null || typeof node !== 'object') return;
		if (String(node.props?.className ?? '').split(' ').includes(className)) found.push(node);
		visit(node.children);
	};
	visit(tree);
	return found;
}

async function dispatchHarness({upload,post,setup,browser,onFrame}={}) {
	const source=await readFile(new URL('../client.js',import.meta.url),'utf8');
	const data=structuredClone(BOOTSTRAP),React=makeReact(),commands=[],uploads=[];
	data.projects[0].owner='a1';
	setup?.(data);
	const { MAX_ATTACHMENTS }=await import('../lib/domain/rich-message.js');
	const { MAX_FILE_BYTES }=await import('../lib/host/attachment-routes.js');
	const tick=()=>new Promise(resolve=>setImmediate(resolve));
	let definition,render,locale;
	const idle=()=>{};
	vm.runInNewContext(source,{
		window:{__ModuleLoader__:{load:d=>{definition=d;}},addEventListener:idle,removeEventListener:idle},
		document:{createElement:()=>({dataset:{}}),head:{append:idle},addEventListener:idle,removeEventListener:idle,querySelector:()=>null},
		URL,URLSearchParams,AbortController,setTimeout:idle,clearTimeout:idle,requestAnimationFrame:idle,
		EventSource:class { addEventListener(){} close(){} },
		...browser,
		fetch:async(url,options)=>{
			const ok=body=>({ok:true,json:async()=>body});
			if (url.startsWith('/ai-team/api/bootstrap')) return ok(data);
			if (url==='/ai-team/api/session-frame') { onFrame(JSON.parse(options.body).id); return ok({}); }
			if (url.startsWith('/ai-team/api/attachments?')) {
				uploads.push(options.body.name);
				if (upload) return upload(options.body);
				return ok({block:{type:'file',attachment:{attachmentId:options.body.name}}});
			}
			if (url.endsWith('/commands')) {
				const command=JSON.parse(options.body);
				if (command.type==='project.activate') {
					data.project=data.projects.find(p=>p.id===command.payload.projectId);
					return ok({});
				}
				commands.push({url,...command});
				if (post) return post(command);
				if (commands.length===1) return {ok:false,json:async()=>({error:{message:'请稍后重试'}})};
				data.stream.push({id:'request',kind:'human_message',seq:101,body:command.payload.body,author:{kind:'human'}});
				data.tasks.push({id:'card',number:9,title:'比较报表',status:'pending',originRefs:['request']});
				return ok({event:{id:'request',seq:101}});
			}
			return {ok:false,status:404,json:async()=>({})};
		},
	});
	definition.factory(name=>name==='react'?React:{Button:'button',Modal:'dsh-modal',Tag:'tag',StateDot:'dot',useModalLayer:idle}).apply({
		effect(fn){fn();},locale:{register(ns,values){locale=values;},bind:()=>key=>locale.zh[key]??key},
		slots:{inject(name,fn){fn();},register(opts,fn){if(opts.name==='main')render=fn;return idle;}},
	});
	const find=(node,key)=>{
		if(!node || typeof node!=='object')return;
		if (node.type===key || node.props?.id===key || node.props?.className?.split(' ').includes(key)) return node;
		for(const child of Array.isArray(node)?node:[node.children]){
			const found=find(child,key);
			if(found)return found;
		}
	};
	const panel=()=>find(render(),'at-quick-dialog');
	const editor=()=>find(panel(),'textarea').props;
	const update=(control,value)=>control.onChange({target:{value}});
	const send=()=>find(panel(),'at-send').props;
	const open=()=>find(render(),'at-quick-trigger').props.onClick();
	render();await tick();render();await tick();
	const select=async project=>{
		await find(render(),'ProjectRow').props.onSelect(project);
		render();await tick();
	};
	return {data,commands,uploads,render,find,panel,editor,update,send,open,select,tick,idle,MAX_ATTACHMENTS,MAX_FILE_BYTES};
}

test('hiding the workbench acknowledges pending render frames once and ignores stale project callbacks',async()=>{
	const frames=[],idle=[],acks=[];
	const document=Object.assign(new EventTarget(),{hidden:false,createElement:()=>({dataset:{}}),head:{append(){}},querySelector:()=>null});
	let emit;
	const {render,select,data}=await dispatchHarness({onFrame:id=>acks.push(id),browser:{
		document,requestAnimationFrame:fn=>frames.push(fn),requestIdleCallback:fn=>idle.push(fn),
		EventSource:class {
			addEventListener(type,fn) { if (type==='session-frame') emit=id=>fn({data:id}); }
			close() {}
		},
	}});
	render();
	const paint=()=>{while(frames.length)frames.shift()();};
	emit('waiting-for-idle');
	paint();
	emit('waiting-for-paint');
	assert.deepEqual(acks,[]);
	document.hidden=true;
	document.dispatchEvent(new Event('visibilitychange'));
	emit('already-hidden');
	assert.deepEqual(acks,['waiting-for-idle','waiting-for-paint','already-hidden']);
	document.hidden=false;
	emit('switching-project');
	await select(data.projects[1]);
	emit('visible');
	paint();
	while(idle.length)idle.shift()();
	assert.deepEqual(acks,['waiting-for-idle','waiting-for-paint','already-hidden','visible']);
});

test('the workflow preview assigns independent steps, clears stale links and rejoins all branches',async()=>{
	const {render,commands,find,data,update}=await dispatchHarness({
		setup(data){
			data.goalProgress={focus:null,goals:[],completed:0};
			data.planOptions={limits:{title:200,steps:16,result:200,bytes:4096},assignees:['a1','a2','a3']};
			data.agents[1].status='idle';
			data.agents[1].duty='qa';
			data.agents.push({id:'a3',name:'玄策',duty:'executor',status:'idle'});
		},
		post:()=>({ok:true,json:async()=>({ok:true})}),
	});
	find(render(),'at-flow-trigger').props.onClick();
	const flow=()=>find(render(),'at-flow-editor');
	const next=()=>find(flow(),'at-flow-footer').children.at(-1).props;
	const tools=i=>byClass(flow(),'at-flow-tools')[i].children;
	const join=i=>byClass(flow(),'at-flow-toggle')[i].props;
	const split=()=>find(flow(),'at-flow-split').props;
	const text='交付周报\n整理地区数据\n收集用户反馈\n汇总周报\n复验周报';
	update(find(flow(),'textarea').props,text);
	next().onClick();
	assert.equal(byClass(flow(),'at-flow-stage').length,4);
	join(0).onClick();
	assert.equal(byClass(flow(),'at-flow-stage').length,3);
	assert.equal(tools(0)[1].props.value,'a1');
	assert.equal(tools(1)[1].props.value,'a3','a free executor takes priority over QA');
	assert.match(JSON.stringify(flow()),/汇合 · 等第 1–2 步全部验收/);
	data.planOptions.assignees=['a1','a3'];
	assert.equal(join(0).disabled,true,'two members cannot run three concurrent tasks');
	split().onClick();
	assert.equal(byClass(flow(),'at-flow-fork').length,0);
	join(0).onClick();
	tools(1)[2].props.onClick();
	assert.equal(byClass(flow(),'at-flow-fork').length,0,'reordering cannot accidentally approve a new dependency');
	tools(1)[2].props.onClick();
	join(0).onClick();
	data.planOptions.assignees=['a1'];
	assert.equal(next().disabled,true);
	data.planOptions.assignees.push('a3');
	assert.equal(commands.length,0);
	await next().onClick();
	assert.equal(commands.length,1);
	assert.equal(commands[0].type,'project.plan');
	assert.deepEqual(commands[0].payload.goals[0].steps.map(s=>[s.assigneeId,s.after]),[
		['a1',[]],['a3',[]],['a1',[1,2]],['a1',[3]],
	]);
});

test('the goal list surfaces concurrent tasks and opens the selected branch',async()=>{
	const {render,find,data}=await dispatchHarness({setup(data){
		data.goalProgress={focus:'t1',completed:0,updatedAt:now,goals:[{title:'周报',taskIds:['t1','t2','t4'],currentId:'t1',done:0}]};
		data.tasks[1].status='in_progress';
		data.tasks[3].blockedBy=['t1','t2'];
	}});
	find(render(),'at-goalbutton').props.onClick();
	const panel=()=>find(render(),'at-goal-dialog');
	assert.equal(byClass(panel(),'at-goalstep').filter(node=>node.props['data-running']).length,2);
	assert.equal(byClass(panel(),'at-goalstep').filter(node=>node.props['aria-current']==='step').length,1);
	data.tasks[1].status='pending_acceptance';
	assert.equal(find(panel(),'at-goal-running'),undefined);
	data.tasks[1].status='in_progress';
	byClass(find(panel(),'at-goal-running'),'at-tasklink')[1].props.onClick();
	assert.equal(find(render(),'ThreadPanel').props.task.id,'t2');
});

test('manual handoff, QA fields and asynchronous attachment uploads only affect their original project',async()=>{
	let complete;
	const {data,render,find,panel,editor,update,open,select,tick}=await dispatchHarness({
		upload:()=>new Promise(resolve=>{complete=resolve;}),
	});
	const main=()=>find(render(),'Composer').props;
	open();
	update(editor(),'A 的交办');
	find(panel(),'at-quick-more').children[0].props.onClick();
	main().onDefinition('A 的验收标准');
	main().onQaRequired(true);
	main().onQaChecklist('A 的 QA 清单');
	await select(data.projects[1]);
	assert.equal(main().mode,'discuss');
	assert.equal(main().draft,'');
	assert.equal(main().definition,'');
	assert.equal(main().qaRequired,false);
	assert.equal(main().qaChecklist,'');
	main().onDraft('B 的主对话');
	main().onAttach([{name:'B.txt',size:100,type:'text/plain'}]);
	assert.equal(main().attachments[0].status,'uploading');
	await select(data.projects[0]);
	complete({ok:true,json:async()=>({block:{type:'file',attachment:{attachmentId:'B'}}})});
	await tick();
	assert.equal(main().attachments.length,0);
	assert.equal(main().mode,'task');
	assert.equal(main().draft,'A 的交办');
	assert.equal(main().definition,'A 的验收标准');
	assert.equal(main().qaRequired,true);
	assert.equal(main().qaChecklist,'A 的 QA 清单');
	await select(data.projects[1]);
	assert.equal(main().draft,'B 的主对话');
	assert.equal(main().attachments[0].block.attachment.attachmentId,'B');
});

test('a running goal plan keeps new dispatches in drafts, with a manual handoff and no false receipt',async()=>{
	const {data,commands,open,update,editor,send,panel,find,tick}=await dispatchHarness({
		setup(data){ data.planOptions={active:true}; },
	});
	open();
	update(editor(),'核验订单');
	assert.equal(send().disabled,true);
	assert.match(JSON.stringify(panel()),/目标清单执行中/);
	assert.match(JSON.stringify(panel()),/手动建卡/);
	panel().props.onClose();
	open();
	assert.equal(editor().value,'核验订单');
	assert.equal(commands.length,0);
	assert.equal(find(panel(),'at-quick-receipt'),undefined);
	data.planOptions.active=false;
	send().onClick();
	await tick();
	assert.equal(commands[0].payload.body,'新任务：核验订单');
});

test('a lost quick receipt retains the retry key until the draft or attachment changes',async()=>{
	const {data,open,update,editor,send,panel,find,commands,tick,idle}=await dispatchHarness({
		setup(data){ data.planOptions={active:false}; },
		post:()=>({ok:true,json:async()=>null}),
	});
	open();
	update(editor(),'比较两组数据');
	const submit=async()=>{send().onClick();await tick();};
	await submit();
	assert.match(JSON.stringify(panel()),/未收到交办回执/);
	data.planOptions.active=true;
	panel().props.onClose();
	open();
	assert.equal(send().disabled,false);
	await submit();
	assert.match(commands[0].correlationId,/^quick-.+/);
	assert.deepEqual(commands[0],commands[1]);
	update(editor(),'比较三组数据');
	assert.equal(send().disabled,true);
	data.planOptions.active=false;
	await submit();
	assert.notEqual(commands[1].correlationId,commands[2].correlationId);
	editor().onPaste({clipboardData:{files:[{name:'数据.txt',size:10,type:'text/plain'}]},preventDefault:idle});
	await tick();
	await submit();
	assert.notEqual(commands[2].correlationId,commands[3].correlationId);
	find(panel(),'at-attachx').props.onClick();
	await submit();
	assert.notEqual(commands[3].correlationId,commands[4].correlationId);
});

test('a failed upload cannot be silently dropped, and the receipt follows exact reply links',async()=>{
	const {data,open,update,editor,send,panel,find,commands,tick,idle}=await dispatchHarness({
		upload:()=>({ok:false,status:500,json:async()=>({error:{message:'存储失败'}})}),
		post:()=>({ok:true,json:async()=>({event:{id:'request',seq:101}})}),
	});
	open();
	update(editor(),'比较数据');
	editor().onPaste({clipboardData:{files:[{name:'数据.txt',size:10,type:'text/plain'}]},preventDefault:idle});
	await tick();
	assert.equal(find(panel(),'at-attach-error').props.title,'存储失败');
	assert.equal(send().disabled,true);
	find(panel(),'at-attachx').props.onClick();
	send().onClick();
	await tick();
	assert.equal(commands.length,1);
	data.tasks.push({id:'explicit',number:10,title:'比对数据',status:'pending'},{id:'other',number:11,title:'其他任务',status:'pending'});
	data.stream.push({id:'reply',parentEventId:'request',taskIds:['explicit'],kind:'milestone',seq:102},
		{id:'later',parentEventId:'other-request',taskIds:['other'],kind:'milestone',seq:103});
	const receipt=find(panel(),'at-quick-receipt');
	assert.match(JSON.stringify(receipt),/#10 比对数据/);
	assert.doesNotMatch(JSON.stringify(receipt),/#11 其他任务/);
});

test('quick dispatch hands the lead one request with attachments, isolates drafts and follows the receipt',async()=>{
	const {data,commands,uploads,render,find,panel,editor,update,send,open,select,tick,idle,MAX_ATTACHMENTS,MAX_FILE_BYTES}=await dispatchHarness();
	for(const tab of ['board','center','situation','main']){
		find(render(),'at-tab-'+tab).props.onClick();
		assert.equal(find(render(),'at-quick-trigger').props['aria-haspopup'],'dialog');
	}
	update(find(render(),'textarea').props,'主对话草稿');
	open();
	assert.equal(editor().value,'');
	assert.equal(editor()['data-modal-autofocus'],true);
	assert.match(JSON.stringify(find(panel(),'at-quick-owner')),/青岚/);
	update(editor(),'比较报表，验收时附上差异清单');
	data.projects[0].runState='stopped';
	assert.equal(send().disabled,true,'a paused project preserves the draft but cannot dispatch');
	data.projects[0].runState='running';
	data.agents[0].status='failed';
	assert.equal(send().disabled,true,'a failed lead needs explicit recovery');
	data.agents[0].status='idle';
	panel().props.onClose();
	assert.equal(find(render(),'textarea').props.value,'主对话草稿');
	assert.equal(find(render(),'at-quick-trigger').props['data-draft'],true);
	const switchTo=async project=>{
		await select(project);
		open();
	};
	await switchTo(data.projects[1]);
	assert.equal(editor().value,'','a separate project never inherits the pending request');
	panel().props.onClose();
	await switchTo(data.projects[0]);
	assert.match(editor().value,/差异清单/);
	const file=name=>({name,size:100,type:'text/plain'});
	const paste=files=>editor().onPaste({clipboardData:{files},preventDefault:idle});
	paste(Array(MAX_ATTACHMENTS+1).fill(file('too many')));
	paste([{...file('too big'),size:MAX_FILE_BYTES+1}]);
	assert.equal(uploads.length,0);
	assert.match(find(panel(),'at-quick-content').children.find(n=>n?.props?.role==='alert').children[0],new RegExp('最多 '+MAX_ATTACHMENTS+' 个附件'));
	update(editor(),'比较报表，验收时附上差异清单');
	panel().props.onClose();
	open();
	assert.equal(send().disabled,true);
	editor().onKeyDown({key:'Enter',ctrlKey:true,preventDefault:idle});
	assert.equal(commands.length,0,'rejected files cannot be silently omitted from a request');
	find(panel(),'at-attachx').props.onClick();
	assert.equal(send().disabled,false);
	paste([file('in.txt')]);
	find(panel(),'at-box').props.onDrop({dataTransfer:{files:[file('out.txt')]},preventDefault:idle});
	assert.equal(send().disabled,true);
	await tick();
	assert.deepEqual(uploads,['in.txt','out.txt']);
	assert.equal(send().disabled,false);
	editor().onKeyDown({key:'Enter',preventDefault:idle});
	assert.equal(commands.length,0,'plain Enter makes a new line');
	editor().onKeyDown({key:'Enter',ctrlKey:true,preventDefault:idle});
	await tick();
	assert.match(editor().value,/差异清单/);
	assert.match(JSON.stringify(panel()),/请稍后重试/);
	const submit=send().onClick;
	submit();submit();
	await tick();
	assert.equal(commands.length,2,'one failed request and one successful retry');
	assert.deepEqual(commands[0],commands[1]);
	assert.equal(commands[1].url,'/ai-team/api/projects/prj_t/commands');
	assert.equal(commands[1].type,'stream.post');
	assert.equal(commands[1].payload.body,'新任务：比较报表，验收时附上差异清单');
	assert.deepEqual(commands[1].payload.attachments.map(item=>item.attachment.attachmentId),uploads);
	assert.equal(editor().value,'');
	const receipt=find(panel(),'at-quick-receipt');
	assert.match(JSON.stringify(receipt),/#9 比较报表/);
	find(receipt,'at-tasklink').props.onClick();
	assert.equal(panel(),undefined);
	assert.equal(find(render(),'ThreadPanel').props.task.id,'card');
});

test('headless render: workbench main path evaluates every component without reference errors', async () => {
	const source = await readFile(new URL('../client.js', import.meta.url), 'utf8');
	const bootstrap = structuredClone(BOOTSTRAP);
	bootstrap.heapPressure = true;
	bootstrap.board = { counts: { todo: 2, in_progress: 1, pending_acceptance: 1, done: 1 } };
	bootstrap.overview = {
		accepted: 1, sampleSize: 0, medianMinutes: null, cycleSamples: 0, metricTasks: { accepted: ['t3'] },
		dayEnds: [now - 86400000, now],
		collaboration: [{ memberId: 'a2', active: 1, deliveries: 1, reviews: 0, daily: [0, 1] }],
		memberTasks: { a2: { active: ['t2'], daily: [[], ['t3']], reviews: [] } },
	};
	bootstrap.quadrants.q1.inboxIds = ['i1'];
	bootstrap.quadrants.q1.count++;
	bootstrap.quadrants.q1.items.push({ kind: 'inbox', id: 'i1', taskId: 't2', category: 'decision', title: '迁移脚本验收' });
	bootstrap.planOptions = {limits:{title:200, steps:3, result:20, bytes:4096},assignees:['a1','a2']};
	bootstrap.stream.find(entry => entry.id === 's2').delivery = 'workspace';
	bootstrap.stream.find(entry => entry.id === 's3').delivery = 'delivered';
	bootstrap.agents[0].sessionId = 'session-a1';
	bootstrap.goalProgress = { focus: 't1', updatedAt: now, completed: 0, goals: [
		{ title: '核验登录', taskIds: ['t1'], currentId: 't1', done: 0, advice: { text: '核对请求', why: '确认来源' } },
		{ title: '迁移验收', taskIds: ['t4'], currentId: 't4', done: 0, blocker: { kind: 'dependency', detail: 2 } },
	] };
	const promptWrites = [];
	const plans = [];
	const verdicts = [];
	const openedSessions = [];
	const React = makeReact();
	const sandboxBox = { captured: null };
	const sandbox = {
		window: {
			__ModuleLoader__: { load(definition) { sandboxBox.captured = definition; } },
			addEventListener() {}, removeEventListener() {},
			location: { href: 'http://127.0.0.1:28862/', pathname: '/', search: '' },
			setTimeout: () => 0, clearTimeout() {},
		},
		document: {
			createElement() { return { dataset: {}, textContent: '', style: {}, remove() {}, appendChild() {} }; },
			head: { append() {} }, addEventListener() {}, removeEventListener() {},
			activeElement: null, querySelector: () => null,
		},
		EventSource: class { addEventListener() {} close() {} },
		location: { href: 'http://127.0.0.1:28862/', pathname: '/', search: '' },
		URL, URLSearchParams, AbortController,
		requestAnimationFrame: callback => setTimeout(callback, 0),
		setTimeout: () => 0, clearTimeout() {},
		console: { log() {}, error() {}, warn() {} },
		fetch: async (url, options) => {
			const path = String(url).split('?')[0];
			const ok = (body) => ({ ok: true, status: 200, json: async () => body });
			if (path === '/ai-team/api/bootstrap') {
				if (String(url).endsWith('prj_other')) return ok({ ...BOOTSTRAP, project: BOOTSTRAP.projects[1], agents: [{ id: 'a3', name: '新成员', status: 'idle' }] });
				return ok(bootstrap);
			}
			if (path === '/ai-team/api/projects/prj_t/tasks/t1/events') return ok({events:[
				{id:'batch',seq:1,type:'task/created',taskId:'t3',text:'另一张卡'},
				{id:'batch',seq:1,type:'task/created',taskId:'t1',text:'原始需求'},
				{id:'post',seq:2,type:'thread/posted',taskId:'t1',text:'讨论'},
				{id:'sub',seq:3,type:'task/submitted',activity:'submitted',taskId:'t1',text:'首次提交'},
				{id:'qa',seq:4,type:'review/changes-requested',activity:'returned',taskId:'t1',text:'补充证据'},
				{id:'other',seq:5,type:'task/accepted',activity:'accepted',taskId:'t3',text:'验收的是另一张卡'},
			]});
			if (path === '/ai-team/api/prompts') {
				if (options?.body) promptWrites.push(JSON.parse(options.body));
				return ok({revision:'r1',maxLength:4000,defaults:{report:'报告',lead:'主理人',advice:'核查依据'},values:{report:'现有报告',lead:'主理人',advice:'核查依据'}});
			}
			if (path === '/ai-team/api/projects/prj_t/commands') {
				const command = JSON.parse(options.body);
				if (['task.accept','task.request_changes'].includes(command.type)) {
					verdicts.push([command.type,command.payload.taskId]);
					return ok({});
				}
				if (command.type === 'project.plan') {
					plans.push(command.payload.goals);
					return ok({});
				}
				if (command.type === 'member.activate') {
					assert.equal(command.payload.memberId, 'a2');
					return ok({ sessionId: 'session-a2' });
				}
				assert.deepEqual(command, { type: 'project.activate', payload: { projectId: 'prj_other' } });
				return ok({});
			}
			if (path === '/ai-team/api/models') return ok(MODELS);
			if (path === '/ai-team/api/pending-acceptance') return ok(PENDING);
			if (path === '/ai-team/api/risks') return ok(RISKS);
			if (path === '/ai-team/api/people') return ok(PEOPLE);
			if (path === '/ai-team/api/projects/prj_t/delivery-quality') return ok({
				sessions: { available: true },
				directUsage: {
					groups:['manual','pmo'].map(source=>({source,calls:1,tokens:3,missing:0})),
					recent:[
						{id:2,source:'manual',stage:'prediction',at:now,project:'prj_other',task:'t3',session:'origin',total:3},
						{id:1,source:'pmo',stage:'pmo',at:now,project:'prj_t',task:'t3',total:3},
					],
				},
				week: {
					usage:{project:{steps:1,total:12},unassigned:{steps:0,total:0},reasons:{},bySession:{project:[{sessionId:'delivered',steps:1,total:12}]}},
					end: now, accepted: 1, covered: 1, metricTasks: { usage: ['t3'], wait: ['removed'] },
					rows: [{ id: 't3', number: 3, title: '评审文档' }],
					notices: { total: 1, recent: [{ seq: 5, lastTaskId: 'removed', taskId: 't2', unblockedBy: 't3', unblockedNumber: 3 }] },
				},
			});
			if (path === '/ai-team/api/teams') return ok({ defaultTeam: 'default', teams: [
				{ id: 'default', name: '内置预设', source: 'builtin', members: [] },
				{ id: 'custom', name: '自建预设', source: 'user', members: [] },
			] });
			return { ok: false, status: 404, json: async () => ({ error: { code: 'NOT_FOUND', message: path } }) };
		},
	};
	vm.runInNewContext(source, sandbox, { filename: 'client.js' });
	const definition = sandboxBox.captured;
	assert.equal(definition.id, '@suifei/dsh-ai-team');

	const mod = definition.factory(name => {
		if (name === 'react') return React;
		assert.equal(name, '@deepseek-ai/dsh-client-ui-primitives/client');
		return { Button: 'button', Modal: 'dsh-modal', StateDot: 'dsh-state-dot', Tag: 'dsh-tag', useModalLayer() {} };
	});
	let mainRender = null;
	const ctx = {
		effect(fn) { fn(); },
		uiWorkspace: { openSession: (id) => openedSessions.push(id) },
		locale: { register() {}, bind: (ns) => (key) => key === 'groupBlocked' ? 'blocked={n}' : ns + '.' + key },
		slots: {
			inject(name, install) { install(); },
			register(options, render) {
				if (options.name === 'main') mainRender = render;
				return () => {};
			},
		},
	};
	mod.apply(ctx);
	assert.equal(typeof mainRender, 'function', 'main slot renderer must be registered');

	// Pass 1: synchronous tree evaluation (loading phase) — every component
	// function body and props expression runs here.
	const tree1 = mainRender();
	assert.ok(tree1, 'render must return an element tree');

	// Let the async bootstrap fetch resolve, then re-render with data.
	await new Promise((resolve) => setTimeout(resolve, 20));
	console.log('WORKBENCH SLOTS before pass2:', JSON.stringify(React.__debugSlots('Workbench')));

	// Pass 2/3: data-backed renders — StreamMessage, TeamPulse, board cards,
	// inbox rows, pending queue, event history all evaluate now.
	const tree2 = mainRender();
	assert.ok(tree2, 're-render must return an element tree');
	const dump2 = [];
	const collect2 = (node) => {
		if (typeof node === 'string') dump2.push(node);
		else if (node && typeof node === 'object') {
			if (Array.isArray(node.children)) node.children.forEach(collect2);
			else if (node.children !== undefined) collect2(node.children);
		}
	};
	collect2(tree2);
	console.log('TREE2 STRINGS:', JSON.stringify(dump2.slice(0, 20)));
	const tree3 = mainRender();
	assert.ok(tree3, 'third render must return an element tree');

	const allStrings = [];
	const collect = (node) => {
		if (typeof node === 'string') allStrings.push(node);
		else if (node && typeof node === 'object') {
			if (Array.isArray(node.children)) node.children.forEach(collect);
			else if (node.children !== undefined) collect(node.children);
		}
	};
	collect(tree3);
	console.log('TREE STRINGS:', JSON.stringify(allStrings.slice(0, 40)));
	const flattened = JSON.stringify(tree3, (key, value) => {
		if (key === 'props') return undefined;
		if (typeof value === 'function') return undefined;
		return value;
	});
	assert.ok(flattened.includes('Task #'), 'task cards must render');
	assert.ok(flattened.includes('heapPressure'), 'show the reason dispatch is on hold');
	assert.ok(flattened.includes('delivery_workspace') && flattened.includes('delivery_delivered'), 'show per-message delivery receipts');

	const memberProfile = () => byClass(mainRender(), 'at-modal').find((node) => node.props['aria-label'] === 'agentTeam.memberProfileTitle');
	const closeMemberProfile = (profile) => {
		const cancel = byClass(profile, 'at-btn').find((node) => node.children.flat().some((child) => child?.children?.includes('agentTeam.cancel')));
		assert.ok(cancel);
		cancel.props.onClick();
	};
	const actions = byClass(tree3, 'at-project-action');
	assert.equal(actions.length, 7);
	assert.deepEqual(actions.map(b=>b.props['aria-pressed']), [undefined,true,false,undefined,true,undefined,undefined]);
	for (const action of actions) {
		assert.equal(action.type, 'button');
		assert.equal(action.children.flat()[0].type, 'Ico');
		assert.equal(action.props['aria-description'], action.props.title);
	}
	assert.deepEqual(actions.map(b=>b.props.title), ['workspaceChangeHint','pmoHint','compactEnable','backgroundWorkHint',
		'runStateHint','handoffHint','archiveHint'].map(k=>'agentTeam.'+k));
	byClass(tree3, 'at-project-controls')[0].props.onClick();
	const guide = byClass(mainRender(), 'at-project-dialog')[0];
	assert.deepEqual(byClass(guide, 'at-action-hint').map(n=>n.children[0]), actions.map(b=>b.props.title));
	guide.props.onClose();
	byClass(tree3, 'at-goalbutton')[0].props.onClick();
	const goals = byClass(mainRender(), 'at-goal-dialog')[0];
	assert.equal(goals.type, 'dsh-modal');
	assert.equal(goals.props.open, true);
	assert.equal(goals.props.closeLabel, 'agentTeam.close');
	assert.deepEqual(byClass(goals, 'at-goalcard').map(card => card.props['data-focus']), [true, false]);
	assert.equal(byClass(goals, 'at-goalstep')[0].props['aria-current'], 'step');
	assert.equal(byClass(goals, 'at-goalstep')[0].children[0].type, 'dsh-state-dot');
	assert.equal(byClass(goals, 'at-goalstep')[0].children.at(-1).type, 'dsh-tag');
	assert.equal(byClass(goals, 'at-goaladvice')[0].children[2].children[0], '确认来源');
	assert.match(byClass(goals, 'at-goalblock')[0].children.join(''), /goal_dependency.*2/);
	const originalGroups = bootstrap.goalProgress.goals;
	const originalCount = bootstrap.tasks.length;
	const earlier = Array.from({length:534}, (_,i)=>({id:'older-'+i,number:i+10,title:'历史任务',status:'done'}));
	bootstrap.tasks.push(...earlier);
	bootstrap.goalProgress.goals = [{title:'历史',taskIds:earlier.map(t=>t.id),done:earlier.length}, ...originalGroups];
	const pageOfGoals = () => byClass(mainRender(), 'at-goal-dialog')[0];
	const goalPageControls = () => byClass(pageOfGoals(), 'at-goal-pages')[0].children;
	assert.equal(byClass(pageOfGoals(), 'at-goalstep').length,3);
	assert.equal(byClass(pageOfGoals(), 'at-goalstep')[1].props['aria-current'],'step');
	goalPageControls()[1].props.onClick();
	assert.equal(byClass(pageOfGoals(), 'at-goalstep').length,24);
	goalPageControls()[2].props.onClick();
	assert.equal(byClass(pageOfGoals(), 'at-goalstep')[1].props['aria-current'],'step');
	bootstrap.tasks.length = originalCount;
	bootstrap.goalProgress.goals = originalGroups;
	goals.props.onClose();
	byClass(mainRender(), 'at-flow-trigger')[0].props.onClick();
	const flow = () => byClass(mainRender(), 'at-flow-editor')[0];
	const next = () => byClass(flow(), 'at-flow-footer')[0].children.at(-1);
	const tools = i => byClass(flow(), 'at-flow-tools')[i].children;
	for (const [value, hint] of [['仅有标题','flowCheck'],['目标\n重复\n重复','flowDuplicate'],['目标\n1\n2\n3\n4','flowLimit']]) {
		flow().children[1].props.onChange({target:{value}});
		next().props.onClick();
		assert.equal(flow().children.find(node=>node?.props?.role==='alert').children[0], 'agentTeam.'+hint);
		assert.equal(byClass(flow(), 'at-flow-node').length, 0);
	}
	flow().children[1].props.onChange({target:{value:'注册\n定位原因\n验证注册\n修复问题'}});
	next().props.onClick();
	for (const [i,id] of ['a1','a2','a1'].entries()) tools(i)[1].props.onChange({target:{value:id}});
	tools(2)[2].props.onClick();
	assert.equal(next().props.disabled, true);
	await next().props.onClick();
	assert.equal(plans.length, 0, 'preview and active work cannot trigger dispatch');
	bootstrap.goalProgress.focus = null;
	bootstrap.planOptions.assignees = ['a1'];
	assert.equal(next().props.disabled, true, 'a member became unavailable during preview');
	bootstrap.planOptions.assignees.push('a2');
	assert.equal(next().props.disabled, false);
	const start = next().props.onClick;
	await Promise.all([start(), start()]);
	assert.equal(plans.length, 1, 'double click creates one atomic plan');
	assert.deepEqual(plans[0], [{title:'注册',steps:[
		{title:'定位原因',resultDefinition:'定位原因',assigneeId:'a1'},
		{title:'修复问题',resultDefinition:'修复问题',assigneeId:'a1'},
		{title:'验证注册',resultDefinition:'验证注册',assigneeId:'a2'},
	]}]);
	bootstrap.goalProgress.focus = 't1';
	const memberRow = byClass(tree3, 'at-agent')[0];
	assert.equal(memberRow.props.role, 'listitem');
	assert.equal(byClass(memberRow, 'at-agentchat').length, 0, 'the member row has no separate chat icon');
	const [sessionButton, moreButton] = memberRow.children.filter((node) => node.type === 'button');
	assert.equal(sessionButton.props.type, 'button');
	assert.equal(byClass(sessionButton, 'at-agentname')[0].children[0], '青岚');
	assert.equal(byClass(sessionButton, 'at-agentconfig').length, 1);
	assert.equal(byClass(sessionButton, 'at-avatar').length, 1);
	sessionButton.props.onClick();
	assert.deepEqual(openedSessions, ['session-a1']);
	assert.equal(byClass(mainRender(), 'at-modal').length, 0);
	assert.equal(moreButton.props['aria-label'], 'agentTeam.moreActions');
	moreButton.props.onClick();
	assert.deepEqual(openedSessions, ['session-a1'], 'more actions must not open the session');
	const profile = memberProfile();
	assert.ok(profile, 'more actions opens the member profile');
	closeMemberProfile(profile);
	assert.equal(byClass(mainRender(), 'at-modal').length, 0);
	const newSessionButton = byClass(byClass(tree3, 'at-agent')[1], 'at-agentmain')[0];
	await newSessionButton.props.onClick();
	assert.deepEqual(openedSessions, ['session-a1', 'session-a2'], 'a member without a session is activated and then opened');

	assert.match(byClass(tree3, 'at-groupsummary')[0].children.join(''), /blocked=1\b/);
	byClass(tree3, 'at-groupmore')[0].props.onClick();
	const group = byClass(mainRender(), 'at-group')[0];
	const groupCards = byClass(group, 'at-card');
	for (const [number, blocked, dependency] of [[3, false, 1], [4, true, 2], [5, false, 3]]) {
		const entry = groupCards.find((card) => card.props['aria-label'].startsWith(`Task #${number}，`));
		assert.ok(entry);
		assert.equal(/\.blocked\b/.test(entry.props['aria-label']), blocked);
		assert.equal(byClass(entry, 'at-blocked').length, blocked ? 1 : 0);
		assert.ok(byClass(entry, 'at-dep')[0].children.join('').includes(`#${dependency}`));
		assert.ok(entry.props['aria-label'].includes(`#${dependency}`));
	}
	const waiting = bootstrap.tasks.find(({ id }) => id === 't4');
	waiting.blocked = false;
	const releasedGroup = byClass(mainRender(), 'at-group')[0];
	assert.doesNotMatch(byClass(releasedGroup, 'at-groupsummary')[0].children.join(''), /blocked=/);
	assert.equal(byClass(releasedGroup, 'at-blocked').length, 0);
	assert.equal(byClass(releasedGroup, 'at-dep').length, 3);
	waiting.blocked = true;

	// 来源页保持挂载，返回后继续之前的搜索，键盘换页与点击使用同一条路径。
	const tabButton = key => byClass(mainRender(),'at-tab').find(node=>node.props['data-tab']===key);
	tabButton('center').props.onClick();
	const search = () => byClass(mainRender(),'at-centerinput')[0].children[0];
	const sliceButton = key => byClass(mainRender(),'at-slices')[0].children.flat().find(n=>n.props['data-slice']===key);
	sliceButton('blocked').props.onClick();
	const taskTitles=()=>byClass(byClass(mainRender(),'at-centertable')[0],'at-rowtitle').map(n=>n.children[0]);
	assert.deepEqual(taskTitles(),['#4 等待迁移验收']);
	waiting.blocked=false;
	assert.deepEqual(taskTitles(),[],'an empty drill result never silently expands to all tasks');
	waiting.blocked=true;
	sliceButton('all').props.onClick();
	assert.equal(taskTitles().length,5);
	const initialOrder=bootstrap.tasks.map(row=>row.id);
	const [four,five]=['t4','t5'].map(id=>bootstrap.tasks.find(row=>row.id===id));
	four.createdAt=now-500;
	five.createdAt=now-200;
	assert.deepEqual(taskTitles().slice(0,2),['#5 根据评审交付','#4 等待迁移验收']);
	four.lastReplyAt=now;
	assert.deepEqual(taskTitles().slice(0,2),['#4 等待迁移验收','#5 根据评审交付']);
	sliceButton('pending').props.onClick();
	search().props.onChange({target:{value:'#'}});
	assert.deepEqual(taskTitles(),['#4 等待迁移验收','#5 根据评审交付']);
	five.updatedAt=now+1;
	assert.deepEqual(taskTitles(),['#5 根据评审交付','#4 等待迁移验收']);
	assert.deepEqual(bootstrap.tasks.map(row=>row.id),initialOrder);
	delete four.createdAt;delete four.lastReplyAt;delete five.createdAt;delete five.updatedAt;
	sliceButton('all').props.onClick();
	search().props.onChange({target:{value:'登录'}});
	const taskTable = byClass(mainRender(),'at-centertable')[0];
	const assignee = byClass(taskTable,'at-tasklink').find(link=>byClass(link,'at-avatar').length);
	let restored = 0;
	assignee.props.onClick({currentTarget:{isConnected:true,focus(){restored++;}}});
	assert.equal(byClass(mainRender(),'at-memberview').length,1);
	assert.equal(search().props.value,'登录');
	byClass(mainRender(),'at-memberviewhead')[0].children[0].props.onClick();
	assert.equal(byClass(mainRender(),'at-memberview').length,0);
	assert.equal(search().props.value,'登录');
	await new Promise(resolve => setTimeout(resolve, 0));
	assert.equal(restored,1);
	assert.equal(tabButton('center').props['aria-selected'],true);
	const changeView = index=>byClass(byClass(mainRender(),'at-taskcenter')[0],'at-mode')[0].children[index].props.onClick();
	changeView(1);
	const mapGrid = ()=>byClass(mainRender(),'at-mapgrid')[0];
	const lanes = ()=>byClass(mapGrid(),'at-maplane');
	const nodes = ()=>byClass(mapGrid(),'at-mapnode');
	const nodeButton = (i,idx)=>byClass(nodes()[i],'at-nodefoot')[0].children[idx].props.onClick();
	assert.equal(nodes().length,1);
	search().props.onChange({target:{value:'#5'}});
	assert.equal(lanes()[0].props['data-layer'],3,'search keeps the full dependency depth');
	search().props.onChange({target:{value:''}});
	assert.deepEqual(lanes().map(l=>byClass(l,'at-num').map(n=>n.children[0])),[['#1','#2'],['#3','#4'],['#5']]);
	assert.deepEqual(nodes().map(n=>n.props['data-wait']),[false,false,false,true,false]);
	// 真正的分支、跨层汇合与连线方向。模拟 SVG 所在容器的几何信息，窄屏重排后仍须保留同一组边。
	const wires = ()=>byClass(mapGrid(),'at-mapwires')[0];
	const grid = {clientWidth:1040,dataset:{},querySelectorAll:()=>['t1','t2','t3','t4','t5'].map((id,i)=>({
		dataset:{taskId:id},getBoundingClientRect:()=>({width:240,height:124,
			left:grid.dataset.flow==='across'?20+Math.floor(i/2)*304:36,
			top:grid.dataset.flow==='across'?42+(i%2)*150:42+i*164}),
	}))};
	const wireRef = wires().props.ref;
	wireRef.current = {parentElement:grid,getBoundingClientRect:()=>({left:0,top:0,height:360})};
	const lastCard=bootstrap.tasks.find(row=>row.id==='t5');
	lastCard.blockedBy.push('t1','t4');
	lastCard.blocked=true;
	wires();
	const pairs=()=>wires().children.flat().map(edge=>[edge.props['data-from'],edge.props['data-to'],edge.props['data-wait']]);
	const expectedEdges=[['t1','t3',false],['t2','t4',true],['t3','t5',false],['t1','t5',true],['t4','t5',true]];
	assert.equal(grid.dataset.flow,'across');
	assert.deepEqual(pairs(),expectedEdges);
	assert.ok(wires().children.flat().every(edge=>edge.children[2].props.transform.endsWith('rotate(0)')));
	grid.clientWidth=360;
	wires();
	assert.equal(grid.dataset.flow,'down');
	assert.deepEqual(pairs(),expectedEdges);
	assert.ok(wires().children.flat().some(edge=>edge.children[2].props.transform.endsWith('rotate(90)')));
	wireRef.current=null;
	lastCard.blockedBy.splice(1);
	lastCard.blocked=false;
	nodeButton(0,1);
	nodeButton(1,1);
	assert.equal(byClass(byClass(mainRender(),'at-comparison')[0],'at-mapnode').length,2);
	byClass(mainRender(),'at-workbench-dialog')[0].props.onClose();
	nodeButton(0,1);
	bootstrap.tasks.push({id:'loop',number:6,status:'pending',blockedBy:['loop']},{id:'lost',number:7,status:'pending',blockedBy:['missing']});
	assert.equal(byClass(lanes().at(-1),'at-mapnode').length,2,'cycles and missing references stay out of the starting layer');
	bootstrap.tasks.push(...earlier);
	assert.equal(nodes().length,24,'the map renders at most one page even for a large project');
	bootstrap.tasks.length=originalCount;
	nodeButton(0,2);
	mainRender();
	await new Promise(resolve=>setTimeout(resolve,0));
	const replay = ()=>byClass(mainRender(),'at-replay')[0];
	assert.match(JSON.stringify(replay()),/补充证据/);
	assert.doesNotMatch(JSON.stringify(replay()),/另一张卡|讨论/);
	assert.equal(byClass(replay(),'at-replaysteps')[0].children.flat().length,3);
	byClass(replay(),'at-btn')[0].props.onClick();
	assert.match(JSON.stringify(replay()),/首次提交/);
	const recordTab=key=>byClass(mainRender(),'at-recordnav')[0].children.flat().find(n=>n.props['data-records']===key);
	recordTab('discussions').props.onClick();
	assert.deepEqual(byClass(mainRender(),'at-historyitem').map(n=>n.props['data-event-id']),['post']);
	recordTab('reviews').props.onClick();
	assert.deepEqual(byClass(mainRender(),'at-historyitem').map(n=>n.props['data-event-id']),['sub','qa']);
	recordTab('replay').props.onClick();
	const replyBox = ()=>byClass(mainRender(),'at-rbox')[0].children[0];
	const [original,related]=['t1','t3'].map(id=>bootstrap.tasks.find(row=>row.id===id));
	const beforeReview=[original.status,related.status];
	original.status=related.status='pending_acceptance';
	const sendCenter=()=>byClass(mainRender(),'at-centerinput')[0].props.onSubmit({preventDefault(){}});
	search().props.onChange({target:{value:'退回修改，补测空输入'}});
	replyBox().props.onChange({target:{value:'登录草稿'}});
	byClass(mainRender(),'at-relations')[0].children[1].children[0].children.flat().at(-1).props.onClick({});
	mainRender();
	assert.equal(replyBox().props.value,'');
	assert.match(JSON.stringify(byClass(mainRender(),'at-filternote')[0]),/#3/);
	await sendCenter();
	await sendCenter();
	assert.deepEqual(verdicts,[],'a context switch cannot redirect a review, even on repeated Enter');
	assert.match(JSON.stringify(byClass(mainRender(),'at-taskcenter')[0]),/centerDraftMoved/);
	assert.equal(search().props.value,'退回修改，补测空输入');
	byClass(mainRender(),'at-relations')[0].children[0].children[0].children.flat().at(-1).props.onClick({});
	mainRender();
	assert.equal(replyBox().props.value,'登录草稿');
	await sendCenter();
	assert.deepEqual(verdicts,[['task.request_changes','t1']],'the original task can still receive its draft');
	[original.status,related.status]=beforeReview;
	replyBox().props.onChange({target:{value:''}});
	changeView(0);
	byClass(mainRender(),'at-tabs')[0].props.onKeyDown({key:'Home',preventDefault(){},currentTarget:{querySelectorAll:()=>[]}});
	assert.equal(tabButton('main').props['aria-selected'],true);

	// R-04 防刷屏回归：管理视图的 UI children 不得携带超长技术原文
	// （失败 message 等调试串只允许出现在 hover title 属性里）。
	const oversize = [];
	const stringified = [];
	const walkStrings = (node) => {
		if (typeof node === 'string') {
			if (node.length > 200) oversize.push(node.slice(0, 60));
			if (node.includes('[object Object]')) stringified.push(node.slice(0, 80));
			return;
		}
		if (node && typeof node === 'object') {
			if (Array.isArray(node.children)) node.children.forEach(walkStrings);
			else if (node.children !== undefined) walkStrings(node.children);
		}
	};
	walkStrings(tree3);
	assert.deepEqual(oversize, [], 'no UI string may exceed 200 chars — long diagnostics belong in title attributes');
	assert.deepEqual(stringified, [], 'no object may be stringified into UI text ([object Object]) — read .id/.name from catalog rows');

	// #33 打开一条任务：Thread 面板（含 useFollowLatest）必须能渲染，滚动容器带上跟随接线。
	let onOpen = null;
	const findOpen = (node) => {
		if (onOpen !== null || node === null || typeof node !== 'object') return;
		if (Array.isArray(node)) { node.forEach(findOpen); return; }
		if (typeof node.props?.onOpen === 'function') { onOpen = node.props.onOpen; return; }
		if (Array.isArray(node.children)) node.children.forEach(findOpen);
		else if (node.children !== undefined) findOpen(node.children);
	};
	findOpen(tree3);
	assert.equal(typeof onOpen, 'function', 'a task card exposes onOpen');
	onOpen(bootstrap.tasks.find(task => task.id === 't2'));
	mainRender();
	const qaPanel = JSON.stringify(mainRender(), (key, value) => key === 'props' ? undefined : value);
	assert.match(qaPanel, /\.humanQaHint/);
	assert.match(qaPanel, /\.stHumanQa/);
	onOpen({ id: 't1' });
	mainRender();
	const tree4 = mainRender();
	let rbody = null;
	const findBody = (node) => {
		if (rbody !== null || node === null || typeof node !== 'object') return;
		if (Array.isArray(node)) { node.forEach(findBody); return; }
		if (node.props?.className === 'at-rbody') { rbody = node; return; }
		if (Array.isArray(node.children)) node.children.forEach(findBody);
		else if (node.children !== undefined) findBody(node.children);
	};
	findBody(tree4);
	assert.ok(rbody, 'the thread panel renders after opening a task');
	assert.equal(typeof rbody.props.onScroll, 'function', 'the thread body tracks the reader position');
	assert.ok(rbody.props.ref && 'current' in rbody.props.ref, 'the thread body is measured through the follow hook');

	// 收件箱：状态写中文（不是 read / done 原文）；加人建议给每张卡和停摆成员各一个按钮，不是一个笼统的「打开 Task」。
	let inboxNav = null;
	const findNav = (node) => {
		if (inboxNav !== null || node === null || typeof node !== 'object') return;
		if (Array.isArray(node)) { node.forEach(findNav); return; }
		if (String(node.props?.className ?? '').startsWith('at-navrow') && 'aria-current' in (node.props ?? {})) { inboxNav = node; return; }
		if (Array.isArray(node.children)) node.children.forEach(findNav);
		else if (node.children !== undefined) findNav(node.children);
	};
	findNav(tree4);
	assert.ok(inboxNav, 'the inbox nav row renders');
	inboxNav.props.onClick();
	mainRender();
	const inboxStrings = [];
	const gather = (node) => {
		if (typeof node === 'string') inboxStrings.push(node);
		else if (Array.isArray(node)) node.forEach(gather);
		else if (node && typeof node === 'object') {
			if (Array.isArray(node.children)) node.children.forEach(gather);
			else if (node.children !== undefined) gather(node.children);
		}
	};
	gather(mainRender());
	// 本测试的 t() 返回键名：i2（done）、i3（read）显示状态文案；i3 有「恢复 成员」、有卡号的卡和按序号的卡各一个按钮。
	for (const key of ['inboxStateResolved', 'inboxStateRead', 'inboxRecoverMember', 'inboxOpenCard', 'inboxOpenCardN']) {
		assert.ok(inboxStrings.includes(`agentTeam.${key}`), `inbox shows ${key}`);
	}
	assert.ok(!inboxStrings.includes('read') && !inboxStrings.includes('done'), 'raw inbox states are not shown');
	assert.equal(inboxStrings.filter((text) => text === 'agentTeam.inboxOpenTask').length, 2, '只有 i1、i2 用「打开 Task」，加人建议不用');
	for (const [key, zh] of [['inboxStateRead', '已读'], ['inboxStateResolved', '已处理'], ['inboxOpenCard', '打开 #{number}'], ['inboxRecoverMember', '恢复 {name}']]) {
		assert.ok(source.includes(`${key}: '${zh}'`), `${key} 中文为「${zh}」`);
	}

	// 「恢复 墨渊」直接打开成员资料窗，「重试」就在窗里（用户 2026-11-20：恢复白砚要先找到资料窗才看得到「重试」）。
	let recover = null;
	const findRecover = (node) => {
		if (recover !== null || node === null || typeof node !== 'object') return;
		if (Array.isArray(node)) { node.forEach(findRecover); return; }
		if ([].concat(node.children).includes('agentTeam.inboxRecoverMember') && typeof node.props?.onClick === 'function') { recover = node; return; }
		if (Array.isArray(node.children)) node.children.forEach(findRecover);
		else if (node.children !== undefined) findRecover(node.children);
	};
	findRecover(mainRender());
	assert.ok(recover, 'the recover button renders');
	assert.match(recover.props.className, /at-btn-warn/);
	recover.props.onClick();
	mainRender();
	const profileStrings = [];
	const gatherProfile = (node) => {
		if (typeof node === 'string') profileStrings.push(node);
		else if (Array.isArray(node)) node.forEach(gatherProfile);
		else if (node && typeof node === 'object') {
			if (Array.isArray(node.children)) node.children.forEach(gatherProfile);
			else if (node.children !== undefined) gatherProfile(node.children);
		}
	};
	gatherProfile(mainRender());
	assert.ok(profileStrings.includes('agentTeam.memberProfileTitleName'), 'the member profile dialog opens');
	assert.ok(profileStrings.includes('agentTeam.retry'), 'the failed member profile shows 重试');

	// #103: actually enter the dedicated page, rather than checking only source strings.
	const find = (node, pred) => {
		if (node === null || typeof node !== 'object') return null;
		if (!Array.isArray(node) && pred(node)) return node;
		for (const child of (Array.isArray(node) ? node : [].concat(node.children ?? []))) {
			const hit = find(child, pred);
			if (hit !== null) return hit;
		}
		return null;
	};
	const button = (tree, key) => find(tree, (node) => node.type === 'button' && find(node.children, (child) =>
		[].concat(child.children ?? []).includes('agentTeam.' + key)));
	{
		closeMemberProfile(memberProfile());
		button(mainRender(), 'board').props.onClick();
		const overview = () => tabButton('situation').props.onClick();
		const center = () => find(mainRender(), node => node.type === 'TaskCenter').props;
		overview();
		const stats = byClass(mainRender(), 'at-overview-memberstats')[0].children.flat();
		assert.deepEqual(Array.from(stats, node => node.type), ['button', 'button', 'span']);
		stats[0].props.onClick();
		assert.deepEqual(Array.from(center().initialIds), ['t2']);
		assert.match(center().initialLabel, /墨渊/);
		bootstrap.overview.memberTasks.a2.active = [];
		assert.deepEqual(Array.from(center().initialIds), [], 'an empty live slice does not broaden to all tasks');
		bootstrap.overview.memberTasks.a2.active = ['t2'];
		overview();
		await new Promise(resolve => setTimeout(resolve, 0));
		const quality = find(mainRender(), node => node.type === 'DeliveryQuality');
		const tiles = byClass(quality, 'at-overview-tile');
		assert.equal(tiles[2].props.disabled, true, 'a sample containing only deleted cards cannot be opened');
		assert.equal(byClass(byClass(quality, 'at-quality-details')[1], 'at-tasklink').length, 2, 'only target and prerequisite still exist');
		find(quality,n=>n.props?.['data-usage']==='project').props.onClick();
		byClass(byClass(mainRender(),'at-usage-session')[0],'at-tasklink')[0].props.onClick();
		assert.equal(openedSessions.pop(),'delivered');
		const direct=()=>byClass(mainRender(),'at-direct-details')[0];
		assert.equal(byClass(direct(),'at-tasklink').length,2,'only one same-project task and one recorded session');
		byClass(direct(),'at-slices')[0].children.flat()[0].props.onClick();
		assert.equal(byClass(direct(),'at-tasklink').length,1);
		byClass(direct(),'at-tasklink')[0].props.onClick();
		assert.equal(openedSessions.pop(),'origin');
		tiles[0].props.onClick();
		assert.deepEqual(Array.from(center().initialIds), ['t3']);
		overview();
		const spark = byClass(mainRender(), 'at-overview-spark')[0];
		assert.equal(byClass(spark, 'at-tasklink').length, 1, 'days without deliveries are not links');
		byClass(spark, 'at-tasklink')[0].props.onClick();
		assert.deepEqual(Array.from(center().initialIds), ['t3']);
		overview();
		byClass(mainRender(), 'at-qcount')[0].props.onClick();
		const columns = byClass(mainRender(), 'at-colcount');
		assert.deepEqual(columns.map(item => item.children[0]), [0, 0, 1, 0]);
		columns[2].props.onClick();
		assert.deepEqual(Array.from(center().initialIds), ['t2'], 'board counts preserve the quadrant filter');
		overview();
		bootstrap.inbox.push({ ...bootstrap.inbox[0], projectId: 'prj_other', ref: { title: '同编号的另一项目决策' } });
		byClass(mainRender(), 'at-quad-q1').flatMap(q => byClass(q, 'at-qitem'))[1].props.onClick({});
		assert.deepEqual(byClass(mainRender(), 'at-inboxtitle').map(item => item.children[0]), ['迁移脚本验收']);
		byClass(mainRender(), 'at-boardbar')[0].children[1].props.onClick();
		assert.equal(byClass(mainRender(), 'at-inboxtitle').length, 4);
		bootstrap.inbox.pop();
		button(mainRender(), 'people').props.onClick();
		mainRender();
		await new Promise(resolve => setTimeout(resolve, 0));
		const active = byClass(mainRender(), 'at-peopletasks')[0];
		await byClass(active, 'at-tasklink')[0].props.onClick();
		assert.deepEqual(Array.from(center().initialIds), ['t1'], 'people view resolves a member to active cards once per task');
	}
	const teamNav = button(mainRender(), 'teamManagement');
	assert.ok(teamNav, 'teams are discoverable in workbench navigation');
	teamNav.props.onClick();
	await new Promise((resolve) => setTimeout(resolve, 20));
	const teamTree = mainRender();
	const teamPage = find(teamTree, (node) => node.type === 'TeamManagementPage');
	assert.ok(teamPage, 'management page opens');
	const promptButton = (tree,key) => find(tree,node=>node.type==='button' && node.children?.includes('agentTeam.'+key));
	promptButton(teamPage,'teamPrompts').props.onClick();
	const editor = () => find(mainRender(),node=>node.type==='dsh-modal' && node.props.title==='agentTeam.teamPrompts');
	assert.ok(editor());
	await new Promise(resolve=>setTimeout(resolve,10));
	const promptText=()=>find(editor(),node=>node.type==='textarea').props;
	assert.equal(promptText().value,'现有报告');
	promptButton(editor(),'promptReset').props.onClick();
	assert.equal(promptText().value,'报告');
	find(editor(),node=>node.type==='select').props.onChange({target:{value:'advice'}});
	assert.equal(promptText().value,'核查依据');
	promptText().onChange({target:{value:'核查凭证。'}});
	promptButton(editor(),'prompt_lead').props.onClick();
	promptText().onChange({target:{value:' '}});
	assert.equal(promptButton(editor().props.footer,'save').props.disabled,true);
	promptText().onChange({target:{value:'先核对证据。'}});
	promptButton(editor(),'prompt_report').props.onClick();
	assert.equal(promptText().value,'报告');
	await promptButton(editor().props.footer,'save').props.onClick();
	assert.deepEqual(promptWrites,[{revision:'r1',changes:{report:null,lead:'先核对证据。',advice:'核查凭证。'}}]);
	assert.equal(editor(),null);
	assert.equal(teamPage.props.project.id, 'prj_t');
	assert.deepEqual(Array.from(teamPage.props.projects, (project) => project.id), ['prj_t', 'prj_other'], 'archived projects cannot be selected here');
	const teamMemberRow = byClass(teamPage, 'at-agent')[0];
	byClass(teamMemberRow, 'at-agent-work')[0].props.onClick({});
	assert.equal(byClass(mainRender(), 'at-membertask').length, 1, 'one card for owner and assignee together');
	byClass(mainRender(), 'at-memberviewhead')[0].children[0].props.onClick();
	assert.ok(find(mainRender(), node => node.type === 'TeamManagementPage'), 'member back returns to the team page');
	await byClass(teamMemberRow, 'at-agentmain')[0].props.onClick();
	assert.deepEqual(openedSessions, ['session-a1', 'session-a2', 'session-a1'], 'the team page uses the same session action');
	byClass(teamMemberRow, 'at-agentmore')[0].props.onClick();
	const teamProfile = memberProfile();
	assert.ok(teamProfile, 'existing profile entry is available from the team page');
	closeMemberProfile(teamProfile);
	assert.equal(teamPage.props.selectedTeam.id, 'default');
	assert.equal(button(teamPage, 'teamDelete'), null, 'built-in presets cannot be deleted');
	teamPage.props.onSelectTeam('custom');
	assert.ok(button(find(mainRender(), (node) => node.type === 'TeamManagementPage'), 'teamDelete'));
	const composer = button(find(mainRender(), (node) => node.type === 'TeamManagementPage'), 'teamCompose');
	assert.ok(composer, 'team preset creation is reachable without opening New Project');
	composer.props.onClick();
	const renderedComposer = find(mainRender(), (node) => node.type === 'TeamComposer');
	assert.ok(renderedComposer, 'existing team composer is reused');
	renderedComposer.props.onCancel();
	const selector = find(teamPage, (node) => node.type === 'select' && node.props.value === 'prj_t');
	selector.props.onChange({ target: { value: 'prj_other' } });
	const switching = find(mainRender(), (node) => node.type === 'TeamManagementPage');
	assert.ok(switching.props.switching);
	assert.equal(button(switching, 'addAgent'), null, 'no stale member editing is offered while switching');
	await new Promise((resolve) => setTimeout(resolve, 20));
	const other = find(mainRender(), (node) => node.type === 'TeamManagementPage');
	assert.equal(other.props.project.id, 'prj_other', 'project switch stays on team management');
	assert.deepEqual(Array.from(other.props.agents, (member) => member.id), ['a3'], 'new project gets only its own roster');
});
