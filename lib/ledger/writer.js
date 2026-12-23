/**
 * Single-project ledger writer: append-only JSONL, segments, fsync, single-writer lock, tail-tear repair.
 *
 * Corresponds to 03-Architecture Design Report §6.5 / §6.6 / §8.1, Appendix B §B.3.6:
 * - One LedgerWriter per Project; an in-process Promise queue serializes writes.
 * - Update the in-memory head only after append succeeds (by default after fsync); roll back to the pre-write length on failure.
 * - Hash chain continues across segments; full validation on open; a partial last line can be truncated and repair details returned.
 * - Lock file `lock`: PID + host + startedAt + token, not an OS flock (ADR-11).
 *
 * Also provides the `openLedger()` facade (consumed directly by the host service):
 *   { append, appendMany, state, events, head, verify, repair, replay, close }
 * The facade advances state only after append succeeds; failure does not change state.
 */

import fsDefault from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import {
	GENESIS_HASH,
	HASH_PATTERN,
	MAX_EVENT_BYTES,
	EVENT_VERSION,
	LedgerError,
	canonicalJson,
	newEventId,
	sealEvent,
	serializeEvent,
	verifyChain,
	verifyEvent,
} from './events.js';
import { applyEvent, FOLD_STATE_VERSION, fold, initialState } from './fold.js';
import { reportFail } from '../diaglog.js';
import { loadCheckpoint, saveCheckpoint } from './checkpoint.js';

export { LedgerError };

/** Default segment threshold (03 §6.5: 32 MB or 50,000 events, whichever comes first). */
export const DEFAULT_SEGMENT_EVENTS = 50_000;
export const DEFAULT_SEGMENT_BYTES = 32 * 1024 * 1024;

export const SEGMENT_PATTERN = /^ledger-(\d{6})\.jsonl$/;
export const LOCK_FILE = 'lock';

/**
 * Grace period for an unreadable lock record. The lock file is created empty and
 * filled immediately after, so a 0-byte file is normal for a live writer; only
 * an unreadable record older than this counts as a crashed writer.
 */
export const LOCK_WRITE_GRACE_MS = 10_000;

const DRAFT_FIELDS = new Set([
	'type',
	'payload',
	'actor',
	'at',
	'id',
	'v',
	'correlationId',
	'causationId',
	'projectId',
]);

function formatSegmentName(index) {
	if (!Number.isSafeInteger(index) || index < 1 || index > 999_999) {
		throw new LedgerError('E_SEGMENT_INDEX', 'segment index is out of range', { index });
	}
	return `ledger-${String(index).padStart(6, '0')}.jsonl`;
}

function isProcessAlive(pid) {
	if (!Number.isSafeInteger(pid) || pid <= 0) return false;
	if (pid === process.pid) return true;
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		// EPERM means the process exists but signaling is not permitted; ESRCH is the only "does not exist".
		return error?.code === 'EPERM';
	}
}

/** Write a Buffer to fd, handling short writes. */
function writeAll(fs, fd, buffer) {
	let offset = 0;
	while (offset < buffer.length) {
		const written = fs.writeSync(fd, buffer, offset, buffer.length - offset, null);
		if (!Number.isFinite(written) || written <= 0) {
			throw new Error('short write');
		}
		offset += written;
	}
}

/**
 * Ledger writer per Project.
 *
 * Options:
 * - segmentEvents / segmentBytes: segment thresholds; tests may lower them.
 * - fsync: default true; false is for tests/benchmarks only, production must be true.
 * - lock: default true; false is for read-only inspection or test doubles.
 * - repairTail: whether to repair a partial last line on open, default true.
 * - fs: injectable fs implementation (fault-injection tests), default node:fs.
 * - clock: time source, default Date.now.
 */
export class LedgerWriter {
	constructor(options = {}) {
		const {
			dir,
			projectId,
			segmentEvents = DEFAULT_SEGMENT_EVENTS,
			segmentBytes = DEFAULT_SEGMENT_BYTES,
			fsync = true,
			lock = true,
			repairTail = true,
			fs = fsDefault,
			clock = Date.now,
		} = options;

		if (typeof dir !== 'string' || dir.length === 0) {
			throw new LedgerError('E_INVALID_OPTION', 'LedgerWriter requires a data directory');
		}
		if (typeof projectId !== 'string' || projectId.length === 0) {
			throw new LedgerError('E_INVALID_OPTION', 'LedgerWriter requires a projectId');
		}
		if (!Number.isSafeInteger(segmentEvents) || segmentEvents < 1) {
			throw new LedgerError('E_INVALID_OPTION', 'segmentEvents must be a positive integer');
		}
		if (!Number.isSafeInteger(segmentBytes) || segmentBytes < 1) {
			throw new LedgerError('E_INVALID_OPTION', 'segmentBytes must be a positive integer');
		}
		if (typeof clock !== 'function') {
			throw new LedgerError('E_INVALID_OPTION', 'clock must be a function');
		}

		this.dir = path.resolve(dir);
		this.projectId = projectId;
		this.segmentEvents = segmentEvents;
		this.segmentBytes = segmentBytes;
		this.fsync = fsync !== false;
		this.useLock = lock !== false;
		this.repairTailOnOpen = repairTail !== false;
		this._fs = fs;
		this._clock = clock;
		this._lockToken = randomBytes(8).toString('hex');

		this._opened = false;
		this._closed = false;
		this._head = { seq: 0, hash: GENESIS_HASH };
		this._eventCount = 0;
		this._current = null;
		this._segments = [];
		this._segmentCounts = new Map();
		this._hashes = new Map();
		this._ids = new Set();
		this._repairs = [];
		this._openResult = null;
		this._queue = Promise.resolve();
		// Set non-empty after a rollback failure: this handle cannot keep writing; it must close + open to rescan.
		this._poisoned = null;
	}

	get head() {
		return { ...this._head };
	}

	get eventCount() {
		return this._eventCount;
	}

	get opened() {
		return this._opened && !this._closed;
	}

	get closed() {
		return this._closed;
	}

	get repairs() {
		return [...this._repairs];
	}

	/**
	 * Open the ledger: lock → full validation → tail-tear repair → open the current segment.
	 * @returns {{projectId:string,segments:string[],eventCount:number,head:{seq:number,hash:string},repair:object|null,repairs:object[]}}
	 */
	open() {
		if (this._opened && !this._closed) return this._openResult;
		this._resetForOpen();

		try {
			this._fs.mkdirSync(this.dir, { recursive: true });
		} catch (error) {
			throw new LedgerError('E_STORAGE', `cannot create ledger directory: ${error.message}`, {
				sysCode: error.code ?? null,
			});
		}

		const repairs = [];
		this._poisoned = null;
		try {
			if (this.useLock) this._acquireLock(repairs);
			const scan = this._scan({ repairTail: this.repairTailOnOpen });
			this._adoptScan(scan);
			if (scan.repair) repairs.push(scan.repair);

			if (scan.segments.length === 0) {
				this._current = {
					index: 1,
					name: formatSegmentName(1),
					path: path.join(this.dir, formatSegmentName(1)),
					fd: null,
					size: 0,
					count: 0,
				};
			} else {
				const last = scan.segments[scan.segments.length - 1];
				const fd = this._fs.openSync(last.path, 'a');
				this._current = {
					...last,
					fd,
					size: this._fs.statSync(last.path).size,
					count: scan.counts.get(last.index) ?? 0,
				};
			}

			this._opened = true;
			this._closed = false;
			this._repairs = repairs;
			this._openResult = {
				projectId: this.projectId,
				segments: scan.segments.map((segment) => segment.name),
				eventCount: this._eventCount,
				head: { ...this._head },
				repair: scan.repair,
				repairs: [...repairs],
			};
			return this._openResult;
		} catch (error) {
			try {
				if (this._current?.fd !== null && this._current?.fd !== undefined) {
					this._fs.closeSync(this._current.fd);
				}
			} catch {
				// On open failure, best-effort cleanup only.
			}
			this._current = null;
			try {
				if (this.useLock) this._releaseLock();
			} catch {
				// A lock cleanup failure must not mask the real open error.
			}
			throw error;
		}
	}

	/**
	 * Append one event. Returns the sealed event (with seq / hash / prevHash).
	 * The Promise resolves after the write (and default fsync) completes; on failure the file rolls back and head stays unchanged.
	 */
	append(draft, options) {
		return this.appendMany([draft], options).then((events) => events[0]);
	}

	/**
	 * Group commit: a batch of events shares one fsync; if any fails the whole batch rolls back.
	 * @param {object[]} drafts
	 * @param {{expectedHeadSeq?: number}} [options]
	 * @returns {Promise<object[]>} sealed events
	 */
	appendMany(drafts, { expectedHeadSeq } = {}) {
		if (!Array.isArray(drafts)) {
			return Promise.reject(new LedgerError('E_EVENT_INVALID', 'appendMany expects an array'));
		}
		if (drafts.length === 0) return Promise.resolve([]);
		// A rollback failed before: this handle's history is no longer trustworthy (a partial write may remain in the segment),
		// and accepting more work would append after an unknown state. Require close + open to rescan.
		if (this._poisoned !== null && this._poisoned !== undefined) {
			return Promise.reject(new LedgerError('E_LEDGER_POISONED',
				`ledger writer is unusable after a failed rollback (${this._poisoned}); close and open it again`, {
					rollbackError: this._poisoned,
				}));
		}
		return this._enqueue(() => {
			if (expectedHeadSeq !== undefined && this._head.seq !== expectedHeadSeq) {
				throw new LedgerError('E_LEDGER_HEAD_CHANGED', 'ledger advanced before append', {
					expected: expectedHeadSeq, actual: this._head.seq,
				});
			}
			return this._appendBatch(drafts);
		});
	}

	/**
	 * Read all events and validate the hash chain / seq / projectId.
	 * A read-only handle that is not open repairs the partial tail line by default (open repairs it automatically; an open handle
	 * is read-only by default and needs an explicit repairTail:true to repair again).
	 */
	readAll(options = {}) {
		const repairTail = options.repairTail ?? !this._opened;
		const scan = this._scan({ repairTail });
		if (this._opened && scan.repair) {
			this._adoptScan(scan);
			this._syncCurrentFromScan(scan);
			this._openResult = {
				...this._openResult,
				segments: scan.segments.map((segment) => segment.name),
				eventCount: this._eventCount,
				head: { ...this._head },
				repair: scan.repair ?? this._openResult?.repair ?? null,
			};
		}
		return scan.events;
	}

	/**
	 * Replay: read all events and call apply on state starting from fromSeq (inclusive).
	 * Used for tail replay after a checkpoint.
	 */
	replay(initialStateValue, apply, options = {}) {
		if (typeof apply !== 'function') {
			throw new LedgerError('E_INVALID_OPTION', 'replay requires an apply(state,event) function');
		}
		const fromSeq = options.fromSeq ?? 1;
		if (!Number.isSafeInteger(fromSeq) || fromSeq < 1) {
			throw new LedgerError('E_INVALID_OPTION', 'fromSeq must be a positive integer');
		}
		if (fromSeq > this._head.seq + 1) {
			throw new LedgerError('E_FROM_SEQ_FUTURE', 'fromSeq is beyond the ledger head', {
				fromSeq,
				headSeq: this._head.seq,
			});
		}

		const events = this.readAll({ repairTail: false });
		let state = initialStateValue;
		for (const event of events) {
			if (event.seq >= fromSeq) state = apply(state, event);
		}
		return state;
	}

	/** Hash of the event for seq; seq=0 returns the genesis hash. */
	hashAt(seq) {
		if (seq === 0) return GENESIS_HASH;
		return this._hashes.get(seq);
	}

	/** Scan the ledger again, repair the partial tail line, and catch the in-memory index up. */
	repair() {
		if (!this._opened || this._closed) {
			throw new LedgerError('E_LEDGER_CLOSED', 'ledger is not open');
		}
		const wasPoisoned = this._poisoned;
		const scan = this._scan({ repairTail: true });
		this._adoptScan(scan);
		this._syncCurrentFromScan(scan);
		// repair rebuilds head/ids/segments from disk truth, so poison (the inconsistent in-memory state left by a failed rollback)
		// no longer holds at this point. Without clearing it, the "close and open it again" suggestion in the error message has no
		// production call site, and the writer can only wait for a restart.
		this._poisoned = null;
		if (scan.repair) this._repairs.push(scan.repair);
		this._openResult = {
			...this._openResult,
			segments: scan.segments.map((segment) => segment.name),
			eventCount: this._eventCount,
			head: { ...this._head },
			repair: scan.repair ?? this._openResult?.repair ?? null,
			repairs: [...this._repairs],
		};
		return {
			repair: scan.repair,
			repairs: [...this._repairs],
			head: { ...this._head },
			eventCount: this._eventCount,
			segments: scan.segments.map((segment) => segment.name),
			recoveredFromPoison: wasPoisoned !== null && wasPoisoned !== undefined,
			...(wasPoisoned === null || wasPoisoned === undefined ? {} : { poisonError: wasPoisoned }),
		};
	}

	/** Ledger statistics (file list + current head). */
	stats() {
		return {
			projectId: this.projectId,
			eventCount: this._eventCount,
			head: { ...this._head },
			segments: this._segments.map((segment) => ({
				...segment,
				bytes: this._fs.statSync(segment.path).size,
			})),
		};
	}

	/** Close the write handle and release the lock; committed events stay unchanged. */
	close() {
		if (this._closed) return;
		this._closed = true;
		this._opened = false;
		if (this._current?.fd !== null && this._current?.fd !== undefined) {
			try {
				this._fs.closeSync(this._current.fd);
			} catch {
				// A close failure does not change what was already persisted.
			}
			this._current = { ...this._current, fd: null };
		}
		if (this.useLock) this._releaseLock();
		this._queue = Promise.resolve();
	}

	_resetForOpen() {
		if (!this._closed) return;
		this._closed = false;
		this._opened = false;
		this._current = null;
		this._segments = [];
		this._segmentCounts = new Map();
		this._hashes = new Map();
		this._ids = new Set();
		this._repairs = [];
		this._openResult = null;
	}

	_enqueue(job) {
		if (!this._opened || this._closed) {
			return Promise.reject(new LedgerError('E_LEDGER_CLOSED', 'ledger is not open'));
		}
		const run = this._queue.then(job, job);
		this._queue = run.then(
			() => undefined,
			() => undefined,
		);
		return run;
	}

	_appendBatch(drafts) {
		if (this._closed) throw new LedgerError('E_LEDGER_CLOSED', 'ledger is closed');
		// poison must be re-checked **inside the queue**: the appendMany entry check runs before enqueueing,
		// so two batches submitted concurrently in the same tick both pass the entry check; after the first failure poisons
		// the writer, the second is already queued and still computes a duplicate seq from the old head and writes it into a new segment —
		// the ledger then never opens again.
		if (this._poisoned !== null && this._poisoned !== undefined) {
			throw new LedgerError('E_LEDGER_POISONED',
				`ledger writer is unusable after a failed rollback (${this._poisoned}); close and open it again`, {
					rollbackError: this._poisoned,
				});
		}

		const plans = [];
		// In-batch dedup uses only a small temporary set; global dedup queries _ids directly (O(1)), avoiding
		// copying the full stored event set on every append, which would be quadratic.
		const seenIds = new Set();
		const hasId = (id) => seenIds.has(id) || this._ids.has(id);
		let seq = this._head.seq;
		let prevHash = this._head.hash;

		for (const draft of drafts) {
			if (draft === null || typeof draft !== 'object' || Array.isArray(draft)) {
				throw new LedgerError('E_EVENT_INVALID', 'each draft must be a plain object');
			}
			for (const key of Object.keys(draft)) {
				if (!DRAFT_FIELDS.has(key)) {
					throw new LedgerError('E_EVENT_FIELD', `draft has unknown field "${key}"`, { field: key });
				}
			}
			if (typeof draft.type !== 'string' || draft.type.length === 0) {
				throw new LedgerError('E_EVENT_INVALID', 'draft.type must be a non-empty string');
			}
			if (draft.projectId !== undefined && draft.projectId !== this.projectId) {
				throw new LedgerError('E_EVENT_PROJECT', 'draft.projectId does not match this ledger', {
					expected: this.projectId,
					actual: draft.projectId,
				});
			}
			if (draft.id !== undefined && typeof draft.id !== 'string') {
				throw new LedgerError('E_EVENT_ID', 'draft.id must be a string when present');
			}

			const at = draft.at ?? this._clock();
			const id = draft.id ?? newEventId(at);
			if (hasId(id)) {
				throw new LedgerError('E_DUPLICATE_ID', 'event id already exists in this ledger', { id });
			}
			seenIds.add(id);

			let event;
			try {
				event = sealEvent({
					v: draft.v ?? EVENT_VERSION,
					id,
					projectId: this.projectId,
					seq: seq + 1,
					type: draft.type,
					at,
					actor: draft.actor,
					correlationId: draft.correlationId,
					causationId: draft.causationId,
					payload: draft.payload,
					prevHash,
				});
			} catch (error) {
				if (error instanceof LedgerError) throw error;
				throw new LedgerError('E_EVENT_INVALID', `cannot seal event: ${error.message}`, {
					cause: error.message,
				});
			}

			const line = Buffer.from(serializeEvent(event), 'utf8');
			if (line.length > MAX_EVENT_BYTES) {
				throw new LedgerError('E_EVENT_TOO_LARGE', 'event exceeds the 256 KB limit', {
					bytes: line.length,
					limit: MAX_EVENT_BYTES,
					seq: event.seq,
				});
			}
			plans.push({ event, line });
			seq = event.seq;
			prevHash = event.hash;
		}

		const origin = { ...this._current };
		const counts = new Map(this._segmentCounts);
		const created = [];
		let segIndex = this._current.index;
		let segPath = this._current.path;
		let segName = this._current.name;
		let segFd = this._current.fd;
		let segSize = this._current.size;
		let segCount = this._current.count;

		try {
			for (const plan of plans) {
				const needRoll =
					segFd === null ||
					(segCount > 0 &&
						(segCount >= this.segmentEvents || segSize + plan.line.length > this.segmentBytes));
				if (needRoll) {
					if (segFd !== null) {
						// Close the old segment only after persisting: closeSync does not guarantee flush, and if the whole tail line of
						// the old segment stays in the OS buffer and is lost on crash, the new segment's first prevHash/seq will not match the
						// truncated old tail, breaking the hash chain beyond repair.
						if (this.fsync) this._fs.fsyncSync(segFd);
						this._fs.closeSync(segFd);
					}
					// Segment number = highest existing segment number on disk + 1 (the first segment of a fresh ledger is 000001).
					// It cannot be derived from origin.index: a failed rollback leaves a current segment with fd=null,
					// while origin.index is the "next number to use", and creating from it would reuse an existing segment number.
					const lastIndex = Math.max(
						created.length > 0 ? created[created.length - 1].index : 0,
						this._lastSegmentIndexOnDisk(),
					);
					segIndex = lastIndex + 1;
					segName = formatSegmentName(segIndex);
					segPath = path.join(this.dir, segName);
					segFd = this._fs.openSync(segPath, 'ax');
					segSize = 0;
					segCount = 0;
					created.push({ index: segIndex, name: segName, path: segPath });
				}
				writeAll(this._fs, segFd, plan.line);
				segSize += plan.line.length;
				segCount += 1;
				counts.set(segIndex, segCount);
			}

			if (this.fsync) this._fs.fsyncSync(segFd);
		} catch (writeError) {
			const rollbackError = this._rollback(origin, created, segFd);
			if (rollbackError) this._poisoned = rollbackError;
			if (writeError instanceof LedgerError) {
				if (rollbackError) writeError.details = { ...writeError.details, rollbackError };
				throw writeError;
			}
			throw new LedgerError('E_STORAGE', `ledger append failed: ${writeError.message}`, {
				sysCode: writeError.code ?? null,
				...(rollbackError ? { rollbackError } : {}),
			});
		}

		this._current = {
			index: segIndex,
			name: segName,
			path: segPath,
			fd: segFd,
			size: segSize,
			count: segCount,
		};
		this._segmentCounts = counts;
		this._head = { seq, hash: prevHash };
		this._eventCount += plans.length;
		for (const segment of created) this._segments.push(segment);
		for (const plan of plans) {
			this._hashes.set(plan.event.seq, plan.event.hash);
			this._ids.add(plan.event.id);
		}
		return plans.map((plan) => plan.event);
	}

	/**
	 * Roll back this batch's writes: delete newly created segments and ftruncate the original segment back to its pre-write length.
	 * Returns an error description (best effort, does not throw, to avoid masking the original write failure).
	 */
	_rollback(origin, created, segFd) {
		let problem = null;
		if (segFd !== null && segFd !== undefined) {
			try {
				this._fs.closeSync(segFd);
			} catch (error) {
				problem = `close: ${error.message}`;
			}
		}
		for (let index = created.length - 1; index >= 0; index -= 1) {
			try {
				this._fs.unlinkSync(created[index].path);
			} catch (error) {
				problem = problem ?? `unlink: ${error.message}`;
			}
		}

		if (origin.fd !== null && origin.fd !== undefined) {
			try {
				// On Windows an O_APPEND handle cannot ftruncate (EPERM); open with r+ to truncate,
				// then reopen with a as the append handle after success.
				const truncateFd = this._fs.openSync(origin.path, 'r+');
				try {
					this._fs.ftruncateSync(truncateFd, origin.size);
					try {
						this._fs.fsyncSync(truncateFd);
					} catch {
						// If fsync itself fails, truncate is already the best rollback available.
					}
				} finally {
					this._fs.closeSync(truncateFd);
				}
				const fd = this._fs.openSync(origin.path, 'a');
				this._current = { ...origin, fd, size: origin.size, count: origin.count };
			} catch (error) {
				problem = problem ?? `truncate: ${error.message}`;
				this._current = { ...origin, fd: null };
			}
		} else {
			this._current = { ...origin, fd: null, size: 0, count: 0 };
		}
		return problem;
	}

	_adoptScan(scan) {
		this._segments = scan.segments;
		this._segmentCounts = new Map(scan.counts);
		this._hashes = new Map(scan.events.map((event) => [event.seq, event.hash]));
		this._ids = new Set(scan.events.map((event) => event.id));
		this._head = { ...scan.head };
		this._eventCount = scan.events.length;
	}

	_syncCurrentFromScan(scan) {
		if (scan.segments.length === 0) {
			// Empty ledger: **do not** pre-create a segment file — an empty segment would be scanned as a repairable tail segment and deleted,
			// jumping the segment number to 2. Leave fd null; the first append creates 000001 on demand.
			this._current = {
				index: 1,
				name: formatSegmentName(1),
				path: path.join(this.dir, formatSegmentName(1)),
				fd: null,
				size: 0,
				count: 0,
			};
			return;
		}
		const last = scan.segments[scan.segments.length - 1];
		const reuseFd = this._current?.path === last.path ? this._current.fd : null;
		this._current = {
			...last,
			fd: reuseFd,
			size: this._fs.statSync(last.path).size,
			count: scan.counts.get(last.index) ?? 0,
		};
		this._reopenCurrent();
	}

	/** Re-open the current segment for append when the rollback left no usable fd. */
	_reopenCurrent() {
		if (this._current === null || this._current.fd !== null) return;
		try {
			this._current = {
				...this._current,
				fd: this._fs.openSync(this._current.path, 'a'),
			};
		} catch {
			// The segment file may have been deleted by rollback; keep fd=null and append creates a new one from the max segment number on disk.
			this._current = { ...this._current, fd: null };
		}
	}

	/** Highest segment index that actually exists on disk (0 when the dir is empty). */
	_lastSegmentIndexOnDisk() {
		let max = 0;
		for (const segment of this._listSegments()) {
			if (segment.index > max) max = segment.index;
		}
		return max;
	}

	_listSegments() {
		let entries;
		try {
			entries = this._fs.readdirSync(this.dir, { withFileTypes: true });
		} catch (error) {
			if (error.code === 'ENOENT') return [];
			throw error;
		}

		const found = [];
		for (const entry of entries) {
			const name = typeof entry === 'string' ? entry : entry.name;
			const match = SEGMENT_PATTERN.exec(name);
			if (!match) continue;
			found.push({
				index: Number.parseInt(match[1], 10),
				name,
				path: path.join(this.dir, name),
			});
		}
		found.sort((left, right) => left.index - right.index);

		if (found.length === 0) return [];
		if (found[0].index !== 1) {
			throw new LedgerError('E_LEDGER_CORRUPT', 'ledger is missing segment 1', {
				reason: 'missing-segment',
				expected: 1,
				actual: found[0].index,
			});
		}
		for (let index = 0; index < found.length; index += 1) {
			if (found[index].index !== index + 1) {
				throw new LedgerError('E_LEDGER_CORRUPT', 'ledger segments are not contiguous', {
					reason: 'segment-gap',
					expected: index + 1,
					actual: found[index].index,
				});
			}
		}
		return found;
	}

	_scan(options = {}) {
		const repairTail = options.repairTail === true;
		const segments = this._listSegments();
		const events = [];
		const counts = new Map();
		const seenIds = new Set();
		let prevHash = GENESIS_HASH;
		let expectedSeq = 1;
		let repair = null;

		for (let index = 0; index < segments.length; index += 1) {
			const segment = segments[index];
			const isLast = index === segments.length - 1;
			const buffer = this._fs.readFileSync(segment.path);

			if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
				throw new LedgerError('E_LEDGER_CORRUPT', 'ledger segment must not start with a UTF-8 BOM', {
					reason: 'bom',
					file: segment.name,
				});
			}

			let chunk = buffer;
			let truncatedBytes = 0;
			if (isLast && buffer.length > 0 && buffer[buffer.length - 1] !== 0x0a) {
				if (!repairTail) {
					throw new LedgerError('E_LEDGER_TORN_TAIL', 'ledger has an incomplete last line', {
						file: segment.name,
						bytes: buffer.length,
					});
				}
				const cut = buffer.lastIndexOf(0x0a) + 1;
				truncatedBytes = buffer.length - cut;
				chunk = buffer.subarray(0, cut);
			}

			const text = chunk.toString('utf8');
			let lines = text.length === 0 ? [] : text.split('\n');
			if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();

			for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
				const line = lines[lineIndex];
				if (line.trim() === '') {
					throw new LedgerError('E_LEDGER_CORRUPT', 'ledger contains an empty line', {
						reason: 'empty-line',
						file: segment.name,
						line: lineIndex + 1,
					});
				}
				let event;
				try {
					event = JSON.parse(line);
				} catch (error) {
					throw new LedgerError('E_LEDGER_CORRUPT', 'ledger line is not valid JSON', {
						reason: 'invalid-json',
						file: segment.name,
						line: lineIndex + 1,
						cause: error.message,
					});
				}
				const result = verifyEvent(event, {
					expectedSeq,
					expectedPrevHash: prevHash,
					projectId: this.projectId,
				});
				if (!result.ok) {
					const code = result.code === 'E_SEQ_GAP' ? 'E_SEQ_GAP' : 'E_LEDGER_CORRUPT';
					throw new LedgerError(code, `ledger verification failed: ${result.message}`, {
						file: segment.name,
						line: lineIndex + 1,
						...result,
					});
				}
				// Event ids are the unique key for external references: the append path guarantees no duplicates, but dual writers/external
				// merges/manual repair can produce duplicate ids. Silently folding them on load would make references ambiguous,
				// so treat the ledger as corrupt here (both open and verify report it).
				if (seenIds.has(event.id)) {
					throw new LedgerError('E_LEDGER_CORRUPT', 'ledger contains a duplicate event id', {
						reason: 'duplicate-id',
						file: segment.name,
						line: lineIndex + 1,
						id: event.id,
					});
				}
				seenIds.add(event.id);
				events.push(event);
				prevHash = event.hash;
				expectedSeq += 1;
			}

			counts.set(segment.index, lines.length);

			if (truncatedBytes > 0) {
				// Validate all lines of this segment first to confirm it is not corruption in the middle, then truncate the partial tail line.
				const fd = this._fs.openSync(segment.path, 'r+');
				try {
					this._fs.ftruncateSync(fd, buffer.length - truncatedBytes);
					this._fs.fsyncSync(fd);
				} finally {
					this._fs.closeSync(fd);
				}
				repair = {
					kind: 'torn-tail',
					file: segment.name,
					truncatedBytes,
					recoveredSeq: expectedSeq - 1,
					recoveredHash: prevHash,
				};
			}
		}

		return {
			events,
			counts,
			segments,
			head: { seq: expectedSeq - 1, hash: prevHash },
			repair,
		};
	}

	_acquireLock(repairs) {
		const lockPath = path.join(this.dir, LOCK_FILE);
		const takeoverPath = `${lockPath}.takeover`;

		for (let attempt = 0; attempt < 2; attempt += 1) {
			try {
				const fd = this._fs.openSync(lockPath, 'wx');
				try {
					const payload = {
						pid: process.pid,
						host: os.hostname(),
						startedAt: this._clock(),
						token: this._lockToken,
					};
					writeAll(this._fs, fd, Buffer.from(`${canonicalJson(payload)}\n`, 'utf8'));
					this._fs.fsyncSync(fd);
				} finally {
					this._fs.closeSync(fd);
				}
				return;
			} catch (error) {
				if (error.code !== 'EEXIST') {
					throw new LedgerError('E_STORAGE', `cannot create ledger lock: ${error.message}`, {
						sysCode: error.code ?? null,
					});
				}

				const existing = this._readLock(lockPath);
				// The lock disappeared between fopen and read: there is no lock to take over; retry creating it.
				if (existing.error === 'missing') continue;
				if (!this._isStaleLock(existing.data, lockPath)) {
					throw new LedgerError('E_LOCKED', 'project ledger is locked by another writer', {
						pid: existing.data?.pid ?? null,
						host: existing.data?.host ?? null,
						startedAt: existing.data?.startedAt ?? null,
					});
				}
				if (attempt === 1) {
					throw new LedgerError('E_LOCKED', 'project ledger lock could not be taken over', {
						pid: existing.data?.pid ?? null,
					});
				}
				// Single-winner takeover: only a process that successfully creates the takeover marker may delete the stale lock.
				// Otherwise two processes would each "read stale → unlink → create", deleting each other's live lock.
				// The marker must carry an owner and be judged stale; otherwise an empty marker left by a crash (or unlink failure)
				// would make the project **permanently** E_LOCKED, recoverable only by manually deleting the file.
				let held = false;
				for (let markerAttempt = 0; markerAttempt < 2 && !held; markerAttempt += 1) {
					try {
						const marker = this._fs.openSync(takeoverPath, 'wx');
						try {
							writeAll(this._fs, marker, Buffer.from(`${canonicalJson({ pid: process.pid, startedAt: this._clock() })}\n`, 'utf8'));
						} finally {
							this._fs.closeSync(marker);
						}
						held = true;
					} catch (markerError) {
						if (markerError.code !== 'EEXIST') {
							throw new LedgerError('E_LOCKED', `cannot create ledger takeover marker: ${markerError.message}`, {
								pid: existing.data?.pid ?? null,
								sysCode: markerError.code ?? null,
							});
						}
						// Reclaim a stale marker (creator dead or timed out) directly to avoid permanent lockup.
						if (this._lockRecordAge(takeoverPath) > LOCK_WRITE_GRACE_MS) {
							try { this._fs.unlinkSync(takeoverPath); } catch { /* someone else reclaimed it */ }
							continue;
						}
						throw new LedgerError('E_LOCKED', 'another writer is taking over the ledger lock', {
							pid: existing.data?.pid ?? null,
						});
					}
				}
				if (!held) {
					throw new LedgerError('E_LOCKED', 'ledger takeover marker could not be acquired', {});
				}
				try {
					// After the marker takes effect, reread: the original owner may have finished writing (or someone else may have taken over into a new lock).
					const fresh = this._readLock(lockPath);
					if (fresh.error !== 'missing' && !this._isStaleLock(fresh.data, lockPath)) {
						throw new LedgerError('E_LOCKED', 'ledger lock was refreshed by its owner during takeover', {
							pid: fresh.data?.pid ?? null,
						});
					}
					try {
						this._fs.unlinkSync(lockPath);
					} catch (unlinkError) {
						if (unlinkError.code !== 'ENOENT') {
							throw new LedgerError('E_LOCKED', `cannot remove stale ledger lock: ${unlinkError.message}`);
						}
					}
					repairs.push({
						kind: 'stale-lock',
						pid: existing.data?.pid ?? null,
						host: existing.data?.host ?? null,
						startedAt: existing.data?.startedAt ?? null,
						reason: existing.error ?? 'owner-not-running',
					});
				} finally {
					try {
						this._fs.unlinkSync(takeoverPath);
					} catch (markerCleanupError) {
						// Do not stay silent: a residual marker will be taken over by stale reclamation, but leave a trace in the log.
						if (markerCleanupError.code !== 'ENOENT') {
							reportFail('ledger.takeover.marker.fail', { projectId: this.projectId, takeoverPath }, `[ai-team] ledger takeover marker could not be removed (${takeoverPath}): ${markerCleanupError.message}`);
						}
					}
				}
			}
		}
		throw new LedgerError('E_LOCKED', 'project ledger lock could not be acquired', {});
	}

	_readLock(lockPath) {
		try {
			const text = this._fs.readFileSync(lockPath, 'utf8');
			const data = JSON.parse(text);
			if (data === null || typeof data !== 'object') {
				return { data: null, error: 'invalid-lock-record' };
			}
			return { data, error: null };
		} catch (error) {
			if (error.code === 'ENOENT') return { data: null, error: 'missing' };
			return { data: null, error: error.name === 'SyntaxError' ? 'invalid-json' : error.message };
		}
	}

	/** Age of the on-disk lock record in ms; Infinity when it cannot be stat'd. */
	_lockRecordAge(lockPath) {
		try {
			return this._clock() - this._fs.statSync(lockPath).mtimeMs;
		} catch {
			return Number.POSITIVE_INFINITY;
		}
	}

	_isStaleLock(data, lockPath) {
		if (!data || !Number.isSafeInteger(data.pid) || data.pid <= 0) {
			// Between lock creation and writing the payload the file is 0 bytes: unconditionally judging it stale would let a concurrent process
			// take over a lock that is still alive. Give writing a grace period; only treat it as crash residue after the timeout.
			return this._lockRecordAge(lockPath) > LOCK_WRITE_GRACE_MS;
		}
		// Shared directories across hosts: cannot judge by local PID; conservatively treat as still held.
		if (typeof data.host === 'string' && data.host.length > 0 && data.host !== os.hostname()) {
			return false;
		}
		return !isProcessAlive(data.pid);
	}

	_releaseLock() {
		const lockPath = path.join(this.dir, LOCK_FILE);
		try {
			const text = this._fs.readFileSync(lockPath, 'utf8');
			const data = JSON.parse(text);
			if (data?.token !== this._lockToken) return;
			this._fs.unlinkSync(lockPath);
		} catch {
			// The lock no longer exists or is not ours: do not delete someone else's lock.
		}
	}
}

/**
 * Stable facade: open the ledger, replay the current state, and advance state only after append succeeds.
 *
 * @param {object} options passed through to LedgerWriter: dir/projectId/fsync/segmentBytes/segmentEvents/lock/fs/clock
 * @returns {{
 *   projectId: string,
 *   writer: LedgerWriter,
 *   state: object,
 *   events: object[],
 *   head: {seq:number,hash:string},
 *   append: (draft:object)=>Promise<object>,
 *   appendMany: (drafts:object[])=>Promise<object[]>,
 *   readAll: (options?:object)=>object[],
 *   replay: (state?:object)=>object,
 *   verify: ()=>object,
 *   repair: ()=>object,
 *   close: ()=>void
 * }}
 */
export function openLedger(options = {}) {
	const writer = new LedgerWriter(options);
	const opened = writer.open();
	// When the checkpoint hits and the ledger is flush with the checkpoint, skip full readAll (the expensive part of boot):
	// state comes directly from the checkpoint, events are lazy (read from disk on first access; append only adds new events).
	// A non-empty tail needs one readAll to continue the projection.
	const checkpointOptions = options.checkpoint ?? null;
	const checkpointDir = checkpointOptions?.dir ?? writer.dir;
	const stateVersion = checkpointOptions?.stateVersion ?? FOLD_STATE_VERSION;
	let state;
	let recovery = null;
	let events = null;
	const ensureEvents = () => {
		if (events === null) events = writer.readAll({ repairTail: false });
		return events;
	};
	if (checkpointOptions) {
		const loaded = loadCheckpoint(checkpointDir, {
			stateVersion,
			hashAt: (seq) => writer.hashAt(seq),
		});
		if (loaded.checkpoint && loaded.checkpoint.lastSeq === writer.head.seq) {
			// Flush: zero-tail acceptance; the ledger event list does not enter memory.
			state = loaded.checkpoint.state;
			recovery = {
				source: loaded.source,
				fromSeq: loaded.checkpoint.lastSeq + 1,
				tailReplayed: 0,
				errors: loaded.errors,
			};
		} else {
			const fromSeq = loaded.checkpoint ? loaded.checkpoint.lastSeq + 1 : 1;
			state = loaded.checkpoint ? loaded.checkpoint.state : initialState();
			const all = ensureEvents();
			for (const event of all) {
				if (event.seq >= fromSeq) Object.assign(state, applyEvent(state, event));
			}
			recovery = {
				source: loaded.source ?? 'replay',
				fromSeq,
				tailReplayed: Math.max(0, writer.head.seq - fromSeq + 1),
				errors: loaded.errors,
			};
		}
	} else {
		events = writer.readAll({ repairTail: false });
		state = fold(events);
	}

	let onEvent = typeof options.onEvent === 'function' ? options.onEvent : null;
	// Checkpoint cadence: write a floor after boot, then one floor every saveEvery appends, and always before close —
	// a crash can lose at most saveEvery events of projection progress (the ledger itself is intact).
	const saveEvery = Number.isSafeInteger(checkpointOptions?.saveEvery)
		? Math.max(50, checkpointOptions.saveEvery)
		: 500;
	let eventsSinceCheckpoint = 0;
	const saveCheckpointNow = () => {
		if (!checkpointOptions) return null;
		try {
			// The watermark uses the "fold applied prefix", not writer.head: with interleaved calls (batch B may commit before
			// batch A's facade continuation advances state), head may lead state — persisting at head would store a checkpoint whose state
			// lags lastSeq, and a crash restart would silently swallow the projection under zero-tail acceptance. state.lastSeq/lastHash are maintained
			// event by event by advance(), always ≤ head, so tail replay from +1 is naturally consistent.
			// 
			return saveCheckpoint(
				checkpointDir,
				{ stateVersion, lastSeq: state.lastSeq, lastHash: state.lastHash, state },
				{ hashAt: (seq) => writer.hashAt(seq) },
			);
		} catch (error) {
			// A checkpoint save failure must never affect appends, but it must be visible: silent failure makes checkpoints
			// effectively useless (boot degrades to full replay with nobody knowing).
			reportFail('checkpoint.save.fail', { projectId: writer.projectId }, `[ai-team] ledger ${writer.projectId} checkpoint save failed: ${error?.message ?? error}`);
			return { error: error.message ?? String(error) };
		}
	};
	if (checkpointOptions) {
		const saved = saveCheckpointNow();
		recovery.saved = saved && !saved.error ? saved.path : (saved?.error ?? null);
	}
	const ledger = {
		projectId: writer.projectId,
		writer,
		state,
		/** Full event list (lazy disk read in checkpoint mode; append keeps appending). */
		get events() {
			return ensureEvents();
		},
		opened,
		get onEvent() {
			return onEvent;
		},
		set onEvent(handler) {
			onEvent = typeof handler === 'function' ? handler : null;
		},
		get head() {
			return { ...writer.head };
		},
		get headSeq() {
			return writer.head.seq;
		},
		async append(draft, options) {
			// Flush events first: in checkpoint flush mode events is still null at startup; waiting until after append to
			// readAll would read the just-written event and push it again (duplicate).
			const list = ensureEvents();
			const event = await writer.append(draft, options);
			// Only advance in-memory state after append succeeds (including fsync).
			Object.assign(state, applyEvent(state, event));
			list.push(event);
			try {
				onEvent?.(event);
			} catch {
				/* a projection listener must never break the append */
			}
			if (checkpointOptions) {
				eventsSinceCheckpoint += 1;
				if (eventsSinceCheckpoint >= saveEvery) {
					eventsSinceCheckpoint = 0;
					saveCheckpointNow();
				}
			}
			return event;
		},
		async appendMany(drafts) {
			const list = ensureEvents();
			const appended = await writer.appendMany(drafts);
			let next = state;
			for (const event of appended) {
				next = applyEvent(next, event);
				list.push(event);
			}
			Object.assign(state, next);
			for (const event of appended) {
				try {
					onEvent?.(event);
				} catch {
					/* a projection listener must never break the append */
				}
			}
			if (checkpointOptions) {
				eventsSinceCheckpoint += appended.length;
				if (eventsSinceCheckpoint >= saveEvery) {
					eventsSinceCheckpoint = 0;
					saveCheckpointNow();
				}
			}
			return appended;
		},
		/** Checkpoint recovery method at boot: 'primary'/'backup'/'replay' and tail replay range. */
		get recovery() {
			return recovery;
		},
		readAll(readOptions = {}) {
			return writer.readAll(readOptions);
		},
		replay(from = initialState()) {
			return writer.replay(from, applyEvent);
		},
		verify() {
			try {
				const all = writer.readAll({ repairTail: false });
				const chain = verifyChain(all, { projectId: writer.projectId });
				return {
					ok: chain.ok,
					eventCount: all.length,
					head: writer.head,
					error: chain.ok
						? null
						: {
								code: chain.code,
								message: chain.message,
								details: chain.details ?? {},
								index: chain.index,
							},
				};
			} catch (error) {
				return {
					ok: false,
					eventCount: null,
					head: writer.head,
					error: {
						code: error.code ?? 'E_LEDGER_CORRUPT',
						message: error.message,
						details: error.details ?? {},
					},
				};
			}
		},
		repair() {
			const result = writer.repair();
			// The writer layer repairs segment files; the facade's state/events must **refold** with it.
			// Returning only the writer result would leave state.lastSeq at the pre-repair watermark: after the next append
			// state.lastSeq jumps straight to the new head, the intervening events never enter the projection, and
			// checkpoint zero-tail acceptance would permanently cement that gap.
			// Reread from disk instead of using the cache: the cache may be exactly the pre-repair list with the torn batch.
			events = writer.readAll({ repairTail: false });
			state = fold(events);
			eventsSinceCheckpoint = 0;
			if (checkpointOptions) saveCheckpointNow();
			// Recovery range and gap: a failed appendMany may leave a "prefix" on disk; saying only
			// "fixed" is not enough — operations need to know which seq was accepted and whether there is a hole.
			const gaps = [];
			for (let index = 0; index < events.length; index += 1) {
				if (events[index]?.seq !== index + 1) {
					gaps.push({ at: index, seq: events[index]?.seq ?? null });
					if (gaps.length >= 20) break;
				}
			}
			return {
				...result,
				refolded: true,
				events: events.length,
				stateLastSeq: state.lastSeq ?? null,
				acceptedRange: events.length === 0
					? null
					: { from: events[0].seq ?? null, to: events[events.length - 1].seq ?? null },
				seqGaps: gaps,
			};
		},
		close() {
			if (checkpointOptions) saveCheckpointNow();
			writer.close();
		},
	};

	return ledger;
}
