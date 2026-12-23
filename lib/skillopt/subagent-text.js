/**
 * "Wait for completion + get final text" for one-shot subagents — one implementation shared by judge and generator.
 *
 * Evidence basis (@deepseek-ai/dsh-subagent/lib/types/assistant-output.js):
 * A subagent's final output is **not** `activation.result`; it is
 * the `activation.handle.agent.session.snapshotEvents(activation.outputStart)` entry's
 * **last non-empty `assistant/message`** `data.message.content`;
 * if there is no message, fall back to the accumulated `data.stream` text from `assistant/attempt|message`.
 */

const END_EVENTS = new Set(['subagent/end', 'session/end']);

/** Extract the final assistant text from session events. */
export function extractAssistantText(events) {
	let message = null;
	const streamPieces = [];
	for (const event of Array.isArray(events) ? events : []) {
		if (event?.type === 'assistant/message') {
			const content = event?.data?.message?.content;
			if (Array.isArray(content) && content.length > 0) message = content;
		}
		if (event?.type === 'assistant/message' || event?.type === 'assistant/attempt') {
			const pieces = event?.data?.stream;
			if (Array.isArray(pieces)) {
				for (const piece of pieces) {
					const text = typeof piece === 'string' ? piece : piece?.text;
					if (typeof text === 'string' && text !== '') streamPieces.push(text);
				}
			}
		}
	}
	if (message === null) return streamPieces.join('');
	return message
		.map((block) => (typeof block === 'string' ? block : block?.text ?? ''))
		.filter((text) => text !== '')
		.join('\n');
}

/**
 * Wait for the subagent to finish and return the final text.
 *
 * Two real paths (chosen by availability):
 * 1. `activation.result` is the execution-result Promise (measured: the returned object has childId/result/
 *    dispose/messageId) — parse its output/content/lastAssistantMessage;
 * 2. if only `activation.handle.agent.session` exists, poll snapshotEvents
 *    (see the event rules in extractAssistantText).
 *
 * @param {object} activation return value of startActivation
 * @param {{timeoutMs?: number, pollMs?: number}} [options]
 * @returns {Promise<string>}
 */
export async function awaitActivationText(activation, options = {}) {
	const timeoutMs = options.timeoutMs ?? 120_000;
	const pollMs = options.pollMs ?? 400;
	const deadline = Date.now() + timeoutMs;

	// Path 1: result Promise (the primary path in measurement).
	const pending = activation?.result;
	if (pending !== undefined && pending !== null && typeof pending.then === 'function') {
		let timer;
		const timeout = new Promise(resolve => { timer = setTimeout(resolve, timeoutMs, null); });
		const settled = await Promise.race([Promise.resolve(pending).catch(() => null), timeout])
			.finally(() => clearTimeout(timer));
		const text = textOfResult(settled);
		if (text !== '') return text;
		// On an empty result, continue to the event path (some backends leave output only in session events).
	}

	// Path 2: session event polling.
	const agent = activation?.handle?.agent;
	const readEvents = () => {
		try {
			return agent?.session?.snapshotEvents?.(activation?.outputStart) ?? [];
		} catch {
			return [];
		}
	};
	const finished = (events) => events.some((event) => END_EVENTS.has(event?.type));
	while (Date.now() < deadline) {
		const events = readEvents();
		if (finished(events) || (agent?.status === 'idle' && events.length > 0)) return extractAssistantText(events);
		await new Promise((resolve) => setTimeout(resolve, Math.min(pollMs, deadline - Date.now())));
	}
	return extractAssistantText(readEvents());
}

/** Normalize the activation.result value to text (accepts string / output array / content). */
export function textOfResult(settled) {
	if (settled === null || settled === undefined) return '';
	if (typeof settled === 'string') return settled;
	const candidates = [settled.output, settled.content, settled.lastAssistantMessage, settled.text];
	for (const candidate of candidates) {
		if (typeof candidate === 'string' && candidate !== '') return candidate;
		if (Array.isArray(candidate)) {
			const text = candidate
				.map((part) => (typeof part === 'string' ? part : part?.text ?? part?.content ?? ''))
				.filter((piece) => piece !== '')
				.join('\n');
			if (text !== '') return text;
		}
	}
	return '';
}
