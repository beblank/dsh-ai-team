/**
 * Main-stream "request content": text + image/file attachments + @member (#65).
 *
 * The Wenyuan Pavilion composer and a standard DSH session (host session forwarding) share this one:
 * - attachments accept only persistent references already stored in DSH attachment storage (the `attachment` of ImageBlock / FileBlock),
 *   with the same shape as the official `ImageAttachmentRef` / `FileAttachmentRef` and passed verbatim to the member session;
 * - @members are recognized from the project roster, longest name first ("Xuance2" is not truncated to "Xuance");
 * - content handed to a member = one text segment + attachment blocks, in the same order the Human submitted them.
 */

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
export const MAX_ATTACHMENTS = 10;

const isId = (value) => typeof value === 'string' && value.trim() !== '' && value.length <= 256;
const isCount = (value) => Number.isSafeInteger(value) && value >= 0;

/** One attachment block → normalized block; null if the shape is wrong (no guessing, no filling in). */
export function normalizeAttachment(block) {
	const ref = block?.attachment;
	if (block?.type === 'image') {
		if (!isId(ref?.attachmentId) || !IMAGE_TYPES.has(ref?.mediaType) || !isCount(ref?.bytes) || !isCount(ref?.width) || !isCount(ref?.height)) return null;
		return {
			type: 'image',
			attachment: {
				attachmentId: ref.attachmentId,
				mediaType: ref.mediaType,
				bytes: ref.bytes,
				width: ref.width,
				height: ref.height,
				...(typeof ref.name === 'string' && ref.name !== '' ? { name: ref.name.slice(0, 200) } : {}),
				...(isCount(ref.originalDimensions?.width) && isCount(ref.originalDimensions?.height)
					? { originalDimensions: { width: ref.originalDimensions.width, height: ref.originalDimensions.height } }
					: {}),
			},
		};
	}
	if (block?.type === 'file') {
		if (!isId(ref?.attachmentId) || !isCount(ref?.bytes) || typeof ref?.name !== 'string') return null;
		return { type: 'file', attachment: { attachmentId: ref.attachmentId, bytes: ref.bytes, name: ref.name.slice(0, 200) } };
	}
	return null;
}

/** Attachment list → normalized list (drop bad blocks and duplicates, cap at MAX_ATTACHMENTS). */
export function normalizeAttachments(list) {
	const out = [];
	const seen = new Set();
	for (const block of Array.isArray(list) ? list : []) {
		const normalized = normalizeAttachment(block);
		if (normalized === null) continue;
		const key = `${normalized.type}:${normalized.attachment.attachmentId}`;
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(normalized);
		if (out.length >= MAX_ATTACHMENTS) break;
	}
	return out;
}

/**
 * Member ids @-mentioned in the body (deduplicated in order of appearance). Only active agent members; longest name first,
 * and anything may follow the name ("@Xuance take a look" is common).
 */
export function findMentions(body, members) {
	if (typeof body !== 'string' || !body.includes('@')) return [];
	const roster = (Array.isArray(members) ? members : Object.values(members ?? {}))
		.filter((member) => member?.kind === 'agent' && member.status !== 'retired' && typeof member.name === 'string' && member.name.trim() !== '')
		.map((member) => ({ id: member.id, name: member.name.trim(), sessionId: member.sessionId ?? null }))
		.sort((a, b) => b.name.length - a.name.length);
	const hits = [];
	// @ in the standard DSH session composer inserts a session link `@[name](dsh-session:<base64url JSON session id>)`
	// (real case il2c 11-17 20:53: "@[teacher tony](dsh-session:…)" did not wake Teacher Tony). Match by session id first, then by name.
	for (const match of body.matchAll(DSH_SESSION_MENTION)) {
		const sessionId = decodeSessionRef(match[2]);
		const byName = roster.find((member) => member.name === match[1].trim());
		const bySession = sessionId === null ? undefined : roster.find((member) => member.sessionId === sessionId);
		const hit = bySession ?? byName;
		if (hit !== undefined) hits.push([match.index, hit.id]);
	}
	for (let at = body.indexOf('@'); at !== -1; at = body.indexOf('@', at + 1)) {
		const rest = body.slice(at + 1);
		const hit = roster.find((member) => rest.startsWith(member.name));
		if (hit !== undefined) hits.push([at, hit.id]);
	}
	const ids = [];
	for (const [, id] of hits.sort((a, b) => a[0] - b[0])) if (!ids.includes(id)) ids.push(id);
	return ids;
}

const DSH_SESSION_MENTION = /@\[([^\]\n]{1,64})\]\(dsh-session:([A-Za-z0-9_-]{4,400})\)/g;

/** The reference after `dsh-session:` = a base64url-encoded JSON string (session id); null if it cannot be decoded. */
function decodeSessionRef(ref) {
	try {
		const value = JSON.parse(Buffer.from(ref, 'base64url').toString('utf8'));
		return typeof value === 'string' && value !== '' ? value : null;
	} catch {
		return null;
	}
}

/** Display DSH session links in the main stream as "@name" (links only mean something to DSH's own UI; in Wenyuan Pavilion they are gibberish). */
export function plainMentionLinks(body) {
	return typeof body === 'string' ? body.replace(DSH_SESSION_MENTION, (_, name) => '@' + name.trim()) : body;
}

/** One-line attachment description (main-stream summary, prompt telling the model how many images/files there are). */
export function describeAttachments(attachments) {
	const list = Array.isArray(attachments) ? attachments : [];
	const images = list.filter((block) => block.type === 'image').length;
	const files = list.filter((block) => block.type === 'file').map((block) => block.attachment.name);
	const parts = [];
	if (images > 0) parts.push(`${images} image${images === 1 ? '' : 's'}`);
	if (files.length > 0) parts.push(`${files.length} file${files.length === 1 ? '' : 's'} (${files.join(', ')})`);
	return parts.length === 0 ? '' : `Attachments: ${parts.join(', ')}`;
}

/** Content handed to the member session: plain text with no attachments (same as the original wake path); with attachments = text block + attachment blocks. */
export function messageContent(text, attachments) {
	const list = normalizeAttachments(attachments);
	return list.length === 0 ? text : [{ type: 'text', text }, ...list];
}
/**
 * When the Human @-mentioned this member in the main stream and the member has not yet replied there, return that mention message; otherwise null.
 * Only the lead normally speaks in the main stream; a mentioned member may reply directly this one time (real case il2c 11-17 21:44: Teacher Tony was @-mentioned, its say was rejected, and Moyuan had to post on its behalf).
 * Each mention permits only one reply: if the member has posted after the mention, the mention counts as answered.
 */
export function unansweredMention(stream, memberId, projectId) {
	const entries = (Array.isArray(stream) ? stream : []).filter((entry) => projectId === undefined || projectId === null || entry.projectId === undefined || entry.projectId === projectId);
	let mention = null;
	for (const entry of entries) {
		if (entry.kind === 'human_message' && Array.isArray(entry.mentions) && entry.mentions.includes(memberId)) mention = entry;
		else if (mention !== null && entry.authorId === memberId && entry.seq > mention.seq) mention = null;
	}
	return mention;
}
