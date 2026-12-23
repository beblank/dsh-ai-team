/**
 * The PMO host session model does not run itself: incoming messages are forwarded into the Wenyuan Pavilion main stream, and member closing reports appear verbatim in the host session.
 *
 * The host session (title "[Project] Wenyuan Pavilion · PMO") is only the parent of member sessions: team progress is handled by the plugin PMO tick and
 * the project lead, and the host model cannot enter the board (team tool E_NOT_MEMBER). But three kinds of input wake it:
 * - "Background subagent … finished" notifications when member turns close (`source.kind === 'subagent-settled'`).
 *   il2c 11-17: once woken the host model acted as PMO itself, send_message to members hit NOT_RESUMABLE, it spawned its own subagents,
 *   and became a second PMO (0.4.118);
 * - the Human opens this session directly in the desktop app and speaks (`source.kind === 'user'`). il2c 11-17 16:33: the Human wrote
 *   "continue" here; the plugin recognizes only the Wenyuan Pavilion main stream, the ledger had no Human message, the autonomous budget pause was not lifted, and Moyuan was not woken;
 *   the host model tried to act on its behalf but could not, and told the Human to "go click Moyuan's seat";
 * - a member sends a message to the host via send_message (`source.kind === 'agent-message'`, r38 E2E: a member reported to the host as if it were the lead).
 *
 * Handled on the official `agent/pre-step` seam for the host session's first step and member messages/completion notifications arriving mid-turn:
 * - Human text is posted to that project's main stream as the Human (`forwardHuman`, the same path as speaking in Wenyuan Pavilion:
 *   lifts the autonomous budget pause and routes to the project lead). If forwarding fails, allow it so the Human's words are at least picked up by someone (log `.fail`);
 * - member messages are posted to the main stream as that member (`forwardMember`), visible to the Human and the lead; forwarding failure only logs `.fail`;
 * - completion notifications: by il2c 11-19 only a row of "completed, took 1 second" remained in the host session — notifications were rejected and lost together with the member's closing report.
 *   Now new notifications pass into the step (the notification itself lands in the session), while `llm/stream` short-circuits this step's model call:
 *   the reply is the closing report verbatim (full text, not truncated), with no model request. Notifications replayed after host restart (il2c: 31 of 133)
 *   are deduplicated against notifications already in the session and not presented again;
 * - when only Human/member forwards or replayed notifications remain, always `{kind:'reject'}`, and the turn closes as `blocked`.
 * When members finish concurrently DSH delivers member send_message and completion notifications to the same turn's next-step, even if the previous step called no tool.
 *
 * @param {{
 *   on?: (name: string, listener: Function) => (() => void),
 *   isHostSession: (sessionId: string) => ({ projectId: string } | null),
 *   forwardHuman: (projectId: string, text: string, attachments: object[]) => Promise<unknown>,
 *   forwardMember: (projectId: string, senderSessionId: string, text: string) => Promise<unknown>,
 *   memberOf?: (projectId: string, senderSessionId: string) => ({ name: string, avatarUrl?: string | null } | null | Promise<{ name: string, avatarUrl?: string | null } | null>),
 *   diag?: { append?: (row: object) => void },
 * }} options
 * @returns {{
 *   preStep: (payload: any, next: () => Promise<any>) => Promise<any>,
 *   llmStream: (options: any, next: () => AsyncIterable<any>) => AsyncIterable<any>,
 *   dispose: () => void,
 * }}
 */
export function registerHostSessionGate({ on, isHostSession, forwardHuman, forwardMember, memberOf, diag }) {
	const textOf = (message) => (Array.isArray(message?.content) ? message.content : [])
		.filter((block) => block?.type === 'text' && typeof block.text === 'string')
		.map((block) => block.text)
		.join('')
		.replace(/^Agent \S+ sent a message:\s*/, '')
		.trim();
	const kindOf = (message) => message?.source?.kind ?? null;
	const attachmentsOf = (message) => (Array.isArray(message?.content) ? message.content : [])
		.filter((block) => block?.type === 'image' || block?.type === 'file');
	// Host session id → closing report to present in this step; written when pre-step allows it, taken when llm/stream short-circuits.
	const reports = new Map();
	const clearReport = sessionId => {
		const pending = reports.get(sessionId);
		pending?.signal?.removeEventListener('abort', pending.clear);
		reports.delete(sessionId);
	};
	const preStep = async (payload, next) => {
		const session = payload?.agent?.session;
		const sessionId = session?.header?.id ?? session?.id ?? payload?.agent?.id;
		const messages = Array.isArray(payload?.messages) ? payload.messages : [];
		if (typeof sessionId !== 'string') return next();
		if (payload?.step !== 1 && !messages.some(message => kindOf(message) === 'subagent-settled' || kindOf(message) === 'agent-message')) return next();
		const host = isHostSession(sessionId);
		if (host === null) return next();
		clearReport(sessionId);
		const row = { projectId: host.projectId, sessionId, turn: payload.turn ?? null, step: payload.step };
		// #65: images/files the Human pasted in a standard DSH session (persisted attachment references) are forwarded with the text to the main stream.
		const human = messages.filter((message) => kindOf(message) === 'user')
			.map((message) => ({ text: textOf(message), attachments: attachmentsOf(message) }))
			.filter((said) => said.text !== '' || said.attachments.length > 0);
		for (const { text, attachments } of human) {
			try {
				await forwardHuman(host.projectId, text, attachments);
			} catch (error) {
				diag?.append?.({ ev: 'host.human.forward.fail', ...row, message: error?.message ?? String(error) });
				return next();
			}
		}
		const fromMembers = messages.filter((message) => kindOf(message) === 'agent-message');
		let relayed = 0;
		for (const message of fromMembers) {
			const text = textOf(message);
			if (text === '') continue;
			try {
				await forwardMember(host.projectId, message.source.senderSessionId, text);
				relayed += 1;
			} catch (error) {
				diag?.append?.({ ev: 'host.member.forward.fail', ...row, from: message.source.senderSessionId ?? null, message: error?.message ?? String(error) });
			}
		}
		const notices = messages.filter((message) => kindOf(message) === 'subagent-settled');
		const seen = settledTextsIn(session, notices);
		const fresh = [];
		for (const message of notices) {
			const key = rawText(message);
			if (seen.has(key)) continue;
			seen.add(key);
			fresh.push(message);
		}
		const kinds = [...new Set(messages.map(kindOf))];
		if (fresh.length === 0) {
			diag?.append?.({ ev: 'host.turn.blocked', ...row, human: human.length, members: relayed, notices: notices.length, replays: notices.length, kinds });
			return { kind: 'reject' };
		}
		const decision = await next();
		if (decision?.kind !== 'enter') return decision;
		// Human and member messages have been forwarded and replayed notifications dropped; they do not enter the host model history; the rest (new notifications, runtime context) enters the step as usual.
		const admitted = (Array.isArray(decision.messages) ? decision.messages : []).filter((message) => {
			const kind = kindOf(message);
			if (kind === 'user' || kind === 'agent-message') return false;
			if (kind === 'subagent-settled') return fresh.includes(message);
			return true;
		});
		const parts = [];
		for (const message of fresh) {
			let member = null;
			try {
				member = (await memberOf?.(host.projectId, message.source?.senderSessionId)) ?? null;
			} catch (error) {
				diag?.append?.({ ev: 'host.report.member.fail', ...row, message: error?.message ?? String(error) });
			}
			parts.push(settledReport(message, member));
		}
		if (payload.signal?.aborted) return { kind: 'reject' };
		const clear = () => clearReport(sessionId);
		reports.set(sessionId, { text: parts.join('\n\n---\n\n'), signal:payload.signal, clear });
		payload.signal?.addEventListener('abort', clear, { once:true });
		diag?.append?.({ ev: 'host.turn.report', ...row, human: human.length, members: relayed, notices: notices.length, replays: notices.length - fresh.length, kinds });
		return { ...decision, messages: admitted };
	};
	const llmStream = (options, next) => {
		const sessionId = options?.sessionId;
		// Auxiliary calls (summary compression, titles, etc. with purpose) go to the model as usual; only this step's chat request in the host session is short-circuited.
		if (typeof sessionId !== 'string' || options?.purpose !== undefined || !reports.has(sessionId)) return next();
		const { text } = reports.get(sessionId);
		clearReport(sessionId);
		return reportStream(text);
	};
	const offs = typeof on === 'function' ? [on('agent/pre-step', preStep), on('llm/stream', llmStream)] : [];
	return {
		preStep,
		llmStream,
		dispose: () => {
			for (const off of offs) {
				try { off?.(); } catch { /* already disposed */ }
			}
			for (const sessionId of reports.keys()) clearReport(sessionId);
		},
	};
}

/** Notification text (three parts the host joins: summary line, "Its closing message:", closing report body) used as the dedup key. */
function rawText(message) {
	return (Array.isArray(message?.content) ? message.content : [])
		.filter((block) => block?.type === 'text' && typeof block.text === 'string')
		.map((block) => block.text)
		.join('\n');
}

/** Keep only this batch's matching original text, searching backward by page, to avoid copying all history for each round of notifications. */
function settledTextsIn(session, notices) {
	const seen = new Set();
	if (!notices.length || typeof session?.snapshotEvents !== 'function') return seen;
	const wanted = new Set(notices.map(rawText));
	try {
		let end = Number.isSafeInteger(session.seq) ? session.seq : null;
		while (end === null || end > 0) {
			const start = Math.max(0, end - 128);
			const events = end === null ? session.snapshotEvents() : session.snapshotEvents(start, end);
			for (const event of events) {
				if (event?.type !== 'user/message' || event.data?.source?.kind !== 'subagent-settled') continue;
				const key = rawText(event.data);
				if (wanted.has(key)) seen.add(key);
				if (seen.size === wanted.size) return seen;
			}
			end = start;
		}
	} catch { /* Present the unverified report even if the session has been released. */ }
	return seen;
}

const STOP_LABELS = { completed: 'completed', error: 'failed', aborted: 'aborted', stopped: 'stopped' };

/**
 * A completion notification → presented text (markdown): header (member avatar + member name + outcome) + full closing report.
 * Host notifications look like ["Background subagent X finished …", "Its closing message:", body...];
 * when no report was left it is ["… failed before it finished.", "It left no closing message."].
 * @param {any} message
 * @param {{ name: string, avatarUrl?: string } | null} member null when not found; header falls back to the subagent label, without avatar
 * @returns {string}
 */
export function settledReport(message, member) {
	const blocks = (Array.isArray(message?.content) ? message.content : [])
		.filter((block) => block?.type === 'text' && typeof block.text === 'string')
		.map((block) => block.text);
	const marker = blocks.findIndex((text) => text.trim() === 'Its closing message:');
	const body = marker >= 0 ? blocks.slice(marker + 1).join('').trim() : '';
	const summary = message?.source?.summary ?? blocks[0] ?? '';
	const label = /Background subagent (\S+)/.exec(summary)?.[1] ?? null;
	const reason = message?.source?.stopReason;
	const outcome = STOP_LABELS[reason] ?? (typeof reason === 'string' ? reason : 'finished');
	const who = member?.name ?? label ?? 'member';
	// The avatar is an absolute SVG path on disk (DSH fetches it via its own /api/file); wrap in angle brackets so paths with spaces also parse.
	const face = typeof member?.avatarUrl === 'string' && member.avatarUrl !== '' ? `![${who}](<${member.avatarUrl}>) ` : '';
	return `${face}**${who}** closing report (${outcome})\n\n${body === '' ? '(no closing report left)' : body}`;
}

/** Emit the presented text as one complete assistant text reply to the loop (official `llm/stream` short-circuit). */
async function* reportStream(text) {
	yield { type: 'block-start', index: 0, blockType: 'text' };
	yield { type: 'text-delta', index: 0, text };
	yield { type: 'block-end', index: 0, block: { type: 'text', text } };
	yield { type: 'finish', reason: { kind: 'stop' } };
}
