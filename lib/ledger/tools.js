/**
 * Ledger tools surface (R-15 / "plumbing's porcelain"): wrap the writer's existing read and
 * validation capabilities into human-readable operations independent of the host process — the promise "everything is recorded" holds only if it can be
 * **independently fulfilled**.
 *
 * Discipline: all read-only; **no gc/compaction/deletion** (D1 decision: append-only means history is immutable).
 *
 *   exportLedger(dir, outDir)   self-contained export: segment file copies + manifest.json +
 *                               verify-report.md (human-readable verification report)
 *   auditLedger(dir)            independently verify the hash chain and return a structured result (the human-readable report
 *                               is rendered by the CLI layer)
 *   statsLedger(dir)            segment/event/byte counts and first/last times
 */

import fsDefault from 'node:fs';
import pathDefault from 'node:path';
import { verifyChain } from './events.js';

function listSegments(dir, fs = fsDefault) {
	return fs.readdirSync(dir)
		.filter((name) => /^ledger-\d+\.jsonl$/.test(name))
		.sort();
}

function readEvents(dir, fs = fsDefault) {
	const segments = listSegments(dir, fs);
	const events = [];
	for (const name of segments) {
		const text = fs.readFileSync(pathDefault.join(dir, name), 'utf8');
		for (const line of text.split('\n')) {
			if (line.trim() === '') continue;
			events.push(JSON.parse(line));
		}
	}
	return { segments, events };
}

function bytesOf(dir, segments, fs = fsDefault) {
	let total = 0;
	for (const name of segments) {
		total += fs.statSync(pathDefault.join(dir, name)).size;
	}
	return total;
}

/** Independent verification: read all events → verifyChain (no locking, no disk writes, no host require). */
export function auditLedger(dir, options = {}) {
	const fs = options.fs ?? fsDefault;
	const { segments, events } = readEvents(dir, fs);
	const projectId = events[0]?.projectId ?? null;
	const chain = verifyChain(events, { projectId });
	return {
		ok: chain.ok,
		dir,
		projectId,
		segments,
		eventCount: events.length,
		head: events.length > 0 ? { seq: events.at(-1).seq, hash: events.at(-1).hash, at: events.at(-1).at } : null,
		error: chain.ok ? null : { code: chain.code, message: chain.message, details: chain.details ?? {}, index: chain.index ?? null },
	};
}

/** Segment/event/byte/first-last-time statistics. */
export function statsLedger(dir, options = {}) {
	const fs = options.fs ?? fsDefault;
	const { segments, events } = readEvents(dir, fs);
	const first = events[0] ?? null;
	const last = events.at(-1) ?? null;
	return {
		dir,
		segments: segments.length,
		segmentBytes: segments.length > 0 ? bytesOf(dir, segments, fs) : 0,
		eventCount: events.length,
		firstAt: first?.at ?? null,
		lastAt: last?.at ?? null,
		headSeq: last?.seq ?? 0,
		types: [...new Set(events.map((event) => event.type))].sort(),
	};
}

/**
 * Self-contained export: segment file copies (byte-level copy, no reorder or rewrite) + manifest.json (head/
 * event count/file list/export time) + verify-report.md (human-readable verification report). The export package
 * can be copied to any machine and re-checked independently with audit.
 */
export function exportLedger(dir, outDir, options = {}) {
	const fs = options.fs ?? fsDefault;
	const path = options.path ?? pathDefault;
	const audit = auditLedger(dir, { fs });
	fs.mkdirSync(outDir, { recursive: true });
	const copied = [];
	for (const name of audit.segments) {
		fs.copyFileSync(path.join(dir, name), path.join(outDir, name));
		copied.push({ name, bytes: fs.statSync(path.join(outDir, name)).size });
	}
	const manifest = {
		exportedAt: new Date().toISOString(),
		sourceDir: dir,
		projectId: audit.projectId,
		head: audit.head,
		eventCount: audit.eventCount,
		files: copied,
		verify: { ok: audit.ok, error: audit.error },
	};
	fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
	const lines = [
		'# Ledger export verify report', '',
		'- source: `' + dir + '`',
		'- projectId: `' + String(audit.projectId) + '`',
		'- events: ' + String(audit.eventCount),
		'- head: seq ' + String(audit.head?.seq ?? 0),
		'- hash chain: ' + (audit.ok ? '**OK**' : '**BROKEN**'),
		audit.error ? '- error: ' + audit.error.code + ' ' + audit.error.message : '- error: none',
		'- exportedAt: ' + manifest.exportedAt,
	];
	fs.writeFileSync(path.join(outDir, 'verify-report.md'), lines.join('\n') + '\n', 'utf8');
	return { ok: audit.ok, outDir, files: copied.map((file) => file.name).concat(['manifest.json', 'verify-report.md']) };
}
