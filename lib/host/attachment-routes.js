/**
 * Images/files in the Wenyuan Pavilion composer (#65): upload into DSH attachment storage and read back by main-stream message.
 *
 * Uses only the official `ctx.attachments` (AttachmentStore), the same store and validation as the standard DSH session composer:
 * - Upload `POST /ai-team/api/attachments?kind=image|file&name=…&type=image/png`; the request body is raw bytes;
 *   images go through `saveImages` (host validates and normalizes format/size/byte limits), files through `saveFile` (stored verbatim);
 *   the returned blocks are DSH message ImageBlock / FileBlock values and can go straight into `stream.post` attachments;
 * - Read back `GET /ai-team/api/attachments/content?project=…&seq=…&index=…`: read only by the reference recorded on that ledger message;
 *   client-supplied references are not accepted (you only get attachments actually sent in this project's main stream).
 */
import { normalizeAttachment, MAX_ATTACHMENTS } from '../domain/rich-message.js';
import { createHash } from 'node:crypto';
import { open, realpath, stat } from 'node:fs/promises';
import { basename, isAbsolute, relative, resolve, sep } from 'node:path';

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const DEFAULT_IMAGE_BYTES = 20 * 1024 * 1024;
export const MAX_FILE_BYTES = 50 * 1024 * 1024;

/** A bare evidence string may be either a remark or an existing workspace file. */
export async function evidenceFileNames(evidence, workspace) {
	if (!workspace) return [];
	const names = [];
	for (const item of evidence) {
		if (item?.kind==='file') { names.push(item.ref ?? item.value ?? item.label); continue; }
		const name = item?.kind==='text' ? item.value : item;
		if (typeof name!=='string' || name.length>260 || /[\r\n=:<>|?*"\x00]/.test(name) || isAbsolute(name)) continue;
		if (!/\.[\w-]{1,16}$/.test(name) || name.split(/[\\/]/).includes('..')) continue;
		const details = await stat(resolve(workspace,name)).catch(()=>null);
		if (details?.isFile()) names.push(name);
	}
	return names;
}

export async function workspaceFile(workspace, name, limit = MAX_FILE_BYTES) {
	const root = await realpath(workspace);
	if (typeof name !== 'string' || !name.trim() || isAbsolute(name)) throw new Error('artifact path must be relative');
	const file = await realpath(resolve(root,name));
	const rel = relative(root,file);
	if (!rel || rel.split(sep)[0]==='..' || isAbsolute(rel)) throw new Error('artifact outside workspace');
	const handle = await open(file,'r');
	try {
		const stat = await handle.stat();
		if (!stat.isFile() || stat.size > limit) throw new Error('artifact exceeds file size limit or is not a file');
		const data = Buffer.alloc(stat.size);
		let offset=0;
		while (offset < data.length) {
			const {bytesRead} = await handle.read(data,offset,data.length-offset,offset);
			if (!bytesRead) throw new Error('artifact changed while reading');
			offset+=bytesRead;
		}
		const after = await handle.stat();
		if(after.size!==stat.size || after.mtimeMs!==stat.mtimeMs) throw new Error('artifact changed while reading');
		return {file, rel, data, sha256:createHash('sha256').update(data).digest('hex')};
	} finally { await handle.close(); }
}

export async function captureArtifacts(paths, workspace, store) {
	if (!Array.isArray(paths) || paths.length > MAX_ATTACHMENTS) throw new Error('invalid list of artifact paths');
	if (!store?.saveFile || !workspace) throw new Error('workspace and attachment store required for file delivery');
	const result = [];
	for (const name of new Set(paths)) {
		const {file,rel,data,sha256} = await workspaceFile(workspace,name);
		const saved = await store.saveFile({data,name:basename(file)});
		const block = normalizeAttachment({type:'file',attachment:{...saved,name:saved.name??basename(file)}});
		if (!block) throw new Error('attachment store returned an invalid reference');
		result.push({kind:'artifact',label:rel.split(sep).join('/'),ref:'sha256:'+sha256,block});
	}
	return result;
}

function failure(status, code, message) {
	return { status, body: { ok: false, error: { code, message } } };
}

async function readBytes(req, limit) {
	const chunks = [];
	let size = 0;
	for await (const chunk of req) {
		size += chunk.length;
		if (size > limit) return null;
		chunks.push(chunk);
	}
	return new Uint8Array(Buffer.concat(chunks));
}

/** The filename is display-only: strip path parts and control characters, cap at 200 characters. */
export function displayName(raw) {
	const name = String(raw ?? '').split(/[\\/]/).at(-1).replace(/[\u0000-\u001f]/g, '').trim();
	return name.slice(0, 200);
}

/**
 * @param {{ store: any, req: AsyncIterable<Uint8Array>, url: URL }} options
 * @returns {Promise<{ status: number, body: object }>}
 */
export async function uploadAttachment({ store, req, url }) {
	if (store === undefined || store === null) return failure(503, 'E_ATTACHMENTS_UNAVAILABLE', 'the Host has no attachment store');
	const kind = url.searchParams.get('kind');
	const name = displayName(url.searchParams.get('name'));
	if (kind === 'image') {
		const mediaType = url.searchParams.get('type');
		if (!IMAGE_TYPES.has(mediaType)) return failure(415, 'E_UNSUPPORTED_IMAGE_TYPE', `image type ${String(mediaType)} is not accepted`);
		const limit = Number(store.imageLimits?.maxImageBytes) || DEFAULT_IMAGE_BYTES;
		const data = await readBytes(req, limit);
		if (data === null) return failure(413, 'E_TOO_LARGE', `image is larger than ${limit} bytes`);
		if (data.byteLength === 0) return failure(400, 'E_EMPTY', 'image is empty');
		const [ref] = await store.saveImages([{ data, mediaType, ...(name !== '' ? { name } : {}) }]);
		return { status: 200, body: { ok: true, block: normalizeAttachment({ type: 'image', attachment: ref }) } };
	}
	if (kind === 'file') {
		const data = await readBytes(req, MAX_FILE_BYTES);
		if (data === null) return failure(413, 'E_TOO_LARGE', `file is larger than ${MAX_FILE_BYTES} bytes`);
		const ref = await store.saveFile({ data, name: name === '' ? 'file' : name });
		return { status: 200, body: { ok: true, block: normalizeAttachment({ type: 'file', attachment: { ...ref, name: ref.name ?? name } }) } };
	}
	return failure(400, 'E_INVALID_ARGUMENT', 'kind must be image or file');
}

/** The attachment at index of message seq in the ledger main stream; null if absent. */
export function attachmentAt(state, seq, index) {
	const entry = (state?.stream ?? []).find((candidate) => candidate.seq === seq);
	const block = Array.isArray(entry?.attachments) ? entry.attachments[index] : undefined;
	return block === undefined ? null : normalizeAttachment(block);
}

/**
 * @param {{ store: any, state: any, url: URL }} options
 * @returns {Promise<{ status: number, body?: object, bytes?: Uint8Array | AsyncIterable<Uint8Array>, contentType?: string, name?: string }>}
 */
export async function readAttachment({ store, state, url, events }) {
	if (store === undefined || store === null) return failure(503, 'E_ATTACHMENTS_UNAVAILABLE', 'the Host has no attachment store');
	const seq = Number(url.searchParams.get('seq'));
	const index = Number(url.searchParams.get('index'));
	if (!Number.isSafeInteger(seq) || !Number.isSafeInteger(index) || index < 0) return failure(400, 'E_INVALID_ARGUMENT', 'seq and index are required');
	const taskId = url.searchParams.get('task');
	let block;
	if(taskId) {
		const submission = events?.find(event=>event.seq===seq && event.type==='task/submitted' && event.payload?.taskId===taskId);
		const entry = submission?.payload.evidence?.[index];
		block = entry?.kind==='artifact' ? normalizeAttachment(entry.block) : null;
	} else {
		block = attachmentAt(state, seq, index);
		if (!block && events) {
			const original = events.find(event=>event.seq===seq && event.type==='stream/posted');
			block = normalizeAttachment(original?.payload?.attachments?.[index]);
		}
	}
	if (block === null) return failure(404, 'E_NOT_FOUND', `no attachment ${index} on stream message ${seq}`);
	if (block.type === 'image') {
		const stored = await store.readImage(block.attachment);
		return { status: 200, bytes: stored.data, contentType: block.attachment.mediaType, name: block.attachment.name ?? '' };
	}
	return { status: 200, bytes: store.readFileStream(block.attachment), contentType: 'application/octet-stream', name: block.attachment.name };
}
