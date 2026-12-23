/**
 * Profile namespace resolution and one-time legacy namespace migration.
 *
 * Background: the desktop launcher does not export `DSH_PROFILE`, but passes the profile directory as a **positional argument** to
 * the host (`… <dsh-root> C:\Users\…\.dsh\profiles\desktop …`). The old parser only recognized
 * `--profile <name>`, so all desktop profile ledgers landed in `ai-team/default/`,
 * and the two profiles shared one namespace.
 *
 * But fixing only the parser would leave data already in `default/` behind (the team would vanish from the UI),
 * so add a **data-driven, one-time, reversible** migration rule: migrate only when the old namespace clearly has more data than the
 * target namespace, rename and keep the target's original content, and delete nothing.
 */

import { existsSync, readdirSync, renameSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** Parse the profile name from startup args/env. */
export function resolveProfileName(argv = process.argv, env = process.env) {
	return resolveProfile(argv, env).name;
}

/**
 * Same as `resolveProfileName`, but also reports the **source**:
 * - `flag`: `--profile x` / `--profile=x` (explicit CLI)
 * - `argv-path`: `…/profiles/<name>` in a positional argument (desktop launcher)
 * - `env` / `default`
 *
 * Migration is allowed only for `argv-path`: that legacy-namespace pitfall was caused by the desktop launcher;
 * if a CLI started with `--profile ai-team` also moved desktop data over, it would steal
 * the GUI's team.
 */
export function resolveProfile(argv = process.argv, env = process.env) {
	const list = Array.isArray(argv) ? argv.map(String) : [];
	const flagAt = list.indexOf('--profile');
	if (flagAt >= 0 && typeof list[flagAt + 1] === 'string' && list[flagAt + 1] !== '') {
		return { name: list[flagAt + 1], source: 'flag' };
	}
	const inline = list.find((arg) => arg.startsWith('--profile='));
	if (inline !== undefined) {
		const value = inline.slice('--profile='.length);
		if (value !== '') return { name: value, source: 'flag' };
	}
	// Positional argument form: …/profiles/<name> (recognize both Windows backslashes and POSIX slashes).
	for (const arg of list) {
		const match = /[\\/]profiles[\\/]([^\\/]+)[\\/]?$/.exec(arg);
		if (match !== null) return { name: match[1], source: 'argv-path' };
	}
	if (env?.DSH_PROFILE) return { name: env.DSH_PROFILE, source: 'env' };
	// Fallback: some launchers pass only dsh-root, not the profile directory, so both checks above miss
	// and the ledger is written into `ai-team/default/` (reproduced in the field). In that case, if `~/.dsh/profiles` has
	// **only one** profile, it must be the current profile.
	const only = singleProfileName(env);
	if (only !== null) return { name: only, source: 'profiles-single' };
	return { name: 'default', source: 'default' };
}

/** The unique profile name under `~/.dsh/profiles`; null if absent or multiple (no guessing). */
export function singleProfileName(env = process.env) {
	try {
		const home = typeof env?.DSH_HOME === 'string' && env.DSH_HOME.trim() !== ''
			? env.DSH_HOME
			: join(homedir(), '.dsh');
		const entries = readdirSync(join(home, 'profiles'), { withFileTypes: true })
			.filter((entry) => entry.isDirectory())
			.map((entry) => entry.name);
		return entries.length === 1 ? entries[0] : null;
	} catch {
		return null;
	}
}

/** Total bytes of all files under a directory; missing directory counts as 0. */
export function dirBytes(dir) {
	if (!existsSync(dir)) return 0;
	let total = 0;
	const walk = (current) => {
		let entries = [];
		try { entries = readdirSync(current, { withFileTypes: true }); } catch { return; }
		for (const entry of entries) {
			const full = join(current, entry.name);
			if (entry.isDirectory()) { walk(full); continue; }
			try { total += statSync(full).size; } catch { /* vanished */ }
		}
	};
	walk(dir);
	return total;
}

/**
 * Migrate to the target namespace when the old namespace clearly has more data.
 * @returns {'migrated'|'kept'|'none'} migrated=migrated, kept=target newer/larger, none=no old data
 */
export function migrateLegacyNamespace({ fromDir, toDir, diag = null, now = Date.now, rename = renameSync }) {
	if (fromDir === toDir) return 'none';
	if (!existsSync(join(fromDir, 'projects.json'))) return 'none';
	const legacyBytes = dirBytes(fromDir);
	const targetBytes = dirBytes(toDir);
	if (legacyBytes <= targetBytes) return 'kept';
	let supersededDir = null;
	try {
		if (existsSync(toDir)) {
			// Rename and keep the target's original content (do not delete) for rollback and manual verification.
			supersededDir = `${toDir}.superseded-${now()}`;
			rename(toDir, supersededDir);
		}
		rename(fromDir, toDir);
		diag?.append?.({ ev: 'ledger.namespace.migrated', from: fromDir, to: toDir, legacyBytes, targetBytes });
		return 'migrated';
	} catch (error) {
		// If the second step fails the target has already been moved away: it must be restored, or the next boot rebuilds the registry
		// with an empty directory and the user sees "the team was wiped" while the data sits only in superseded.
		if (supersededDir !== null && !existsSync(toDir)) {
			try {
				rename(supersededDir, toDir);
				diag?.append?.({ ev: 'ledger.namespace.migrate.rollback', to: toDir, superseded: supersededDir });
			} catch (rollbackError) {
				diag?.append?.({ ev: 'ledger.namespace.rollback.fail', to: toDir, superseded: supersededDir, message: rollbackError?.message ?? String(rollbackError) });
			}
		}
		diag?.append?.({ ev: 'ledger.namespace.migrate.fail', from: fromDir, to: toDir, message: error?.message ?? String(error) });
		return 'kept';
	}
}
