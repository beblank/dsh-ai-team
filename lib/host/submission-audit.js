import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createReadStream, realpathSync } from 'node:fs';
import { lstat, readlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { ERRORS, fail } from '../domain/errors.js';
import { bodyClaims, readDeliveryReport } from './report-audit.js';

const exec = promisify(execFile);
export const shellTools = new Set(['bash', 'pwsh']);
export function settledExit(job) {
	const code = /^exit code: (-?\d+)$/.exec(job?.detail ?? '');
	return code ? Number(code[1]) : null;
}
const gateId = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const gateRequirement = /^GATE ([A-Za-z][A-Za-z0-9_-]{0,63})=(PASS|FAIL)$/;
const invalidPath = f => typeof f !== 'string' || !f || f.length > 500 || /[:\\\x00-\x1f]/.test(f) || f.split('/').some(p => !p || p === '.' || p === '..' || p.toLowerCase() === '.git');

// A compact receipt in ordinary submit evidence uses the same comparison as
// structured tool arguments. Match whole lines so prose and historic examples
// don't accidentally turn into declarations.
export function claimsFromEvidence(evidence, reportsOnly = false) {
	const files = new Set(), reports = new Set(), gates = new Map(), bases = new Set(), codes = new Set();
	for (const entry of evidence ?? []) {
		const value = typeof entry === 'string' ? entry : entry?.value;
		if (typeof value !== 'string') continue;
		for (const raw of value.split(/\r?\n/)) {
			const line = raw.trim();
			const file = /^CHANGED=(.+)$/.exec(line);
			const report = /^REPORT=(.+)$/.exec(line);
			if (report) reports.add(report[1]);
			if (reportsOnly) continue;
			const base = /^BASE=([a-f0-9]{40}|[a-f0-9]{64})$/.exec(line);
			const gate = /^([A-Z][A-Z0-9_-]{0,63})=(PASS|FAIL)$/.exec(line);
			const exit = /^EXIT(?:CODE)?=(-?\d+)$/.exec(line);
			if (file) files.add(file[1]);
			if (base) bases.add(base[1]);
			if (gate) {
				const values = gates.get(gate[1]) ?? new Set();
				gates.set(gate[1], values.add(gate[2]));
			}
			if (exit) codes.add(Number(exit[1]));
		}
	}
	const hasFiles = bases.size && files.size, hasRun = codes.size && gates.size;
	if (!hasFiles && !hasRun && !reports.size) return undefined;
	if ((hasFiles && bases.size > 1) || (hasRun && (codes.size > 1 || [...gates.values()].some(values => values.size > 1)))) {
		fail(ERRORS.INVALID_ARGUMENT, "Evidence contains multiple runs or baselines; use verification to identify this submission's conclusion");
	}
	return { ...(hasFiles ? { base: [...bases][0], files: [...files] } : {}), ...(reports.size ? { reports: [...reports] } : {}),
		...(hasRun ? { gates: [...gates].map(([name, values]) => ({ name, result: [...values][0] })), exitCode: [...codes][0] } : {}) };
}

export function validateClaims(claims) {
	const invalid = () => fail(ERRORS.INVALID_ARGUMENT, 'verification expects changed files with a full Git base, relative report paths, or named PASS/FAIL gates with an integer exitCode');
	if (!claims || typeof claims !== 'object' || Array.isArray(claims)) invalid();
	const { base, files = [], reports = [], gates = [], exitCode } = claims;
	if (Array.isArray(files) && files.length && (typeof base !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(base)))
		fail(ERRORS.INVALID_ARGUMENT,'verification.files applies only to a verifiable Git full commit hash base. Without a Git base, submit relative paths in top-level artifacts and leave files and base empty. If there are no named gates or reports, omit the whole verification object and write test results into summary.');
	if (exitCode !== undefined && Array.isArray(gates) && !gates.length)
		fail(ERRORS.INVALID_ARGUMENT,'verification.exitCode must be submitted together with the named gates of this real run. Ordinary tests do not need a separate exit code; use top-level artifacts and summary, and keep the gates the checklist requires.');
	if (!Array.isArray(files) || files.length > 64 || !Array.isArray(reports) || reports.length > 8 || !Array.isArray(gates) || gates.length > 32 || !(files.length || gates.length || reports.length)) invalid();
	if (files.some(invalidPath) || reports.some(invalidPath) || new Set(reports).size !== reports.length) invalid();
	if (gates.some(g => !g || typeof g.name !== 'string' || !gateId.test(g.name) || !['PASS', 'FAIL'].includes(g.result)))
		fail(ERRORS.INVALID_ARGUMENT,'gates must correspond to real run output NAME=PASS or NAME=FAIL; names are identifiers starting with a letter and cannot be commands containing spaces. Do not submit gates and exitCode when there are no named gates.');
	if ((gates.length > 0) !== (exitCode !== undefined) || (exitCode !== undefined && !Number.isSafeInteger(exitCode))) invalid();
	if (new Set(files).size !== files.length || new Set(gates.map(g => g.name)).size !== gates.length) invalid();
	return { ...(files.length ? { base, files } : {}), ...(reports.length ? { reports } : {}), ...(gates.length ? { gates: gates.map(({ name, result }) => ({ name, result })), exitCode } : {}) };
}

async function workingBlob(cwd, file, algorithm) {
	const target = path.join(cwd, file);
	let stat;
	try { stat = await lstat(target); } catch (error) {
		if (error.code === 'ENOENT') return { blob: null, mode: '000000' };
		throw error;
	}
	// Git does not descend through a symlink in place of a tracked directory.
	const parent = path.dirname(target);
	if (path.relative(path.join(realpathSync(cwd), path.dirname(file)), realpathSync(parent)) !== '') {
		return { blob: null, mode: '000000' };
	}
	const hash = createHash(algorithm);
	if (stat.isSymbolicLink()) {
		const link = await readlink(target, { encoding: 'buffer' });
		return { blob: hash.update('blob ' + link.length + '\0').update(link).digest('hex'), mode: '120000' };
	}
	if (!stat.isFile()) throw Error('expected file');
	hash.update('blob ' + stat.size + '\0');
	for await (const chunk of createReadStream(target)) hash.update(chunk);
	return { blob: hash.digest('hex'), mode: stat.mode & 0o111 ? '100755' : '100644' };
}

async function inspectFiles(cwd, claims) {
	const git = async args => (await exec('git', ['--literal-pathspecs', ...args], { cwd, windowsHide: true, timeout: 10000, maxBuffer: 1024 * 1024 })).stdout;
	const root = realpathSync((await git(['rev-parse', '--show-toplevel'])).trim());
	if (path.relative(realpathSync(cwd), root) !== '') throw Error('workspace is not repository root');
	await git(['merge-base', '--is-ancestor', claims.base, 'HEAD']);
	const args = ['--', ...claims.files];
	const raw = (await git(['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--raw', '--no-abbrev', '-z', claims.base, ...args])).split('\0');
	const tracked = new Map();
	for (let i = 0; i + 1 < raw.length; i += 2) tracked.set(raw[i + 1], raw[i].slice(1).split(' '));
	const added = await git(['ls-files', '--others', '--exclude-standard', '-z', ...args]);
	const untracked = new Set(added.split('\0').filter(Boolean));
	const files = [];
	for (const file of claims.files) {
		const entry = tracked.get(file);
		if (!entry && !untracked.has(file)) { files.push({ file, changed: false }); continue; }
		const { blob, mode } = await workingBlob(cwd, file, claims.base.length === 40 ? 'sha1' : 'sha256');
		const changed = entry ? entry[0] !== entry[1] || entry[2] !== blob : blob !== null;
		files.push({ file, changed, blob, mode: entry?.[1] ?? mode });
	}
	return files;
}

// Ignore inherited history and previous rounds. Only DSH's settled job supplies
// the exit code; a printed EXIT=0 or a model's summary cannot replace it.
export async function readGateRun(persistence, { sessionId, since, workspace, gates }) {
	const handle = await persistence.open(sessionId, 'read');
	try {
		const floor = handle.inheritedEventCount ?? 0;
		const events = [];
		const end = handle.eventCount ?? (await persistence.stat?.(sessionId))?.eventCount;
		const backwards = Number.isSafeInteger(end);
		let cursor = backwards ? end : floor;
		while (!backwards || cursor > floor) {
			const offset = backwards ? Math.max(floor, cursor - 128) : cursor;
			const size = backwards ? cursor - offset : 128;
			const { events: page } = await handle.read(offset, size);
			const selected = page.filter(e => {
				if (e.time < since || e.surfaceOp?.op === 'replace') return false;
				if (e.type === 'tool/call') return shellTools.has(e.data.name);
				if (e.type === 'job/settled') return e.data.owner === sessionId;
				if (e.type !== 'tool/result' || !e.data.meta?.cwd) return false;
				return e.data.message?.content?.some(part => gates.some(gate => part.text?.includes(gate.name)));
			});
			if (backwards) events.unshift(...selected);
			else events.push(...selected);
			if (page.length < size || (backwards && page.every(e => e.time < since))) break;
			cursor = backwards ? offset : cursor + size;
		}
		const calls = new Set(events.filter(e => e.type === 'tool/call' && shellTools.has(e.data.name)).map(e => e.data.callId));
		const jobs = new Map(events.filter(e => e.type === 'job/settled' && e.data.owner === sessionId && shellTools.has(e.data.kind))
			.map(e => [e.data.toolCall?.callId, e.data]));
		const root = realpathSync(workspace);
		for (const event of events.reverse()) {
			if (event.type !== 'tool/result') continue;
			const { message, meta } = event.data;
			const callId = message?.toolCallId;
			if (!calls.has(callId) || typeof meta?.cwd !== 'string') continue;
			try { if (path.relative(root, realpathSync(meta.cwd)) !== '') continue; } catch { continue; }
			const stdout = (message.content ?? []).map(part => part.text ?? '').join('\n');
			const results = gates.map(({ name }) => {
				const pattern = new RegExp('^' + name + '(?:[ \\t:]+[^\\r\\n=]*)?[ \\t]*=[ \\t]*(PASS|FAIL)(?=$|[\\s(])', 'gm');
				const values = new Set(Array.from(stdout.matchAll(pattern), m => m[1]));
				return { name, actual: values.size === 1 ? [...values][0] : null, found: values.size > 0 };
			});
			if (!results.some(r => r.found)) continue;
			const job = jobs.get(callId);
			const reportedExitCodes = [...new Set(Array.from(stdout.matchAll(/^EXIT(?:CODE)?[ \t]*=[ \t]*(-?\d+)(?=\s|$)/gim), m => Number(m[1])))];
			return { callId, seq: event.seq, exitCode: settledExit(job), reportedExitCodes, gates: results.map(({ name, actual }) => ({ name, actual })) };
		}
		return null;
	} finally { await handle.close(); }
}

export async function auditSubmission(claims, context) {
	// Resubmissions may correct a declaration. A new report alone does not
	// replace the previous round's file scope or gate and exit-code checks.
	const expected = { ...context.previousExpected, ...(claims === undefined ? {} : validateClaims(claims)) };
	const issues = [];
	const assertions = [];
	function collect(text, source, summary = false) {
		for (const claim of bodyClaims(text)) {
			if (assertions.length >= 2048) { issues.push(source + ' has too many body assertions to verify completely'); break; }
			assertions.push({ ...claim, source, nodeTest: summary && claim.nodeTest });
		}
	}
	collect(context.summary ?? '', 'submission summary', true);
	const reports = [];
	for (const file of expected.reports ?? []) {
		try {
			const { text, fingerprint } = await readDeliveryReport(context.workspace, file);
			collect(text, file);
			reports.push(fingerprint);
		} catch { issues.push('Cannot read a UTF-8 delivery body inside the project: ' + file); }
	}
	let files, run, head;
	if (expected.files) {
		try {
			files = await inspectFiles(context.workspace, expected);
			for (const item of files) if (!item.changed) issues.push('Git did not find the declared changes: ' + item.file);
		} catch { issues.push('Cannot verify the Git base or worktree'); }
	}
	if (assertions.some(a => a.key === 'HEAD')) {
		try {
			if (!context.workspace) throw Error('missing workspace');
			head = (await exec('git', ['rev-parse', '--verify', 'HEAD^{commit}'], { cwd: context.workspace, windowsHide: true, timeout: 10000 })).stdout.trim();
		} catch { issues.push('Cannot read the Git HEAD at submission time'); }
	}
	const gateNames = new Set((expected.gates ?? []).map(g => g.name));
	for (const item of context.qaChecklist ?? []) {
		const required = gateRequirement.exec(item);
		if (required) gateNames.add(required[1]);
	}
	for (const a of assertions) if (a.key === 'gate') gateNames.add(a.name);
	if (gateNames.size) {
		try { run = await readGateRun(context.persistence(), { ...context, gates: [...gateNames].map(name => ({ name })) }); } catch { run = null; }
		if (!run) issues.push('No DSH gate run record was found for this task in this workspace. In the executor current session at the project root, reuse this card existing gate commands so pwsh/bash outputs the actual name and PASS/FAIL of each gate, and keep the process exit code. REPORT points to the report or log to verify; do not execute it as a script.');
		else {
			for (const [i, gate] of (expected.gates ?? []).entries()) {
				const actual = run.gates[i].actual;
				if (actual !== gate.result) issues.push(gate.name + ' declared ' + gate.result + ', measured ' + (actual ?? 'unconfirmed'));
			}
			if (run.exitCode === null && expected.exitCode === undefined) issues.push('A named gate lacks a process exit code recorded by DSH; wait for the command to end or rerun it.');
			if (expected.exitCode !== undefined && run.exitCode !== expected.exitCode) issues.push('Exit code declared ' + expected.exitCode + ', measured ' + (run.exitCode ?? 'unconfirmed'));
			if (run.reportedExitCodes.some(code => code !== run.exitCode)) {
				issues.push('The exit code reported by the gate ' + run.reportedExitCodes.join('/') + ' does not match the DSH process exit code ' + (run.exitCode ?? '?') + '; make the outer command propagate the gate exit code and rerun');
			}
		}
	}
	const observed = new Map(run?.gates.map(g => [g.name, g.actual]));
	for (const a of assertions) {
		// Only the same-revision, settled test can substantiate its own exit in the
		// summary. Never use it to stand in for a report or a required named gate.
		const exit = a.nodeTest && !gateNames.size ? context.nodeTest?.exitCode : run?.exitCode;
		const actual = a.key === 'HEAD' ? head : a.key === 'exit' ? exit : observed.get(a.name);
		const matches = a.key === 'HEAD' ? head?.startsWith(a.value) : actual === a.value;
		if (!matches) issues.push(a.source + ':' + a.line + ' ' + (a.name ?? a.key) + ' declared ' + a.value + ', measured ' + (actual ?? 'unconfirmed'));
		if (issues.length >= 24) break;
	}
	return { expected, files, run, issues, ...(expected.reports ? { reports } : {}), ...(head ? { head } : {}) };
}

// Only explicit checklist requirements constrain which observed results may be
// accepted. Diagnostic cards can legitimately require or explain a red gate.
export function requiredGateIssues(checklist, run) {
	const issues = [];
	for (const item of checklist ?? []) {
		const gate = gateRequirement.exec(item);
		if (gate && run?.gates.find(g => g.name === gate[1])?.actual !== gate[2]) issues.push('Unmet acceptance item ' + item);
		const exit = /^GATE EXIT=(-?\d+)$/.exec(item);
		if (exit && run?.exitCode !== Number(exit[1])) issues.push('Unmet acceptance item ' + item);
	}
	return issues;
}
