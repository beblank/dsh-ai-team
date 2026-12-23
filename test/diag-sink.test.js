/**
 * End-to-end verification of 0.4.54: do failures in **library modules** (which cannot get diag instances) really land in the diagnostic log?
 *
 * Previously only the shared sink itself was unit-tested (mock sink); we did not verify "after the plugin installs the sink, a real library failure
 * is written as a `.fail` row and persisted." Here we create a corrupt path for `ProjectRegistry.load`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { apply } from '../index.js';

test('a corrupt projects.json lands in the diagnostic log as registry.corrupt.fail', async (t) => {
	const root = await mkdtemp(join(tmpdir(), 'ai-team-diag-'));
	// Diagnostic logger writes are queued serially and may still be flushing after the test ends: deleting the temp directory must allow
	// retries; otherwise it fails with ENOTEMPTY (this is fixture cleanup, not product behavior).
	t.after(async () => {
		for (let attempt = 0; attempt < 5; attempt += 1) {
			try { await rm(root, { recursive: true, force: true }); return; } catch { await new Promise((resolve) => setTimeout(resolve, 50)); }
		}
	});
	const previousHome = process.env.DSH_HOME;
	const previousProfile = process.env.DSH_PROFILE;
	process.env.DSH_HOME = root;
	process.env.DSH_PROFILE = 'diagtest';
	t.after(() => {
		process.env.DSH_HOME = previousHome;
		process.env.DSH_PROFILE = previousProfile;
	});
	// Pre-seed a corrupt projects.json: ProjectRegistry.load renames it aside and logs to console.error.
	const dataDir = join(root, 'ai-team', 'diagtest');
	await mkdir(dataDir, { recursive: true });
	await writeFile(join(dataDir, 'projects.json'), '{ this is not json', 'utf8');

	const routes = [];
	let disposeEffect = null;
	const ctx = {
		effect(fn) { disposeEffect = fn(); },
		on() { return () => {}; },
		get(id) {
			if (id === 'connection') return { requestRejection: () => undefined };
			if (id === 'webServer') return { register(route) { routes.push(route); return () => {}; } };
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
	const diagDir = join(root, 'diag');
	let server = null;
	try {
		// Mute library modules' console output (we verify persistence to disk, not the terminal).
		const realWarn = console.warn;
		const realError = console.error;
		console.warn = () => {};
		console.error = () => {};
		t.after(() => {
			console.warn = realWarn;
			console.error = realError;
		});
		apply(ctx, { diagLogDir: diagDir, diagLevel: 'full' });
		const route = routes[0];
		assert.ok(route, 'workbench route must be registered');
		server = createServer((req, res) => route.handler(req, res));
		await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
		// Trigger bootstrap once to ensure boot finished and diagnostic rows are queued for persistence.
		const { port } = server.address();
		const response = await fetch(`http://127.0.0.1:${port}/ai-team/api/health`);
		assert.equal(response.status, 200);

		let rows = [];
		for (let attempt = 0; attempt < 40; attempt += 1) {
			const files = await readdir(diagDir).catch(() => []);
			const jsonl = files.filter((name) => name.endsWith('.jsonl'));
			if (jsonl.length > 0) {
				const text = await readFile(join(diagDir, jsonl[0]), 'utf8');
				rows = text.split('\n').filter(Boolean).map((line) => { try { return JSON.parse(line); } catch { return null; } }).filter(Boolean);
				if (rows.some((row) => row.ev === 'registry.corrupt.fail')) break;
			}
			await new Promise((resolve) => setTimeout(resolve, 50));
		}
		const corrupt = rows.find((row) => row.ev === 'registry.corrupt.fail');
		assert.ok(corrupt, `registry.corrupt.fail must be persisted; got ${JSON.stringify(rows.map((row) => row.ev))}`);
		assert.match(String(corrupt.kept ?? ''), /projects\.json/);
	} finally {
		server?.close();
		try { disposeEffect?.(); } catch { /* already disposed */ }
	}
});

async function bootRows(t, preset) {
	const root = await mkdtemp(join(tmpdir(), 'ai-team-refused-'));
	t.after(async () => {
		for (let attempt = 0; attempt < 5; attempt += 1) {
			try { await rm(root, { recursive: true, force: true }); return; } catch { await new Promise((resolve) => setTimeout(resolve, 50)); }
		}
	});
	const previousHome = process.env.DSH_HOME;
	const previousProfile = process.env.DSH_PROFILE;
	process.env.DSH_HOME = root;
	process.env.DSH_PROFILE = 'refusedtest';
	const realWarn = console.warn;
	const realError = console.error;
	console.warn = () => {};
	console.error = () => {};
	t.after(() => {
		process.env.DSH_HOME = previousHome;
		process.env.DSH_PROFILE = previousProfile;
		console.warn = realWarn;
		console.error = realError;
	});
	let disposeEffect = null;
	// Only permissions and webServer: no tools / systemPrompt / sessions / subagents — the shape of a restricted host.
	const ctx = {
		effect(fn) { disposeEffect = fn(); },
		on() { return () => {}; },
		get(id) {
			if (id === 'connection') return { requestRejection: () => undefined };
			if (id === 'webServer') return { register() { return () => {}; } };
			if (id === 'permissionPresets') {
				return {
					catalog: () => ({ defaultPreset: preset, options: [], defaultOptions: [] }),
					resolve: () => (preset === 'danger-full-access' ? { sandbox: 'danger-full-access', approval: 'never' } : { sandbox: 'workspace-write', approval: 'on-request' }),
					set: () => {},
				};
			}
			if (id === 'sandboxPolicy') return { defaultMode: preset, overrideOf: () => preset };
			return undefined;
		},
	};
	const diagDir = join(root, 'diag');
	try {
		apply(ctx, { diagLogDir: diagDir, diagLevel: 'full' });
		let rows = [];
		for (let attempt = 0; attempt < 40; attempt += 1) {
			const files = await readdir(diagDir).catch(() => []);
			const jsonl = files.filter((name) => name.endsWith('.jsonl'));
			if (jsonl.length > 0) {
				const text = await readFile(join(diagDir, jsonl[0]), 'utf8');
				rows = text.split('\n').filter(Boolean).map((line) => { try { return JSON.parse(line); } catch { return null; } }).filter(Boolean);
				if (rows.some((row) => row.ev === 'skillopt.skip.fail' || row.ev === 'boot.refused') && attempt >= 6) break;
			}
			await new Promise((resolve) => setTimeout(resolve, 50));
		}
		return rows.map((row) => row.ev);
	} finally {
		try { disposeEffect?.(); } catch { /* already disposed */ }
	}
}

test('a refused host logs boot.refused once, not the capability gaps that follow from it', async (t) => {
	// il2c 11-16: on a restricted host, every load records boot.refused + team.discipline.section.unavailable.fail
	// + skillopt.skip.fail; the last two rows derive from the same cause (42 times a day).
	const events = await bootRows(t, 'workspace-write');
	assert.ok(events.includes('boot.refused'), JSON.stringify(events));
	assert.equal(events.includes('skillopt.skip.fail'), false, JSON.stringify(events));
	assert.equal(events.includes('team.discipline.section.unavailable.fail'), false, JSON.stringify(events));
});

test('a full-access host that lacks the tool registry or prompt sections still reports it', async (t) => {
	const events = await bootRows(t, 'danger-full-access');
	assert.equal(events.includes('boot.refused'), false, JSON.stringify(events));
	assert.ok(events.includes('skillopt.skip.fail'), JSON.stringify(events));
	assert.ok(events.includes('team.discipline.section.unavailable.fail'), JSON.stringify(events));
});
