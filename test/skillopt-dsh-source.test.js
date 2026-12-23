// The `dsh` transcript source for SkillOpt-Sleep: let the nightly loop learn from DeepSeek Harness sessions (including Wenyuan Pavilion members).
// Real run (il2c, 11-16): the engine recognized only claude/codex/... sources, so it could not read a single DSH session; the agent wrote
// transcript_source 'dsh_team' into config, making the engine report Unknown transcript source every night.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zstdCompressSync } from 'node:zlib';

const vendor = fileURLToPath(new URL('../lib/vendor/skillopt', import.meta.url));
const python = process.env.SKILLOPT_PYTHON ?? 'python';
const hasPython = spawnSync(python, ['--version'], { encoding: 'utf8' }).status === 0;
const skip = hasPython ? false : 'python is not available';

const T0 = Date.parse('2026-11-16T02:00:00Z');
const header = (id, cwd, extra = {}) => ({ type: 'session', version: 4, id, createdAt: T0, cwd, ...extra });
const ev = (type, seq, data) => ({ type, seq, time: T0 + seq * 60_000, data });
const user = (seq, text, kind = 'user') => ev('user/message', seq, { id: `u${seq}`, role: 'user', content: [{ type: 'text', text }], source: { kind } });
const assistant = (seq, blocks) => ev('assistant/message', seq, { turn: 1, step: seq, message: { role: 'assistant', content: blocks }, stream: [] });

/** session.v4.jsonl.zstd as DSH writes it: one zstd frame per flush, optionally with a torn tail. */
function writeSession(home, key, records, { torn = false, mtime } = {}) {
	const dir = join(home, 'sessions', key, records[0].id);
	mkdirSync(dir, { recursive: true });
	const lines = records.map((r) => `${JSON.stringify(r)}\n`);
	const half = Math.ceil(lines.length / 2);
	const frames = [zstdCompressSync(Buffer.from(lines.slice(0, half).join(''))), zstdCompressSync(Buffer.from(lines.slice(half).join('')))];
	if (torn) {
		const partial = zstdCompressSync(Buffer.from(`${JSON.stringify(ev('assistant/message', 99, {}))}\n`));
		frames.push(partial.subarray(0, Math.floor(partial.length / 2)));
	}
	const file = join(dir, 'session.v4.jsonl.zstd');
	writeFileSync(file, Buffer.concat(frames));
	if (mtime !== undefined) utimesSync(file, mtime / 1000, mtime / 1000);
	return file;
}

function harvest(home, project, since = '') {
	const run = spawnSync(python, ['-X', 'utf8', '-c', [
		'import json, sys',
		`sys.path.insert(0, ${JSON.stringify(vendor)})`,
		'from skillopt_sleep.harvest_dsh import harvest_dsh',
		`ds = harvest_dsh(${JSON.stringify(join(home, 'sessions'))}, node=${JSON.stringify(process.execPath)}, scope="invoked", invoked_project=${JSON.stringify(project)}, since_iso=${JSON.stringify(since)} or None)`,
		'print(json.dumps([d.to_dict() for d in ds], ensure_ascii=False))',
	].join('\n')], { encoding: 'utf8' });
	assert.equal(run.status, 0, run.stderr);
	return JSON.parse(run.stdout);
}

test('dsh source skips the SkillOpt subagents that answer, judge or generate in the project directory', { skip }, () => {
	// Real il2c run: after one handoff night, 38 of 39 new sessions were skillopt-* one-shot subagents, with questions delivered as
	// user messages; without skipping them, "answering SkillOpt questions" would be mined as team tasks.
	const home = mkdtempSync(join(tmpdir(), 'skillopt-dsh-'));
	const workspace = join(home, 'ws', 'il2c');
	try {
		const descriptor = (label) => ev('subagent/descriptor', 0, { version: 3, mode: 'continuable', provider: 'spawn', label });
		const child = (id, label) => writeSession(home, '--ws-il2c--', [
			header(id, workspace, { parentSession: 'session-team-host-x', origin: 'subagent' }),
			descriptor(label),
			user(2, "You are mining a user's past AI-assistant sessions to find RECURRING tasks"),
			assistant(3, [{ type: 'text', text: '[]' }]),
			user(4, 'and score it again'),
			assistant(5, [{ type: 'text', text: '{"score": 0.5}' }]),
		]);
		child('answer-1', 'skillopt-reviewer-handoff-846de7a7f7d2943d');
		child('judge-1', 'skillopt-judge-job1-1');
		child('wave-1', 'moyuan-tail267');
		// il2c night 8: the PMO was woken one by one by answer subagents and dispatched 23 more subagents to answer them (labels are agent-N).
		writeSession(home, '--ws-il2c--', [
			header('pmo-answer-1', workspace, { parentSession: 'session-team-host-x', origin: 'subagent' }),
			descriptor('agent-71'),
			user(2, `Read the question for id 2722860529e1 in ${workspace}\\.skillopt-sleep-handoff\\PROMPTS.md and answer it`),
			assistant(3, [{ type: 'text', text: '[]' }]),
			user(4, 'Continue'),
			assistant(5, [{ type: 'text', text: 'ok' }]),
		]);
		// A normal team session later mentions the handoff directory in passing: do not drop the whole team session for that.
		writeSession(home, '--ws-il2c--', [
			header('lead-1', workspace),
			user(1, 'Add GBK boundary tests for csvstat; verify.ps1 -Only csvstat must pass'),
			assistant(2, [{ type: 'text', text: 'Done.' }]),
			user(3, 'Also check whether .skillopt-sleep-handoff has any unanswered questions'),
			assistant(4, [{ type: 'text', text: 'None.' }]),
		]);
		const digests = harvest(home, workspace);
		assert.deepEqual(digests.map((d) => d.session_id).sort(), ['lead-1', 'wave-1'], 'team work still counts; engine work does not, whoever spawned it');
	} finally {
		rmSync(home, { recursive: true, force: true });
	}
});

test('dsh source digests the sessions opened in the project, member sessions included', { skip }, () => {
	const home = mkdtempSync(join(tmpdir(), 'skillopt-dsh-'));
	const workspace = join(home, 'ws', 'il2c');
	try {
		writeSession(home, '--ws-il2c--', [
			header('member-1', workspace.replaceAll('\\', '/'), { parentSession: 'session-team-host-x', origin: 'subagent' }),
			ev('turn/start', 1, { turn: 1 }),
			// Wenyuan Pavilion task wakes are delivered as agent-message relays (real il2c: member sessions have 37 relays and 1 user message).
			user(2, 'Agent lead sent a message: [Task boundary] [Qinglan] Team event: #3 Fix the csvstat gate, result definition: verify.ps1 -Only csvstat passes', 'agent-message'),
			user(3, '<system-reminder>skills available</system-reminder>', 'skill-catalog'),
			user(4, 'Time sampled while preparing turn 1, step 1: 2026-11-16T10:00:00+08:00', 'time-context'),
			assistant(5, [{ type: 'reasoning', text: 'Private reasoning must not enter the summary' }, { type: 'text', text: 'Fixed; I will re-check tonight at 03:17.' }]),
			ev('tool/call', 6, { turn: 1, step: 1, callId: 'c1', name: 'pwsh', arguments: '{"command":"secret args"}' }),
			user(7, '[Wenyuan Pavilion - delivery discipline] You just deferred an action to a specific clock time: "re-check tonight at 03:17".', 'ai-team'),
			ev('tool/call', 8, { turn: 1, step: 2, callId: 'c2', name: 'team', arguments: '{}' }),
			user(9, 'Background subagent x finished and will do no further work unless you send it more.', 'subagent-settled'),
			user(10, 'No, it still fails; run it again'),
			assistant(11, [{ type: 'text', text: 'Passed after the re-run.' }]),
		], { torn: true });
		writeSession(home, '--elsewhere--', [
			header('other-1', join(home, 'ws', 'other').replaceAll('\\', '/')),
			user(1, 'Request from another project'),
			assistant(2, [{ type: 'text', text: 'ok' }]),
		]);

		const digests = harvest(home, workspace);
		assert.deepEqual(digests.map((d) => d.session_id), ['member-1'], 'only the project’s sessions');
		const [d] = digests;
		assert.equal(d.n_user_turns, 3, 'task relay, plugin correction and the human prompt; host bookkeeping is not intent');
		assert.match(d.user_prompts[0], /^\[Task boundary\] .*Fix the csvstat gate/, 'relay prefix removed');
		assert.ok(d.feedback_signals.includes('neg:ai-team-correction'), 'a plugin correction marks the previous reply as wrong');
		assert.deepEqual(d.tools_used, ['pwsh', 'team']);
		assert.equal(d.n_assistant_turns, 2, 'the torn tail frame of a live session is ignored');
		assert.ok(d.assistant_finals.every((t) => !t.includes('Private reasoning')), 'reasoning stays private');
		assert.ok(!JSON.stringify(d).includes('secret args'), 'tool arguments are never copied');
		assert.match(d.started_at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/, 'local timestamps in the engine’s since_iso format');
	} finally {
		rmSync(home, { recursive: true, force: true });
	}
});

test('dsh source skips logs not written since the last harvest without decoding them', { skip }, () => {
	const home = mkdtempSync(join(tmpdir(), 'skillopt-dsh-'));
	const workspace = join(home, 'ws', 'p');
	try {
		const old = Date.parse('2026-11-01T00:00:00');
		writeSession(home, '--p--', [header('old-1', workspace), user(1, 'Old request'), assistant(2, [{ type: 'text', text: 'ok' }])], { mtime: old });
		writeSession(home, '--p--', [header('new-1', workspace), user(1, 'New request'), assistant(2, [{ type: 'text', text: 'ok' }])]);
		const ids = harvest(home, workspace, '2026-11-10T00:00:00').map((d) => d.session_id);
		assert.deepEqual(ids, ['new-1']);
	} finally {
		rmSync(home, { recursive: true, force: true });
	}
});

test('dsh source mines the request, not the member identity block that prefixes AI-team activations', { skip }, async () => {
	const { memberIdentity } = await import('../lib/domain/member-profile.js');
	const home = mkdtempSync(join(tmpdir(), 'skillopt-dsh-'));
	const workspace = join(home, 'ws', 'p');
	try {
		const identity = memberIdentity({ name: 'Moyuan', role: 'PMO Lead', personality: 'Define verifiable outcomes first, then split Tasks.', skills: ['ai-team-core'], notes: ['test'] });
		writeSession(home, '--p--', [
			header('lead-1', workspace),
			user(1, `${identity}\n\n[Moyuan] Team event: This batch of tasks is fully accepted; report the results to the Human.`),
			assistant(2, [{ type: 'text', text: 'Reported.' }]),
			user(3, `${memberIdentity({ name: 'Moyuan', role: 'PMO Lead' })}\n\nNext batch: add boundary test cases for csvstat.`),
			assistant(4, [{ type: 'text', text: 'Card created.' }]),
		]);
		const [d] = harvest(home, workspace);
		assert.deepEqual(d.user_prompts, ['[Moyuan] Team event: This batch of tasks is fully accepted; report the results to the Human.', 'Next batch: add boundary test cases for csvstat.']);
	} finally {
		rmSync(home, { recursive: true, force: true });
	}
});

test('dsh is a supported transcript source; the CLI accepts it', { skip }, () => {
	const run = spawnSync(python, ['-X', 'utf8', '-c', [
		'import sys',
		`sys.path.insert(0, ${JSON.stringify(vendor)})`,
		'from skillopt_sleep.harvest_sources import normalize_transcript_source',
		'print(normalize_transcript_source(" DSH "))',
	].join('\n')], { encoding: 'utf8' });
	assert.equal(run.status, 0, run.stderr);
	assert.equal(run.stdout.trim(), 'dsh');
});

test('a handoff night with no tasks drops its digest pin, so the next night harvests again', { skip }, () => {
	// Real il2c run: a run from an auto source left an empty .skillopt-sleep-handoff/digests.json, and every following night reused this
	// empty pin without harvesting — 10 registered DSH sessions still showed "no tasks mined".
	const home = mkdtempSync(join(tmpdir(), 'skillopt-dsh-'));
	const workspace = join(home, 'ws', 'p');
	const pin = join(workspace, '.skillopt-sleep-handoff', 'digests.json');
	try {
		mkdirSync(join(workspace, '.skillopt-sleep-handoff'), { recursive: true });
		writeFileSync(pin, '[]');
		writeSession(join(home, '.dsh'), '--p--', [
			header('lead-1', workspace),
			user(1, 'Add GBK and UTF-16 boundary tests for csvstat; verify.ps1 -Only csvstat must pass'),
			assistant(2, [{ type: 'text', text: 'Done; gates pass.' }]),
			user(3, 'Also extend the encodingall test cases to cover Latin-1'),
			assistant(4, [{ type: 'text', text: 'Covered.' }]),
		]);
		const env = { ...process.env, USERPROFILE: home, HOME: home, DSH_HOME: join(home, '.dsh'), DSH_NODE: process.execPath };
		const night = () => spawnSync(python, ['-X', 'utf8', '-m', 'skillopt_sleep', 'run', '--project', workspace, '--backend', 'handoff', '--source', 'dsh', '--lookback-hours', '0'], { cwd: vendor, env, encoding: 'utf8' });

		const first = night();
		assert.match(first.stdout + first.stderr, /no tasks mined/, 'the stale empty pin is replayed once');
		assert.equal(existsSync(pin), false, 'and then dropped');

		rmSync(join(home, '.skillopt-sleep'), { recursive: true, force: true }); // Only to make the second night rescan the same session
		const second = night();
		assert.doesNotMatch(second.stdout + second.stderr, /no tasks mined/);
		const pinned = JSON.parse(readFileSync(pin, 'utf8'));
		assert.deepEqual(pinned.map((d) => d.session_id), ['lead-1'], 'the DSH session is harvested and pinned for the round');
	} finally {
		rmSync(home, { recursive: true, force: true });
	}
});

test('installed SkillOpt tasks are listed: schtasks reports task paths with a leading backslash', { skip }, () => {
	// Real schtasks /query /fo csv (decoded from CP936): the headers are Chinese, and task names are paths with a leading \.
	const sample = ['"TaskName","Next Run Time","Status"', '"\\aidrama-pass","N/A","Ready"', '"\\SkillOpt-Sleep-12d591e63a2d03aa9d7f","2026/11/17 3:17:00","Ready"', '', 'Folder: \\Microsoft'].join('\r\n');
	const run = spawnSync(python, ['-X', 'utf8', '-c', [
		'import json, sys',
		`sys.path.insert(0, ${JSON.stringify(vendor)})`,
		'from skillopt_sleep import scheduler',
		`print(json.dumps(scheduler._parse_win_task_names(${JSON.stringify(sample)})))`,
	].join('\n')], { encoding: 'utf8' });
	assert.equal(run.status, 0, run.stderr);
	assert.deepEqual(JSON.parse(run.stdout), ['SkillOpt-Sleep-12d591e63a2d03aa9d7f']);
});

test('schtasks output is decoded in the console code page, so UTF-8 mode still lists tasks', { skip: process.platform !== 'win32' ? 'Windows only' : skip }, () => {
	const run = spawnSync(python, ['-X', 'utf8', '-c', [
		'import sys',
		`sys.path.insert(0, ${JSON.stringify(vendor)})`,
		'from skillopt_sleep import scheduler',
		'print(scheduler._console_encoding())',
		'proc = scheduler._run_schtasks(["/query", "/fo", "csv"])',
		'print(proc.returncode, proc.stdout is not None and len(proc.stdout) > 0)',
		'print(type(scheduler._list_win_tasks()).__name__)',
	].join('\n')], { encoding: 'utf8' });
	assert.equal(run.status, 0, run.stderr);
	assert.doesNotMatch(run.stderr, /UnicodeDecodeError/, 'the reader thread must not fail on non-UTF-8 console output');
	const [encoding, query, listed] = run.stdout.trim().split(/\r?\n/);
	assert.match(encoding, /^cp\d+$/);
	assert.equal(query, '0 True', 'schtasks /query output reaches Python');
	assert.equal(listed, 'list');
});

test('a chatty judge reply that restates the JSON format before its answer is still scored', { skip }, () => {
	// il2c night 11: every judge score was recorded as judge-parse-failed, although replies ended with a valid {"score": ...} —
	// the opening restated the prompt format "return only JSON {"score": <0..1>, ...}", greedy matching consumed from there to the end, and parsing failed.
	const run = spawnSync(python, ['-X', 'utf8', '-c', [
		'import json',
		'from skillopt_sleep.backend import _extract_json',
		'from skillopt_sleep.handoff_backend import HandoffBackend',
		'from skillopt_sleep.types import TaskRecord',
		'chatty = \'This task is to grade the response and return only JSON in the form {"score": <0..1>, "reason": "..."}. The rubric asks for A and B.\\n\\n{"score": 0.85, "reason": "covers A and B"}\'',
		'unclosed = \'I need to evaluate it.\\n\\n{"score": 0.78, "reason": "strong structure, generic evidence."\'',
		'class Fixed(HandoffBackend):',
		'    def __init__(self, reply): self.reply = reply',
		'    def _cached_call(self, key, prompt, max_tokens=0): return self.reply',
		'task = TaskRecord(id="t", project="p", intent="i", reference="rubric", reference_kind="rubric")',
		'print(json.dumps({',
		'  "chatty": _extract_json(chatty, "object"),',
		'  "array": _extract_json(\'see [x] then [{"op": "add"}]\', "array"),',
		'  "plain": _extract_json(\'{"score": 0.5}\', "object"),',
		'  "none": _extract_json("no json here", "object"),',
		'  "judge_chatty": list(Fixed(chatty).judge(task, "r")),',
		'  "judge_unclosed": list(Fixed(unclosed).judge(task, "r")),',
		'  "judge_none": list(Fixed("no score").judge(task, "r")),',
		'}))',
	].join('\n')], { cwd: vendor, encoding: 'utf8' });
	assert.equal(run.status, 0, run.stderr);
	const out = JSON.parse(run.stdout);
	assert.deepEqual(out.chatty, { score: 0.85, reason: 'covers A and B' });
	assert.deepEqual(out.array, [{ op: 'add' }]);
	assert.deepEqual(out.plain, { score: 0.5 });
	assert.equal(out.none, null);
	assert.deepEqual(out.judge_chatty, [1, 0.85, 'covers A and B']);
	assert.deepEqual(out.judge_unclosed, [0, 0.78, 'judge-score-only']);
	assert.deepEqual(out.judge_none, [0, 0, 'judge-parse-failed']);
});
