import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
const start = source.indexOf('async function pickWorkspacePath()');
const end = source.indexOf('async function saveWorkspace()', start);
assert.ok(start >= 0 && end > start, 'project picker handlers must exist');

for (const [action, name] of [['pickNewWorkspace', 'new project'], ['pickProjectWorkspace', 'edit project']]) {
	function setup(service, error = 'previous-error', useContextGetter = true) {
		const draft = { path: 'D:/manual', error };
		let browser;
		const setPath = (value) => { draft.path = value; };
		const setError = (value) => { draft.error = typeof value === 'function' ? value(draft.error) : value; };
		const inactiveSetter = () => assert.fail('picker wrote to the other form');
		const isNew = action === 'pickNewWorkspace';
		const pick = runInNewContext(source.slice(start, end) + '\n' + action, {
			ctx: useContextGetter ? { get: () => service } : { uiWorkspace: service },
			t: (key) => key,
			setNWorkspace: isNew ? setPath : inactiveSetter,
			setWorkspaceDraft: isNew ? inactiveSetter : setPath,
			setNError: isNew ? setError : inactiveSetter,
			setWorkspaceError: isNew ? inactiveSetter : setError,
			nWorkspace: draft.path,
			workspaceDraft: draft.path,
			workspacePickRequest: { current: 0 },
			setWorkspacePicker: (next) => { browser = next; },
		});
		return { draft, pick, browser: () => browser };
	}

	test(name + ': native selection replaces draft and clears an earlier picker error', async () => {
		const { draft, pick } = setup({ pickDirectory: async () => 'D:/selected' }, 'workspacePickUnavailable', false);
		await pick();
		assert.deepEqual(draft, { path: 'D:/selected', error: '' });
	});

	test(name + ': cancel changes neither the typed path nor the existing error', async () => {
		const { draft, pick } = setup({ pickDirectory: async () => null });
		await pick();
		assert.deepEqual(draft, { path: 'D:/manual', error: 'previous-error' });
	});

	test(name + ': unavailable picker preserves manual path and distinguishes host mismatch', async () => {
		const failures = [
			undefined,
			{ pickDirectory: async () => { throw Object.assign(new Error('different wording'), { code: 'directory-picker/unavailable' }); } },
			{ pickDirectory: async () => { throw new Error('directory picker failed: directoryPicker.pick needs the native capability; the composed picker serves "browse"'); } },
		];
		for (const service of failures) {
			const { draft, pick } = setup(service);
			await pick();
			assert.deepEqual(draft, { path: 'D:/manual', error: 'workspacePickUnavailable' });
		}
	});

	test(name + ': an actual picker error keeps the generic fallback', async () => {
		const { draft, pick } = setup({ pickDirectory: async () => { throw new Error('directory picker failed: native chooser timed out'); } });
		await pick();
		assert.deepEqual(draft, { path: 'D:/manual', error: 'workspacePickFailed' });
	});

	test(name + ': browse-only host offers the directory list and commits only an explicit selection', async () => {
		const service = {
			pickDirectory: async () => { throw new Error('directory picker failed: directoryPicker.pick needs the native capability; the composed picker serves "browse"'); },
			listDirectory: async () => assert.fail('the browser owns listing requests'),
		};
		const { draft, pick, browser } = setup(service, 'workspacePickUnavailable');
		await pick();
		assert.equal(browser()?.service, service);
		assert.equal(browser().initialPath, 'D:/manual');
		assert.deepEqual(draft, { path: 'D:/manual', error: 'workspacePickUnavailable' });
		browser().onPick('D:/browsed');
		assert.deepEqual(draft, { path: 'D:/browsed', error: '' });
	});
}

function directoryBrowser(service) {
	const parent = 'D:/selected parent';
	const state = [{ path: parent }, { path: parent, entries: [], crumbs: [] }, '', false];
	const refs = [];
	const pickedPaths = [];
	let stateCursor, refCursor, collectEffects;
	const cleanups = [];
	const controls = source.slice(source.indexOf('// <form-controls>'), source.indexOf('// </form-controls>'));
	const Browser = runInNewContext(controls + '\n' + source.slice(
		source.indexOf('function WorkspaceDirectoryBrowser('), source.indexOf('const emptyBlueprintOpportunity'),
	) + '\nWorkspaceDirectoryBrowser', {
		h: (type, props, ...elements) => ({ type, props, elements }), ModalBack: 'backdrop',
		document: { activeElement: null }, tf: (t, key, values) => key + ': ' + values.message,
		React: {
			useState(initial) {
				const position = stateCursor++;
				if (state.length <= position) state.push(initial);
				return [state[position], (value) => { state[position] = value; }];
			},
			useRef(initial) {
				const position = refCursor++;
				return refs[position] ??= { current: initial };
			},
			useEffect(effect) {
				if (collectEffects) cleanups.push(effect());
				collectEffects = false;
			},
		},
	});
	function render() {
		stateCursor = 0;
		refCursor = 0;
		collectEffects = cleanups.length === 0;
		return Browser({ t: (key) => key, service, onPick: (path) => pickedPaths.push(path), onClose() {} });
	}
	function find(node, predicate) {
		if (node === null || typeof node !== 'object') return undefined;
		if (predicate(node)) return node;
		return node.elements.flat().map((child) => find(child, predicate)).find(Boolean);
	}
	const button = (key) => find(render(), (node) => node.type === 'button' && node.elements[0] === key);
	const input = () => find(render(), (node) => node.type === 'input');
	const submit = () => find(render(), (node) => node.type === 'form').props.onSubmit({ preventDefault() {} });
	const alert = () => find(render(), (node) => node.props?.role === 'alert');
	return { parent, pickedPaths, button, input, submit, alert, unmount: () => cleanups.forEach((cleanup) => cleanup?.()) };
}

test('browse mode only offers folder creation when the host supports it', () => {
	const picker = directoryBrowser({ listDirectory() {} });
	assert.equal(picker.button('workspaceNewFolder'), undefined);
	assert.equal(picker.button('workspaceBrowseChoose').props.disabled, false);
});

test('folder creation delegates once to the displayed parent and ignores a late result on unmount', async () => {
	const calls = [];
	const { promise, resolve } = Promise.withResolvers();
	const picker = directoryBrowser({ createDirectory: (...args) => { calls.push(args); return promise; } });
	picker.button('workspaceNewFolder').props.onClick();
	picker.input().props.onChange({ target: { value: '  New folder  ' } });
	picker.button('workspaceCancelFolder').props.onClick();
	assert.deepEqual(calls, []);
	picker.button('workspaceNewFolder').props.onClick();
	picker.input().props.onChange({ target: { value: '  New folder  ' } });
	const pending = picker.submit();
	await picker.submit();
	assert.deepEqual(calls, [[picker.parent, 'New folder']]);
	picker.unmount();
	resolve(picker.parent + '/New folder');
	await pending;
	assert.deepEqual(picker.pickedPaths, []);
});

test('a directory creation error preserves the name and allows retry', async () => {
	const calls = [];
	const picker = directoryBrowser({
		async createDirectory(path, name) {
			calls.push(name);
			if (calls.length === 1) throw new Error('permission denied');
			return path + '/' + name;
		},
	});
	picker.button('workspaceNewFolder').props.onClick();
	picker.input().props.onChange({ target: { value: 'first folder' } });
	await picker.submit();
	assert.equal(picker.input().props.value, 'first folder');
	assert.deepEqual(picker.alert().elements, ['workspaceCreateFolderError: permission denied']);
	assert.deepEqual(picker.pickedPaths, []);
	picker.input().props.onChange({ target: { value: 'retry folder' } });
	await picker.submit();
	assert.deepEqual(calls, ['first folder', 'retry folder']);
	assert.deepEqual(picker.pickedPaths, [picker.parent + '/retry folder']);
});
