/**
 * Ledger event envelope, canonical JSON, hash chain, and ID generation.
 *
 * Corresponds to 03-Architecture Design Report §6.2 / §6.5:
 * - One JSON object per line, fields fixed to ENVELOPE_FIELDS.
 * - hash = sha256(canonicalJson(all fields except hash)), lowercase hex.
 * - prevHash points to the previous event's hash; genesis is 64 "0"s.
 * - id is a ULID (time-ordered); external references use id, ordering uses seq.
 *
 * This file does no I/O and does not understand event semantics; writer / fold / checkpoint share these
 * serialization and validation rules so the same rule has no second implementation.
 */

import { createHash, randomBytes } from 'node:crypto';

/** Envelope structure version. When reading a higher version, writer rejects and asks to upgrade. */
export const EVENT_VERSION = 1;

/** Hash of the event before genesis (64 zeros). */
export const GENESIS_HASH = '0'.repeat(64);

/** Single-event cap 256 KB (including trailing \n, see 03 §6.2). */
export const MAX_EVENT_BYTES = 256 * 1024;

/** Format of hash / prevHash: lowercase sha256 hex. */
export const HASH_PATTERN = /^[0-9a-f]{64}$/;

/** Envelope field order (also the display order in JSON examples). */
export const ENVELOPE_FIELDS = Object.freeze([
	'v',
	'id',
	'projectId',
	'seq',
	'type',
	'at',
	'actor',
	'correlationId',
	'causationId',
	'payload',
	'prevHash',
	'hash',
]);

const ENVELOPE_FIELD_SET = new Set(ENVELOPE_FIELDS);
const ACTOR_KINDS = new Set(['human', 'agent', 'system']);
const ULID_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const ID_PREFIX_PATTERN = /^[a-z][a-z0-9]*_$/;
const EVENT_TYPE_PATTERN = /^[a-z][a-z0-9_-]*\/[a-z][a-z0-9_-]*$/;

/**
 * Error type unified across the ledger.
 * code is a stable error code (E_*); details holds only serializable diagnostic information.
 */
export class LedgerError extends Error {
	constructor(code, message, details = {}) {
		super(message);
		this.name = 'LedgerError';
		this.code = code;
		this.details = details;
	}
}

/** Whether it is a plain object (rejects Date / Map / class instances so canonical JSON is unambiguous). */
export function isPlainObject(value) {
	if (value === null || typeof value !== 'object') return false;
	const proto = Object.getPrototypeOf(value);
	return proto === Object.prototype || proto === null;
}

function fail(code, message, details = {}) {
	return { ok: false, code, message, details };
}

/**
 * Deterministic JSON (canonical JSON):
 * - Object keys sorted ascending by UTF-16 code units; arrays keep original order.
 * - Object keys with undefined values are omitted per JSON semantics; undefined in arrays becomes null.
 * - Reject NaN / Infinity / BigInt / functions / Symbol / non-plain objects / cyclic references.
 * - Strings use JSON.stringify escaping and output UTF-8 text.
 */
export function canonicalJson(value) {
	const stack = new Set();

	const encode = (input) => {
		if (input === null) return 'null';

		const type = typeof input;
		if (type === 'string') return JSON.stringify(input);
		if (type === 'boolean') return input ? 'true' : 'false';
		if (type === 'number') {
			if (!Number.isFinite(input)) {
				throw new TypeError('canonicalJson: non-finite numbers are not allowed');
			}
			return JSON.stringify(input);
		}

		if (type !== 'object') {
			throw new TypeError(`canonicalJson: unsupported value type "${type}"`);
		}

		if (stack.has(input)) {
			throw new TypeError('canonicalJson: circular reference');
		}
		stack.add(input);
		try {
			if (Array.isArray(input)) {
				const parts = input.map((item) => (item === undefined ? 'null' : encode(item)));
				return `[${parts.join(',')}]`;
			}
			if (!isPlainObject(input)) {
				throw new TypeError('canonicalJson: only plain objects and arrays are allowed');
			}
			const keys = Object.keys(input)
				.filter((key) => input[key] !== undefined)
				.sort();
			const parts = keys.map((key) => `${JSON.stringify(key)}:${encode(input[key])}`);
			return `{${parts.join(',')}}`;
		} finally {
			stack.delete(input);
		}
	};

	return encode(value);
}

/** Lowercase hex of sha256(text). */
export function sha256Hex(text) {
	return createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * Compute an event hash: canonical JSON of all fields except hash, then sha256.
 * Note: this does not validate envelope shape, only digests; shape validation is in verifyEvent / sealEvent.
 */
export function hashEvent(event) {
	if (!isPlainObject(event)) {
		throw new TypeError('hashEvent: event must be a plain object');
	}
	const { hash: _ignored, ...rest } = event;
	return sha256Hex(canonicalJson(rest));
}

function normalizeActor(actor) {
	if (!isPlainObject(actor)) {
		throw new LedgerError('E_EVENT_ACTOR', 'event.actor must be a plain object');
	}
	for (const key of Object.keys(actor)) {
		if (key !== 'kind' && key !== 'memberId') {
			throw new LedgerError('E_EVENT_ACTOR', `event.actor has unknown field "${key}"`, { field: key });
		}
	}
	if (!ACTOR_KINDS.has(actor.kind)) {
		throw new LedgerError('E_EVENT_ACTOR', 'event.actor.kind must be human | agent | system', {
			kind: actor.kind,
		});
	}
	if (actor.kind === 'agent' && (typeof actor.memberId !== 'string' || actor.memberId.length === 0)) {
		throw new LedgerError('E_EVENT_ACTOR', 'agent actor requires a non-empty memberId');
	}
	if (actor.memberId !== undefined && typeof actor.memberId !== 'string') {
		throw new LedgerError('E_EVENT_ACTOR', 'event.actor.memberId must be a string when present');
	}
	return actor.memberId === undefined
		? { kind: actor.kind }
		: { kind: actor.kind, memberId: actor.memberId };
}

function validateEnvelope(event) {
	if (!isPlainObject(event)) return fail('E_EVENT_SHAPE', 'event must be a plain object');

	for (const key of Object.keys(event)) {
		if (!ENVELOPE_FIELD_SET.has(key)) {
			return fail('E_EVENT_FIELD', `event has unknown field "${key}"`, { field: key });
		}
	}
	for (const key of ENVELOPE_FIELDS) {
		if (!(key in event)) {
			return fail('E_EVENT_FIELD', `event is missing field "${key}"`, { field: key });
		}
	}

	if (!Number.isInteger(event.v) || event.v < 1) {
		return fail('E_EVENT_VERSION', 'event.v must be a positive integer', { v: event.v });
	}
	if (event.v !== EVENT_VERSION) {
		return fail('E_EVENT_VERSION', `unsupported event version ${event.v}`, {
			supported: EVENT_VERSION,
			actual: event.v,
		});
	}
	if (typeof event.id !== 'string' || event.id.length === 0) {
		return fail('E_EVENT_ID', 'event.id must be a non-empty string');
	}
	if (typeof event.projectId !== 'string' || event.projectId.length === 0) {
		return fail('E_EVENT_PROJECT', 'event.projectId must be a non-empty string');
	}
	if (!Number.isSafeInteger(event.seq) || event.seq < 1) {
		return fail('E_EVENT_SEQ', 'event.seq must be a positive safe integer', { seq: event.seq });
	}
	if (typeof event.type !== 'string' || !EVENT_TYPE_PATTERN.test(event.type)) {
		return fail('E_EVENT_TYPE', 'event.type must look like "<domain>/<name>"', { type: event.type });
	}
	if (!Number.isSafeInteger(event.at) || event.at < 0) {
		return fail('E_EVENT_AT', 'event.at must be a non-negative safe integer (epoch ms)', { at: event.at });
	}

	try {
		normalizeActor(event.actor);
	} catch (error) {
		return fail(error.code ?? 'E_EVENT_ACTOR', error.message, error.details ?? {});
	}

	if (event.correlationId !== null && typeof event.correlationId !== 'string') {
		return fail('E_EVENT_CORRELATION', 'event.correlationId must be a string or null');
	}
	if (event.causationId !== null && typeof event.causationId !== 'string') {
		return fail('E_EVENT_CAUSATION', 'event.causationId must be a string or null');
	}
	if (!isPlainObject(event.payload)) {
		return fail('E_EVENT_PAYLOAD', 'event.payload must be a plain object');
	}
	if (typeof event.prevHash !== 'string' || !HASH_PATTERN.test(event.prevHash)) {
		return fail('E_EVENT_PREV_HASH', 'event.prevHash must be 64 lowercase hex chars', {
			prevHash: event.prevHash,
		});
	}
	if (typeof event.hash !== 'string' || !HASH_PATTERN.test(event.hash)) {
		return fail('E_EVENT_HASH', 'event.hash must be 64 lowercase hex chars', { hash: event.hash });
	}
	return { ok: true };
}

/**
 * Generate a ULID-style ID: `<prefix><10 chars time><16 chars random>`.
 * The prefix includes an underscore (`evt_` / `cmd_` / `mem_`), the time part is 48-bit milliseconds,
 * Crockford Base32; the random part is 80 bits.
 */
export function newId(prefix, now = Date.now()) {
	if (typeof prefix !== 'string' || !ID_PREFIX_PATTERN.test(prefix)) {
		throw new LedgerError('E_ID_PREFIX', 'id prefix must match /^[a-z][a-z0-9]*_$/', { prefix });
	}
	if (!Number.isSafeInteger(now) || now < 0 || now >= 2 ** 48) {
		throw new LedgerError('E_ID_TIME', 'id timestamp must be a 48-bit non-negative integer', { now });
	}

	let time = now;
	const timeChars = new Array(10);
	for (let index = 9; index >= 0; index -= 1) {
		timeChars[index] = ULID_ALPHABET[time % 32];
		time = Math.floor(time / 32);
	}

	// 256 % 32 === 0; taking the low 5 bits per byte has no modulo bias.
	const bytes = randomBytes(16);
	let randomChars = '';
	for (let index = 0; index < 16; index += 1) {
		randomChars += ULID_ALPHABET[bytes[index] % 32];
	}
	return `${prefix}${timeChars.join('')}${randomChars}`;
}

/** Generate an event ID (`evt_` prefix). */
export function newEventId(now = Date.now()) {
	return newId('evt_', now);
}

/**
 * Seal an event: fill defaults, compute hash, and return a plain object "consistent with the stored bytes".
 *
 * The return value round-trips through canonical JSON, so undefined fields are omitted — the in-memory
 * event equals the reread event field by field, avoiding JSON round-trip differences in checkpoint state.
 *
 * @param {object} fields envelope fields except hash; id/at/v/correlationId/causationId/payload/prevHash may be omitted.
 * @returns {object} event envelope with hash.
 */
export function sealEvent(fields = {}) {
	if (!isPlainObject(fields)) {
		throw new LedgerError('E_EVENT_SHAPE', 'sealEvent expects a plain object');
	}
	if ('hash' in fields) {
		throw new LedgerError('E_EVENT_HASH', 'sealEvent must not receive a hash; it is computed here');
	}
	for (const key of Object.keys(fields)) {
		if (!ENVELOPE_FIELD_SET.has(key) || key === 'hash') {
			throw new LedgerError('E_EVENT_FIELD', `sealEvent received unknown field "${key}"`, { field: key });
		}
	}

	const at = fields.at ?? Date.now();
	const envelope = {
		v: fields.v ?? EVENT_VERSION,
		id: fields.id ?? newEventId(at),
		projectId: fields.projectId,
		seq: fields.seq,
		type: fields.type,
		at,
		actor: normalizeActor(fields.actor),
		correlationId: fields.correlationId ?? null,
		causationId: fields.causationId ?? null,
		payload: fields.payload === undefined ? {} : fields.payload,
		prevHash: fields.prevHash ?? GENESIS_HASH,
	};

	let event;
	try {
		const hash = hashEvent(envelope);
		event = JSON.parse(canonicalJson({ ...envelope, hash }));
	} catch (error) {
		throw new LedgerError('E_EVENT_INVALID', `event is not canonical-JSON serializable: ${error.message}`, {
			cause: error.message,
		});
	}

	const check = validateEnvelope(event);
	if (!check.ok) {
		throw new LedgerError(check.code, check.message, check.details);
	}
	return event;
}

/**
 * Validate one event's envelope and hash (optionally also the link position).
 * Returns {ok:true} or {ok:false, code, message, details}; does not throw.
 */
export function verifyEvent(event, options = {}) {
	const check = validateEnvelope(event);
	if (!check.ok) return check;

	let expectedHash;
	try {
		expectedHash = hashEvent(event);
	} catch (error) {
		return fail('E_EVENT_CANONICAL', `event cannot be canonicalized: ${error.message}`);
	}
	if (event.hash !== expectedHash) {
		return fail('E_HASH_MISMATCH', 'event hash does not match its content', {
			eventId: event.id,
			seq: event.seq,
			expected: expectedHash,
			actual: event.hash,
		});
	}

	if (options.expectedSeq !== undefined && event.seq !== options.expectedSeq) {
		return fail('E_SEQ_GAP', 'event seq is not the expected next seq', {
			eventId: event.id,
			expected: options.expectedSeq,
			actual: event.seq,
		});
	}
	if (options.expectedPrevHash !== undefined && event.prevHash !== options.expectedPrevHash) {
		return fail('E_HASH_CHAIN', 'event prevHash does not point at the previous event', {
			eventId: event.id,
			seq: event.seq,
			expected: options.expectedPrevHash,
			actual: event.prevHash,
		});
	}
	if (options.projectId !== undefined && event.projectId !== options.projectId) {
		return fail('E_EVENT_PROJECT', 'event belongs to a different project', {
			eventId: event.id,
			expected: options.projectId,
			actual: event.projectId,
		});
	}
	return { ok: true };
}

/**
 * Validate the hash chain and seq continuity of a contiguous event range.
 * startPrevHash / startSeq are used when starting validation after a checkpoint.
 */
export function verifyChain(events, options = {}) {
	if (!Array.isArray(events)) {
		throw new TypeError('verifyChain: events must be an array');
	}
	let prevHash = options.startPrevHash ?? GENESIS_HASH;
	let seq = options.startSeq ?? 1;

	for (let index = 0; index < events.length; index += 1) {
		const result = verifyEvent(events[index], {
			expectedSeq: seq,
			expectedPrevHash: prevHash,
			projectId: options.projectId,
		});
		if (!result.ok) {
			return { ...result, index, eventId: events[index]?.id ?? null };
		}
		prevHash = events[index].hash;
		seq += 1;
	}
	return { ok: true, nextSeq: seq, lastHash: prevHash };
}

/** The only byte form for persisting an event: canonical JSON + \n. */
export function serializeEvent(event) {
	return `${canonicalJson(event)}\n`;
}
