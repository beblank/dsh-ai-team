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
		// 所有工作台界面都共享控件外观，保留原生元素供浏览器和宿主操作。
		if (type === 'input' || type === 'textarea' || type === 'select') {
			if (props?.type === 'file') assert.equal(props.hidden, true);
			else assert.equal(props?.['data-at-control'], ['checkbox','radio'].includes(props?.type) ? 'toggle' : type,
				'未接入统一控件 ' + (props?.id ?? props?.className ?? props?.['aria-label'] ?? type));
		}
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

async function dispatchHarness({upload,post,setup,browser,onFrame,get,bootstrap,teams,onRiskRequest,onKey,history,markdown=true}={}) {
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
		window:{__ModuleLoader__:{load:d=>{definition=d;}},addEventListener:(type,fn)=>{if (type==='keydown') onKey?.(fn);},removeEventListener:idle},
		document:{createElement:()=>({dataset:{}}),head:{append:idle},addEventListener:idle,removeEventListener:idle,querySelector:()=>null},
		URL,URLSearchParams,AbortController,setTimeout:idle,clearTimeout:idle,requestAnimationFrame:idle,
		EventSource:class { addEventListener(){} close(){} },
		...browser,
		fetch:async(url,options)=>{
			const ok=body=>({ok:true,json:async()=>body});
			if (url.startsWith('/ai-team/api/bootstrap')) return bootstrap ? bootstrap(url,data) : ok(data);
			if (history && url.includes('/members/') && url.includes('/history')) return history(url,options);
			if (url.startsWith('/ai-team/api/risks') && onRiskRequest) { onRiskRequest(url); return ok(RISKS); }
			if (url==='/ai-team/api/teams' && teams) return ok({teams:await teams});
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
	definition.factory(name=>name==='react'?React:{Button:'button',Modal:'dsh-modal',Tag:'tag',StateDot:'dot',MarkdownText:markdown?'dsh-markdown':undefined,useModalLayer:idle}).apply({
		get,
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

test('主对话和任务讨论把现有消息正文交给同一个宿主 Markdown 组件', async () => {
	const frames = {};
	let reads = 0;
	const {data,render,find,tick} = await dispatchHarness({
		browser:{EventSource:class {addEventListener(key,fn){frames[key]=fn;} close(){}}},
		bootstrap(url,current) {
			reads++;
			return {ok:true,json:async()=>structuredClone(current)};
		},
	});
	const main = () => find(render(),'at-panel-main');
	const thread = () => find(render(),'at-tmsgs');
	const bodies = (tree, cls) => byClass(tree,cls).filter(row=>row.type==='div').map(row=>{
		assert.ok(row.props.className.split(' ').includes('at-message-body'));
		assert.equal(find(row,'at-message-body-plain'),undefined);
		const message = find(row,'dsh-markdown');
		assert.equal(message?.props.variant,'compact');
		assert.equal(message?.props.labels.code.copyLabel,'复制');
		assert.equal(message?.props.labels.footnotes,'脚注');
		return message.props.text;
	});
	const oldStream = data.stream.map(entry=>entry.body);
	const oldThread = data.threads.t1.entries.map(entry=>entry.body);
	assert.deepEqual(bodies(main(),'at-msgt'),oldStream);
	find(main(),'at-card').props.onClick({});
	assert.deepEqual(bodies(thread(),'at-tmt'),oldThread);

	const update = '**验收通过**\n\n- 复核 `recognizeStream`';
	data.stream.push({...data.stream[0],id:'s4',seq:4,body:update,taskIds:[]});
	data.threads.t1.entries.push({...data.threads.t1.entries[0],seq:3,body:update});
	data.threads.t1.headSeq = 3;
	data.revision++;
	const previousReads = reads;
	frames.change({data:'{}'});
	await tick();
	assert.equal(reads,previousReads+1);
	assert.deepEqual(bodies(main(),'at-msgt'),[...oldStream,update]);
	assert.deepEqual(bodies(thread(),'at-tmt'),[...oldThread,update]);
});

test('宿主没有 Markdown 组件时仍可读取已有正文', async () => {
	const {data,render,find} = await dispatchHarness({markdown:false});
	const panel = find(render(),'at-panel-main');
	const body = find(panel,'at-message-body-plain');
	assert.equal(body?.children[0],data.stream[0].body);
	assert.equal(find(panel,'dsh-markdown'),undefined);
});

test('成员对话只读打开、向前翻页，按当前成员的回合事件刷新并保留早期记录',async()=>{
	const frames={},reads=[];
	let latest=[{seq:48,role:'user',text:'我提交的原文'},{seq:50,role:'assistant',text:'**当前答复**'}];
	const {render,find,commands,tick}=await dispatchHarness({
		browser:{EventSource:class {addEventListener(key,fn){frames[key]=fn;} close(){}}},
		setup(data){data.agents[0].sessionId='session-a1';},
		history(url){
			reads.push(url);
			const older=url.includes('?before=');
			return {ok:true,json:async()=>({projectId:'prj_t',memberId:'a1',sessionId:'session-a1',
				messages:older?[{seq:8,role:'assistant',text:'上一次的交付'}]:latest,nextBefore:older?null:'session-a1:46'})};
		},
	});
	const chat=()=>find(render(),'at-memberchat');
	const messages=()=>byClass(chat(),'at-msgt').filter(row=>row.type==='div').map(row=>find(row,'dsh-markdown')?.props.text);
	find(render(),'at-agentmain').props.onClick({});
	chat();await tick();
	assert.deepEqual(reads,['/ai-team/api/projects/prj_t/members/a1/history']);
	assert.deepEqual(messages(),['我提交的原文','**当前答复**']);
	assert.equal(find(chat(),'at-attachbtn'),undefined);
	find(chat(),'at-chatolder').props.onClick();await tick();
	assert.ok(reads[1].endsWith('?before=session-a1%3A46'));
	assert.deepEqual(messages(),['上一次的交付','我提交的原文','**当前答复**']);
	frames['member-history']({data:JSON.stringify({memberId:'a2'})});await tick();
	assert.equal(reads.length,2);
	latest=[...latest,{seq:53,role:'assistant',text:'下一条答复'}];
	frames['member-history']({data:JSON.stringify({memberId:'a1'})});await tick();
	assert.deepEqual(messages(),['上一次的交付','我提交的原文','**当前答复**','下一条答复']);
	assert.deepEqual(commands,[]);
});

test('新成员对话只发给所选成员，失败保留正文，同一条重试复用标识，双击只投一次',async()=>{
	let accepted=false;
	const {render,find,commands,tick,update}=await dispatchHarness({
		history:()=>({ok:true,json:async()=>({projectId:'prj_t',memberId:'a1',sessionId:null,messages:[]})}),
		post:async()=>accepted ? {ok:true,json:async()=>({event:{seq:3}})} : {ok:false,json:async()=>({error:{message:'离线'}})},
	});
	find(render(),'at-agentmain').props.onClick({});
	const control=k=>find(find(render(),'at-memberchat'),k).props;
	const body='请先回答我。'+'细节'.repeat(900);
	control('textarea');await tick();
	update(control('textarea'),'长'.repeat(16001));
	assert.equal(control('at-send').disabled,true);
	update(control('textarea'),body);
	const send=control('at-send').onClick;
	send();send();await tick();
	assert.equal(commands.length,1);
	assert.equal(commands[0].type,'member.message');
	assert.deepEqual(commands[0].payload,{memberId:'a1',sessionId:null,body,direct:true});
	assert.equal(control('textarea').value,body);
	assert.match(commands[0].correlationId,/^direct-/);
	accepted=true;
	control('at-send').onClick();await tick();
	assert.equal(commands[1].correlationId,commands[0].correlationId);
	assert.equal(control('textarea').value,'');
	update(control('textarea'),body);
	control('at-send').onClick();await tick();
	assert.notEqual(commands[2].correlationId,commands[1].correlationId);
});

test('项目切换时同编号成员不能打开旧资料或对话，旧回调和迟到的备忘不能影响新成员',async()=>{
	let resume, finishNote;
	const {render,find,commands,tick,update,data}=await dispatchHarness({
		bootstrap(url,state) {
			const next=structuredClone(state);
			const switching=next.project.id==='prj_other';
			if(switching)next.agents[0].name='云帆';
			const response={ok:true,json:async()=>next};
			if(switching && !resume)return new Promise(resolve=>{resume=()=>resolve(response);});
			return response;
		},
		post:cmd=>cmd.type==='member.note' ? new Promise(resolve=>{
			finishNote=()=>resolve({ok:true,json:async()=>({member:{id:'a1',name:'青岚',notes:['旧项目备忘']}})});
		}) : {ok:true,json:async()=>({})},
	});
	const current=key=>find(render(),key);
	const profile=()=>current('at-profile-editor');
	const click=key=>current(key).props.onClick({});
	click('at-agentmain');
	update(find(current('at-memberchat'),'textarea').props,'旧项目草稿');
	const send=find(current('at-memberchat'),'at-send').props.onClick;
	click('at-memberback');
	click('at-agentmore');
	const save=profile().props.onSubmit;
	update(find(find(profile(),'at-inlineadd'),'input').props,'旧项目备忘');
	find(find(profile(),'at-inlineadd'),'button').props.onClick();
	find(find(profile(),'at-modalactions'),'button').props.onClick();
	const switching=current('ProjectRow').props.onSelect(data.projects[1]);
	await tick();
	assert.equal(typeof resume,'function');
	click('at-agentmore');
	assert.equal(profile(),undefined);
	click('at-agentmain');
	assert.equal(current('at-memberview'),undefined);
	send();
	save({preventDefault(){}});
	resume();
	await switching;
	await tick();
	click('at-agentmore');
	assert.equal(find(profile(),'input').props.value,'云帆');
	finishNote();
	await tick();
	assert.match(find(profile(),'at-modaltitle').children.flat().join(''),/云帆/);
	assert.equal(find(profile(),'at-notesbox'),undefined);
	send();
	save({preventDefault(){}});
	await tick();
	assert.deepEqual(commands.map(c=>c.type),['member.note']);
	profile().props.onSubmit({preventDefault(){}});
	await tick();
	assert.equal(commands[1].url,'/ai-team/api/projects/prj_other/commands');
	assert.equal(commands[1].payload.name,'云帆');
});

test('新建项目选团队后仍能直接交办，重试分别复用创建和交办凭据，刷新失败只重新读取',async()=>{
	const next={id:'prj_next',name:'登录验收',workspacePath:'E:/demo'},events=[];
	const ok=body=>({ok:true,json:async()=>body});
	let created=0,posted=0,reads=0,staleReads=0;
	const {render,find,commands,update,tick,idle,open,editor,send,panel}=await dispatchHarness({
		setup(data){data.defaultWorkspace=next.workspacePath;},
		teams:[{id:'default',name:'默认团队',members:[]},{id:'test',name:'验收团队',members:[]}],
		browser:{EventSource:class {
			constructor(){events.push(this);}
			addEventListener(type,fn){this[type]=fn;}
			close(){}
		}},
		post(command){
			if(command.type==='project.create') return ++created===1 ? ok(null) : ok({project:next});
			assert.equal(command.type,'stream.post');
			if(++posted===1) throw new Error('receipt lost');
			return ok({event:{id:'received',seq:8}});
		},
		bootstrap(url,data){
			if(!url.endsWith('project=prj_next')){
				if(reads) staleReads++;
				return ok(data);
			}
			if(++reads===1) return {ok:false,status:503};
			events[0].change({data:'{}'});
			return ok({...data,projects:[...data.projects,next],project:next,stream:[]});
		},
	});
	const form=()=>find(render(),'at-new-project');
	const submit=()=>form().props.onSubmit({preventDefault:idle});
	find(render(),'ProjectList').props.onNewProject();
	await tick();
	update(find(form(),'textarea').props,'登录验收。覆盖历史账号。');
	find(form(),'at-project-summary').children[1].props.onClick();
	update(find(form(),'select').props,'test');
	assert.match(JSON.stringify(form()),/返回交办/);
	assert.match(JSON.stringify(form()),/创建并交办/);
	await Promise.all([submit(),submit()]);
	assert.equal(commands.length,1);
	assert.match(JSON.stringify(form()),/未能确认项目是否已创建/);
	await submit();
	assert.equal(commands.length,3);
	assert.ok(commands[0].correlationId);
	assert.equal(commands[0].correlationId,commands[1].correlationId);
	assert.deepEqual(commands[0].payload,{name:next.name,goal:'登录验收。覆盖历史账号。',workspacePath:next.workspacePath,team:'test'});
	assert.match(commands[2].url,/prj_next\/commands$/);
	assert.match(JSON.stringify(form()),/重新读取项目/);
	assert.equal(find(form(),'textarea'),undefined);
	await submit();
	assert.equal(form(),undefined);
	assert.equal(commands.length,3,'a failed bootstrap must not replay either write');
	assert.equal(staleReads,0,'previous project SSE must not take over the new load');
	assert.equal(find(render(),'ProjectHeader').props.project.id,next.id);
	open();
	assert.equal(editor().value,'登录验收。覆盖历史账号。');
	send().onClick();await tick();
	assert.equal(commands[3].correlationId,commands[2].correlationId);
	assert.deepEqual(commands[3].payload,commands[2].payload);
	assert.ok(find(panel(),'at-quick-receipt'));
});

test('默认团队迟到时仍以原请求补取创建回执，成功交办的来源可从派任务查看',async()=>{
	let resolveTeams,attempt=0;
	const teams=new Promise(resolve=>{resolveTeams=resolve;});
	const next={id:'prj_a',name:'整理材料',workspacePath:'E:/demo'};
	const {render,find,commands,update,tick,idle,open,panel}=await dispatchHarness({
		teams,
		setup(data){data.defaultWorkspace=next.workspacePath;},
		post(command){
			if(!attempt++)throw new Error('connection reset');
			return {ok:true,json:async()=>command.type==='project.create'?{project:next}:{event:{id:'start',seq:1}}};
		},
		bootstrap(url,data){
			const selected=url.endsWith('project=prj_a');
			return {ok:true,json:async()=>selected?{...data,project:next,projects:[...data.projects,next],stream:[{id:'start',seq:1,body:next.name}]}:data};
		},
	});
	find(render(),'ProjectList').props.onNewProject();
	const form=()=>find(render(),'at-new-project');
	update(find(form(),'textarea').props,next.name);
	await form().props.onSubmit({preventDefault:idle});
	resolveTeams([{id:'default',name:'默认团队',members:[]}]);await tick();
	await form().props.onSubmit({preventDefault:idle});
	assert.equal(commands[0].correlationId,commands[1].correlationId);
	assert.equal(commands[2].type,'stream.post');
	open();
	assert.match(JSON.stringify(find(panel(),'at-quick-receipt')),/整理材料/);
});

test('仅创建项目不发送任务，切换后跨项目历史只高亮目标项目的反馈',async()=>{
	const next={id:'prj_only',name:'单独建项',workspacePath:'E:/demo'};
	const {render,find,commands,update,tick}=await dispatchHarness({
		setup(data){data.defaultWorkspace=next.workspacePath;data.inbox=[{...data.inbox[1],projectId:'prj_other'}];},
		post:()=>({ok:true,json:async()=>({project:next})}),
		bootstrap(url,data){
			const project=url.endsWith('project=prj_only') ? next : data.project;
			const stream=[{...data.stream[0],id:'reply-'+project.id,body:'反馈来自 '+project.id}];
			return {ok:true,json:async()=>({...data,project,stream,projects:[...data.projects,next]})};
		}
	});
	find(render(),'ProjectList').props.onNewProject();
	const form=()=>find(render(),'at-new-project');
	update(find(form(),'textarea').props,next.name);
	await find(form(),'at-project-start').children.flat()[0].props.onClick();
	await tick();
	assert.deepEqual(commands.map(cmd=>cmd.type),['project.create']);
	assert.equal(find(render(),'ProjectHeader').props.project.id,next.id);
	byClass(render(),'at-navrow').find(node=>node.props['data-nav']==='inbox').props.onClick();
	find(find(render(),'at-inboxnav'),'at-slices').children.flat().find(node=>node.props['data-inbox']==='history').props.onClick();
	byClass(render(),'at-btn').find(node=>node.children.includes('看项目进展')).props.onClick();
	await tick();
	assert.equal(find(render(),'ProjectHeader').props.project.id,'prj_other');
	assert.match(JSON.stringify(find(render(),'at-msg-highlight')),/反馈来自 prj_other/);
});

test('切换项目后 G I 快捷键从当前项目读取收件箱风险',async()=>{
	const requests=[];
	let keydown;
	const {select, data, render, idle} = await dispatchHarness({
		onKey:fn=>{keydown=fn;}, onRiskRequest:url=>requests.push(url),
	});
	await select(data.projects[1]);
	render();
	for (const key of ['g','i']) keydown({key,preventDefault:idle});
	assert.equal(requests.at(-1),'/ai-team/api/risks?project=prj_other');
});

test('快速查找只读已加载内容，筛选项目、键盘导航、输入法和回车均不误发任务',async()=>{
	const {data,render,find,commands,update,tick,idle,panel,editor}=await dispatchHarness({
		setup(data){
			data.quadrants.q3.count=2;
			data.tasks.unshift({...data.tasks[0],id:'t20',number:20,title:'登录验证码'});
			data.tasks.push({...data.tasks[0],id:'hidden',number:99,tombstone:true});
			data.agents.push({id:'old',name:'离任人员',status:'retired'});
		},
	});
	const dialog=()=>find(render(),'at-find-dialog');
	const input=()=>find(dialog(),'at-find-input').props;
	const rows=()=>find(dialog(),'at-find-results').children.flat().filter(n=>n?.props?.role==='option');
	const ids=()=>Array.from(rows(),n=>n.props['data-find-id']);
	const scope=key=>find(dialog(),'at-mode').children.flat().find(n=>n.props['data-find-kind']===key).props.onClick();
	const type=text=>update(input(),text);
	const key=(key,options={})=>input().onKeyDown({key,preventDefault:idle,stopPropagation:idle,...options});
	const open=()=>{
		find(render(),'at-find-open').props.onClick();
		// 测试模拟器按函数保留所有 hook，显式恢复真实面板每次挂载的默认查询。
		scope('all');
		type('');
	};
	open();
	assert.ok(['action:dispatch','tab:main','tab:board','tab:center','tab:situation','tab:inbox','team:members','team:people','team:presets',
		'project:prj_t','member:a1','task:t2'].every(id=>ids().includes(id)));
	assert.equal(ids().some(id=>['member:old','task:hidden','project:archived'].includes(id)),false);
	scope('project');
	type('  另一个 ');
	assert.deepEqual(ids(),['project:prj_other']);
	key('Escape');
	assert.equal(dialog(),undefined);
	assert.equal(data.project.id,'prj_t');
	open();
	type('不存在的关键词');
	key('Enter');
	assert.ok(dialog());
	type('登录');
	assert.equal(rows().length,2);
	key('ArrowDown');
	assert.equal(input()['aria-activedescendant'],rows()[1].props.id);
	key('ArrowUp');
	assert.equal(rows()[0].props['aria-selected'],true);
	type('#2');
	assert.deepEqual(ids(),['task:t2','task:t20'],'exact task number takes precedence');
	key('Enter',{nativeEvent:{isComposing:true}});
	key('Enter',{ctrlKey:true});
	assert.ok(dialog());
	key('Enter');
	assert.equal(dialog(),undefined);
	assert.equal(find(render(),'TaskDetail').props.task.id,'t2');
	await tick();
	open();
	type('青岚');
	key('Enter');
	assert.equal(find(render(),'MemberView').props.agent.id,'a1');
	open();
	type('总览');
	key('Enter');
	assert.ok(find(render(),'Situation'));
	assert.equal(find(render(),'at-qmeta').children[0].children[0],'待你处理 1 件 · 2 项等待前置任务');
	open();
	type('派任务');
	key('Enter');
	assert.ok(panel());
	assert.equal(editor().value,'');
	assert.equal(commands.length,0);
});

test('快速查找沿用团队、收件箱与项目导航，切换项目时隔离尚未更新的任务和成员',async()=>{
	const {data,render,find,commands,tick}=await dispatchHarness();
	const trigger=()=>find(render(),'at-find-open').props.onClick();
	const rows=()=>find(render(),'at-find-results').children.flat();
	const pick=id=>rows().find(n=>n?.props?.['data-find-id']===id).props.onClick();
	trigger();
	pick('team:members');
	assert.ok(find(render(),'TeamManagementPage'));
	trigger();
	pick('tab:inbox');
	assert.ok(find(render(),'at-inboxlist'));
	trigger();
	const props=find(render(),'QuickFind').props;
	const original=props.data.project;
	props.data.project={id:'mismatch'};
	assert.equal(rows().some(n=>/^(member|task|action):/.test(n?.props?.['data-find-id'])),false);
	props.data.project=original;
	pick('project:prj_other');
	await tick();
	assert.equal(data.project.id,'prj_other');
	assert.equal(find(render(),'at-find-dialog'),undefined);
	assert.equal(commands.length,0);
});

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

test('concurrency writes a validated value back through DSH with the revision from editing',async()=>{
	const writes=[];
	let revision=13;
	const native={
		getSnapshot:()=>({value:{maxConcurrentAgents:0},writable:true,revision}),
		mutate:async (changes,base)=>{writes.push([changes[0].path[0],changes[0].value,base]);return false;},
	};
	const {render,find,update}=await dispatchHarness({
		setup(data){data.concurrency={running:0,limit:8,available:8,hostLimit:8,queue:[]};},
		get:key=>key==='configForms'?{get:ns=>ns==='ai-team'?native:null}:undefined,
	});
	find(render(),'at-concurrency').props.onClick();
	const form=()=>find(render(),'at-limitform');
	byClass(form(),'at-mode')[0].children[1].props.onClick();
	const {type,required,min,step}=find(form(),'input').props;
	assert.deepEqual([type,required,min,step],['number',true,1,1]);
	const submit=()=>form().props.onSubmit({preventDefault(){}});
	for(const value of ['','0','-1','2.5']) {
		update(find(form(),'input').props,value);
		await submit();
	}
	assert.equal(writes.length,0);
	update(find(form(),'input').props,'4');
	revision++;
	await submit();
	assert.deepEqual(writes,[['maxConcurrentAgents',4,13]]);
	assert.match(JSON.stringify(form().children),/未保存/);
});

test('同卡返工重提立即失效旧版验收勾选，同版推送保留确认与回复草稿',async()=>{
	let refresh;
	const {data,render,find,commands,tick}=await dispatchHarness({
		setup:data=>Object.assign(data.tasks[1],{qaChecklist:['核对行数'],submission:{summary:'初版'}}),
		bootstrap:(url,data)=>({ok:true,json:async()=>structuredClone(data)}),
		browser:{EventSource:class {
			addEventListener(type,fn){ if(type==='change') refresh=()=>fn({data:'{}'}); }
			close(){}
		}},
	});
	const card=data.tasks[1];
	const push=async patch=>{Object.assign(card,patch);refresh();await tick();return render();};
	find(render(),'TeamPulse').props.onOpen(card);
	render();
	const thread=()=>find(render(),'ThreadPanel').props;
	const mark=()=>{
		const review=find(render(),'AcceptancePanel').props;
		review.onChecked(true);
		review.onCheck(0,true);
	};
	const verify=(tree,marked)=>{
		const review=find(tree,'AcceptancePanel');
		assert.equal(review.props.checked,marked);
		assert.equal(review.props.checks[0].passed,marked);
		assert.equal(find(review,'at-btn-primary').props.disabled,!marked);
		assert.equal(find(tree,'ThreadPanel').props.reply,'保留我的备注');
	};
	thread().onReplyChange('保留我的备注');
	mark();
	verify(await push({replies:5}),true);
	assert.equal(find(await push({revision:6,status:'in_progress',submission:null}),'AcceptancePanel'),undefined);
	verify(await push({revision:7,status:'pending_acceptance',submission:{summary:'修订版'}}),false);
	mark();
	// 多次更新可能被合为一帧，工作台看不到中间的返工状态。
	verify(await push({revision:9,submission:{summary:'再次修订'}}),false);
	mark();
	await thread().onAccept();
	assert.deepEqual(commands.map(c=>[c.type,c.payload.expectedRevision,c.payload.confirmed,c.payload.checks]),
		[['task.accept',9,true,[{item:'核对行数',passed:true}]]]);
});

test('当前验收人、排队和复验历史各自钻取，验收人进入项目参与者和在手统计',async()=>{
	const {render,find,data}=await dispatchHarness({setup(data){
		data.concurrency={running:2,limit:2,available:0,queue:[]};
		data.agents.push({id:'qa',name:'初雪',status:'idle',qa:true,avatar:{gender:'female'}});
		Object.assign(data.tasks[1],{needsHumanQa:false,reviewTargetId:'qa',reviewTargetName:'初雪',reviewRound:1,reviewerId:'a1'});
		data.tasks.push({id:'t6',number:6,status:'pending_acceptance',title:'导出',reviewQueued:true,qaRequired:true,reviewerId:'a1'});
	}});
	const current=key=>find(render(),key);
	assert.match(JSON.stringify(current('at-member-shortcuts')),/初雪/);
	current('at-tab-center').props.onClick();
	const reviewer=current('at-review-member');
	assert.equal(find(reviewer,'Avatar').props.avatar.gender,'female');
	assert.equal(current('at-review-wait').children[0],'等待验收人');
	assert.equal(current('at-concurrency-wait').children[0],'等待验收人 1');
	assert.equal(current('at-concurrency-queue').children[0],'排队 0');
	reviewer.props.onClick({});
	assert.equal(current('MemberView').props.agent.id,'qa');
	assert.equal(current('at-membertaskmeta').children[0],'验收人');
	current('at-memberviewhead').children[0].props.onClick();
	current('at-members-all').props.onClick();
	const qa=byClass(current('at-roster'),'at-agent').find(row=>find(row,'at-agentname').children[0]==='初雪');
	assert.match(JSON.stringify(find(qa,'at-agent-work')),/在手 1 项/);
	current('at-workspace-back').props.onClick();
	current('at-concurrency').props.onClick();
	const summary=current('at-review-load').props;
	assert.deepEqual([summary['data-reviewers'],summary['data-assigned'],summary['data-waiting']],[1,1,1]);
	byClass(current('at-review-load'),'at-tasklink').find(n=>n.props['data-review']==='reviewAssigned').props.onClick();
	assert.equal(current('at-concurrency-dialog'),undefined);
	assert.equal(current('at-rowtitle').children[0],'#2 数据迁移脚本');
	assert.equal(current('at-review-history').children[0],'返工后待复验');
	assert.equal(current('at-review-wait'),undefined);
	Object.assign(data.tasks.at(-1),{reviewQueued:false,reviewTargetId:'qa',reviewTargetName:'初雪'});
	assert.equal(byClass(render(),'at-review-member').filter(node=>node.type==='button').length,2,'排队的卡分配后自动进入当前筛选');
	current('at-review-history').props.onClick({});
	assert.ok(current('TaskDetail'));
});

test('蓝图按当前分流展示验收人，排队时不会指向第一位 QA',async()=>{
	const {render,find,data}=await dispatchHarness({setup(data){
		data.blueprint={stage:'working',taskId:'t2',manualMinutes:null};
		data.agents[1].qa=true;
		data.agents.push({id:'qa',name:'初雪',status:'idle',qa:true});
		Object.assign(data.tasks[1],{needsHumanQa:false,blueprintRun:true,reviewTargetId:'qa',reviewTargetName:'初雪'});
	}});
	const next=()=>find(render(),'at-blueprint-process-next').children[0];
	assert.match(next(),/初雪/);
	Object.assign(data.tasks[1],{reviewTargetId:null,reviewQueued:true});
	assert.equal(next(),'等待验收人');
});

test('仅手动为排队的强制 QA 增员，重复点击、回执丢失与切换项目都不会多建或串单',async()=>{
	let complete;
	const {render,find,data,commands,select}=await dispatchHarness({
		setup(data){
			data.concurrency={running:1,limit:1,available:0,queue:[]};
			data.agents.push({id:'mem_extra_qa_1',name:'曾用名',status:'retired'},
				{id:'qa',name:'qa-2',status:'running',qa:true,config:{secret:'不能复制'},sessionId:'other'});
			data.tasks[1].reviewQueued=true;
		},
		post:()=>new Promise(resolve=>{complete=resolve;}),
	});
	const current=key=>find(render(),key);
	const task=data.tasks[1];
	current('at-concurrency').props.onClick();
	assert.equal(current('at-add-qa'),undefined,'人工验收不扩编');
	Object.assign(task,{needsHumanQa:false,blueprintRun:true});
	assert.equal(current('at-add-qa'),undefined,'试点卡不扩编');
	Object.assign(task,{blueprintRun:false,qaRequired:false});
	assert.equal(current('at-add-qa'),undefined,'普通验收不扩编');
	task.qaRequired=true;
	const hint=current('at-review-hint').children[0];
	assert.match(hint,/QA-3.*永久.*默认模型.*独立会话.*并发上限/);
	assert.equal(commands.length,0);
	const click=current('at-add-qa').props.onClick;
	const pending=click();
	await click();
	assert.equal(current('at-add-qa').props.disabled,true);
	assert.equal(commands.length,1);
	assert.deepEqual(commands[0].payload,{id:'mem_extra_qa_3',name:'QA-3',kind:'agent',role:'独立验收',duty:'qa'});
	assert.equal(commands[0].type,'member.add');
	complete({ok:true,json:async()=>null});
	await pending;
	assert.match(JSON.stringify(current('at-review-load')),/请核对后重试/);
	const retry=current('at-add-qa').props.onClick;
	const result=retry();
	assert.deepEqual(commands[1],commands[0]);
	complete({ok:true,json:async()=>({member:commands[1].payload})});
	await result;
	assert.equal(current('at-add-qa'),undefined);
	assert.match(JSON.stringify(current('at-review-load')),/QA-3 已加入/);
	await select(data.projects[1]);
	await retry();
	assert.equal(commands.length,2,'切项目后不得继续操作旧项目');
});

test('补 QA 回执丢失但最新名册已包含目标成员时，不在同一次操作里追加第二名',async()=>{
	const {render,find,data,commands}=await dispatchHarness({
		setup(data){
			data.concurrency={running:1,limit:1,available:0,queue:[]};
			Object.assign(data.tasks[1],{needsHumanQa:false,reviewQueued:true});
		},
		post:async command=>{
			data.agents.push({...command.payload,status:'idle',qa:true});
			throw new Error('connection closed');
		},
	});
	const current=key=>find(render(),key);
	current('at-concurrency').props.onClick();
	await current('at-add-qa').props.onClick();
	assert.equal(current('at-add-qa'),undefined);
	assert.match(JSON.stringify(current('at-review-load')),/QA-1 已加入/);
	assert.equal(commands.length,1);
});

test('concurrency preserves zero, distinguishes unknown host limits and ignores late project frames',async()=>{
	const streams=[];
	const initial={running:0,limit:0,hostLimit:0,configuredLimit:null,available:0,queue:[],paused:true,source:'host-live'};
	const {render,find,select,tick,data}=await dispatchHarness({
		setup(data){data.concurrency=initial;},
		browser:{EventSource:class {
			constructor() { streams.push(this); }
			addEventListener(type,fn) { this[type]=payload=>fn({data:JSON.stringify(payload)}); }
			close() {}
		}},
	});
	const button=()=>find(render(),'at-concurrency')?.props;
	assert.match(button().title,/并发 0\/0 · 可用 0 · 排队 0 · 宿主上限 0 · 插件设置 跟随宿主 · 生效上限 0 · 按当前项目的子智能体统计，包含主理人和验收人 · 已暂停/);
	button().onClick();
	const dialog=()=>find(render(),'at-concurrency-dialog');
	assert.match(JSON.stringify(dialog().children),/暂无排队成员/);
	const first=streams.at(-1);
	first.change({});
	first.concurrency({...initial,limit:3,running:3,configuredLimit:3,hostLimit:7,paused:false,queue:[
		{memberId:'a1',reason:'starting',taskId:'t1'},{memberId:'a1',reason:'capacity',taskId:'t1'},
		{memberId:'a2',reason:'stale-tree'},{memberId:'a2',reason:'inbox',taskId:'t2'},
	]});
	await tick();
	assert.deepEqual(['running','limit','available','queued'].map(key=>button()['data-'+key]),[3,3,0,2],
		'an earlier bootstrap response cannot undo a newer live frame');
	assert.match(button().title,/宿主上限 7 · 插件设置 3 · 生效上限 3/);
	const rows=byClass(dialog(),'at-concurrency-row');
	assert.deepEqual(rows.map(row=>row.props['data-member']),['a1','a2']);
	assert.equal(byClass(rows,'at-avatar').length,2);
	assert.equal(byClass(rows,'at-concurrency-task').length,2);
	assert.match(JSON.stringify(rows[1]),/等待旧会话释放 · 等待投递/);
	assert.match(JSON.stringify(rows[1]),/墨渊/);
	find(rows[1],'at-concurrency-member').props.onClick();
	assert.ok(find(render(),'at-memberview'));
	assert.equal(dialog(),undefined);
	find(render(),'at-memberviewhead').children[0].props.onClick();
	button().onClick();
	find(dialog(),'at-concurrency-task').props.onClick();
	assert.equal(find(render(),'ThreadPanel').props.task.id,'t1');
	assert.equal(dialog(),undefined);
	button().onClick();
	data.concurrency={...initial,limit:null,available:null,hostLimit:null,source:'default',paused:false};
	await select(data.projects[1]);
	first.concurrency(initial);
	assert.equal(dialog(),undefined);
	assert.match(button().title,/并发 0\/未知 · 可用 未知 · 排队 0 · 宿主上限 未知/);
	assert.equal(button()['data-available'],'unknown');
	assert.equal(button()['data-limit'],'unknown');
	streams.at(-1).concurrency({running:0});
	assert.equal(button()['data-limit'],'unknown','malformed updates leave the last valid state visible');
	delete data.concurrency;
	await select(data.projects[0]);
	assert.equal(button(),undefined,'legacy host without metrics must not report idle capacity');
});

test('live activity stays visible above backlogs and counts only unfinished member work',async()=>{
	const {render,find}=await dispatchHarness({setup(data){
		for (let n=6;n<=12;n++) data.tasks.push({id:'t'+n,number:n,title:'排队'+n,status:'pending',blockedBy:[],updatedAt:n});
		data.tasks.push({...data.tasks[2],id:'other',status:'cancelled'});
	}});
	const rows=byClass(render(),'at-teampulseno').map(no=>no.children[0]);
	assert.deepEqual(rows,['#1','#2','#12','#11','#10']);
	find(render(),'at-members-all').props.onClick();
	const jobs=byClass(render(),'at-agent-work');
	assert.equal(jobs.length,2);
	for(const job of jobs) assert.match(job.props['aria-label'],/在手 1 项/);
	const history=await dispatchHarness({setup(data){
		data.agents[0].status='running';
		data.tasks=data.tasks.filter(task=>task.status==='done');
	}});
	assert.ok(history.find(history.render(),'at-teampulsehint'));
});

test('workspace keeps one full member roster, team tabs and a project return path',async()=>{
	const {render,find,tick,update}=await dispatchHarness({setup(data){
		for (let n=3;n<=8;n++) data.agents.push({id:'a'+n,name:'协作者'+n,role:'设计',status:n===8?'retired':'running'});
	}});
	const current=cls=>find(render(),cls);
	const navRows = byClass(render(),'at-navrow');
	assert.deepEqual(navRows.map(node=>node.props['data-nav']),['inbox','team','website']);
	const website = navRows[2];
	assert.equal(website.type,'a');
	assert.equal(website.props.href,'https://suifei.github.io/dsh-ai-team/index.html');
	assert.equal(website.props.target,'_blank');
	assert.equal(website.props.rel,'noopener noreferrer');
	assert.equal(current('at-pending').children[0],'未读 · 1');
	assert.equal(byClass(current('at-member-shortcuts'),'at-agent').length,3);
	assert.equal(current('at-roster'),undefined);
	assert.equal(current('at-talented'),undefined);
	assert.equal(current('at-mobilepop'),undefined);
	const menu=current('at-mobile').props, node={open:true};
	menu.onToggle({currentTarget:node,target:node});
	assert.ok(find(current('at-mobilepop'),'at-members-all'));
	assert.equal(byClass(current('at-mobilepop'),'at-navrow').find(row=>row.props['data-nav']==='website').props.href,
		website.props.href);
	node.open=false;
	menu.onToggle({currentTarget:node,target:node});
	current('at-teampulseowner').props.onClick({});
	assert.equal(byClass(render(),'at-membertask').length,1,'the same card appears once across roles, no recent duplicate');
	assert.equal(current('at-agentbubbles'),undefined);
	current('at-memberviewhead').children[0].props.onClick();
	current('at-tab-board').props.onClick();
	current('at-members-all').props.onClick();
	assert.equal(current('at-member-shortcuts'),undefined);
	assert.equal(byClass(render(),'at-roster').length,1);
	assert.equal(byClass(current('at-roster'),'at-agent').length,7);
	assert.deepEqual(byClass(render(),'at-tab').map(node=>node.props['data-section']),['members','presets','people']);
	update(current('at-roster-search').props,'协作者6');
	assert.equal(byClass(current('at-roster'),'at-agent').length,1);
	assert.equal(find(current('at-roster'),'at-agentname').children[0],'协作者6');
	current('at-team-tabs').props.onKeyDown({key:'ArrowRight',preventDefault(){},currentTarget:{querySelectorAll:()=>[]}});
	await tick();
	assert.ok(current('at-panel-presets'));
	assert.equal(current('at-roster'),undefined);
	current('at-tab-members').props.onClick();
	assert.equal(current('at-roster-search').props.value,'协作者6');
	current('at-workspace-back').props.onClick();
	assert.equal(current('at-tab-board').props['aria-selected'],true);
	assert.ok(current('at-member-shortcuts'));
	byClass(render(),'at-navrow').find(node=>node.props['data-nav']==='inbox').props.onClick();
	assert.equal(current('at-member-shortcuts'),undefined);
	current('at-workspace-back').props.onClick();
	assert.equal(current('at-tab-board').props['aria-selected'],true);
	assert.equal(current('at-prow').props['aria-selected'],true);
});

test('board keeps column headers outside scrolling cards and switches one lane at a time on narrow screens',async()=>{
	const {render,find}=await dispatchHarness({setup(data){
		data.tasks=data.tasks.filter(card=>card.status!=='pending_acceptance');
	}});
	find(render(),'at-tab-board').props.onClick();
	const choose=status=>find(render(),'at-board-switch').children.flat().find(el=>el.props['data-lane']===status).props.onClick();
	const focused=()=>byClass(render(),'at-col').filter(col=>col.props['data-visible']);
	assert.equal(focused().length,1);
	assert.equal(focused()[0].props.id,'at-lane-pending');
	choose('in_progress');
	assert.equal(focused()[0].props.id,'at-lane-in_progress');
	const cards=find(focused()[0],'at-colcards');
	assert.ok(find(focused()[0],'at-colhead'));
	assert.equal(find(cards,'at-colhead'),undefined);
	assert.equal(byClass(cards,'at-memberlink').length,1,'the same owner and assignee share one member action');
	choose('pending_acceptance');
	assert.ok(find(focused()[0],'at-colempty'));
	choose('done');
	assert.ok(find(focused()[0],'at-card-board'),'choosing Done reveals its cards');
	assert.equal(byClass(render(),'at-col').length,4,'each column stays mounted across lane changes');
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

test('主对话迟到的回执只清理本次文字与附件，失败可重试，提交后刷新失败不提示重发',async()=>{
	let finish, unavailable=false;
	const {render,find,commands,tick}=await dispatchHarness({
		post:()=>new Promise(resolve=>{finish=resolve;}),
		bootstrap:(url,data)=>unavailable ? {ok:false,status:503} : {ok:true,json:async()=>data},
	});
	const main=()=>find(render(),'Composer').props;
	const attach=async name=>{main().onAttach([{name,size:100,type:'text/plain'}]);await tick();};
	main().onDraft('第一条');
	await attach('first.txt');
	const sent=main().onSend();
	main().onDraft('第二条');
	await attach('second.txt');
	await main().onSend();
	assert.equal(commands.length,1);
	assert.equal(commands[0].payload.body,'第一条');
	assert.equal(commands[0].payload.attachments[0].attachment.attachmentId,'first.txt');
	finish({ok:true,json:async()=>({})});
	await sent;
	assert.equal(main().draft,'第二条');
	assert.equal(main().attachments.length,1);
	assert.equal(main().attachments[0].name,'second.txt');
	const failed=main().onSend();
	finish({ok:false,json:async()=>({error:{message:'暂不可用'}})});
	await failed;
	assert.equal(main().draft,'第二条');
	assert.equal(main().attachments[0].name,'second.txt');
	unavailable=true;
	const retry=main().onSend();
	finish({ok:true,json:async()=>({})});
	await retry;await tick();
	assert.deepEqual(commands[1].payload,commands[2].payload);
	assert.equal(main().draft,'');
	assert.equal(main().attachments.length,0);
	assert.match(JSON.stringify(find(render(),'at-notetext')),/消息已保存/);
	assert.match(JSON.stringify(find(render(),'ToastStack')),/无需重复发送/);
});

test('手填任务只清理已提交的字段，重输同名标题和跨项目的后续输入都保留',async()=>{
	let finish;
	const {render,find,select,data,commands}=await dispatchHarness({post:()=>new Promise(resolve=>{finish=resolve;})});
	const main=()=>find(render(),'Composer').props;
	main().onMode('task');
	main().onDraft('检查报表');
	main().onDefinition('首份报告');
	main().onQaRequired(true);
	main().onQaChecklist('核对列数');
	const sent=main().onSend();
	assert.equal(commands[0].type,'task.create');
	main().onDraft('');
	main().onDraft('检查报表');
	main().onQaChecklist('核对汇总');
	await select(data.projects[1]);
	main().onDraft('另一项目内容');
	finish({ok:true,json:async()=>({})});
	await sent;
	assert.equal(main().draft,'另一项目内容');
	await select(data.projects[0]);
	assert.equal(main().draft,'检查报表');
	assert.equal(main().definition,'');
	assert.equal(main().qaChecklist,'核对汇总');
});

test('回复和返工回执按项目与任务隔离，只推进原卡的草稿基线，失败可重试',async()=>{
	let finish;
	const {render,find,data,select,commands}=await dispatchHarness({post:()=>new Promise(resolve=>{finish=resolve;})});
	const open=index=>{find(render(),'TeamPulse').props.onOpen(data.tasks[index]);render();};
	const thread=()=>find(render(),'ThreadPanel').props;
	open(0);
	thread().onReplyChange('首条回复');
	const sent=thread().onReplySend();
	assert.equal(commands[0].payload.baseSeq,2);
	thread().onReplyChange('同卡下一条');
	await select(data.projects[1]);
	open(0);
	assert.equal(thread().reply,'');
	thread().onReplyChange('另一项目同编号');
	finish({ok:true,json:async()=>({entry:{seq:3}})});
	await sent;
	assert.equal(thread().reply,'另一项目同编号');
	assert.equal(thread().replyBase,2);
	assert.equal(thread().note,'');
	await select(data.projects[0]);
	open(0);
	assert.equal(thread().reply,'同卡下一条');
	assert.equal(thread().replyBase,3);
	const failed=thread().onReplySend();
	finish({ok:false,json:async()=>({error:{message:'请重试'}})});
	await failed;
	assert.equal(thread().reply,'同卡下一条');
	const retry=thread().onReplySend();
	thread().onClose();
	assert.equal(find(render(),'ThreadPanel'),undefined);
	finish({ok:true,json:async()=>({entry:{seq:4}})});
	await retry;
	open(0);
	assert.equal(thread().reply,'');
	assert.equal(thread().replyBase,4);
	open(1);
	thread().onReplyChange('退回理由');
	const changes=thread().onChanges();
	thread().onReplyChange('还未发出的说明');
	await thread().onChanges();
	assert.equal(commands.length,4);
	assert.equal(commands[3].payload.note,'退回理由');
	finish({ok:true,json:async()=>({})});
	await changes;
	assert.equal(thread().reply,'还未发出的说明');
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
	assert.ok(editor().ref && 'current' in editor().ref);
	assert.ok(find(panel(),editor()['aria-describedby']));
	for (const composition of [{nativeEvent:{isComposing:true}},{keyCode:229}]) {
		editor().onKeyDown({key:'Enter',ctrlKey:true,...composition,preventDefault:()=>assert.fail('输入法应保留确认键')});
	}
	assert.equal(commands.length,0,'输入法确认文字不能派单');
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
		accepted: 1, sampleSize: 0, medianMinutes: null, cycleSamples: 0, metricTasks: { accepted: ['t3'] }, evidenceTaskIds: ['t3', 'removed'],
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
	const activations = [];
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
					activations.push(command.payload.memberId);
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
					usage:{project:{steps:1,input:9,output:3,total:12},unassigned:{steps:0,output:0,total:0},reasons:{},bySession:{project:[{sessionId:'delivered',steps:1,total:12}]}},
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
		return { Button: 'button', Modal: 'dsh-modal', StateDot: 'dsh-state-dot', Tag: 'dsh-tag', MarkdownText: 'dsh-markdown', useModalLayer() {} };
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
	assert.equal(byClass(tree1, 'at-window').length, 1, 'loading respects the window controls');

	// Let the async bootstrap fetch resolve, then re-render with data.
	await new Promise((resolve) => setTimeout(resolve, 20));
	console.log('WORKBENCH SLOTS before pass2:', JSON.stringify(React.__debugSlots('Workbench')));

	// Pass 2/3: data-backed renders — StreamMessage, TeamPulse, board cards,
	// inbox rows, pending queue, event history all evaluate now.
	const tree2 = mainRender();
	assert.ok(tree2, 're-render must return an element tree');
	assert.equal(byClass(byClass(tree2, 'at-window')[0], 'at-root').length, 1, 'panels stay inside the safe area after bootstrap');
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
	const pinned=byClass(tree3,'at-project-action');
	assert.deepEqual(pinned.map(node=>node.props.title),['agentTeam.pmoHint','agentTeam.runStateHint']);
	assert.ok(pinned.every(node=>node.props['aria-description']===node.props.title));
	byClass(tree3, 'at-project-controls')[0].props.onClick();
	const guide = byClass(mainRender(), 'at-project-dialog')[0];
	const actions = byClass(guide, 'at-project-action');
	assert.equal(actions.length, 7);
	assert.deepEqual(actions.map(b=>b.props['aria-pressed']), [undefined,true,false,undefined,true,undefined,undefined]);
	for (const action of actions) {
		assert.equal(action.type, 'button');
		assert.equal(action.children.flat()[0].type, 'Ico');
		assert.ok(action.props['aria-description']);
	}
	assert.deepEqual(actions.map(b=>b.props['aria-description']), ['workspaceChangeHint','pmoHint','compactEnable','backgroundWorkHint',
		'runStateHint','handoffHint','archiveHint'].map(k=>'agentTeam.'+k));
	assert.deepEqual(byClass(guide, 'at-action-hint').map(n=>n.children[0]), actions.map(b=>b.props['aria-description']));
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
	assert.deepEqual(openedSessions, []);
	assert.equal(byClass(mainRender(),'at-memberchat').length,1);
	byClass(mainRender(),'at-memberoriginal')[0].props.onClick();
	assert.deepEqual(openedSessions,['session-a1'],'only the explicit external action opens DSH');
	assert.equal(byClass(mainRender(), 'at-modal').length, 0);
	assert.equal(moreButton.props['aria-label'], 'agentTeam.memberProfileTitleName');
	moreButton.props.onClick();
	assert.deepEqual(openedSessions, ['session-a1'], 'more actions must not open the session');
	const profile = memberProfile();
	assert.ok(profile, 'more actions opens the member profile');
	closeMemberProfile(profile);
	assert.equal(byClass(mainRender(), 'at-modal').length, 0);
	const newSessionButton = byClass(byClass(tree3, 'at-agent')[1], 'at-agentmain')[0];
	await newSessionButton.props.onClick();
	assert.deepEqual(openedSessions, ['session-a1']);
	assert.deepEqual(activations, [], 'browsing a member must not wake it or send an introduction');
	assert.equal(byClass(mainRender(),'at-memberoriginal').length,0);
	byClass(mainRender(),'at-memberviewhead')[0].children[0].props.onClick();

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
	const picker=()=>byClass(mainRender(),'at-slicepicker')[0];
	picker().props.onChange({target:{value:'blocked'}});
	assert.deepEqual(taskTitles(),['#4 等待迁移验收']);
	assert.equal(sliceButton('blocked').props['aria-pressed'],true);
	sliceButton('all').props.onClick();
	assert.equal(picker().props.value,'all');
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
	// 坐标来自完整图，缩放/拖动不必量 DOM，也不会切断分支或跨层汇合。
	const lastCard=bootstrap.tasks.find(row=>row.id==='t5');
	lastCard.blockedBy.push('t1','t4');
	lastCard.blocked=true;
	const wirePaths=()=>byClass(mapGrid(),'at-mapwires')[0].children[0].children.flat();
	const edges=()=>wirePaths().filter(path=>!path.props['data-preview']);
	const tool=action=>byClass(mainRender(),'at-maptools')[0].children.find(el=>el.props?.['data-action']===action).props.onClick();
	const key=key=>mapGrid().props.onKeyDown({key,preventDefault(){},stopPropagation(){}});
	const transform=()=>byClass(mapGrid(),'at-mapscene')[0].props.style.transform;
	assert.equal(mapGrid().props['data-edges'],5);
	assert.equal(edges().find(path=>path.props['data-wait']).props['data-count'],3);
	assert.match(edges().find(path=>path.props['data-wait']).props.d,/H\d+V\d+H\d+V\d+/,'cross-layer link uses a gutter');
	const initialTransform=transform();
	tool('in');
	assert.ok(mapGrid().props['data-zoom']>1);
	tool('reset');
	assert.equal(mapGrid().props['data-zoom'],1);
	key('ArrowRight');
	assert.notEqual(transform(),initialTransform);
	const beforeDrag=transform();
	const target={closest:()=>null,setPointerCapture(){},focus(){}};
	const pointer={button:0,pointerId:2,clientX:200,clientY:100,currentTarget:target,target};
	mapGrid().props.onPointerDown(pointer);
	mapGrid().props.onPointerMove({...pointer,clientX:300,clientY:220});
	mapGrid().props.onPointerUp(pointer);
	assert.notEqual(transform(),beforeDrag);
	let blockedClick=false;
	mapGrid().props.onClickCapture({detail:1,preventDefault(){blockedClick=true;},stopPropagation(){}});
	assert.ok(blockedClick,'dragging does not accidentally open a task');
	key('0');
	assert.equal(transform(),initialTransform);
	assert.equal(mapGrid().props['data-edges'],5);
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
	assert.equal(mapGrid().props['data-nodes'],bootstrap.tasks.length);
	assert.ok(nodes().length<60,'only cards intersecting the viewport need DOM');
	tool('fit');
	assert.equal(nodes().length,0,'zoomed-out overview uses vector thumbnails');
	assert.equal(wirePaths().filter(path=>path.props['data-preview']).reduce((sum,path)=>sum+path.props['data-count'],0),bootstrap.tasks.length);
	assert.equal(mapGrid().props['data-edges'],4,'self-cycle still connected, missing predecessor never fabricated');
	tool('locate');
	assert.ok(nodes().some(node=>node.props['data-task-id']==='t1'));
	assert.equal(mapGrid().props['data-zoom'],1);
	bootstrap.tasks.length=originalCount;
	nodeButton(0,2);
	mainRender();
	await new Promise(resolve=>setTimeout(resolve,0));
	const replay = ()=>byClass(mainRender(),'at-replay')[0];
	assert.match(JSON.stringify(replay()),/补充证据/);
	const renderedBody = tree => byClass(tree,'at-message-body').find(row=>row.type==='div')?.children[0];
	assert.equal(renderedBody(replay())?.type,'dsh-markdown');
	assert.equal(renderedBody(replay())?.props.text,'补充证据');
	assert.doesNotMatch(JSON.stringify(replay()),/另一张卡|讨论/);
	assert.equal(byClass(replay(),'at-replaysteps')[0].children.flat().length,3);
	byClass(replay(),'at-btn')[0].props.onClick();
	assert.match(JSON.stringify(replay()),/首次提交/);
	const recordTab=key=>byClass(mainRender(),'at-recordnav')[0].children.flat().find(n=>n.props['data-records']===key);
	recordTab('discussions').props.onClick();
	const discussions = byClass(mainRender(),'at-historyitem');
	assert.deepEqual(discussions.map(n=>n.props['data-event-id']),['post']);
	assert.equal(renderedBody(discussions[0])?.type,'dsh-markdown');
	assert.equal(renderedBody(discussions[0])?.props.text,'讨论');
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
	assert.match(qaPanel, /\.irreversibleHint/);
	assert.doesNotMatch(qaPanel, /\.humanQaHint/);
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
	const inboxTab=section=>byClass(mainRender(),'at-inboxnav')[0].children[0].children.flat().find(node=>node.props['data-inbox']===section);
	assert.equal(inboxTab('unread').props['aria-pressed'],true);
	assert.equal(byClass(mainRender(),'at-inboxstale').length,1);
	assert.equal(byClass(mainRender(),'at-inboxdone').length,0);
	for (const section of ['reviews','risks','history']) {
		inboxTab(section).props.onClick();
		assert.equal(inboxTab(section).props['aria-pressed'],true);
		assert.equal(byClass(mainRender(),'at-inboxpanel')[0].props.hidden,true,'decision draft remains mounted while reviewing other sections');
	}
	assert.equal(byClass(mainRender(),'at-inboxdone').length,2);
	assert.equal(byClass(mainRender(),'at-inboxstale2').length,0,'handled decisions are never flagged as overdue');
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
		byClass(mainRender(),'at-workspace-back')[0].props.onClick();
		tabButton('board').props.onClick();
		const overview = (view='progress') => {
			tabButton('situation').props.onClick();
			find(mainRender(), n=>n.props?.['data-overview-view']===view).props.onClick();
			assert.equal(find(mainRender(), n=>n.props?.['data-overview-view']===view).props['aria-pressed'],true);
		};
		const center = () => find(mainRender(), node => node.type === 'TaskCenter').props;
		overview();
		assert.equal(byClass(mainRender(),'at-quad').length,4);
		assert.equal(byClass(mainRender(),'at-overview-flow').length,4);
		assert.equal(byClass(mainRender(),'at-overview-memberstats').length,0);
		assert.ok(!find(mainRender(), n=>n.type==='DeliveryQuality'), 'cost report loads only on request');
		find(mainRender(),n=>n.props?.['data-overview-metric']==='accepted').props.onClick();
		assert.deepEqual(Array.from(center().initialIds), ['t3']);
		overview('evidence');
		assert.equal(byClass(mainRender(),'at-overview-tile').length,1,'only existing evidence cards are listed');
		assert.equal(byClass(mainRender(),'at-quad').length,0);
		overview('collaboration');
		const stats = byClass(mainRender(), 'at-overview-memberstats')[0].children.flat();
		assert.deepEqual(Array.from(stats, node => node.type), ['button', 'button', 'span']);
		stats[0].props.onClick();
		assert.deepEqual(Array.from(center().initialIds), ['t2']);
		assert.match(center().initialLabel, /墨渊/);
		bootstrap.overview.memberTasks.a2.active = [];
		assert.deepEqual(Array.from(center().initialIds), [], 'an empty live slice does not broaden to all tasks');
		bootstrap.overview.memberTasks.a2.active = ['t2'];
		overview('quality');
		await new Promise(resolve => setTimeout(resolve, 0));
		const quality = find(mainRender(), node => node.type === 'DeliveryQuality');
		const tiles = byClass(quality, 'at-overview-tile');
		const usageTable = JSON.stringify(byClass(quality,'at-project-usage')[0]);
		assert.doesNotMatch(usageTable,/NaN%/, 'unreported input cannot define an unassigned share');
		assert.match(usageTable,/0\.0%/, 'a measured zero is a valid unassigned share');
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
		overview('collaboration');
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
		assert.equal(byClass(mainRender(), 'at-inboxtitle').length, 2,'clearing the decision scope shows all unread items, including other projects');
		bootstrap.inbox.pop();
		button(mainRender(),'teamManagement').props.onClick();
		byClass(mainRender(),'at-tab').find(node=>node.props['data-section']==='people').props.onClick();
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
	assert.equal(find(teamPage,node=>node.type==='select'),null,'project switching uses the shared sidebar or mobile menu');
	assert.equal(byClass(teamPage,'at-agentfail').length,1,'each failed agent has a single visible failure label');
	const teamMemberRow = byClass(teamPage, 'at-agent')[0];
	byClass(teamMemberRow, 'at-agent-work')[0].props.onClick({});
	assert.equal(byClass(mainRender(), 'at-membertask').length, 1, 'one card for owner and assignee together');
	byClass(mainRender(), 'at-memberviewhead')[0].children[0].props.onClick();
	assert.ok(find(mainRender(), node => node.type === 'TeamManagementPage'), 'member back returns to the team page');
	await byClass(teamMemberRow, 'at-agentmain')[0].props.onClick();
	assert.deepEqual(openedSessions, ['session-a1'], 'the team page stays inside the plugin too');
	assert.ok(byClass(mainRender(),'at-memberchat').length);
	byClass(mainRender(),'at-memberviewhead')[0].children[0].props.onClick();
	byClass(teamMemberRow, 'at-agentmore')[0].props.onClick();
	const teamProfile = memberProfile();
	assert.ok(teamProfile, 'existing profile entry is available from the team page');
	closeMemberProfile(teamProfile);
	assert.equal(button(teamPage,'teamCompose'),null,'preset controls are scoped to their tab');
	const teamTab = section=>byClass(mainRender(),'at-tab').find(node=>node.props['data-section']===section);
	teamTab('presets').props.onClick();
	await new Promise(resolve=>setImmediate(resolve));
	const presets = find(mainRender(),node=>node.type==='TeamManagementPage');
	assert.equal(presets.props.selectedTeam.id, 'default');
	assert.equal(byClass(presets,'at-roster').length,0);
	assert.equal(button(presets, 'teamDelete'), null, 'built-in presets cannot be deleted');
	presets.props.onSelectTeam('custom');
	assert.ok(button(find(mainRender(), (node) => node.type === 'TeamManagementPage'), 'teamDelete'));
	const composer = button(find(mainRender(), (node) => node.type === 'TeamManagementPage'), 'teamCompose');
	assert.ok(composer, 'team preset creation is reachable without opening New Project');
	composer.props.onClick();
	const renderedComposer = find(mainRender(), (node) => node.type === 'TeamComposer');
	assert.ok(renderedComposer, 'existing team composer is reused');
	renderedComposer.props.onCancel();
	teamTab('members').props.onClick();
	const selector = find(mainRender(), node=>node.type==='ProjectRow' && node.props.project.id==='prj_other');
	byClass(selector,'at-prow')[0].props.onClick();
	const switching = find(mainRender(), (node) => node.type === 'TeamManagementPage');
	assert.ok(switching.props.switching);
	assert.equal(button(switching, 'addAgent'), null, 'no stale member editing is offered while switching');
	await new Promise((resolve) => setTimeout(resolve, 20));
	const other = find(mainRender(), (node) => node.type === 'TeamManagementPage');
	assert.equal(other.props.project.id, 'prj_other', 'project switch stays on team management');
	assert.deepEqual(Array.from(other.props.agents, (member) => member.id), ['a3'], 'new project gets only its own roster');
});
