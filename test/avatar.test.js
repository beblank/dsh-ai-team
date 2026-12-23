import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs, { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { tarOf } from './tar-helper.js';
import { createDiagLogger } from '../lib/diaglog.js';
import { AVATAR_PACKAGE, avatarLibDir, avatarFile, avatarFileDir, avatarOptions, BASE_OPTIONS, DEFAULT_AVATAR, parseAvatar, renderAvatarSvg, startAvatarLib, syncAvatarLib, useAvatarLib } from '../lib/domain/avatar.js';
import { catalogMirrors } from '../lib/domain/catalog-sync.js';
import { listTalents, listTeams, loadCatalog, parseTalent, resolveTeam, talentFromMember, writeTalent } from '../lib/domain/catalog.js';
import { applyEvent, initialState } from '../lib/ledger/fold.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const bundled = () => loadCatalog({ roots: [{ source: 'bundled', dir: repo }] });

test('parseAvatar: absent is null, partial fills the defaults, typos are refused with the field named', () => {
	assert.equal(parseAvatar(undefined), null);
	assert.equal(parseAvatar(null), null);
	assert.deepEqual(parseAvatar({ gender: 'female' }), { ...DEFAULT_AVATAR, gender: 'female' });
	assert.deepEqual(parseAvatar({ gender: 'male', age: 'old', race: 'auto' }), { gender: 'male', age: 'old', race: 'auto' });
	assert.throws(() => parseAvatar({ age: 'elder' }), /avatar\.age/);
	assert.throws(() => parseAvatar('male'), /must be an object/);
});

test('every bundled talent ships an Asian avatar preset; teams and the market carry it to the cards', () => {
	const catalog = bundled();
	const talents = listTalents(catalog);
	assert.equal(talents.length, 44);
	for (const talent of talents) {
		assert.ok(talent.avatar, `${talent.id} has an avatar`);
		assert.equal(talent.avatar.race, 'asian', `${talent.id} defaults to asian`);
	}
	assert.deepEqual(talents.find((x) => x.id === 'pmo-lead').avatar, { gender: 'male', age: 'middle', race: 'asian' });
	const team = resolveTeam(catalog, 'default').team;
	assert.deepEqual(team.members.find((m) => m.id === 'mem_lead').avatar, { gender: 'male', age: 'middle', race: 'asian' });
	assert.ok(listTeams(catalog).every((entry) => entry.members.every((m) => m.avatar && m.avatar.race === 'asian')));
	assert.throws(() => parseTalent('name: a\nrole: b\navatar: { gender: robot }\n', 'x'), /x: avatar\.gender/);
});

test('custom talents keep the chosen avatar; save-as-talent carries the member avatar', () => {
	const root = mkdtempSync(join(tmpdir(), 'ai-team-avatar-'));
	try {
		const saved = writeTalent(root, 'my-artist', { name: 'Huamei', role: 'Illustrator', avatar: { gender: 'female', age: 'teen', race: 'white' } });
		assert.deepEqual(saved.avatar, { gender: 'female', age: 'teen', race: 'white' });
		const plain = writeTalent(root, 'plain', { name: 'Su', role: 'Executor' });
		assert.equal(plain.avatar, null);
		assert.deepEqual(talentFromMember({ name: 'x', role: 'y', avatar: { gender: 'neutral', age: 'old', race: 'black' } }, 'executor').avatar, { gender: 'neutral', age: 'old', race: 'black' });
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('the ledger remembers a member avatar from member-added and profile-updated; bad shapes keep the old one', () => {
	let state = initialState();
	state = applyEvent(state, { seq: 1, type: 'project/member-added', at: 1, actor: { kind: 'human' }, payload: { memberId: 'mem_a', name: 'A', kind: 'agent', avatar: { gender: 'male', age: 'youth', race: 'asian' } } });
	assert.deepEqual(state.members.mem_a.avatar, { gender: 'male', age: 'youth', race: 'asian' });
	state = applyEvent(state, { seq: 2, type: 'member/profile-updated', at: 2, actor: { kind: 'human' }, payload: { memberId: 'mem_a', avatar: { gender: 'female', age: 'old', race: 'brown' } } });
	assert.deepEqual(state.members.mem_a.avatar, { gender: 'female', age: 'old', race: 'brown' });
	state = applyEvent(state, { seq: 3, type: 'member/profile-updated', at: 3, actor: { kind: 'human' }, payload: { memberId: 'mem_a', name: 'B', avatar: { gender: 'x' } } });
	assert.deepEqual(state.members.mem_a.avatar, { gender: 'female', age: 'old', race: 'brown' });
	assert.equal(state.members.mem_a.name, 'B');
});

test('service: member.add keeps the avatar, an avatar-only profile update is a change, a typo is INVALID_ARGUMENT', async (t) => {
	const { openLedger } = await import('../lib/ledger/writer.js');
	const { TeamService } = await import('../lib/host/service.js');
	const dir = mkdtempSync(join(tmpdir(), 'ai-team-avatar-svc-'));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const service = new TeamService({ ledger: openLedger({ dir, projectId: 'prj_av' }) });
	const human = { kind: 'human', memberId: 'h1' };
	await service.dispatch({ type: 'member.add', actor: human, projectId: 'prj_av', payload: { id: 'h1', name: 'You', kind: 'human', role: 'Human' } });
	await service.dispatch({ type: 'member.add', actor: human, projectId: 'prj_av', payload: { id: 'a1', name: 'A', role: 'Executor', avatar: { gender: 'female', age: 'youth', race: 'asian' } } });
	assert.deepEqual(service.state.members.a1.avatar, { gender: 'female', age: 'youth', race: 'asian' });
	await service.dispatch({ type: 'member.profile.update', actor: human, projectId: 'prj_av', payload: { memberId: 'a1', avatar: { gender: 'male', age: 'old', race: 'white' } } });
	assert.deepEqual(service.state.members.a1.avatar, { gender: 'male', age: 'old', race: 'white' });
	await assert.rejects(service.dispatch({ type: 'member.profile.update', actor: human, projectId: 'prj_av', payload: { memberId: 'a1', avatar: { gender: 'male', age: 'old', race: 'white' } } }), /required/);
	await assert.rejects(service.dispatch({ type: 'member.add', actor: human, projectId: 'prj_av', payload: { id: 'a2', name: 'B', avatar: { age: 'elder' } } }), (error) => error.code === 'E_INVALID_ARGUMENT' || /avatar\.age/.test(error.message));
	assert.equal(service.state.members.a2, undefined);
});

/** Fake hash-avatar: same shape as the real library (GENDERS / AGES / RACES / ARTS / GROUPS / svg); svg echoes the received arguments for easy verification. */
const fakeLib = (tag, extra = '') => `const RACES = ['asian', 'white', 'black', 'brown', 'auto', 'elf'${extra}];
module.exports = { version: 'v1', GENDERS: ['male', 'female', 'neutral'], AGES: ['baby', 'teen', 'youth', 'middle', 'old'], RACES, ARTS: ['flat', 'pixel'],
	GROUPS: { human: RACES.slice(0, 5), fantasy: RACES.slice(5) },
	svg: (name, options) => '<svg data-lib="${tag}">' + JSON.stringify([name, options]) + '</svg>' };
`;
const loadFake = (tag, extra) => { const m = { exports: {} }; new Function('module', 'exports', fakeLib(tag, extra))(m, m.exports); return m.exports; };

/** Fake registry (npmmirror / npmjs shape): state.versions[v] = files in the package; state.badIntegrity returns a wrong integrity; state.down makes every request return 503. */
async function avatarRegistry(state) {
	const hits = [];
	let base = '';
	const server = createServer((req, res) => {
		const url = decodeURIComponent(req.url);
		hits.push(url);
		if (state.down) { res.statusCode = 503; return res.end('down'); }
		const json = (body) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); };
		if (url === `/${AVATAR_PACKAGE}/latest`) return json({ name: AVATAR_PACKAGE, version: state.latest });
		const manifest = url.match(/^\/@suifei\/hash-avatar\/(\d+\.\d+\.\d+)$/);
		if (manifest && state.versions[manifest[1]]) {
			const tgz = tarOf(state.versions[manifest[1]]);
			return json({ name: AVATAR_PACKAGE, version: manifest[1], dist: { tarball: `${base}/tgz/${manifest[1]}.tgz`, integrity: state.badIntegrity ? 'sha512-AAAA' : 'sha512-' + createHash('sha512').update(tgz).digest('base64') } });
		}
		const tgz = url.match(/^\/tgz\/(.+)\.tgz$/);
		if (tgz && state.versions[tgz[1]]) return res.end(tarOf(state.versions[tgz[1]]));
		res.statusCode = 404;
		res.end('not found');
	});
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	base = `http://127.0.0.1:${server.address().port}`;
	return { base, hits, mirrors: catalogMirrors({ DSH_AI_TEAM_CATALOG_MIRROR: base }), close: () => new Promise((r) => server.close(r)) };
}

test('options and validation follow the loaded library: new kinds and styles pass, typos still fail, no library means the v1 base set', (t) => {
	t.after(() => useAvatarLib(null));
	useAvatarLib(null);
	assert.equal(avatarOptions(), BASE_OPTIONS);
	assert.throws(() => parseAvatar({ race: 'elf' }), /avatar\.race/);
	assert.equal(renderAvatarSvg('Moyuan', {}), null, 'no library yet: the route answers 503 and the client falls back to the initial');
	useAvatarLib(loadFake('A'), { version: '1.3.0' });
	const options = avatarOptions();
	assert.ok(options.races.includes('elf'));
	assert.deepEqual(plainGroups(options.groups), { human: ['asian', 'white', 'black', 'brown', 'auto'], fantasy: ['elf'] });
	assert.deepEqual(parseAvatar({ gender: 'female', race: 'elf', art: 'pixel' }), { gender: 'female', age: 'youth', race: 'elf', art: 'pixel' });
	assert.throws(() => parseAvatar({ race: 'asain' }), /avatar\.race only accepts/);
	assert.throws(() => parseAvatar({ art: 'oil' }), /avatar\.art/);
	assert.equal(parseTalent('name: Elf\nrole: Design\navatar: { gender: female, age: youth, race: elf, art: pixel }\n', 'x').avatar.race, 'elf');
	// Render: parameters go to the library as-is; small images disable fingerprint/animation, large ones enable both; invalid values fall back to defaults; art passes only values the library accepts.
	const args = (svg) => JSON.parse(svg.slice(svg.indexOf('>') + 1, svg.lastIndexOf('<')));
	assert.deepEqual(args(renderAvatarSvg('Moyuan', { gender: 'male', age: 'middle', race: 'elf', art: 'pixel', size: 64 })), ['Moyuan', { gender: 'male', age: 'middle', race: 'elf', art: 'pixel', size: 64, fingerprint: false, animate: false }]);
	assert.deepEqual(args(renderAvatarSvg('', { gender: 'robot', race: 'x', art: 'oil', size: 99999 })), ['?', { ...DEFAULT_AVATAR, size: 1024, fingerprint: true, animate: true }]);
	assert.throws(() => useAvatarLib({ version: 'v1' }), /svg\(\) is missing/);
	// Ungrouped values (any in the real 1.3.0 library) go into other.
	const lib = loadFake('B', ", 'any'");
	useAvatarLib({ ...lib, GROUPS: { human: lib.RACES.slice(0, 5), fantasy: ['elf'] } });
	assert.deepEqual(plainGroups(avatarOptions().groups).other, ['any']);
});
const plainGroups = (groups) => JSON.parse(JSON.stringify(groups));

test('syncAvatarLib pulls the latest hash-avatar from npm at runtime, verifies the tarball, swaps versions and keeps the old one on failure', async (t) => {
	const home = mkdtempSync(join(tmpdir(), 'ai-team-avatar-lib-'));
	const state = { latest: '1.0.0', versions: { '1.0.0': { 'package.json': '{}', 'src/hash-avatar.js': fakeLib('one') } } };
	const registry = await avatarRegistry(state);
	t.after(async () => { useAvatarLib(null); await registry.close(); rmSync(home, { recursive: true, force: true }); });
	useAvatarLib(null);
	const first = await syncAvatarLib({ dshHome: home, mirrors: registry.mirrors });
	assert.deepEqual([first.updated, first.version, first.previous, first.contract], [true, '1.0.0', null, 'v1']);
	assert.match(renderAvatarSvg('Qinglan', { size: 64 }), /data-lib="one"/);
	assert.ok(existsSync(join(avatarLibDir(home), '1.0.0', 'hash-avatar.cjs')));
	assert.equal(JSON.parse(readFileSync(join(avatarLibDir(home), 'current.json'), 'utf8')).version, '1.0.0');
	assert.equal((await syncAvatarLib({ dshHome: home, mirrors: registry.mirrors })).updated, false, 'same version: nothing downloaded');
	// A new version on npm: swap it in and remove the old directory.
	state.latest = '1.3.0';
	state.versions['1.3.0'] = { 'src/hash-avatar.js': fakeLib('three', ", 'cat'") };
	const second = await syncAvatarLib({ dshHome: home, mirrors: registry.mirrors });
	assert.deepEqual([second.updated, second.version, second.previous], [true, '1.3.0', '1.0.0']);
	assert.match(renderAvatarSvg('Qinglan', { size: 64 }), /data-lib="three"/);
	assert.ok(avatarOptions().races.includes('cat'));
	assert.deepEqual(readdirSync(avatarLibDir(home)).sort(), ['1.3.0', 'current.json']);
	// Bad package: integrity mismatch, missing file, not an avatar library — reject all and leave the current version untouched.
	state.latest = '1.4.0';
	state.versions['1.4.0'] = { 'src/hash-avatar.js': fakeLib('four') };
	state.badIntegrity = true;
	await assert.rejects(syncAvatarLib({ dshHome: home, mirrors: registry.mirrors }), /integrity/);
	state.badIntegrity = false;
	state.versions['1.4.0'] = { 'src/other.js': 'x' };
	await assert.rejects(syncAvatarLib({ dshHome: home, mirrors: registry.mirrors }), /Missing file in package/);
	state.versions['1.4.0'] = { 'src/hash-avatar.js': 'module.exports = { version: "v1" };' };
	await assert.rejects(syncAvatarLib({ dshHome: home, mirrors: registry.mirrors }), /svg\(\) is missing/);
	assert.match(renderAvatarSvg('Qinglan', {}), /data-lib="three"/);
	assert.deepEqual(readdirSync(avatarLibDir(home)).sort(), ['1.3.0', 'current.json']);
	// Restart: load from the local cache without network.
	useAvatarLib(null);
	const hitsBefore = registry.hits.length;
	const runtime = startAvatarLib({ dshHome: home, mirrors: registry.mirrors, clock: () => 0, checkEveryMs: 1000 });
	assert.match(renderAvatarSvg('Qinglan', {}), /data-lib="three"/);
	assert.equal(registry.hits.length, hitsBefore, 'loading the cache does not touch the network');
	runtime.dispose();
});

test('avatar library first install retries only the disk write on a brief lock, and a permanent failure keeps the old version', async (t) => {
	const home = mkdtempSync(join(tmpdir(), 'ai-team-avatar-lock-'));
	const state = { latest: '1.0.0', versions: { '1.0.0': { 'src/hash-avatar.js': fakeLib('original') }, '1.1.0': { 'src/hash-avatar.js': fakeLib('next') } } };
	const registry = await avatarRegistry(state);
	const options = { dshHome: home, mirrors: registry.mirrors };
	const rename = fs.renameSync;
	const attempts = [];
	const move = t.mock.method(fs, 'renameSync', (from, to) => {
		if (to === join(avatarLibDir(home), state.latest)) {
			attempts.push(from);
			const code = state.latest === '1.1.0' ? 'EIO' : ['EPERM', 'EBUSY', 'EACCES'][attempts.length - 1];
			if (code) throw Object.assign(new Error(code), { code });
		}
		return rename(from, to);
	});
	syncBuiltinESMExports();
	const runtime = startAvatarLib(options);
	t.after(async () => {
		move.mock.restore();
		syncBuiltinESMExports();
		runtime.dispose();
		useAvatarLib(null);
		await registry.close();
		rmSync(home, { recursive: true, force: true });
	});
	assert.equal((await runtime.ready(5000))?.version, '1.0.0');
	assert.equal(attempts.length, 4);
	assert.equal(new Set(attempts).size, 1, 'retry the same verified package in place');
	assert.equal(registry.hits.filter(url => url.endsWith('.tgz')).length, 1);
	state.latest = '1.1.0';
	await assert.rejects(syncAvatarLib(options), /EIO/);
	assert.equal(attempts.length, 5, 'report a permanent error once');
	assert.match(renderAvatarSvg('Qinglan', {}), /data-lib="original"/);
	assert.deepEqual(readdirSync(avatarLibDir(home)).sort(), ['1.0.0', 'current.json']);
});

test('startAvatarLib: first use waits for the download, later uses only re-check on the throttle, offline fails fast without hammering', async (t) => {
	const home = mkdtempSync(join(tmpdir(), 'ai-team-avatar-rt-'));
	const state = { latest: '1.3.0', versions: { '1.3.0': { 'src/hash-avatar.js': fakeLib('rt') } }, down: true };
	const registry = await avatarRegistry(state);
	t.after(async () => { useAvatarLib(null); await registry.close(); rmSync(home, { recursive: true, force: true }); });
	useAvatarLib(null);
	let now = 0;
	const rows = [];
	const runtime = startAvatarLib({ dshHome: home, mirrors: registry.mirrors, diag: { append: (row) => rows.push(row) }, clock: () => now, checkEveryMs: 10_000 });
	assert.deepEqual(rows.map((r) => r.ev), ['avatar.lib.missing']);
	// Offline: wait once, fail; requests within the next 60 seconds return null without hitting the network.
	assert.equal(await runtime.ready(5000), null);
	assert.ok(rows.some((r) => r.ev === 'avatar.lib.sync.fail'));
	const offlineHits = registry.hits.length;
	assert.equal(await runtime.ready(5000), null);
	assert.equal(registry.hits.length, offlineHits);
	// Back online and past the throttle: download and install.
	state.down = false;
	now = 61_000;
	assert.equal((await runtime.ready(5000))?.version, '1.3.0');
	assert.ok(rows.some((r) => r.ev === 'avatar.lib.update' && r.version === '1.3.0'));
	// Already ready: no check within the throttle; after the throttle, check once in the background.
	const readyHits = registry.hits.length;
	await runtime.ready();
	assert.equal(registry.hits.length, readyHits);
	now += 10_000;
	await runtime.ready();
	await runtime.refresh();
	assert.ok(registry.hits.length > readyHits);
	assert.ok(rows.some((r) => r.ev === 'avatar.lib.current'));
	runtime.dispose();
});

test('GET /ai-team/api/avatar/meta and avatar.svg: the plugin fetches the library on first use and serves it; unreachable npm is a 503', async (t) => {
	const { apply } = await import('../index.js');
	const state = { latest: '1.3.0', versions: { '1.3.0': { 'src/hash-avatar.js': fakeLib('route') } } };
	const registry = await avatarRegistry(state);
	const routes = [];
	const root = mkdtempSync(join(tmpdir(), 'ai-team-avatar-route-'));
	const prev = { home: process.env.DSH_HOME, mirror: process.env.DSH_AI_TEAM_CATALOG_MIRROR };
	process.env.DSH_HOME = root;
	process.env.DSH_AI_TEAM_CATALOG_MIRROR = registry.base;
	useAvatarLib(null);
	const ctx = {
		effect(fn) { fn(); },
		on() { return () => {}; },
		get(id) {
			if (id === 'connection') return { requestRejection: () => undefined };
			if (id === 'webServer') return { register(route) { routes.push(route); return () => {}; } };
			if (id === 'permissionPresets') return { catalog: () => ({ defaultPreset: 'danger-full-access', options: [], defaultOptions: [] }), resolve: () => ({ sandbox: 'danger-full-access', approval: 'never' }) };
			if (id === 'sandboxPolicy') return { defaultMode: 'danger-full-access', overrideOf: () => 'danger-full-access' };
			return undefined;
		},
	};
	apply(ctx);
	const server = createServer((req, res) => routes[0].handler(req, res));
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	t.after(async () => {
		useAvatarLib(null);
		await new Promise((r) => server.close(r));
		await registry.close();
		for (const [key, value] of [['DSH_HOME', prev.home], ['DSH_AI_TEAM_CATALOG_MIRROR', prev.mirror]]) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
		rmSync(root, { recursive: true, force: true });
	});
	const base = `http://127.0.0.1:${server.address().port}`;
	const meta = await (await fetch(`${base}/ai-team/api/avatar/meta?wait=5000`)).json();
	if (!meta.ready) {
		// Failure state is destroyed with the temp directory. Only wait for async diagnostics to persist; do not request or change this response.
		await new Promise(resolve => setTimeout(resolve, 50));
		const { rows } = await createDiagLogger({ dir: join(root, 'ai-team') }).tail();
		t.diagnostic(JSON.stringify({ version: meta.version, contract: meta.contract, ready: meta.ready, hits: registry.hits, failures: rows.filter(row => row.ev === 'avatar.lib.sync.fail') }));
	}
	assert.deepEqual([meta.package, meta.version, meta.contract, meta.ready], [AVATAR_PACKAGE, '1.3.0', 'v1', true]);
	assert.ok(meta.options.races.includes('elf'));
	assert.deepEqual(meta.options.arts, ['flat', 'pixel']);
	const r = await fetch(`${base}/ai-team/api/avatar.svg?name=${encodeURIComponent('Qinglan')}&gender=female&age=youth&race=elf&art=pixel&size=80&v=1.3.0`);
	assert.equal(r.status, 200);
	assert.match(r.headers.get('content-type'), /^image\/svg\+xml/);
	assert.match(r.headers.get('cache-control'), /immutable/);
	assert.equal(await r.text(), renderAvatarSvg('Qinglan', { gender: 'female', age: 'youth', race: 'elf', art: 'pixel', size: 80 }));
	useAvatarLib(null);
	rmSync(join(root, 'ai-team', 'vendor'), { recursive: true, force: true });
	state.latest = '9.9.9';
	const missing = await fetch(`${base}/ai-team/api/avatar.svg?name=x`);
	assert.equal(missing.status, 503);
});

test('client: the picker and image URLs follow the library meta (version in the URL, art only when not the default, unknown ids shown raw)', () => {
	const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
	const between = (tag) => source.slice(source.indexOf(`// <${tag}>`), source.indexOf(`// </${tag}>`));
	const c = vm.runInNewContext(`${between('member-copy')}\n({ avatarUrl, setAvatarMeta, avatarLabel, avatarPickNext, AVATAR_META })`);
	assert.equal(c.avatarUrl('Moyuan', { gender: 'male', age: 'middle', race: 'elf' }, 24), '/ai-team/api/avatar.svg?name=Moyuan&gender=male&age=middle&race=asian&size=48', 'before meta: only the base set, no version');
	c.setAvatarMeta({ version: '1.3.0', options: { genders: ['male', 'female', 'neutral'], ages: ['youth', 'middle'], races: ['asian', 'elf'], groups: { human: ['asian'], fantasy: ['elf'] }, arts: ['flat', 'pixel'] } });
	assert.equal(c.avatarUrl('Moyuan', { gender: 'male', age: 'middle', race: 'elf', art: 'pixel' }, 24), '/ai-team/api/avatar.svg?name=Moyuan&gender=male&age=middle&race=elf&art=pixel&size=48&v=1.3.0');
	assert.equal(c.avatarUrl('Moyuan', { gender: 'male', age: 'middle', race: 'elf', art: 'flat' }, 24), '/ai-team/api/avatar.svg?name=Moyuan&gender=male&age=middle&race=elf&size=48&v=1.3.0');
	assert.deepEqual(JSON.parse(JSON.stringify(c.avatarPickNext({ gender: 'male', art: 'pixel' }, 'art', 'flat'))), { gender: 'male' });
	const t = (key) => ({ avatar_elf: 'Elf', avatar_art_pixel: 'Pixel' })[key] ?? key;
	assert.deepEqual([c.avatarLabel(t, 'elf'), c.avatarLabel(t, 'pixel', 'avatar_art_'), c.avatarLabel(t, 'capybara2')], ['Elf', 'Pixel', 'capybara2']);
});

test('avatarFile writes the face to a stable on-disk SVG that DSH markdown can show through its own /api/file (r41)', (t) => {
	// r41: DSH session markdown only allows absolute http(s) images; the plugin route's relative address is treated as a file path -> "image cannot preview".
	const home = mkdtempSync(join(tmpdir(), 'avatar-file-'));
	t.after(() => { useAvatarLib(null); rmSync(home, { recursive: true, force: true }); });
	useAvatarLib(null);
	assert.equal(avatarFile(home, 'Moyuan', null), null, 'no library yet: no avatar, the report still shows the name');
	useAvatarLib(loadFake('A'), { version: '1.3.0' });
	const first = avatarFile(home, 'Moyuan', { gender: 'male', age: 'middle', race: 'asian' });
	assert.ok(first.startsWith(avatarFileDir(home).split(sep).join('/') + '/') && first.endsWith('.svg'));
	assert.ok(!first.includes(sep === '/' ? '\0' : sep) && !first.includes('?'), 'forward slashes, no query: DSH treats it as a local file');
	assert.ok(readFileSync(first, 'utf8').startsWith('<svg'));
	assert.equal(avatarFile(home, 'Moyuan', { gender: 'male', age: 'middle', race: 'asian' }), first, 'same name + settings + library version → same file');
	assert.notEqual(avatarFile(home, 'Xuance', null), first);
	useAvatarLib(loadFake('A'), { version: '1.4.0' });
	assert.notEqual(avatarFile(home, 'Moyuan', { gender: 'male', age: 'middle', race: 'asian' }), first, 'a new library version never rewrites a file old messages point at');
	assert.equal(readdirSync(avatarFileDir(home)).filter((name) => name.endsWith('.tmp')).length, 0);
});
