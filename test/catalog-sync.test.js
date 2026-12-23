// Talent market step 3: official online catalog sync. Uses an in-process HTTP fake mirror (npmmirror-shaped) to exercise real download, verification, persistence and routes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { tarOf } from './tar-helper.js';
import { BUNDLED_CATALOG_DIR, catalogRoots, listTalents, loadCatalog, resolveTeam } from '../lib/domain/catalog.js';
import { buildIndex, catalogMirrors, compareVersions, CATALOG_PACKAGE, clearOfficialCatalog, isCatalogPath, MIRRORS, officialStatus, sha256, syncOfficialCatalog, untar, validateIndex } from '../lib/domain/catalog-sync.js';

const PKG = CATALOG_PACKAGE;


/**
 * Fake mirror: versions = { '1.0.0': { 'path': 'content' } }. Registry routes (latest / version manifest / tgz, same shape as npmmirror and npmjs)
 * plus CDN routes (/cdn/<pkg>@<v>/<path>, same shape as jsDelivr). state.index[v] overrides the package index.json; state.badIntegrity makes the registry return a wrong integrity.
 */
async function mirrorServer(state) {
	const hits = [];
	const filesOf = (v) => {
		const files = state.versions[v];
		if (!files) return undefined;
		return state.index?.[v] ? { ...files, 'index.json': JSON.stringify(state.index[v]) } : files;
	};
	let base = '';
	const server = createServer((req, res) => {
		const url = decodeURIComponent(req.url);
		hits.push(url);
		const json = (body) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); };
		if (url === `/${PKG}/latest`) return json({ name: PKG, version: state.latest });
		const manifest = url.match(new RegExp(`^/${PKG.replace('/', '\\/')}/(\\d+\\.\\d+\\.\\d+)$`));
		if (manifest && filesOf(manifest[1])) {
			const tgz = tarOf(filesOf(manifest[1]));
			return json({ name: PKG, version: manifest[1], dist: { tarball: `${base}/tgz/${manifest[1]}.tgz`, integrity: state.badIntegrity ? 'sha512-AAAA' : 'sha512-' + createHash('sha512').update(tgz).digest('base64') } });
		}
		const tgz = url.match(/^\/tgz\/(.+)\.tgz$/);
		if (tgz && filesOf(tgz[1])) return res.end(tarOf(filesOf(tgz[1])));
		if (url === '/cdn-latest') return json({ version: state.latest });
		const cdn = url.match(/^\/cdn\/@suifei\/dsh-ai-team-catalog@([^/]+)\/(.+)$/);
		const files = cdn ? filesOf(cdn[1]) : undefined;
		if (files && cdn[2] in files) return res.end(files[cdn[2]]);
		res.statusCode = 404;
		res.end('not found');
	});
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	base = `http://127.0.0.1:${server.address().port}`;
	const cdn = { name: 'cdn', kind: 'cdn', latest: () => `${base}/cdn-latest`, file: (pkg, version, path) => `${base}/cdn/${pkg}@${version}/${path}` };
	return { base, hits, cdn, mirrors: catalogMirrors({ DSH_AI_TEAM_CATALOG_MIRROR: base }), close: () => new Promise((r) => server.close(r)) };
}

const talentYml = (name, version = '1.0.0') => `version: ${version}\nname: ${name}\nrole: Executor\nduty: executor\ncategory: Testing\npersonality: Only does testing\nskills: [drill]\n`;

/** Add index.json to a set of files (using the same buildIndex as the packaging script). */
function withIndex(dir, files, version) {
	for (const [path, content] of Object.entries(files)) {
		const full = join(dir, ...path.split('/'));
		mkdirSync(join(full, '..'), { recursive: true });
		writeFileSync(full, content);
	}
	const { index } = buildIndex(dir, { version });
	return { ...files, 'index.json': JSON.stringify(index) };
}

test('isCatalogPath only admits talent.yml / team.yml / skills markdown under talents/ and teams/', () => {
	for (const ok of ['talents/a/talent.yml', 'teams/default/team.yml', 'talents/a/skills/x/SKILL.md', 'teams/t/skills/ai-team-core/SKILL.md', 'talents/a/skills/x.md']) assert.equal(isCatalogPath(ok), true, ok);
	for (const bad of ['talents/a/team.yml', 'teams/a/talent.yml', '../x', 'talents/../a/talent.yml', 'talents/A/talent.yml', 'talents/a/skills/x/run.sh', 'talents/a/skills/x/SKILL.md/..', '/talents/a/talent.yml', 'index.json', 'talents\\a\\talent.yml']) assert.equal(isCatalogPath(bad), false, bad);
	assert.equal(compareVersions('0.4.130', '0.4.129'), 1);
	assert.equal(compareVersions('1.0.0', '1.0.0'), 0);
	assert.ok(Number.isNaN(compareVersions('x', '1.0.0')));
	assert.deepEqual(MIRRORS.map((m) => `${m.name}:${m.kind}`), ['npmmirror:registry', 'jsdelivr:cdn', 'npmjs:registry']);
	assert.equal(MIRRORS[0].manifest(PKG, '1.0.0'), `https://registry.npmmirror.com/${PKG}/1.0.0`, 'the npmmirror file API is open only to allowlisted packages (403), so fetch the whole package');
	assert.equal(MIRRORS[1].file(PKG, '1.0.0', 'teams/default/team.yml'), `https://cdn.jsdelivr.net/npm/${PKG}@1.0.0/teams/default/team.yml`);
	assert.equal(catalogMirrors({}), MIRRORS);
	assert.equal(catalogMirrors({ DSH_AI_TEAM_CATALOG_MIRROR: 'file:///etc' }), MIRRORS, 'only http(s) is accepted');
});

test('buildIndex over the repo covers every bundled talent and team file, and validateIndex rejects tampered indexes', () => {
	const { index, skipped } = buildIndex(BUNDLED_CATALOG_DIR, { version: '1.0.0' });
	const catalog = loadCatalog({ roots: [{ source: 'bundled', dir: BUNDLED_CATALOG_DIR }] });
	assert.deepEqual(skipped, []);
	assert.equal(index.files.filter((f) => f.path.endsWith('/talent.yml')).length, catalog.talents.size);
	assert.equal(index.files.filter((f) => f.path.endsWith('/team.yml')).length, catalog.teams.size);
	assert.equal(index.files.every((f) => f.sha256 === sha256(readFileSync(join(BUNDLED_CATALOG_DIR, f.path)))), true);
	const reject = (patch, re, opts = {}) => assert.throws(() => validateIndex({ ...index, ...patch }, { version: '1.0.0', ...opts }), re);
	reject({ format: 2 }, /format/);
	reject({ version: '9.9.9' }, /does not match/);
	reject({ minPlugin: '9.0.0' }, /requires plugin/, { pluginVersion: '0.4.130' });
	reject({ files: [{ path: '../evil/talent.yml', size: 1, sha256: 'a'.repeat(64) }] }, /path not allowed/);
	reject({ files: [{ path: 'talents/a/talent.yml', size: 1, sha256: 'xyz' }] }, /sha256/);
	reject({ files: [{ path: 'talents/a/talent.yml', size: 10_000_000, sha256: 'a'.repeat(64) }] }, /size/);
	reject({ files: [index.files[0], index.files[0]] }, /Duplicate/);
	reject({ files: [] }, /no file list/);
});

test('syncOfficialCatalog downloads, verifies and swaps in a version; official sits between user and bundled; bad updates keep the old version', async (t) => {
	const home = await mkdtemp(join(tmpdir(), 'ai-team-sync-'));
	const src = await mkdtemp(join(tmpdir(), 'ai-team-sync-src-'));
	const state = { latest: '1.0.0', versions: {}, index: {} };
	state.versions['1.0.0'] = withIndex(join(src, 'v1'), {
		'talents/executor/talent.yml': talentYml('Online Executor', '9.0.0'),
		'talents/executor/skills/drill/SKILL.md': '---\nname: drill\n---\nOnline version skill',
		'talents/online-only/talent.yml': talentYml('Online only'),
		'talents/old-editor/talent.yml': talentYml('Old Editor', '0.0.1'),
	}, '1.0.0');
	const mirror = await mirrorServer(state);
	t.after(async () => { await mirror.close(); await rm(home, { recursive: true, force: true }); await rm(src, { recursive: true, force: true }); });
	const sync = (opts = {}) => syncOfficialCatalog({ dshHome: home, pluginVersion: '0.4.130', mirrors: mirror.mirrors, now: () => '2026-11-18T00:00:00.000Z', ...opts });

	assert.equal(officialStatus(home), null);
	assert.deepEqual(catalogRoots({ dshHome: home }).map((r) => r.source), ['user', 'bundled']);
	const first = await sync();
	assert.deepEqual(first, { updated: true, version: '1.0.0', previous: null, files: 4, mirror: 'custom' });
	assert.deepEqual(catalogRoots({ dshHome: home }).map((r) => r.source), ['user', 'official', 'bundled']);
	assert.deepEqual(readdirSync(join(home, 'ai-team', 'catalog', 'official')).sort(), ['1.0.0', 'current.json']);
	const cat = loadCatalog({ roots: catalogRoots({ dshHome: home }) });
	assert.deepEqual([cat.talents.get('executor').source, cat.talents.get('executor').name], ['official', 'Online Executor']);
	assert.equal(cat.talents.get('online-only').source, 'official');
	assert.equal(cat.talents.get('editor').source, 'bundled', 'talents absent from the online catalog still use the bundled copy');
	assert.equal(listTalents(cat).find((x) => x.id === 'online-only').forked, false);
	// When a bundled team references an online talent, the roster uses the online one.
	assert.equal(resolveTeam(cat, 'default').team.members.find((m) => m.talent.id === 'executor').talent.source, 'official');

	// Already current: ask only for the version, download no files.
	const before = mirror.hits.length;
	assert.deepEqual(await sync(), { updated: false, version: '1.0.0', latest: '1.0.0' });
	assert.deepEqual(mirror.hits.slice(before), [`/${PKG}/latest`]);

	// One file in the new version was tampered with: sha256 mismatches, the old version stays intact and the temp directory is removed.
	state.versions['1.1.0'] = withIndex(join(src, 'v2'), { 'talents/executor/talent.yml': talentYml('New Executor', '9.1.0') }, '1.1.0');
	state.versions['1.1.0']['talents/executor/talent.yml'] = talentYml('Tampered', '9.1.0');
	state.latest = '1.1.0';
	await assert.rejects(sync(), /Verification failed: talents\/executor\/talent\.yml/);
	assert.equal(officialStatus(home).version, '1.0.0');
	assert.deepEqual(readdirSync(join(home, 'ai-team', 'catalog', 'official')).sort(), ['1.0.0', 'current.json']);

	// The index requires a newer plugin: reject; changing mirrors does not help.
	state.versions['1.2.0'] = { 'talents/executor/talent.yml': 'x' };
	state.index['1.2.0'] = { format: 1, name: PKG, version: '1.2.0', minPlugin: '9.0.0', files: [{ path: 'talents/executor/talent.yml', size: 1, sha256: sha256(Buffer.from('x')) }] };
	state.latest = '1.2.0';
	await assert.rejects(sync(), /requires plugin ≥ 9\.0\.0/);
	assert.equal(officialStatus(home).version, '1.0.0');

	// A valid new version: replaced wholesale and the old version directory removed; talents gone from the new version fall back to bundled/disappear.
	state.versions['1.1.0'] = withIndex(join(src, 'v3'), { 'talents/executor/talent.yml': talentYml('New Executor', '9.1.0') }, '1.1.0');
	state.latest = '1.1.0';
	const second = await sync();
	assert.deepEqual([second.updated, second.version, second.previous, second.files], [true, '1.1.0', '1.0.0', 1]);
	assert.deepEqual(readdirSync(join(home, 'ai-team', 'catalog', 'official')).sort(), ['1.1.0', 'current.json']);
	const cat2 = loadCatalog({ roots: catalogRoots({ dshHome: home }) });
	assert.equal(cat2.talents.get('executor').name, 'New Executor');
	assert.equal(cat2.talents.has('online-only'), false);

	// All mirrors fail: error, leave the current version intact.
	await assert.rejects(syncOfficialCatalog({ dshHome: home, pluginVersion: '0.4.130', mirrors: catalogMirrors({ DSH_AI_TEAM_CATALOG_MIRROR: 'http://127.0.0.1:1' }), timeoutMs: 2000 }), /Could not get the official catalog version/);
	assert.equal(officialStatus(home).version, '1.1.0');

	clearOfficialCatalog(home);
	assert.equal(officialStatus(home), null);
	assert.equal(loadCatalog({ roots: catalogRoots({ dshHome: home }) }).talents.get('executor').source, 'bundled');
});

test('a bundled talent newer than the stale online copy wins; user copies still shadow both and are marked edited', async (t) => {
	const home = await mkdtemp(join(tmpdir(), 'ai-team-sync-ver-'));
	t.after(() => rm(home, { recursive: true, force: true }));
	const bundledVersion = loadCatalog({ roots: [{ source: 'bundled', dir: BUNDLED_CATALOG_DIR }] }).talents.get('editor').version;
	const official = join(home, 'ai-team', 'catalog', 'official');
	for (const [path, body] of [['talents/editor/talent.yml', talentYml('Old online editor', '0.0.1')], ['talents/copywriter/talent.yml', talentYml('New online copywriter', '99.0.0')], ['talents/online-x/talent.yml', talentYml('Online X')]]) {
		mkdirSync(join(official, '1.0.0', ...path.split('/').slice(0, -1)), { recursive: true });
		writeFileSync(join(official, '1.0.0', ...path.split('/')), body);
	}
	writeFileSync(join(official, 'current.json'), JSON.stringify({ version: '1.0.0' }));
	const user = join(home, 'ai-team', 'catalog', 'user', 'talents', 'online-x');
	mkdirSync(user, { recursive: true });
	writeFileSync(join(user, 'talent.yml'), talentYml('My edited X'));
	const cat = loadCatalog({ roots: catalogRoots({ dshHome: home }) });
	assert.deepEqual([cat.talents.get('editor').source, cat.talents.get('editor').version], ['bundled', bundledVersion]);
	assert.deepEqual([cat.talents.get('copywriter').source, cat.talents.get('copywriter').version], ['official', '99.0.0']);
	const x = listTalents(cat).find((entry) => entry.id === 'online-x');
	assert.deepEqual([x.source, x.forked], ['user', true], 'a user copy shadowing an online talent is also marked as edited');
	// current.json points to a missing directory or is corrupt: treat as never synced.
	writeFileSync(join(official, 'current.json'), '{bad');
	assert.equal(officialStatus(home), null);
	assert.ok(existsSync(join(official, '1.0.0')));
});

test('registry mirrors fetch the whole tgz and check its integrity; a bad registry falls back to the CDN mirror; untar reads pax long paths', async (t) => {
	const long = `talents/${'a'.repeat(60)}/skills/${'b'.repeat(40)}/SKILL.md`;
	const files = untar(gunzipSync(tarOf({ 'index.json': '{}', [long]: 'x' })));
	assert.deepEqual([...files.keys()], ['index.json', long]);
	const home = await mkdtemp(join(tmpdir(), 'ai-team-sync-tgz-'));
	const src = await mkdtemp(join(tmpdir(), 'ai-team-sync-tgz-src-'));
	const state = { latest: '1.0.0', versions: {}, index: {}, badIntegrity: true };
	state.versions['1.0.0'] = withIndex(src, { 'talents/online-only/talent.yml': talentYml('Online only') }, '1.0.0');
	const mirror = await mirrorServer(state);
	t.after(async () => { await mirror.close(); await rm(home, { recursive: true, force: true }); await rm(src, { recursive: true, force: true }); });
	const result = await syncOfficialCatalog({ dshHome: home, pluginVersion: '0.4.130', mirrors: [...mirror.mirrors, mirror.cdn] });
	assert.deepEqual([result.updated, result.mirror, result.files], [true, 'cdn', 1], 'a registry integrity mismatch falls back to the CDN');
	assert.ok(mirror.hits.some((u) => u.startsWith('/tgz/')) && mirror.hits.some((u) => u.startsWith('/cdn/')));
	state.badIntegrity = false;
	await assert.rejects(syncOfficialCatalog({ dshHome: home, pluginVersion: '0.4.130', mirrors: [mirror.cdn], fetchImpl: async () => new Response('', { status: 503 }) }), /Could not get the official catalog version/);
	const fresh = await syncOfficialCatalog({ dshHome: home, pluginVersion: '0.4.130', mirrors: mirror.mirrors, force: true });
	assert.deepEqual([fresh.updated, fresh.mirror], [true, 'custom']);
});

test('routes: GET /api/catalog, POST /api/catalog/sync against a mirror, the market shows online talents, clear goes back to built-in', async (t) => {
	const { apply } = await import('../index.js');
	const routes = [];
	const root = await mkdtemp(join(tmpdir(), 'ai-team-sync-routes-'));
	const src = await mkdtemp(join(tmpdir(), 'ai-team-sync-routes-src-'));
	const state = { latest: '1.0.0', versions: {}, index: {} };
	state.versions['1.0.0'] = withIndex(src, { 'talents/online-only/talent.yml': talentYml('Online only'), 'talents/online-only/skills/drill/SKILL.md': '---\nname: drill\n---\nPractice' }, '1.0.0');
	const mirror = await mirrorServer(state);
	const prev = { home: process.env.DSH_HOME, profile: process.env.DSH_PROFILE, mirror: process.env.DSH_AI_TEAM_CATALOG_MIRROR };
	process.env.DSH_HOME = root;
	process.env.DSH_PROFILE = 'sync';
	process.env.DSH_AI_TEAM_CATALOG_MIRROR = mirror.base;
	const realError = console.error; const realWarn = console.warn;
	console.error = () => {}; console.warn = () => {};
	let server = null;
	t.after(async () => {
		console.error = realError; console.warn = realWarn;
		if (server) await new Promise((r) => server.close(r));
		await mirror.close();
		for (const [k, v] of [['DSH_HOME', prev.home], ['DSH_PROFILE', prev.profile], ['DSH_AI_TEAM_CATALOG_MIRROR', prev.mirror]]) if (v === undefined) delete process.env[k]; else process.env[k] = v;
		await rm(root, { recursive: true, force: true });
		await rm(src, { recursive: true, force: true });
	});
	const ctx = {
		effect(fn) { fn(); },
		on() { return () => {}; },
		get(id) {
			if (id === 'connection') return { requestRejection: () => undefined };
			if (id === 'webServer') return { register(route) { routes.push(route); return () => {}; } };
			if (id === 'permissionPresets') return { catalog: () => ({ defaultPreset: 'danger-full-access', options: [], defaultOptions: [] }), resolve: () => ({ sandbox: 'danger-full-access', approval: 'never' }), set: () => {} };
			if (id === 'sandboxPolicy') return { defaultMode: 'danger-full-access', overrideOf: () => 'danger-full-access' };
			return undefined;
		},
	};
	apply(ctx);
	server = createServer((req, res) => routes[0].handler(req, res));
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	const base = `http://127.0.0.1:${server.address().port}`;
	const call = async (method, path, body) => { const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', accept: 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: r.status, body: await r.json().catch(() => null) }; };

	assert.deepEqual((await call('GET', '/ai-team/api/catalog')).body, { package: PKG, official: null });
	const synced = await call('POST', '/ai-team/api/catalog/sync', {});
	assert.equal(synced.status, 200, JSON.stringify(synced.body));
	assert.deepEqual([synced.body.updated, synced.body.version, synced.body.files, synced.body.official.version], [true, '1.0.0', 2, '1.0.0']);
	assert.equal(JSON.stringify(synced.body).includes('ai-team-sync-routes-'), false, 'does not echo local paths');
	const online = (await call('GET', '/ai-team/api/talents')).body.talents.find((x) => x.id === 'online-only');
	assert.deepEqual([online?.source, online?.skills], ['official', ['drill']]);
	// Online talents are read-only: delete / install-skill are rejected; they can be forked into editable copies.
	assert.equal((await call('POST', '/ai-team/api/talents/delete', { id: 'online-only' })).status, 409);
	assert.equal((await call('POST', '/ai-team/api/talents/online-only/skills', { name: 'x', markdown: 'x' })).status, 409);
	const forked = await call('POST', '/ai-team/api/talents/online-only/fork', {});
	assert.deepEqual([forked.status, forked.body.forked, forked.body.talent.forked], [200, true, true]);
	assert.ok(existsSync(join(root, 'ai-team', 'catalog', 'user', 'talents', 'online-only', 'skills', 'drill', 'SKILL.md')));
	assert.equal((await call('POST', '/ai-team/api/catalog/sync', {})).body.updated, false);
	// Upstream fails: 502 plus the current state.
	state.latest = '2.0.0';
	const bad = await call('POST', '/ai-team/api/catalog/sync', {});
	assert.deepEqual([bad.status, bad.body.error.code, bad.body.official.version], [502, 'E_UPSTREAM', '1.0.0']);
	assert.deepEqual((await call('POST', '/ai-team/api/catalog/clear', {})).body, { ok: true, official: null });
	assert.equal(existsSync(join(root, 'ai-team', 'catalog', 'official')), false);
	// Shipped default diagLevel=errors keeps only failure rows catalog.sync.fail (success rows are logged only at full).
	const diagText = (function walk(dir) { let out = ''; for (const e of readdirSync(dir, { withFileTypes: true })) { const f = join(dir, e.name); if (e.isDirectory()) out += walk(f); else if (/diag/i.test(f)) out += readFileSync(f, 'utf8'); } return out; })(root);
	assert.ok(diagText.includes('"catalog.sync.fail"'), 'catalog.sync.fail');
});
