/**
 * Host wiring for the SkillOpt adopt gate: wire "read candidate/baseline" and "independent judge" to
 * DSH services. Kept separate from adopt-gate.js (pure protocol) so the protocol can be unit-tested and the wiring tested in integration.
 *
 * The baseline is the current live SKILL.md content: before adopt, the live file is the before version
 * (staging only writes candidates), so no git history is needed for the comparison.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { judgePair } from './judge-runner.js';

/** Quote one argv element (single-quote form valid for both Windows cmd and POSIX sh). */
export function quoteArgv(argv) {
	const quote = (value) => {
		const text = String(value);
		if (text === '' || /[\s"'`$\\!&|<>()*?^%;]/.test(text)) return '"' + text.replace(/"/g, '\\"') + '"';
		return text;
	};
	return argv.map(quote).join(' ');
}

/**
 * A model-controlled project is interpolated into shell commands, so validate it before it reaches the shell.
 * `quoteArgv` only adds quotes: `$(...)` and backticks are still expanded inside double quotes,
 * and under pwsh `\"` is not an escape either — quotes alone cannot stop injection. Require a
 * real, existing absolute directory that contains no shell metacharacters.
 */
export function assertSafeProjectDir(dir) {
	if (typeof dir !== 'string' || dir.trim() === '') throw new Error('project directory is required');
	const text = dir.trim();
	if (!isAbsolute(text)) throw new Error('project directory must be an absolute path');
	if (/[\u0000-\u001f`$;|&<>(){}[\]*?"'!^%\r\n]/.test(text)) {
		throw new Error('project directory must not contain shell metacharacters');
	}
	if (!existsSync(text) || statSync(text).isDirectory() !== true) {
		throw new Error('project directory does not exist');
	}
	return text;
}

/** Run the engine CLI (read-only commands such as status); returns {exitCode, stdout, stderr}. */
export async function runEngineCli(shell, args, options = {}) {
	const request = {
		command: quoteArgv(args),
		timeoutMs: options.timeoutMs ?? 60_000,
		signal: options.signal,
	};
	const spec = typeof shell?.resolve === 'function' ? shell.resolve(request) : request;
	const exec = typeof shell?.execute === 'function'
		? await shell.execute(spec)
		: await shell.run(spec);
	const result = typeof exec?.result === 'function' ? await exec.result() : exec;
	const text = (value) => (typeof value === 'string' ? value : value?.text ?? '');
	return {
		exitCode: result?.exitCode ?? null,
		stdout: text(result?.stdout),
		stderr: text(result?.stderr),
		timedOut: result?.timedOut === true,
	};
}

/**
 * Build readPair: find the latest staging from engine status and read the candidate and baseline from the staging directory.
 * @param {{shell:object, engineScript:string, python?:string, diag?:object}} deps
 * @returns {(projectDir: string) => Promise<{before:string, after:string, skillPath:string|null}>}
 */
export function makeReadPair(deps) {
	const { shell, engineScript, python = 'python', diag } = deps;
	return async (projectDir) => {
		const safeDir = assertSafeProjectDir(projectDir);
		const status = await runEngineCli(shell, [python, engineScript, 'status', '--json', '--project', safeDir]);
		if (status.timedOut) throw new Error('engine status timed out');
		const raw = status.stdout.slice(status.stdout.indexOf('{'));
		let payload;
		try {
			payload = JSON.parse(raw);
		} catch {
			throw new Error(`cannot parse engine status: ${(status.stderr || status.stdout).slice(0, 200)}`);
		}
		const stagingDir = payload?.latest_staging;
		if (typeof stagingDir !== 'string' || stagingDir === '' || !existsSync(stagingDir)) {
			throw new Error('no staged proposal (run skillopt_run first; latest_staging is empty)');
		}
		const names = readdirSync(stagingDir);
		const markdown = names.filter((name) => name.toLowerCase().endsWith('.md'));
		const manifests = names.filter((name) => name.toLowerCase().endsWith('.json'));
		if (markdown.length === 0 || manifests.length === 0) {
			throw new Error(`staging ${stagingDir} has no proposal/manifest pair (found: ${names.join(', ') || 'nothing'})`);
		}
		// manifest: take the first line containing live_skill_path (field name follows the engine).
		let livePath = null;
		for (const manifestName of manifests) {
			try {
				const manifest = JSON.parse(readFileSync(join(stagingDir, manifestName), 'utf8'));
				const rows = Array.isArray(manifest) ? manifest : manifest?.skills ?? manifest?.proposals ?? [manifest];
				const row = (Array.isArray(rows) ? rows : []).find((entry) => typeof entry?.live_skill_path === 'string');
				if (row !== undefined) { livePath = row.live_skill_path; break; }
			} catch { /* try next */ }
		}
		const after = readFileSync(join(stagingDir, markdown[0]), 'utf8');
		if (livePath === null || !existsSync(livePath)) {
			// Falling back to a "baseline inside the candidate" when no baseline exists is not viable — the gate handles rejection.
			throw new Error('staging manifest has no reachable live_skill_path; baseline unavailable');
		}
		const before = readFileSync(livePath, 'utf8');
		diag?.append?.({ ev: 'skillopt.readpair', project: projectDir, stagingDir, livePath, bytesBefore: before.length, bytesAfter: after.length });
		return { before, after, skillPath: livePath };
	};
}

/**
 * Build the judge function (for the adopt gate): lazily get parent/provider and start independent blind-review subagents.
 * @param {object} deps
 * @param {object} deps.subagents ctx.get('subagents')
 * @param {ReturnType<typeof import('../runtime/member-starts.js').createMemberStartQueue>} [deps.memberStarts]
 * @param {() => Promise<{agent: object}>} deps.ensureParent
 * @param {() => string} deps.providerName
 * @param {number} [deps.votes]
 * @param {object} [deps.diag]
 */
export function makeJudge(deps) {
	const { subagents, memberStarts, ensureParent, providerName, votes, diag } = deps;
	return async ({ before, after, projectDir }) => {
		const parentInfo = await ensureParent();
		const provider = providerName();
		const result = await judgePair({
			before,
			after,
			subagents,
			memberStarts,
			parent: parentInfo?.agent,
			provider,
			cwd: projectDir,
			votes,
		});
		diag?.append?.({
			ev: 'skillopt.judge',
			project: projectDir,
			verdict: result.verdict,
			better: result.better,
			worse: result.worse,
			ties: result.ties,
			valid: result.valid,
			errors: result.errors,
		});
		return result;
	};
}
