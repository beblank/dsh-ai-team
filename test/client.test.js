import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

test('workbench leaves sidebar ownership to DSH and separates macOS controls from its content', async () => {
	const source = await readFile(new URL('../client.js', import.meta.url), 'utf8');
	assert.doesNotMatch(source, /\btoggleSidebar\b/, 'opening, resizing and leaving must not drive the host sidebar');
	const selector = 'html[data-platform="darwin"] :is([data-sidebar-collapsed], [data-sidebar-drawer]) .at-window';
	const [base, frame, strip] = source.split(selector);
	assert.match(base, /\.at-window\s*\{\s*display:contents/);
	assert.match(frame, /grid-template:\s*var\(--dsh-frame-top-clearance, 48px\) minmax\(0, 1fr\)/);
	assert.ok(strip.startsWith('::before'));
	assert.match(strip, /margin-inline-start:\s*var\(--dsh-frame-leading-clearance, 0px\)/);
	assert.match(strip, /-webkit-app-region:\s*drag/);
});

test('workspace header prioritizes the project title over workspace path and controls', async () => {
	const source = await readFile(new URL('../client.js', import.meta.url), 'utf8');
	const header = source.match(/\.at-project-title\s*\{([^}]+)\}/)?.[1];
	const title = source.match(/\.at-project-title \.at-title\s*\{([^}]+)\}/)?.[1];
	const path = source.match(/\.at-project-title \.at-workspacepath\s*\{([^}]+)\}/)?.[1];
	assert.match(header, /flex-wrap:\s*wrap/);
	assert.match(title, /flex:\s*none/);
	assert.match(title, /max-inline-size:\s*100%/);
	assert.match(path, /flex:\s*1 1 0\s*;/);
});

test('project conversation and composer use the same available width without widening other composers', async () => {
	const source = await readFile(new URL('../client.js', import.meta.url), 'utf8');
	assert.match(source, /#at-panel-main > \.at-streaminner,\s*#at-panel-main ~ \.at-composer > \.at-composerinner\s*\{\s*max-width:\s*none;/);
	const defaultComposer = source.match(/^\s*\.at-composerinner\s*\{([^}]+)\}/m)?.[1];
	assert.match(defaultComposer, /\bmax-width:\s*760px/);
	const onboard = source.match(/\.at-onboard\s*\{([^}]+)\}/)?.[1];
	assert.doesNotMatch(onboard, /(?:^|[;\s])(?:max-)?(?:width|inline-size)\s*:/);
	const pulse = source.match(/\.at-teampulse\s*\{([^}]+)\}/)?.[1];
	assert.match(pulse, /(?:^|[;\s])width:\s*100%/);
	assert.doesNotMatch(pulse, /\bmax-(?:width|inline-size)\s*:/);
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

	assert.equal(captured.id, '@beblank/dsh-ai-team-english');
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
