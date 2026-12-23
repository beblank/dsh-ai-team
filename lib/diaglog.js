/**
 * Plugin-owned diagnostic log: one JSONL file per day, appended serially,
 * rotated at a byte cap, and readable back through tail(). Both the Host
 * (boot, dispatch, wake, PMO, member failure/recovery) and the Client half
 * (via route rows) write into it, so "the panel shows no data" is answerable
 * from evidence. Levels: 'off' silent, 'errors' crash/fail rows only
 * (shipped default), 'full' everything (development).
 */
import { appendFile, mkdir, readFile, rename, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** The date-stamped file name carries the day; rows carry projectId/projectName. */
export function diagFileName(date = new Date()) {
	return `aiteam-diag-${date.toISOString().slice(0, 10)}.jsonl`;
}

export function defaultDiagDir() {
	// Must share the same source as the plugin data directory (`dshHome()`): otherwise isolated instances with `DSH_HOME` set
	// (tests, temporary profiles) write diagnostics into the **real** `~/.dsh/ai-team`, polluting production logs
	// — real logs even mixed in rows from test fixtures like `E:/definitely-not-existing-dir-xyz`.
	const home = typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.trim() !== ''
		? process.env.DSH_HOME
		: join(homedir(), '.dsh');
	return join(home, 'ai-team');
}

/** Rows worth keeping when the logger runs in `errors` mode. */
export function isErrorEvent(ev) {
	return typeof ev === 'string'
		&& (ev.endsWith('.fail') || ev === 'boot.refused' || ev === 'route.reject' || ev === 'ledger.repair'
			// Archive repair's **success** line must stay at the `errors` level: otherwise "was it repaired" can never be
			// determined (only the boot moment's deferred.fail line is visible).
			|| ev === 'host.repair.ok'
			// Same for reusing the original session (not creating a new subagent) after runtime recovery: it decides "will the member be woken again",
			// so it must be visible at the default publish level; otherwise only the failure line is seen and you cannot tell whether it recovered.
			|| ev === 'member.session.reused'
			// A wake stashed after a hot reload when the old tree has not dispersed is finally delivered: only this line can prove the member actually received it.
			|| ev === 'wake.tree-stale.recovered'
			// Wakes queued beyond the host concurrency limit are finally delivered: only this line can prove the queue made it.
			|| ev === 'wake.capacity.recovered'
			|| ev === 'heap.pressure' || ev === 'heap.recovered'
			// Which members were interrupted when a Human stopped: decides whether "still running after stop" is the plugin's fault.
			|| ev === 'team.interrupt'
			// Team sessions trying to wake/spawn agents during a stop were blocked: direct evidence that stop really stopped.
			|| ev === 'team.stopped.blocked'
			// SkillOpt one-shot subagents trying to call tools were blocked: direct evidence that answers did not act inside the real workspace.
			|| ev === 'skillopt.oneshot.tool.blocked'
			// Switching to a new team session (Human): old and new PMO and each member's old/new session.
			|| ev === 'team.renewed'
			// Whether the old session was removed from the workspace after rebuilding: decides whether the workspace list accumulates dead sessions with self-healing.
			|| ev === 'workspace.detach');
}

/**
 * @param options - { dir, maxBytes, now, enabled, level } seams for tests.
 * `level`: 'off' drops every row (published default footprint), 'errors' keeps
 * only crash/fail rows, 'full' writes everything (development).
 */
/**
 * Shared failure sink (process-level): library modules (ledger / registry / host-agent / skill-provider /
 * jobs) cannot get a `diag` instance and previously could only `console.warn` — such information is unsearchable in production.
 * At boot the plugin hands in the real diag with `installDiagSink()`; all `reportFail`
 * event names end with `.fail`, so they are written even at the default publish level `errors`.
 */
let sharedSink = null;

/** @returns {() => void} uninstall function (call at teardown to avoid writing to an old instance after hot reload). */
export function installDiagSink(sink) {
	sharedSink = typeof sink === 'function' ? sink : null;
	return () => { if (sharedSink === sink) sharedSink = null; };
}

/**
 * Record a failure: goes into diag (searchable) and keeps the original console output (visible in development).
 * The diag write never throws — the diagnostic channel must not itself crash its caller.
 */
export function reportFail(event, payload = {}, consoleText = '') {
	try {
		if (sharedSink !== null) sharedSink({ ev: event, ...payload });
	} catch { /* diagnostics must never break the caller */ }
	if (consoleText !== '') {
		try { console.warn(consoleText); } catch { /* console may be gone */ }
	}
}
export function createDiagLogger(options = {}) {
	const dir = options.dir ?? defaultDiagDir();
	const maxBytes = options.maxBytes ?? 1048576;
	const enabled = options.enabled !== false;
	const level = ['off', 'errors', 'full'].includes(options.level) ? options.level : 'errors';
	const now = options.now ?? (() => new Date());
	let queue = Promise.resolve();
	let dirReady = null;
	/** @type {number} */
	let appended = 0;

	const ensureDir = () => {
		if (dirReady === null) dirReady = mkdir(dir, { recursive: true });
		return dirReady;
	};

	const path = () => join(dir, diagFileName(now()));

	function append(row) {
		if (!enabled || level === 'off' || (level === 'errors' && !isErrorEvent(row.ev))) return queue;
		const line = `${JSON.stringify({ t: now().toISOString(), ...row })}\n`;
		queue = queue.then(async () => {
			await ensureDir();
			appended++;
			if (appended % 20 === 1) {
				// Cheap periodic rotation: stat at most every 20 appends.
				try {
					const info = await stat(path());
					if (info.size > maxBytes) await rename(path(), `${path()}.1`);
				} catch { /* first write: nothing to rotate */ }
			}
			await appendFile(path(), line, 'utf8');
		}).catch(() => void 0);
		return queue;
	}

	/**
	 * Read back the newest rows of today's file.
	 * @param count - rows to return, newest last.
	 */
	async function tail(count = 50) {
		let text = '';
		try {
			text = await readFile(path(), 'utf8');
		} catch {
			return { file: path(), rows: [] };
		}
		const rows = text
			.split('\n')
			.filter((line) => line !== '')
			.map((line) => {
				try {
					return JSON.parse(line);
				} catch {
					return { t: '?', ev: 'unparsed', line };
				}
			});
		return { file: path(), rows: rows.slice(-Math.max(1, Math.min(500, count))) };
	}

	return {
		append,
		tail,
		path,
		dir,
		get level() {
			return level;
		},
		get queueSize() {
			return appended;
		},
	};
}
