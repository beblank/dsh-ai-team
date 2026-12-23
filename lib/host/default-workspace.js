/**
 * "Default workspace" resolution for the fresh-install default project / new-project dialog.
 *
 * Rules (decided by the user):
 * 1. Use the default directory only when the project workspace directory is **not specified**;
 * 2. once a project has switched workspace directory, use the project's own directory (this module only supplies defaults);
 * 3. the default must not be the plugin's own data directory, or members degrade to "working inside the ledger directory";
 * 4. the user's home **root** must not be the workspace — it must be a subdirectory under it (`~/works`);
 * 5. system directories (Windows / Program Files) are not team workspaces — the desktop launcher's
 *    cwd may be the program directory.
 *
 * Cross-platform: the home directory always comes from the caller's `homedir()` (Windows uses `USERPROFILE`,
 * Linux/macOS use `~`), and this module does not detect the platform itself, only joining paths with `join`.
 */

import { statSync } from 'node:fs';
import { join, sep } from 'node:path';

const SYSTEM_DIR = /^[a-z]:[\\/](windows|program files|program files \(x86\))([\\/]|$)/i;

/** Name of the workspace subdirectory under the user's home (never the home root itself). */
export const WORKSPACE_SUBDIR = 'works';

const isDirectory = (value) => {
	try { return statSync(value).isDirectory() === true; } catch { return false; }
};

/**
 * @param {{ configured?: string, cwd?: string, home?: string, dataDir?: string, excludeRoots?: string[] }} input
 * @returns {string} absolute directory; empty string when no usable directory is found.
 *   Note: the returned path **may not exist yet** — that is the `~/works` suggestion, which the caller creates.
 */
export function resolveDefaultWorkspace({ configured = '', cwd = '', home = '', dataDir = '', excludeRoots = [], exists = undefined } = {}) {
	const isDir = typeof exists === 'function' ? exists : isDirectory;
	const explicit = typeof configured === 'string' ? configured.trim() : '';
	const under = (value, root) => {
		if (typeof root !== 'string' || root === '') return false;
		const resolvedRoot = root.replace(/[\\/]+$/, '');
		return value === resolvedRoot || value.startsWith(`${resolvedRoot}${sep}`) || value.startsWith(`${resolvedRoot}/`);
	};
	const excluded = (value) => {
		// The plugin data directory can never be a workspace directory.
		if (under(value, dataDir)) return true;
		// The whole `~/.dsh` tree cannot be a workspace directory: the desktop launcher's cwd is the profile directory
		// (`…\.dsh\profiles\desktop`), and using it as a project workspace is wrong.
		for (const root of excludeRoots) if (under(value, root)) return true;
		return false;
	};
	// UNC paths (`\\wsl.localhost\…`, `\\server\share`) are not auto-suggested: they usually come from the launcher's
	// cwd (when the desktop app is started from a WSL directory), not the user's project directory, and member
	// tools read/write UNC slowly and easily hit permission problems. Explicit configuration is not affected.
	const isUnc = (value) => /^\\\\[^\\]/.test(value);
	for (const raw of [explicit, cwd]) {
		if (typeof raw !== 'string' || raw === '') continue;
		if (!isDir(raw)) continue;
		if (excluded(raw)) continue;
		// Explicitly configured directories are the user's responsibility; auto-detected system directories/UNC are always skipped.
		if (raw !== explicit && SYSTEM_DIR.test(raw)) continue;
		if (raw !== explicit && isUnc(raw)) continue;
		return raw;
	}
	// Backstop: the `works` subdirectory under the user's home (the caller passes homedir cross-platform).
	if (typeof home === 'string' && home !== '') {
		const suggested = join(home, WORKSPACE_SUBDIR);
		// Do not fall back when the home directory itself is excluded (e.g. home sits under ~/.dsh).
		if (!excluded(suggested)) return suggested;
	}
	return '';
}
