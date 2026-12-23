import { existsSync } from 'node:fs';

/**
 * Read the Human-decision table from a linked Markdown report.
 *
 * This is deliberately narrow: only a report containing a section titled
 * `6.` / `six` with a table gets converted. The Inbox still points back to the
 * source Thread; the table is exposed so Human does not have to open the report
 * just to discover the questions.
 */

function stripMarkdown(value) {
	return String(value ?? '')
		.replace(/\*\*/g, '')
		.replace(/`/g, '')
		.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
		.trim();
}

export function findReportPath(text) {
	if (typeof text !== 'string') return null;
	// Recognize all three forms: backslash absolute paths, forward-slash absolute paths, and paths with spaces (including quotes/code
	// fences). Matching only `[A-Za-z]:\\...` would keep valid local paths such as "E:/works/a b/report.md"
	// from ever reaching the Inbox.
	const patterns = [
		/"[A-Za-z]:[\\/][^"<>|\r\n]+?\.md"/g,
		/'[A-Za-z]:[\\/][^'<>|\r\n]+?\.md'/g,
		/`[A-Za-z]:[\\/][^`<>|\r\n]+?\.md`/g,
		/[A-Za-z]:[\\/][^\s"'<>|`]+?\.md\b/g,
	];
	// When several match, first check **which actually exists**: models often give an example path, then the real artifact path, and may
	// append a template example at the end — taking simply the first or last would each fail one way. Prefer a path that exists;
	// when none exists, fall back to the last mention, the model's final-answer convention.
	const hits = [];
	for (const pattern of patterns) {
		for (const match of text.matchAll(pattern)) {
			hits.push({ index: match.index ?? 0, path: match[0].replace(/^["'`]|["'`]$/g, '') });
		}
	}
	if (hits.length === 0) return null;
	hits.sort((a, b) => a.index - b.index);
	const existing = hits.filter((hit) => {
		try { return existsSync(hit.path); } catch { return false; }
	});
	return (existing.length > 0 ? existing[existing.length - 1] : hits[hits.length - 1]).path;
}

export function parseDecisionQuestions(markdown) {
	const lines = String(markdown ?? '').split(/\r?\n/);
	const start = lines.findIndex((line) => /^##\s*(6|six)[.\s]/.test(line) || /^##\s*(6|six)\s*$/.test(line));
	if (start < 0) return [];
	let end = lines.length;
	for (let index = start + 1; index < lines.length; index += 1) {
		if (/^##\s/.test(lines[index]) || /^---\s*$/.test(lines[index])) { end = index; break; }
	}
	const questions = [];
	for (const line of lines.slice(start + 1, end)) {
		if (!line.trim().startsWith('|')) continue;
		const cells = line.split('|').slice(1, -1).map((cell) => cell.trim());
		if (cells.length < 2) continue;
		if (!/^\d+$/.test(stripMarkdown(cells[0]))) continue;
		const text = stripMarkdown(cells[1]);
		if (text === '') continue;
		questions.push({
			id: `q${questions.length + 1}`,
			text,
			...(cells[2] ? { recommendation: stripMarkdown(cells[2]) } : {}),
			...(cells[3] ? { blocking: stripMarkdown(cells[3]) } : {}),
		});
	}
	return questions;
}
