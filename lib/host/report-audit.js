import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import path from 'node:path';

// Reports may be ignored by Git. Read one bounded regular UTF-8 file, and
// fingerprint exactly the bytes inspected. The ledger stores no report body.
export async function readDeliveryReport(workspace, file) {
	const root = await realpath(workspace);
	const target = path.join(root, file);
	if (path.relative(target, await realpath(target)) !== '') throw Error('linked report');
	const before = await lstat(target);
	if (!before.isFile()) throw Error('expected a regular report');
	const handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
	try {
		const stat = await handle.stat();
		const limit = 4 * 1024 * 1024;
		if (!stat.isFile() || stat.dev !== before.dev || stat.ino !== before.ino || stat.size > limit) throw Error('invalid report size or type');
		const bytes = Buffer.alloc(stat.size + 1);
		let used = 0;
		while (used < bytes.length) {
			const { bytesRead } = await handle.read(bytes, used, bytes.length - used, used);
			if (!bytesRead) break;
			used += bytesRead;
		}
		if (used !== stat.size) throw Error('report changed during read');
		const data = bytes.subarray(0, used);
		const text = new TextDecoder('utf-8', { fatal: true }).decode(data);
		if (text.includes('\0')) throw Error('binary report');
		return { text, fingerprint: { file, sha256: createHash('sha256').update(data).digest('hex') } };
	} finally { await handle.close(); }
}

const historical = /上一?轮|前轮|前卡|上次|此前|之前|曾经|历史|(?:基线|起点)\s*HEAD|示例|举例|例如|\bprevious(?:ly)?\b|\bhistorical\b|\bexample\b/iu;
const scopeMarker = new RegExp('(?=' + historical.source + '|本轮|本次|当前|现已|此次|独立复跑|\\bcurrent(?:ly)?\\b|\\bnow\\b)', 'iu');
const headClaim = /(?:(?:当前|摄时|本轮|本次|current)\s*(?:Git\s+)?HEAD\b\s*(?:[≡=:：]|为|is)?\s*|(?:^|\s)HEAD\s*[≡=:：]\s*)([a-f0-9]{7,64})(?![\da-z])/gi;
const outcomeClaim = /(?<![A-Za-z0-9_-])([A-Za-z][A-Za-z0-9_-]{0,63})\s*(?:[=:：≡]\s*|[ \t]+)(PASS|FAIL)\b/g;
const exitClaim = /(?<![A-Za-z0-9_-])(?:exit(?:[ _-]?code)?|退出码)\s*(?:[=:：≡]|为|is)\s*(-?\d+)\b/gi;

// Check explicit assertions. Old results and worked examples may coexist with
// this run's results; classify the local clause, not the entire paragraph.
export function* bodyClaims(text) {
	let historyLevel = 0;
	let quotedFence = false;
	let lineNumber = 0;
	for (const raw of text.split(/\r?\n/)) {
		lineNumber++;
		const heading = /^(#{1,6})\s+(.+)/.exec(raw);
		if (heading) {
			if (historyLevel && heading[1].length <= historyLevel) historyLevel = 0;
			if (!historyLevel && historical.test(heading[2])) historyLevel = heading[1].length;
		}
		if (historyLevel) continue;
		if (/^\s*\x60{3}/.test(raw)) {
			// A fenced example is documentation; plain output blocks are still evidence.
			quotedFence = !quotedFence && /^\s*\x60{3}(?:js|ts|bash|sh|pwsh|powershell|json|python)\s*$/i.test(raw);
			continue;
		}
		if (quotedFence) continue;
		let past = false;
		for (const part of raw.replace(/[\x60*]/g, '').split(scopeMarker)) {
			if (historical.test(part)) past = true;
			else if (/^(?:本轮|本次|当前|现已|此次|独立复跑|current(?:ly)?\b|now\b)/iu.test(part)) past = false;
			if (past) continue;
			for (const m of part.matchAll(headClaim)) yield { key: 'HEAD', value: m[1].toLowerCase(), line: lineNumber };
			for (const m of part.matchAll(/(?<![A-Za-z0-9_-])([A-Z][A-Z0-9_-]*(?:\/[A-Z][A-Z0-9_-]*)+)\s*(?:(?:[一二三四五六七八九十\d]+门)?(?:全部|全|均|all)\s*|\s+)(PASS|FAIL)\b/g)) {
				for (const name of m[1].split('/')) yield { key: 'gate', name, value: m[2], line: lineNumber };
			}
			for (const m of part.matchAll(outcomeClaim)) {
				if (m[1] === m[1].toUpperCase() || /[=:：≡]/.test(m[0])) yield { key: 'gate', name: m[1], value: m[2], line: lineNumber };
			}
			for (const m of part.matchAll(exitClaim)) {
				const prefix=part.slice(0,m.index);
				// Attribute only a plain test summary, never a second command or exit on the same line.
				const nodeTest=/\bnode\s+--test\b(?:(?:pass(?:ed)?|fail(?:ed)?|tests?|实跑|通过|运行|用例)|[\s、,，:：/()（）\d])*$/i.test(prefix);
				yield { key: 'exit', value: Number(m[1]), line: lineNumber, nodeTest };
			}
		}
	}
}
