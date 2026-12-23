import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { auditSubmission, claimsFromEvidence, requiredGateIssues, validateClaims } from '../lib/host/submission-audit.js';

test('malformed delivery claims explain the exact correction without accepting weaker evidence',()=>{
	for(const base of [undefined,'none (not a git repo)']) {
		assert.throws(()=>validateClaims({base,files:['src.js'],exitCode:0}),/artifacts.*omit the whole verification/);
	}
	assert.throws(()=>validateClaims({exitCode:0}),/named gates/);
	assert.throws(()=>validateClaims({gates:[{name:'node --test',result:'PASS'}],exitCode:0}),/containing spaces/);
});
import { openLedger } from '../lib/ledger/writer.js';
import { TeamService } from '../lib/host/service.js';
import { createTeamTool } from '../lib/host/member-tools.js';

function workspace(t) {
	const dir = mkdtempSync(join(tmpdir(), 'dsh-audit-'));
	t.after(() => rmSync(dir, { force: true, recursive: true }));
	const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', windowsHide: true }).trim();
	git('init', '-q');
	writeFileSync(join(dir, 'change.txt'), 'original\n');
	git('add', 'change.txt');
	git('-c', 'user.name=test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'base');
	return { dir, base: git('rev-parse', 'HEAD') };
}

test('a report named like the summary cannot borrow its test receipt',async t=>{
	const {dir}=workspace(t);
	writeFileSync(join(dir,'submission-summary.md'),'node --test exit=0');
	const result=await auditSubmission({reports:['submission-summary.md']},{workspace:dir,nodeTest:{exitCode:0}});
	assert.equal(result.reports.length,1);
	assert.match(result.issues[0],/unconfirmed/);
});

function shellRun(cwd, at, id = 'call', stdout = 'CLASS-CHECK class three-predicate machine check=FAIL (still red)\nDENOM-CHECK=PASS\nEXIT=1') {
	return [
		{ type: 'tool/call', data: { name: 'pwsh', callId: id } },
		{ type: 'job/settled', data: { kind: 'pwsh', owner: 's1', toolCall: { callId: id }, detail: 'exit code: 1' } },
		{ type: 'tool/result', data: { meta: { cwd }, message: { toolCallId: id, content: [{ text: stdout }] } } },
	].map((e, seq) => ({ ...e, time: at, seq }));
}

function persistence(events, inherited = 0) {
	return { stat: async () => ({ eventCount: events.length }), open: async id => {
		assert.equal(id, 's1');
		return { inheritedEventCount: inherited, read: async (o, n) => ({ events: events.slice(o, o + n) }), close: async () => {} };
	} };
}

const gates = [{ name: 'CLASS-CHECK', result: 'FAIL' }, { name: 'DENOM-CHECK', result: 'PASS' }];

test('plain evidence opts into the same audit with complete, unambiguous receipt lines', () => {
	const base = 'a'.repeat(40);
	assert.deepEqual(claimsFromEvidence([{ value: 'BASE='+base+'\nCHANGED=a.md' }, 'BUILD=PASS\r\nEXIT=0']), {
		base, files: ['a.md'], gates: [{ name: 'BUILD', result: 'PASS' }], exitCode: 0,
	});
	assert.equal(claimsFromEvidence(['previous BUILD=FAIL, next expected PASS', 'EXIT=0']), undefined);
	assert.throws(() => claimsFromEvidence(['BUILD=FAIL\nBUILD=PASS\nEXIT=0']), /multiple runs/);
	assert.deepEqual(claimsFromEvidence(['REPORT=review.md']), { reports: ['review.md'] });
});

test('current HEAD claims in prose are compared to the submission checkout, independently of BASE or a prior citation', async t => {
	const { dir, base } = workspace(t);
	execFileSync('git', ['-c','user.name=test','-c','user.email=test@example.invalid','commit','--allow-empty','-qm','next'], { cwd: dir });
	const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
	const historical = 'Previous card HEAD=' + base.slice(0, 8);
	const verify = summary => auditSubmission(undefined, { workspace: dir, summary });
	const bad = await verify('BASE=' + base + '\nOrdering note: captured HEAD=' + base.slice(0, 8) + '.');
	assert.equal(bad.head, head);
	assert.match(bad.issues.join('\n'), /submission summary:2 HEAD/);
	assert.deepEqual((await verify(historical + ', current captured HEAD=' + head.slice(0, 8))).issues, []);
	assert.ok((await verify('previous HEAD='+base+'; current HEAD='+base)).issues.length);
});

test('report assertions use the same shell result, keep history separate, and report the offending lines', async t => {
	const { dir } = workspace(t);
	const file = 'review.md';
	const ctx = { workspace: dir, since: 20, sessionId: 's1', persistence: () => persistence(shellRun(dir, 20, 'fresh', 'CLOCK=PASS\nTOTALS=PASS').map(e => {
		if (e.type === 'job/settled') e.data.detail = 'exit code: 0';
		return e;
	})) };
	const claims = { reports: [file], gates: [{ name:'CLOCK',result:'PASS' }], exitCode:0 };
	writeFileSync(join(dir,file), 'Report\n> CLOCK FAIL due to the sampling interval.\nIndependent re-run exitCode=1; four gates: TOTALS=PASS / CLOCK=FAIL (interval).');
	const bad = await auditSubmission(claims,ctx);
	assert.equal(bad.issues.length,3);
	assert.ok(bad.issues.some(s=>s.includes('review.md:3 exit declared 1, measured 0')));
	writeFileSync(join(dir,file), '## Historical results\nCLOCK=FAIL, EXIT=1\n## Current review\nPrevious CLOCK=FAIL, current CLOCK=PASS, exitCode=0.');
	const good = await auditSubmission(claims,ctx);
	assert.deepEqual(good.issues,[]);
	assert.notEqual(good.reports[0].sha256,bad.reports[0].sha256);
	writeFileSync(join(dir,file), 'CLOCK/TOTALS all FAIL');
	assert.equal((await auditSubmission(claims,ctx)).issues.length, 2);
});

test('missing, oversized or linked delivery reports cannot provide a valid receipt', async t => {
	const { dir } = workspace(t);
	const outside = mkdtempSync(join(tmpdir(),'dsh-external-report-'));
	t.after(()=>rmSync(outside,{force:true,recursive:true}));
	writeFileSync(join(outside,'r.md'),'CLOCK=PASS');
	symlinkSync(outside,join(dir,'linked'),process.platform==='win32'?'junction':'dir');
	writeFileSync(join(dir,'big.md'),Buffer.alloc(4*1024*1024+1));
	for(const file of ['missing.md','big.md','linked/r.md']){
		const result=await auditSubmission({reports:[file]}, {workspace:dir});
		assert.ok(result.issues.length); assert.deepEqual(result.reports,[]);
	}
	for(const f of ['../outside.md','.git/config','C:/report','/root/file']) assert.throws(()=>validateClaims({reports:[f]}));
});

test('submit rejects inconsistent evidence before QA and retries the same revision after correction', async t => {
	const { dir, base } = workspace(t);
	const root = mkdtempSync(join(tmpdir(), 'dsh-audit-ledger-'));
	t.after(() => rmSync(root, { force: true, recursive: true }));
	const projectId = 'prj_audit';
	const ledger = openLedger({ dir: root, projectId, fsync: false });
	const events = [];
	let at = 20;
	const service = new TeamService({ ledger, now: () => at, persistence: () => persistence(events) });
	const dispatch = (type, payload, actor = { kind: 'human', memberId: 'h' }) => service.dispatch({ type, payload, actor, projectId });
	try {
		for (const [id, kind] of [['h', 'human'], ['w', 'agent'], ['q', 'agent']]) await dispatch('member.add', { id, kind, name: id, role: id === 'q' ? 'QA' : 'Dev' });
		await dispatch('member.bind', { memberId: 'w', sessionId: 's1' });
		await dispatch('project.create', { name: 'P', ownerId: 'h', workspacePath: dir });
		const tool = createTeamTool({ getState: () => service.state, dispatch: c => service.dispatch(c) });
		const checklist = ['GATE DENOM-CHECK=PASS', 'GATE EXIT=1', 'REPORT=proof/report.md'];
		const checks = checklist.map(item => ({ item, passed: true }));
		const { task } = await dispatch('task.create', { title: 'Card', resultDefinition: 'evidence', assigneeId: 'w', qaChecklist: checklist });
		const taskId = task.id, session = { agent: { id: 's1' } }, qa = { kind: 'agent', memberId: 'q' };
		await tool.execute({ action: 'claim', taskId, expectedRevision: 1 }, session);
		writeFileSync(join(dir, 'new.txt'), 'new\n');
		const submit = (revision, claims) => tool.execute({ action: 'submit', taskId, expectedRevision: revision, summary: 'Observation results', evidence: ['shell run'], verification: claims }, session);
		events.push(...shellRun(dir, ++at));
		mkdirSync(join(dir,'proof'));
		writeFileSync(join(dir,'proof/report.md'),'Independent re-run, exitCode=1.');
		let res = await submit(2, { base, files: ['change.txt'], gates: [{ name: 'CLASS-CHECK', result: 'PASS' }], exitCode: 0 });
		assert.equal(res.ok, false);
		assert.match(res.error.message, /Git did not find the declared changes/);
		assert.match(res.error.message, /Exit code declared 0/);
		assert.match(res.error.message, /CLASS-CHECK/);
		assert.equal(service.state.tasks[taskId].status, 'in_progress');
		assert.equal(service.state.tasks[taskId].revision, 2);
		const head = ledger.headSeq;
		const again = await submit(2, { base, files: ['change.txt'], gates, exitCode: 1 });
		assert.equal(again.ok, false);
		assert.equal(ledger.headSeq, head);
		res = await submit(2, { base, files: ['new.txt'], gates, exitCode: 1 });
		assert.equal(res.ok, true);
		at++;
		await dispatch('task.request_changes', { taskId, expectedRevision: 3, note: 'Revision' }, qa);
		const reportOnly = await tool.execute({ action: 'submit', taskId, expectedRevision: 4,
			summary: 'Submit the report', evidence: ['REPORT=proof/report.md'] }, session);
		assert.equal(reportOnly.ok, false);
		assert.match(reportOnly.error.message, /No DSH gate run record/);
		assert.equal(service.state.tasks[taskId].revision, 4);
		events.push(...shellRun(dir, ++at, 'fresh'));
		res = await submit(4, { base, files: ['new.txt'], gates, exitCode: 1 });
		assert.deepEqual(res.task.verification.issues, []);
		assert.equal(res.task.verification.run.callId, 'fresh');
		assert.equal(res.task.verification.reports[0].file, 'proof/report.md');
		writeFileSync(join(dir,'proof/report.md'),'Independent re-run: DENOM-CHECK=FAIL, exitCode=0.');
		await assert.rejects(dispatch('task.accept', { taskId, expectedRevision: 5, checks }, qa), /The delivered body changed during acceptance/);
		writeFileSync(join(dir,'proof/report.md'),'Independent re-run, exitCode=1.');
		writeFileSync(join(dir, 'new.txt'), 'changed after submission\n');
		await assert.rejects(dispatch('task.accept', { taskId, expectedRevision: 5, checks }, qa), /The file content changed during acceptance/);
		rmSync(join(dir, 'new.txt'));
		await assert.rejects(dispatch('task.accept', { taskId, expectedRevision: 5 }, qa), /The file content changed during acceptance/);
		writeFileSync(join(dir, 'new.txt'), 'new\n');
		assert.equal((await dispatch('task.accept', { taskId, expectedRevision: 5, checks }, qa)).task.status, 'done');
	} finally { await ledger.close(); }
	const replay = openLedger({ dir: root, projectId, fsync: false });
	try { assert.equal(Object.values(replay.state.tasks)[0].verification.run.exitCode, 1); }
	finally { await replay.close(); }
});

test('a report-only gate needs a settled process even when the printed result matches', async t => {
	const { dir } = workspace(t);
	const events = shellRun(dir, 23, 'shell', 'BUILD=PASS').filter(e => e.type !== 'job/settled');
	const ctx = { workspace: dir, persistence: () => persistence(events), sessionId: 's1', since: 20, summary: 'BUILD=PASS' };
	const result = await auditSubmission(undefined, ctx);
	assert.deepEqual(result.run.gates, [{ name: 'BUILD', actual: 'PASS' }]);
	assert.match(result.issues.join(' '), /process exit code/);
});

test('no evidence is borrowed across sessions, runs, workspaces, inherited history or review rounds', async t => {
	const { dir } = workspace(t);
	const check = async (events, inherited = 0, summary = '') => auditSubmission({ gates, exitCode: 1 }, {
		workspace: dir, since: 20, sessionId: 's1', persistence: () => persistence(events, inherited), summary,
	});
	assert.deepEqual((await check(shellRun(dir, 20))).issues, []);
	const run = (await check(shellRun(dir, 20))).run;
	assert.deepEqual(requiredGateIssues(['GATE CLASS-CHECK=FAIL', 'GATE EXIT=1'], run), []);
	assert.equal(requiredGateIssues(['GATE CLASS-CHECK=PASS', 'GATE EXIT=0'], run).length, 2);
	const nested = shellRun(dir, 20, 'wrapper', 'CLASS-CHECK=FAIL\nDENOM-CHECK=PASS\nEXITCODE=1 OUTLINES=98');
	nested[1].data.detail = 'exit code: 0';
	assert.match((await check(nested)).issues.join('\n'), /The exit code reported by the gate 1 does not match the DSH process exit code 0/);
	assert.ok((await check(shellRun(dir, 20), 0, 'CLASS-CHECK=PASS')).issues.length);
	assert.deepEqual((await check(shellRun(dir, 20), 0, 'Previous CLASS-CHECK=PASS; the re-run conclusion is corrected in this declaration.')).issues, []);
	const missing = shellRun(dir, 20); missing[1].data.owner = 'other';
	assert.equal((await check(missing)).run.exitCode, null);
	const nonShell = shellRun(dir, 20); nonShell[0].data.name = 'team';
	assert.equal((await check(nonShell)).run, null);
	for (const [events, inherited] of [[shellRun(dir, 18), 0], [shellRun(dir, 20), 3], [shellRun(tmpdir(), 20), 0]]) assert.equal((await check(events, inherited)).run, null);
	const newer = shellRun(dir, 21, 'latest', 'CLASS-CHECK=PASS\nCLASS-CHECK=FAIL');
	const res = await check([...shellRun(dir, 20), ...newer]);
	assert.equal(res.run.callId, 'latest');
	assert.deepEqual(res.run.gates.map(g => g.actual), [null, null]);
});

test('file comparison handles staged changes, deletion, untracked files and literal pathspec characters', async t => {
	const { dir, base } = workspace(t);
	rmSync(join(dir, 'change.txt'));
	writeFileSync(join(dir, 'add[1].txt'), 'new\n');
	execFileSync('git', ['--literal-pathspecs', 'add', '--', 'add[1].txt'], { cwd: dir });
	const res = await auditSubmission({ base, files: ['change.txt', 'add[1].txt', 'add1.txt'] }, { workspace: dir });
	assert.deepEqual(res.files.map(f => f.changed), [true, true, false]);
	for (const claims of [{ base: 'HEAD', files: ['a'] }, { base, files: ['../a'] }, { base, files: ['C:/a'] }, { gates, exitCode: '0' }, {}, { gates: [...gates, gates[0]], exitCode: 0 }]) assert.throws(() => validateClaims(claims));
});
