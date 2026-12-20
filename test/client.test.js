import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

test('wide workbench borrows host sidebar space once and respects subsequent user toggles', async () => {
	const source = await readFile(new URL('../client.js', import.meta.url), 'utf8');
	const setup = ({ width=1366, active='ai-team', collapsed=false }={}) => {
		let frameCallback, listener, toggles=0;
		const records=[];
		const layout={
			panelInfo:{getSnapshot:()=>({activePanelId:active})},
			toggleSidebar(){
				records.push({oldValue:collapsed ? '' : null});
				collapsed=!collapsed;
				toggles++;
			},
		};
		const frame={hasAttribute:()=>collapsed,isConnected:true};
		const enter=vm.runInNewContext(source.slice(source.indexOf('function enterWorkspace('), source.indexOf('function Workbench('))+'; enterWorkspace',{
			window:{innerWidth:width},
			requestAnimationFrame(cb){frameCallback=cb;return 1;},
			cancelAnimationFrame(){frameCallback=undefined;},
			MutationObserver:class {
				constructor(callback){listener=callback;}
				observe(target,options){assert.equal(target,frame);assert.equal(options.attributeOldValue,true);}
				takeRecords(){return records.splice(0);}
				disconnect(){listener=null;}
			},
		});
		const leave=enter({get:()=>layout},{isConnected:true,closest:()=>({closest:()=>frame})});
		return {leave,frame:()=>frameCallback?.(),flush:()=>listener?.(records.splice(0)),
			toggle:()=>layout.toggleSidebar(),read:()=>[collapsed,toggles]};
	};
	for(const options of [{width:720},{collapsed:true},{active:'chat'}]){
		const ui=setup(options);
		ui.frame();ui.leave();
		assert.equal(ui.read()[1],0);
	}
	const cancelled=setup();
	cancelled.leave();cancelled.frame();
	assert.deepEqual(cancelled.read(),[false,0]);
	const normal=setup();
	normal.frame();normal.flush();
	assert.deepEqual(normal.read(),[true,1]);
	normal.leave();
	assert.deepEqual(normal.read(),[false,2]);
	for(const flush of [true,false]){
		const manual=setup();
		manual.frame();manual.toggle();manual.toggle();
		if(flush) manual.flush();
		manual.leave();
		assert.deepEqual(manual.read(),[true,3]);
	}
});

test('client source contains the situation (four-quadrant) view', async () => {
	const source = await readFile(new URL('../client.js', import.meta.url), 'utf8');
	assert.match(source, /tabSituation/);
	assert.match(source, /function Situation/);
	assert.match(source, /function QuadrantCard/);
	assert.match(source, /'situation'/);
	assert.match(source, /at-agentconfig/);
	assert.match(source, /agentDefaultModel/);
	assert.match(source, /runCommand/);
	assert.match(source, /stream\.post/);
	assert.match(source, /task\.create/);
	assert.match(source, /openAddAgent/);
	assert.match(source, /at-modalback/);
	assert.match(source, /addAgentTitle/);
	assert.match(source, /memberPrompt/);
	assert.match(source, /mPrompt/);
	assert.match(source, /member\.profile\.update/);
	assert.match(source, /member\.leave/);
	assert.match(source, /member\.takeover/);
	assert.match(source, /member\.config\.update/);
	assert.match(source, /member\.note/);
	assert.match(source, /retryProfile/);
	assert.match(source, /qaRequired/);
	assert.match(source, /thread\.post/);
	assert.match(source, /task\.accept/);
	assert.match(source, /request_changes/);
	assert.match(source, /inbox\.ack/);
	assert.match(source, /inboxAcked/);
	assert.match(source, /task\.follow/);
	assert.match(source, /member\.message/);
	assert.match(source, /task\.reassign/);
	assert.match(source, /task\.cancel/);
	assert.match(source, /task\.reopen/);
	assert.match(source, /task\.delete/);
	assert.match(source, /leftTeamHanded/);
	assert.match(source, /talentPoolCount/);
});

test('client factory registers the sidebar, workbench and session header entries', async () => {
	const source = await readFile(new URL('../client.js', import.meta.url), 'utf8');
	let captured;
	const styleTags = [];
	const sandbox = {
		window: {
			__ModuleLoader__: {
				load(definition) {
					captured = definition;
				},
			},
		},
		document: {
			createElement() {
				const node = { dataset: {}, textContent: '', remove() {} };
				styleTags.push(node);
				return node;
			},
			head: { append() {} },
		},
		console: { log() {}, error() {} },
		fetch: async () => {
			throw new Error('not used in this smoke test');
		},
	};
	vm.runInNewContext(source, sandbox, { filename: 'client.js' });

	assert.equal(captured.id, '@suifei/dsh-ai-team');
	assert.equal(typeof captured.factory, 'function');

	class Component {}
	const React = {
		createElement() {
			return { type: 'stub' };
		},
		Component,
		useState: (value) => [value, () => {}],
		useEffect: () => {},
	};
	const mod = captured.factory((specifier) => {
		if (specifier === '@deepseek-ai/dsh-client-ui-primitives/client') return {};
		assert.equal(specifier, 'react');
		return React;
	});
	assert.deepEqual([...mod.inject], ['slots', 'locale']);
	assert.equal(typeof mod.apply, 'function');

	const calls = [];
	const ctx = {
		effect(fn) {
			fn();
		},
		locale: {
			register(namespace) {
				calls.push(['locale', namespace]);
			},
			bind(namespace) {
				return (key) => namespace + '.' + key;
			},
		},
		slots: {
			inject(name, install) {
				calls.push(['inject', name]);
				install();
			},
			register(options) {
				calls.push(['register', options.name, options.key ?? options.id]);
				return () => {};
			},
		},
	};
	mod.apply(ctx);

	assert.ok(calls.some((call) => call[0] === 'locale' && call[1] === 'agentTeam'));
	assert.ok(calls.some((call) => call[0] === 'register' && call[1] === 'sidebar.panellist' && call[2] === 'ai-team'));
	assert.ok(calls.some((call) => call[0] === 'register' && call[1] === 'main' && call[2] === 'ai-team'));
	assert.ok(calls.some((call) => call[0] === 'register' && call[1] === 'conversation.session.header.actions' && call[2] === 'ai-team-board'));
	assert.equal(styleTags.length, 1);
});
