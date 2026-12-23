/**
 * Talent market step 3: official online catalog sync.
 *
 * The online catalog is a separate npm package `@suifei/dsh-ai-team-catalog` with the same format as the plugin bundle (talents/ + teams/),
 * plus an `index.json` at the package root listing each file's relative path, byte size, and sha256. On sync:
 *   1. ask the latest version in mirror order (npmmirror → jsDelivr → npmjs); if it matches local `current.json`, do nothing;
 *   2. fetch package content: registry-type mirrors give the whole tgz (verify the registry's dist.integrity, then untar in memory),
 *      CDN-type mirrors (jsDelivr) fetch per file. npmmirror's per-file API is whitelist-only (cnpm/unpkg-white-list, measured 403),
 *      so registry mirrors always use the tgz;
 *   3. validate index.json (format number, version, minimum plugin version, path allowlist, size limits), verify each file's byte size and sha256,
 *      and only after everything lands in a temp directory rename it wholesale to `official/<version>/`, then write `current.json`;
 *      if any step fails, discard the temp directory and keep the old version untouched.
 * At read time `officialRoot()` gives the current version directory, placed between user-built and plugin-bundled (lib/domain/catalog.js).
 *
 * The catalog packaging script (bin/build-catalog.mjs) shares `isCatalogPath` / `buildIndex` with this module, same rules.
 */

import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { gunzipSync } from 'node:zlib';

export const CATALOG_PACKAGE = '@suifei/dsh-ai-team-catalog';
/** Format number of index.json; bump only when the format changes. */
export const CATALOG_FORMAT = 1;
/** Minimum plugin version that can read CATALOG_FORMAT=1. */
export const CATALOG_MIN_PLUGIN = '0.4.130';
export const MAX_FILE_BYTES = 256 * 1024;
export const MAX_TOTAL_BYTES = 8 * 1024 * 1024;
export const MAX_FILES = 2000;
/** Cap for the whole tgz (before and after compression). */
export const MAX_TARBALL_BYTES = 16 * 1024 * 1024;

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;
const SLUG = '[a-z0-9][a-z0-9-]{0,63}';
const SKILL = '[A-Za-z0-9][A-Za-z0-9._-]{0,63}';
const CATALOG_PATH = new RegExp(`^(?:talents/${SLUG}/talent\\.yml|teams/${SLUG}/team\\.yml|(?:talents|teams)/${SLUG}/skills/(?:${SKILL}/SKILL|${SKILL})\\.md)$`);
const HEX64 = /^[0-9a-f]{64}$/;

/** Registry-type mirror: `<base>/<pkg>/latest` gives the version, `<base>/<pkg>/<version>` gives dist (tarball + integrity); fetch the whole package. */
export function registryMirror(name, base) {
	const root = String(base).replace(/\/+$/, '');
	return Object.freeze({ name, kind: 'registry', latest: (pkg) => `${root}/${pkg}/latest`, manifest: (pkg, version) => `${root}/${pkg}/${version}` });
}

/** Mirrors: domestic first (npmmirror), then jsDelivr (per file), finally the official npmjs registry. */
export const MIRRORS = Object.freeze([
	registryMirror('npmmirror', 'https://registry.npmmirror.com'),
	Object.freeze({
		name: 'jsdelivr',
		kind: 'cdn',
		latest: (pkg) => `https://data.jsdelivr.com/v1/packages/npm/${pkg}/resolved?specifier=latest`,
		file: (pkg, version, path) => `https://cdn.jsdelivr.net/npm/${pkg}@${version}/${path}`,
	}),
	registryMirror('npmjs', 'https://registry.npmjs.org'),
]);

/**
 * The mirror actually used: when `DSH_AI_TEAM_CATALOG_MIRROR` is set (a private registry root shaped like npmmirror / cnpmcore,
 * e.g. `http://127.0.0.1:7001`), use only it (intranet, E2E); otherwise use the built-in mirrors.
 */
export function catalogMirrors(env = process.env) {
	const base = typeof env?.DSH_AI_TEAM_CATALOG_MIRROR === 'string' ? env.DSH_AI_TEAM_CATALOG_MIRROR.trim().replace(/\/+$/, '') : '';
	if (!/^https?:\/\//.test(base)) return MIRRORS;
	return [registryMirror('custom', base)];
}

/** Files allowed in the online catalog: talent talent.yml, team team.yml, and skill Markdown under each skills/. No `..`, absolute paths, or scripts. */
export function isCatalogPath(path) {
	return typeof path === 'string' && CATALOG_PATH.test(path);
}

export function compareVersions(a, b) {
	const x = SEMVER.exec(a ?? '');
	const y = SEMVER.exec(b ?? '');
	if (x === null || y === null) return Number.NaN;
	for (let i = 1; i <= 3; i += 1) {
		const d = Number(x[i]) - Number(y[i]);
		if (d !== 0) return Math.sign(d);
	}
	return 0;
}

export function sha256(buffer) {
	return createHash('sha256').update(buffer).digest('hex');
}

/** Local on-disk directory of the official online catalog: `<dshHome>/ai-team/catalog/official/`. */
export function officialCatalogDir(dshHome) {
	if (typeof dshHome !== 'string' || dshHome === '') throw new Error('officialCatalogDir: dshHome is required');
	return join(dshHome, 'ai-team', 'catalog', 'official');
}

/** Locally synced version (`current.json`); null if absent or corrupt. */
export function officialStatus(dshHome) {
	try {
		const base = officialCatalogDir(dshHome);
		const current = JSON.parse(readFileSync(join(base, 'current.json'), 'utf8'));
		if (!SEMVER.test(current?.version ?? '')) return null;
		const dir = join(base, current.version);
		if (!existsSync(dir)) return null;
		return { version: current.version, syncedAt: current.syncedAt ?? null, mirror: current.mirror ?? null, files: current.files ?? null, dir };
	} catch {
		return null;
	}
}

/** For catalogRoots: current official version directory; null if never synced. */
export function officialRoot(dshHome) {
	const status = officialStatus(dshHome);
	return status === null ? null : { source: 'official', dir: status.dir, version: status.version };
}

/** Validate an index.json; returns the normalized file list, throws on failure (English explanation for the UI). */
export function validateIndex(index, { version, pluginVersion } = {}) {
	if (index === null || typeof index !== 'object') throw new Error('index.json is not an object');
	if (index.format !== CATALOG_FORMAT) throw new Error(`index.json format ${String(index.format)} is not recognized (this plugin accepts only ${CATALOG_FORMAT}); upgrade the plugin first`);
	if (version !== undefined && index.version !== version) throw new Error(`index.json version ${String(index.version)} does not match package version ${version}`);
	if (typeof index.minPlugin === 'string' && pluginVersion !== undefined && compareVersions(pluginVersion, index.minPlugin) < 0) {
		throw new Error(`Online catalog ${index.version} requires plugin ≥ ${index.minPlugin}, current ${pluginVersion}; upgrade the plugin first`);
	}
	if (!Array.isArray(index.files) || index.files.length === 0) throw new Error('index.json has no file list');
	if (index.files.length > MAX_FILES) throw new Error(`Too many files (${index.files.length} > ${MAX_FILES})`);
	const seen = new Set();
	let total = 0;
	const files = index.files.map((entry, i) => {
		const path = entry?.path;
		if (!isCatalogPath(path)) throw new Error(`File ${i + 1} path not allowed: ${String(path)}`);
		if (seen.has(path)) throw new Error(`Duplicate file: ${path}`);
		seen.add(path);
		if (!Number.isInteger(entry.size) || entry.size < 0 || entry.size > MAX_FILE_BYTES) throw new Error(`Invalid file size: ${path}`);
		if (typeof entry.sha256 !== 'string' || !HEX64.test(entry.sha256)) throw new Error(`Missing sha256: ${path}`);
		total += entry.size;
		return { path, size: entry.size, sha256: entry.sha256 };
	});
	if (total > MAX_TOTAL_BYTES) throw new Error(`Total size over limit (${total} > ${MAX_TOTAL_BYTES})`);
	return files;
}

function walk(dir, base = dir, out = []) {
	if (!existsSync(dir)) return out;
	for (const name of readdirSync(dir).sort()) {
		const full = join(dir, name);
		if (statSync(full).isDirectory()) walk(full, base, out);
		else out.push(relative(base, full).split(sep).join('/'));
	}
	return out;
}

/** For packaging: compute index.json from a directory (with talents/ teams/); files outside the allowlist go into skipped and are not packaged. */
export function buildIndex(sourceDir, { version, minPlugin = CATALOG_MIN_PLUGIN } = {}) {
	if (!SEMVER.test(version ?? '')) throw new Error('buildIndex: x.y.z version required');
	const files = [];
	const skipped = [];
	for (const kind of ['talents', 'teams']) {
		for (const rel of walk(join(sourceDir, kind))) {
			const path = `${kind}/${rel}`;
			if (!isCatalogPath(path)) {
				skipped.push(path);
				continue;
			}
			const buffer = readFileSync(join(sourceDir, path));
			files.push({ path, size: buffer.length, sha256: sha256(buffer) });
		}
	}
	const index = { format: CATALOG_FORMAT, name: CATALOG_PACKAGE, version, minPlugin, files };
	validateIndex(index, { version });
	return { index, skipped };
}

async function fetchOk(fetchImpl, url, timeoutMs) {
	const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json, text/plain, */*' } });
	if (!res.ok) throw new Error(`${res.status} ${url}`);
	return res;
}

/** Ask for the latest version only (shared by "check for updates" and sync). */
export async function latestVersion({ fetchImpl = globalThis.fetch, mirrors = catalogMirrors(), pkg = CATALOG_PACKAGE, timeoutMs = 15000 } = {}) {
	const errors = [];
	for (const mirror of mirrors) {
		try {
			const body = await (await fetchOk(fetchImpl, mirror.latest(pkg), timeoutMs)).json();
			if (!SEMVER.test(body?.version ?? '')) throw new Error('The mirror did not provide a version number');
			return { version: body.version, mirror: mirror.name };
		} catch (error) {
			errors.push(`${mirror.name}: ${error.message}`);
		}
	}
	throw new Error(`Could not get the official catalog version (${errors.join('; ')})`);
}

function tarString(block, start, length) {
	const end = block.indexOf(0, start);
	return block.toString('utf8', start, end === -1 || end > start + length ? start + length : end);
}

/**
 * Unpack the npm package tar (ustar, including the path in pax extension headers): returns a Map of regular files under `package/` (relative path → content).
 * Reads in memory only, never writes to disk; directories, links, and other types are ignored.
 */
export function untar(buffer) {
	const files = new Map();
	let offset = 0;
	let paxPath = null;
	while (offset + 512 <= buffer.length) {
		const block = buffer.subarray(offset, offset + 512);
		if (block.every((byte) => byte === 0)) break;
		const size = Number.parseInt(tarString(block, 124, 12).trim() || '0', 8);
		if (!Number.isFinite(size) || size < 0) throw new Error('tar header corrupted');
		const type = String.fromCharCode(block[156] || 48);
		const prefix = tarString(block, 257, 6) === 'ustar' ? tarString(block, 345, 155) : '';
		const name = paxPath ?? (prefix ? `${prefix}/${tarString(block, 0, 100)}` : tarString(block, 0, 100));
		const body = buffer.subarray(offset + 512, offset + 512 + size);
		if (body.length !== size) throw new Error('tar truncated');
		offset += 512 + Math.ceil(size / 512) * 512;
		if (type === 'x') {
			const match = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(body.toString('utf8'));
			paxPath = match ? match[1] : null;
			continue;
		}
		paxPath = null;
		if ((type !== '0' && type !== '7') || !name.startsWith('package/')) continue;
		files.set(name.slice('package/'.length), Buffer.from(body));
	}
	return files;
}

/** Verify the whole package with the registry's integrity (`sha512-<base64>`). */
function checkIntegrity(buffer, integrity) {
	const entry = String(integrity ?? '').split(/\s+/).find((x) => x.startsWith('sha512-'));
	if (entry === undefined) throw new Error('registry did not provide sha512 integrity');
	if (createHash('sha512').update(buffer).digest('base64') !== entry.slice('sha512-'.length)) throw new Error('package integrity mismatch');
}

/** Method to fetch files in the package: registry-type downloads the whole package once, verifies integrity, then reads from memory; CDN-type downloads per file. The avatar library (lib/domain/avatar.js) also uses it to fetch code. */
export async function packageReader(mirror, { fetchImpl, pkg, version, timeoutMs }) {
	if (mirror.kind !== 'registry') {
		return async (path) => Buffer.from(await (await fetchOk(fetchImpl, mirror.file(pkg, version, path), timeoutMs)).arrayBuffer());
	}
	const manifest = await (await fetchOk(fetchImpl, mirror.manifest(pkg, version), timeoutMs)).json();
	if (manifest?.version !== version || typeof manifest?.dist?.tarball !== 'string') throw new Error('registry did not provide a tarball for this version');
	const tgz = Buffer.from(await (await fetchOk(fetchImpl, manifest.dist.tarball, timeoutMs)).arrayBuffer());
	if (tgz.length > MAX_TARBALL_BYTES) throw new Error('Package too large');
	checkIntegrity(tgz, manifest.dist.integrity);
	const files = untar(gunzipSync(tgz, { maxOutputLength: MAX_TARBALL_BYTES * 2 }));
	return async (path) => {
		const buffer = files.get(path);
		if (buffer === undefined) throw new Error(`Missing file in package: ${path}`);
		return buffer;
	};
}

async function downloadFrom(mirror, { fetchImpl, pkg, version, pluginVersion, timeoutMs, staging }) {
	const read = await packageReader(mirror, { fetchImpl, pkg, version, timeoutMs });
	const files = validateIndex(JSON.parse((await read('index.json')).toString('utf8')), { version, pluginVersion });
	for (const file of files) {
		const buffer = await read(file.path);
		if (buffer.length !== file.size || sha256(buffer) !== file.sha256) throw new Error(`Verification failed: ${file.path}`);
		const target = join(staging, ...file.path.split('/'));
		mkdirSync(dirname(target), { recursive: true });
		writeFileSync(target, buffer);
	}
	return files.length;
}

/**
 * Sync the official online catalog to `<dshHome>/ai-team/catalog/official/<version>/`.
 * Returns `{ updated: false }` if already current; on success returns `{ updated: true, version, previous, files, mirror }`; on failure throws and leaves the old version untouched.
 */
export async function syncOfficialCatalog({ dshHome, pluginVersion, fetchImpl = globalThis.fetch, mirrors = catalogMirrors(), pkg = CATALOG_PACKAGE, timeoutMs = 15000, force = false, now = () => new Date().toISOString() } = {}) {
	if (typeof fetchImpl !== 'function') throw new Error('The current host has no fetch; cannot sync online');
	const base = officialCatalogDir(dshHome);
	const current = officialStatus(dshHome);
	const latest = await latestVersion({ fetchImpl, mirrors, pkg, timeoutMs });
	if (!force && current !== null && current.version === latest.version) return { updated: false, version: current.version, latest: latest.version };
	// Prefer the mirror that just provided the version for downloads; fall back to other mirrors on failure.
	const ordered = [...mirrors.filter((m) => m.name === latest.mirror), ...mirrors.filter((m) => m.name !== latest.mirror)];
	mkdirSync(base, { recursive: true });
	const errors = [];
	for (const mirror of ordered) {
		const staging = join(base, `.staging-${latest.version}-${randomBytes(4).toString('hex')}`);
		try {
			const count = await downloadFrom(mirror, { fetchImpl, pkg, version: latest.version, pluginVersion, timeoutMs, staging });
			const target = join(base, latest.version);
			rmSync(target, { recursive: true, force: true });
			renameSync(staging, target);
			const record = { version: latest.version, syncedAt: now(), mirror: mirror.name, files: count };
			writeFileSync(join(base, 'current.json.tmp'), JSON.stringify(record, null, 2) + '\n');
			renameSync(join(base, 'current.json.tmp'), join(base, 'current.json'));
			// Keep only the current version: remove old version directories and leftover temp directories.
			for (const name of readdirSync(base)) {
				if (name === latest.version || name === 'current.json') continue;
				rmSync(join(base, name), { recursive: true, force: true });
			}
			return { updated: true, version: latest.version, previous: current?.version ?? null, files: count, mirror: mirror.name };
		} catch (error) {
			rmSync(staging, { recursive: true, force: true });
			errors.push(`${mirror.name}: ${error.message}`);
			// Package content problems (format, version, path, plugin version) will not be fixed by another mirror; fail immediately.
			if (/not recognized|does not match|requires plugin|path not allowed|over limit|too many/i.test(error.message)) break;
		}
	}
	throw new Error(`Failed to sync online catalog ${latest.version} (${errors.join('; ')})`);
}

/** Remove the local online catalog (fall back to the plugin bundle). */
export function clearOfficialCatalog(dshHome) {
	rmSync(officialCatalogDir(dshHome), { recursive: true, force: true });
}
