import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findReportPath, parseDecisionQuestions } from '../lib/host/decision-report.js';

test('parses the Human decision table from a markdown report', () => {
	const markdown = [
		'# report',
		'## 6. Questions that need a Human decision',
		'| # | Question | Options and recommendation | Blocker |',
		'|---|---|---|---|',
		'| 1 | **Depth of reimplementation**: A/B/C? | Recommend B | Decide scope |',
		'| 2 | Target users? | Personal use / teaching | T6 |',
		'---',
		'## 7. Self-check',
	].join('\n');
	const questions = parseDecisionQuestions(markdown);
	assert.equal(questions.length, 2);
	assert.equal(questions[0].text, 'Depth of reimplementation: A/B/C?');
	assert.equal(questions[0].recommendation, 'Recommend B');
	assert.equal(questions[0].blocking, 'Decide scope');
	assert.equal(questions[1].text, 'Target users?');
});

test('falls back to the last mention when no candidate exists', () => {
	// When neither exists, take the last path mentioned, following the "final answer" convention.
	assert.equal(findReportPath('Report: E:\\work\\report.md, old draft E:\\work\\old.md'), 'E:\\work\\old.md');
	assert.equal(findReportPath('no path'), null);
});

test('accepts a spelled-out section number (six) for the decision table', () => {
	const markdown = [
		'# report',
		'## six. Things you need to decide',
		'| # | Question | Recommendation | Blocker |',
		'|---|---|---|---|',
		'| 1 | Go with A or B? | A | None |',
	].join('\n');
	const questions = parseDecisionQuestions(markdown);
	assert.equal(questions.length, 1);
	assert.match(questions[0].text, /Go with A or B/);
});

test('prefers a path that exists over a trailing template example', (t) => {
	// The real artifact exists while the trailing template does not: decide by existence, not "first/last".
	const dir = mkdtempSync(join(tmpdir(), 'aiteam-report-'));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const real = join(dir, 'decision-report.md');
	writeFileSync(real, '# report\n', 'utf8');
	const thread = [
		`The artifact has been written to \`${real}\`; please review it.`,
		'',
		'## Appendix: example format',
		'- Report path: `E:/works/demo/template.md`',
	].join('\n');
	assert.equal(findReportPath(thread), real);
});

test('falls back to the last mention when no candidate exists', () => {
	assert.equal(findReportPath('example D:/tmp/a.md, actual E:/works/real.md'), 'E:/works/real.md');
});
