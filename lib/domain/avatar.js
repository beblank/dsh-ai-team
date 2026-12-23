/**
 * Avatars: parameter validation (talent talent.yml's `avatar`, member profile's `avatar`) and local drawing.
 *
 * The drawing library @suifei/hash-avatar is not bundled with the plugin: at runtime the plugin fetches latest from npm (registry-type mirrors only,
 * verifying the whole package with the registry's sha512 integrity; download and unpack reuse catalog-sync.js), landing at
 * `<dshHome>/ai-team/vendor/hash-avatar/<version>/hash-avatar.cjs`, with `current.json` recording the current version.
 * When the library updates, the plugin does not need to re-release: startup uses the local cache, checks for a new version in the background, and swaps it in if found.
 *
 * Allowed values (gender / age / race / art, race groups) come from the currently loaded library (GENDERS / AGES / RACES / ARTS / GROUPS);
 * when the library is not ready, fall back to BASE_OPTIONS (the earliest five races in contract v1). Talent market, teams, and members share this.
 */
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { catalogMirrors, latestVersion, packageReader } from './catalog-sync.js';

export const AVATAR_PACKAGE = '@suifei/hash-avatar';
/** The one file needed from the package: a zero-dependency UMD single file. */
export const AVATAR_FILE = 'src/hash-avatar.js';
export const MAX_AVATAR_LIB_BYTES = 4 * 1024 * 1024;
const SEMVER = /^\d+\.\d+\.\d+$/;
const TOKEN = /^[a-z][a-z0-9-]{0,31}$/;

/** Values recognized while the library is not ready (the minimal contract v1 set). */
export const BASE_OPTIONS = Object.freeze({
	genders: Object.freeze(['male', 'female', 'neutral']),
	ages: Object.freeze(['baby', 'teen', 'youth', 'middle', 'old']),
	races: Object.freeze(['asian', 'white', 'black', 'brown', 'auto']),
	groups: Object.freeze({ human: Object.freeze(['asian', 'white', 'black', 'brown', 'auto']) }),
	arts: Object.freeze(['flat']),
});

/** Default: Asian, youth, unspecified gender; omitting art uses the library default (flat). */
export const DEFAULT_AVATAR = Object.freeze({ gender: 'neutral', age: 'youth', race: 'asian' });

/** Currently loaded library: { api, version (npm version), contract, syncedAt, mirror } or null. */
let active = null;

export function activeAvatarLib() {
	return active;
}

/** For tests and startup: install a library object directly (null unloads it). */
export function useAvatarLib(api, meta = {}) {
	if (api === null) {
		active = null;
		return null;
	}
	checkApi(api);
	active = { api, version: meta.version ?? null, contract: typeof api.version === 'string' ? api.version : null, syncedAt: meta.syncedAt ?? null, mirror: meta.mirror ?? null };
	return active;
}

function tokens(value, fallback) {
	const list = Array.isArray(value) ? value.filter((x) => typeof x === 'string' && TOKEN.test(x)) : [];
	return list.length > 0 ? Object.freeze(list) : fallback;
}

/** Current allowed values (shared by UI picking and validation). */
export function avatarOptions(lib = active) {
	if (lib === null) return BASE_OPTIONS;
	const { api } = lib;
	const races = tokens(api.RACES, BASE_OPTIONS.races);
	const groups = {};
	if (api.GROUPS !== null && typeof api.GROUPS === 'object') {
		for (const [group, list] of Object.entries(api.GROUPS)) {
			if (!TOKEN.test(group)) continue;
			const members = tokens(list, null);
			if (members !== null) groups[group] = members.filter((race) => races.includes(race));
		}
	}
	if (Object.keys(groups).length === 0) groups.human = races;
	// Values not assigned to any group (e.g. 1.3.0's any "random") go into other so the picker can select them.
	const grouped = new Set(Object.values(groups).flat());
	const other = races.filter((race) => !grouped.has(race));
	if (other.length > 0) groups.other = Object.freeze([...(groups.other ?? []), ...other]);
	return Object.freeze({ genders: tokens(api.GENDERS, BASE_OPTIONS.genders), ages: tokens(api.AGES, BASE_OPTIONS.ages), races, groups: Object.freeze(groups), arts: tokens(api.ARTS, BASE_OPTIONS.arts) });
}

/**
 * Validate avatar parameters. Missing (undefined / null) returns null; gender / age / race may be partial and missing ones are filled from DEFAULT_AVATAR;
 * art is optional and omitted when absent. Invalid values throw naming the field; never silently change to another value. Values follow the current library.
 * @returns {{ gender: string, age: string, race: string, art?: string } | null}
 */
export function parseAvatar(value, label = 'avatar') {
	if (value === undefined || value === null) return null;
	if (typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be an object (gender / age / race / art)`);
	const options = avatarOptions();
	const check = (key, allowed) => {
		const raw = value[key];
		if (typeof raw !== 'string' || !allowed.includes(raw)) {
			const shown = allowed.length > 12 ? `${allowed.slice(0, 12).join(' / ')} … (${allowed.length} total)` : allowed.join(' / ');
			throw new Error(`${label}.${key} only accepts ${shown}`);
		}
		return raw;
	};
	const pick = (key, allowed) => (value[key] === undefined || value[key] === null || value[key] === '' ? DEFAULT_AVATAR[key] : check(key, allowed));
	const out = { gender: pick('gender', options.genders), age: pick('age', options.ages), race: pick('race', options.races) };
	if (value.art !== undefined && value.art !== null && value.art !== '') out.art = check('art', options.arts);
	return out;
}

/** On-disk avatar directory: `<dshHome>/ai-team/avatars/`. */
export function avatarFileDir(dshHome) {
	if (typeof dshHome !== 'string' || dshHome === '') throw new Error('avatarFileDir: dshHome is required');
	return join(dshHome, 'ai-team', 'avatars');
}

/**
 * Draw an avatar to an SVG file on disk and return an absolute path with `/` separators; null if the library is not ready.
 * For places written into DSH session markdown (the PMO host session's closing report): DSH markdown images directly allow only
 * absolute http(s) URLs; everything else is handed to its own `/api/file` as a local file (absolute path, no `?`) — the plugin route's relative address
 * is treated as a file path and cannot be fetched (r41 measured "image cannot preview"), while an absolute address with a port breaks after the host restarts on a new port.
 * The filename is a hash of "name + parameters + library version": the same parameters and image are written once, and files referenced by old messages are not rewritten.
 * @param {string} dshHome
 * @param {string} name avatar seed (same face as the UI)
 * @param {{ gender?: string, age?: string, race?: string, art?: string } | null} [avatar]
 * @param {number} [size]
 * @returns {string | null}
 */
export function avatarFile(dshHome, name, avatar, size = 40) {
	if (active === null) return null;
	const svg = renderAvatarSvg(name, { ...(avatar ?? {}), size });
	if (svg === null) return null;
	const dir = avatarFileDir(dshHome);
	const key = createHash('sha256').update(JSON.stringify([active.version, String(name ?? '').trim(), avatar ?? null, size])).digest('hex').slice(0, 24);
	const file = join(dir, `${key}.svg`);
	if (!existsSync(file)) {
		mkdirSync(dir, { recursive: true });
		const staging = `${file}.${randomBytes(4).toString('hex')}.tmp`;
		writeFileSync(staging, svg, 'utf8');
		renameSync(staging, file);
	}
	return file.replace(/\\/g, '/');
}

/**
 * Draw an avatar SVG; null if the library is not ready (the route returns 503 and the UI falls back to initials). Parameters are lenient: invalid or missing values use defaults;
 * size is clamped to 16..1024; below 128px (the client fetches at 2x pixels, i.e. display under 64px) drop the outer fingerprint and animation:
 * too dense to read, and dozens of cards animating together cost CPU (see the hash-avatar README).
 */
export function renderAvatarSvg(name, options = {}) {
	if (active === null) return null;
	const allowed = avatarOptions();
	const pick = (key, list) => (list.includes(options[key]) ? options[key] : DEFAULT_AVATAR[key]);
	const size = Math.max(16, Math.min(1024, Math.round(Number(options.size) || 64)));
	const input = String(name ?? '').trim().slice(0, 200) || '?';
	const art = allowed.arts.includes(options.art) ? { art: options.art } : {};
	const large = size >= 128;
	return active.api.svg(input, { gender: pick('gender', allowed.genders), age: pick('age', allowed.ages), race: pick('race', allowed.races), ...art, size, fingerprint: large, animate: large });
}

function checkApi(api) {
	if (api === null || typeof api !== 'object' || typeof api.svg !== 'function') throw new Error('Not hash-avatar: svg() is missing');
	const probe = api.svg('probe', { size: 32 });
	if (typeof probe !== 'string' || !probe.startsWith('<svg')) throw new Error('hash-avatar svg() did not draw SVG');
}

function requireFresh(file) {
	const req = createRequire(file);
	delete req.cache[file];
	return req(file);
}

/** Local on-disk directory of the avatar library: `<dshHome>/ai-team/vendor/hash-avatar/`. */
export function avatarLibDir(dshHome) {
	if (typeof dshHome !== 'string' || dshHome === '') throw new Error('avatarLibDir: dshHome is required');
	return join(dshHome, 'ai-team', 'vendor', 'hash-avatar');
}

function readCurrent(dshHome) {
	try {
		const current = JSON.parse(readFileSync(join(avatarLibDir(dshHome), 'current.json'), 'utf8'));
		return SEMVER.test(current?.version ?? '') ? current : null;
	} catch {
		return null;
	}
}

/** Install the locally cached library; returns null if absent or broken (does not throw). */
export function loadAvatarLib(dshHome) {
	const current = readCurrent(dshHome);
	if (current === null) return null;
	try {
		const file = join(avatarLibDir(dshHome), current.version, 'hash-avatar.cjs');
		if (!existsSync(file)) return null;
		return useAvatarLib(requireFresh(file), current);
	} catch {
		return null;
	}
}

/** Fetch code only through registry-type mirrors (the whole package has verifiable sha512 integrity); CDN per-file fetches have no verification and are not used for code. */
export function avatarMirrors(env = process.env) {
	return catalogMirrors(env).filter((mirror) => mirror.kind === 'registry');
}

/**
 * Fetch the latest avatar library from npm; do nothing if already this version and loaded. After success, swap it in immediately. On failure throw and leave the old version untouched.
 * @returns {Promise<{ updated: boolean, version: string, previous?: string|null, mirror?: string, contract?: string|null }>}
 */
export async function syncAvatarLib({ dshHome, fetchImpl = globalThis.fetch, mirrors = avatarMirrors(), timeoutMs = 15000, now = () => new Date().toISOString() } = {}) {
	if (typeof fetchImpl !== 'function') throw new Error('The current host has no fetch; cannot fetch the avatar library');
	const base = avatarLibDir(dshHome);
	const current = readCurrent(dshHome);
	const latest = await latestVersion({ fetchImpl, mirrors, pkg: AVATAR_PACKAGE, timeoutMs });
	if (current !== null && current.version === latest.version) {
		if (active === null || active.version !== latest.version) loadAvatarLib(dshHome);
		if (active !== null && active.version === latest.version) return { updated: false, version: latest.version };
	}
	const ordered = [...mirrors.filter((m) => m.name === latest.mirror), ...mirrors.filter((m) => m.name !== latest.mirror)];
	mkdirSync(base, { recursive: true });
	const errors = [];
	for (const mirror of ordered) {
		const staging = join(base, `.staging-${latest.version}-${randomBytes(4).toString('hex')}`);
		try {
			const read = await packageReader(mirror, { fetchImpl, pkg: AVATAR_PACKAGE, version: latest.version, timeoutMs });
			const code = await read(AVATAR_FILE);
			if (code.length === 0 || code.length > MAX_AVATAR_LIB_BYTES) throw new Error(`${AVATAR_FILE} invalid size (${code.length})`);
			mkdirSync(staging, { recursive: true });
			writeFileSync(join(staging, 'hash-avatar.cjs'), code);
			checkApi(requireFresh(join(staging, 'hash-avatar.cjs')));
			const target = join(base, latest.version);
			rmSync(target, { recursive: true, force: true });
			// On Windows, a freshly written .cjs briefly opened makes the whole directory impossible to rename.
			// Retry only the atomic move of the verified directory, waiting at most 300ms, without re-downloading or executing the library.
			for (let pause = 20; ; pause *= 2) {
				try {
					renameSync(staging, target);
					break;
				} catch (error) {
					if (pause > 160 || !['EPERM', 'EBUSY', 'EACCES'].includes(error?.code)) throw error;
					await delay(pause);
				}
			}
			const record = { version: latest.version, syncedAt: now(), mirror: mirror.name };
			writeFileSync(join(base, 'current.json.tmp'), JSON.stringify(record, null, 2) + '\n');
			renameSync(join(base, 'current.json.tmp'), join(base, 'current.json'));
			for (const name of readdirSync(base)) {
				if (name === latest.version || name === 'current.json') continue;
				rmSync(join(base, name), { recursive: true, force: true });
			}
			if (loadAvatarLib(dshHome) === null) throw new Error('New version could not be installed');
			return { updated: true, version: latest.version, previous: current?.version ?? null, mirror: mirror.name, contract: active.contract };
		} catch (error) {
			rmSync(staging, { recursive: true, force: true });
			errors.push(`${mirror.name}: ${error.message}`);
		}
	}
	throw new Error(`Failed to fetch avatar library ${AVATAR_PACKAGE}@${latest.version} (${errors.join('; ')})`);
}

/**
 * For plugin startup: install the local cache first; check for a new version on demand, no timer — check only when the UI fetches an avatar or meta,
 * and at most once per checkEveryMs afterward (scenarios that do not use avatars do not go online).
 * `ready(ms)` for routes: return immediately if the library is ready (also checking for a new version with throttling); if not ready, wait for one in-flight sync (at most ms) and return null if still absent.
 */
export function startAvatarLib({ dshHome, diag = null, fetchImpl = globalThis.fetch, mirrors, checkEveryMs = 6 * 3600 * 1000, clock = () => Date.now() } = {}) {
	const loaded = loadAvatarLib(dshHome);
	diag?.append(loaded === null ? { ev: 'avatar.lib.missing' } : { ev: 'avatar.lib.load', version: loaded.version, contract: loaded.contract });
	let inflight = null;
	let lastCheck = -Infinity;
	let disposed = false;
	const refresh = () => {
		if (disposed) return Promise.resolve(null);
		if (inflight !== null) return inflight;
		lastCheck = clock();
		inflight = syncAvatarLib({ dshHome, fetchImpl, ...(mirrors ? { mirrors } : {}) })
			.then((result) => {
				diag?.append(result.updated ? { ev: 'avatar.lib.update', version: result.version, previous: result.previous, mirror: result.mirror, contract: result.contract } : { ev: 'avatar.lib.current', version: result.version });
				return result;
			}, (error) => {
				diag?.append({ ev: 'avatar.lib.sync.fail', message: error.message });
				return null;
			})
			.finally(() => { inflight = null; });
		return inflight;
	};
	return {
		refresh,
		async ready(ms = 15000) {
			if (active !== null) {
				if (clock() - lastCheck >= checkEveryMs) void refresh();
				return active;
			}
			// Do not let every image retry just after a failure (offline): return null directly for 60 seconds.
			const recentlyFailed = inflight === null && clock() - lastCheck < 60 * 1000;
			if (ms <= 0 || recentlyFailed) {
				if (!recentlyFailed) void refresh();
				return null;
			}
			let timer = null;
			await Promise.race([refresh(), new Promise((resolve) => { timer = setTimeout(resolve, ms); })]);
			clearTimeout(timer);
			return active;
		},
		dispose() {
			disposed = true;
		},
	};
}
