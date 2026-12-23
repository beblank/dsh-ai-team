/**
 * **Platform-form** validation for workspace directories.
 *
 * Real incident: DSH web started under WSL (Linux) and the user entered `D:\works\localservice` in the directory field
 * — a Windows form. On POSIX this is just a **filename with backslashes** (a relative path), neither that drive nor
 * a useful error; member sessions then work in the wrong directory.
 *
 * Path form and existence are checked separately so dialogs and forms can keep precise errors.
 */

import { readFileSync, statSync } from 'node:fs';
import { ERRORS, fail } from '../domain/errors.js';

const WINDOWS_DRIVE = /^[A-Za-z]:[\\/]/;
const WINDOWS_DRIVE_BARE = /^[A-Za-z]:$/;
const UNC = /^\\\\[^\\]/;
const BACKSLASH = /\\/;

/** Convert a Windows path such as `D:\works\a` to the WSL path `/mnt/d/works/a`. */
export function windowsToWsl(raw) {
	const match = /^([A-Za-z]):[\\/]*(.*)$/.exec(String(raw ?? ''));
	if (match === null) return null;
	const drive = match[1].toLowerCase();
	const rest = match[2].replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/$/, '');
	return rest === '' ? `/mnt/${drive}` : `/mnt/${drive}/${rest}`;
}

/** Whether the host runs in WSL (`/proc/version` contains microsoft). Treat unreadable as regular Linux. */
export function isWsl() {
	if (process.platform !== 'linux') return false;
	try {
		return /microsoft/i.test(readFileSync('/proc/version', 'utf8'));
	} catch {
		return false;
	}
}

/** 'win32' | 'wsl' | 'posix' */
export function hostPlatform(platform = process.platform, wsl = undefined) {
	if (platform === 'win32') return 'win32';
	if (platform === 'linux' && (wsl ?? isWsl()) === true) return 'wsl';
	return 'posix';
}

/**
 * Validate whether the path form is compatible with the host platform.
 * @returns {{ ok: true } | { ok: false, code: string, message: string, suggestion?: string }}
 */
export function checkWorkspacePath(raw, options = {}) {
	const value = typeof raw === 'string' ? raw.trim() : '';
	if (value === '') return { ok: false, code: 'E_EMPTY', message: 'The workspace directory cannot be empty' };
	const platform = options.platform ?? process.platform;
	const host = hostPlatform(platform, options.wsl);
	if (host === 'win32') {
		// On Windows, a POSIX absolute path (`/mnt/d/x`) is not a valid drive path; Node interprets it as
		// the current drive root, easily landing somewhere unexpected. Give a clear hint directly.
		if (value.startsWith('/') && !WINDOWS_DRIVE.test(value)) {
			return {
				ok: false,
				code: 'E_PLATFORM_PATH',
				message: `Workspace directory "${value}" is a POSIX path, but this host is Windows; use a drive path such as D:/works/my-project`,
			};
		}
		return { ok: true };
	}
	// POSIX (including WSL): reject any Windows form and offer a usable alternative.
	if (UNC.test(value)) {
		return {
			ok: false,
			code: 'E_PLATFORM_PATH',
			message: `Workspace directory "${value}" is a Windows UNC path (\\\\wsl.localhost\\...), unusable on a Linux host; use a mount path such as /home/<user>/works`,
		};
	}
	if (WINDOWS_DRIVE.test(value) || WINDOWS_DRIVE_BARE.test(value) || (BACKSLASH.test(value) && !value.startsWith('/'))) {
		const suggestion = windowsToWsl(value);
		const hint = host === 'wsl' && suggestion !== null
			? `Use a mount path inside WSL: ${suggestion}`
			: 'Use a POSIX path such as /home/<user>/works/my-project';
		return {
			ok: false,
			code: 'E_PLATFORM_PATH',
			message: `Workspace directory "${value}" is a Windows path, but this host is Linux; ${hint}`,
			...(suggestion === null ? {} : { suggestion }),
		};
	}
	return { ok: true };
}

/** Validate the directory already chosen by the project/session; do not supply defaults or create directories. */
export function requireWorkspaceDirectory(workspacePath, status = 409) {
	const shape = checkWorkspacePath(workspacePath);
	if (!shape.ok) fail(ERRORS.INVALID_ARGUMENT, shape.message, { status, details: { suggestion: shape.suggestion ?? null } });
	let stat;
	try {
		stat = statSync(workspacePath);
	} catch {
		fail(ERRORS.INVALID_ARGUMENT, `Workspace directory does not exist: ${workspacePath}; create it first or choose an existing directory`, { status });
	}
	if (!stat.isDirectory()) fail(ERRORS.INVALID_ARGUMENT, `Workspace path is not a directory: ${workspacePath}`, { status });
	return workspacePath;
}

/** Example path for the directory input (matching the host platform). */
export function workspaceExample(platform = process.platform, options = {}) {
	const host = hostPlatform(platform, options.wsl);
	if (host === 'win32') return 'D:/works/my-project';
	if (host === 'wsl') return '/mnt/d/works/my-project';
	return '/home/user/works/my-project';
}
