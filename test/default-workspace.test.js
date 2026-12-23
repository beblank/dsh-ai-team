import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { resolveDefaultWorkspace, WORKSPACE_SUBDIR } from '../lib/host/default-workspace.js';

test('an explicitly configured directory wins', (t) => {
	const root = mkdtempSync(join(tmpdir(), 'aiteam-ws-'));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	assert.equal(resolveDefaultWorkspace({ configured: root, cwd: tmpdir(), home: tmpdir() }), root);
});

test('the plugin data directory is never used as the default workspace', (t) => {
	const root = mkdtempSync(join(tmpdir(), 'aiteam-ws2-'));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const dataDir = join(root, 'data');
	mkdirSync(dataDir);
	// cwd is the data directory -> skip it and fall back to home/works
	assert.equal(resolveDefaultWorkspace({ cwd: dataDir, home: root, dataDir }), join(root, WORKSPACE_SUBDIR));
});

test('automatically detected Windows system directories are skipped', () => {
	const out = resolveDefaultWorkspace({ cwd: 'C:\\Windows', home: 'C:\\Windows\\System32', dataDir: '' });
	// System directories cannot be used as a workspace; the fallback is still a subdirectory of home (here home itself is also a system path,
	// but the subdirectory does not match SYSTEM_DIR — it only rejects an explicit/detected cwd).
	assert.equal(out, join('C:\\Windows\\System32', WORKSPACE_SUBDIR));
});

test('an empty result is returned when nothing usable exists', () => {
	assert.equal(resolveDefaultWorkspace({ configured: 'Z:\\nope\\definitely-missing', cwd: '', home: '' }), '');
});

test('the whole ~/.dsh tree is excluded (the desktop cwd is the profile dir)', (t) => {
	// Real incident: the desktop launcher's cwd is `...\.dsh\profiles\desktop`, which is not the plugin data
	// directory (`...\.dsh\ai-team\desktop`), so it was suggested as a "workspace".
	const root = mkdtempSync(join(tmpdir(), 'aiteam-ws3-'));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const dshHomeDir = join(root, 'dsh');
	const profile = join(dshHomeDir, 'profiles', 'desktop');
	const dataDir = join(dshHomeDir, 'ai-team', 'desktop');
	const home = join(root, 'home');
	for (const dir of [profile, dataDir, home]) mkdirSync(dir, { recursive: true });

	assert.equal(
		resolveDefaultWorkspace({ cwd: profile, home, dataDir, excludeRoots: [dshHomeDir] }),
		join(home, WORKSPACE_SUBDIR),
		'the profile dir is skipped; the suggestion is home/works',
	);
	// When even the suggestion falls inside an excluded tree (home is ~/.dsh), do not fall back.
	assert.equal(
		resolveDefaultWorkspace({ cwd: profile, home: dshHomeDir, dataDir, excludeRoots: [dshHomeDir] }),
		'',
		'nothing inside ~/.dsh may be suggested, not even home/works',
	);
});

test('the suggestion is always a subdirectory of home, never the home root', (t) => {	// User ruling: the home directory root itself cannot be the workspace; it must be `~/works`.
	const root = mkdtempSync(join(tmpdir(), 'aiteam-ws4-'));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const home = join(root, 'SuiFei');
	mkdirSync(home);
	const out = resolveDefaultWorkspace({ cwd: '', home, dataDir: join(root, 'data') });
	assert.equal(out, join(home, WORKSPACE_SUBDIR));
	assert.notEqual(out, home);
	// Cross-platform: the separator follows the platform; do not hardcode a backslash.
	assert.equal(out, home + sep + WORKSPACE_SUBDIR);
});

test('a relocated DSH_HOME still cannot make the real profile dir a suggestion', (t) => {
	// Fixtures/isolated instances point DSH_HOME at a temp directory, so dshHome() no longer covers the real
	// `~/.dsh`. The caller therefore excludes both — otherwise the desktop profile directory would again be suggested.
	const root = mkdtempSync(join(tmpdir(), 'aiteam-ws5-'));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const home = join(root, 'home');
	const realDsh = join(home, '.dsh');
	const relocated = join(root, 'dsh-isolated');
	const profile = join(realDsh, 'profiles', 'desktop');
	for (const dir of [profile, relocated]) mkdirSync(dir, { recursive: true });

	assert.equal(
		resolveDefaultWorkspace({ cwd: profile, home, dataDir: join(relocated, 'ai-team'), excludeRoots: [relocated, realDsh] }),
		join(home, WORKSPACE_SUBDIR),
	);
	// Excluding only the relocated root still selects the real profile directory — the exact case this test guards against.
	assert.equal(
		resolveDefaultWorkspace({ cwd: profile, home, dataDir: join(relocated, 'ai-team'), excludeRoots: [relocated] }),
		profile,
	);
});

test('a UNC cwd from the launcher is not suggested as the workspace', (t) => {
	// Real run: the desktop app was launched from a WSL directory with cwd `\\wsl.localhost\Ubuntu-26.04\home\suifei`,
	// which was suggested as a "workspace"; it is neither a project directory nor reliable for member tools on UNC.
	const root = mkdtempSync(join(tmpdir(), 'aiteam-ws-unc-'));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const home = join(root, 'home');
	mkdirSync(home, { recursive: true });
	const unc = '\\\\wsl.localhost\\Ubuntu-26.04\\home\\suifei';
	// exists injection simulates "the UNC directory is actually reachable" (a UNC path cannot be created in the sandbox).
	assert.equal(
		resolveDefaultWorkspace({ cwd: unc, home, dataDir: join(root, 'd'), exists: () => true }),
		join(home, WORKSPACE_SUBDIR),
		'an existing UNC cwd is skipped in favour of ~/works',
	);
	// Explicit configuration is not subject to the UNC rule: use it as given by the user.
	assert.equal(
		resolveDefaultWorkspace({ configured: unc, cwd: home, home, dataDir: join(root, 'd'), exists: () => true }),
		unc,
	);
	// An ordinary cwd still takes priority over ~/works.
	assert.equal(resolveDefaultWorkspace({ cwd: home, home, dataDir: join(root, 'd'), exists: () => true }), home);
});
