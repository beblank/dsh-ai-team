/**
 * Shared primitives for persisting proposals: content fingerprint, live file backup, atomic replace.
 *
 * Use all three together: first check by sha whether live is still the reviewed baseline (concurrent conflict), then back up,
 * and finally replace atomically with tmp + rename. Skipping any step can silently overwrite manual edits made during review
 * or leave a half-written SKILL.md after a mid-write crash.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** 12-character content fingerprint: enough to distinguish proposal revisions and fit in one column of results.tsv. */
export function sha12(text) {
	return createHash('sha256').update(String(text ?? ''), 'utf8').digest('hex').slice(0, 12);
}

/** Back up the live text to `.skillopt-sleep/backups/` and return the backup path. */
export function backupLive({ projectDir, skillPath, text, now = Date.now() }) {
	const dir = join(projectDir, '.skillopt-sleep', 'backups');
	mkdirSync(dir, { recursive: true });
	const stamp = new Date(now).toISOString().replace(/[:.]/g, '-');
	const name = String(skillPath).split(/[\\/]/).pop() ?? 'SKILL.md';
	const target = join(dir, `${name}.${stamp}.bak`);
	writeFileSync(target, String(text ?? ''), 'utf8');
	return target;
}

/** Same-directory tmp + rename to avoid a partial write. */
export function applyLiveAtomically(path, text) {
	const tmp = `${path}.tmp-${process.pid.toString(36)}-${Date.now().toString(36)}`;
	writeFileSync(tmp, String(text ?? ''), 'utf8');
	renameSync(tmp, path);
}
