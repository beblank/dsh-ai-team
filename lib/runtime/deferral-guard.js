import { DEFAULT_PROMPTS } from '../domain/team-prompts.js';

/**
 * Detection and correction of deferral to wall-clock time (team sessions: PMO host session + members).
 *
 * Real case (il2c, 11-16 10:39, PMO): "The reviewer has already set a contract tonight 03:17 natural-phase checkpoint... I will also watch the result tomorrow morning."
 * That could have been run manually (skillopt_run) and its exit code read right then; the 03:17 scheduled task actually failed every night with exit code 1,
 * and "wait for tonight's natural run" deferred 16 hours and judged a broken loop as "no manual fix needed". The same phrasing recurs in il2c team sessions
 * ("tonight", "tomorrow morning", "night shot", "03:17 natural phase", "before 02:59").
 *
 * The rule recognizes only "attaching an action to a clock time": tonight/tomorrow morning/a time + a wait or action verb, or phrases like "natural phase/decision point/night shot"
 * that treat a clock time as a trigger. Relative durations ("check every 2 minutes, at most 20 minutes") are continuous monitoring and are not included.
 */

// Include only day-boundary words that inherently point to the future. Narratives or jargon like "offline during the early-morning window", "you do not need to watch at night", "next window" do not count
// (r35 corpus calibration: 198 team replies in il2c, of 13 broad-rule hits 8 were such false positives).
const FUTURE_DAY = '(?:tonight|this evening|tomorrow(?: morning| afternoon| evening)?|the next day|the day after tomorrow|next week|next window)';
const ACT = '(?:then|check|watch|recheck|review|judge|decide|handle|run|execute|trigger|start|continue|advance|accept|inspect|result|naturally|(?:natural )?(?:phase|checkpoint|trigger))';
// A clock time counts as deferral only with "wait until/defer to/by then": "Baiyan was woken at 23:03:05" / "dispatched at 02:44" narrate the past,
// and "if no votes by 02:59 I will follow up" is bounded continuous monitoring; neither should be corrected.
const WAIT_TO = '(?:wait until|wait till|wait for|defer to|defer until|postpone to|delay to|move to|schedule to|by the time|by then)';
const CLOCK = '[0-2]?\\d:[0-5]\\d';
const NOT_NEGATED = '(?:(?!not|no need|without|don\x27t)[^.;\\n])';
// Mask only the denied wait and its date, so a separate deferral in the same message still matches.
const DENIED_WAIT = new RegExp(`\\b(?:no need|won't|will not|cannot|can't|do not|don't|never)\\s+(?:to\\s+)?(?:wait (?:until|till|for)|defer (?:to|until)|postpone (?:to|until)|delay (?:to|until))\\s*(?:(?:${FUTURE_DAY})(?:\\s*${CLOCK})?|${CLOCK})`, 'gi');

const PATTERNS = [
	// wait until tonight / wait for tomorrow morning / by then tomorrow
	new RegExp(`${WAIT_TO}\\s*(?:${FUTURE_DAY})`, 'i'),
	// tonight then run / watch in the morning / recheck tomorrow / tonight natural phase (with "no need" in between does not count)
	new RegExp(`${FUTURE_DAY}(?!\\s*(?:no longer|nothing left))${NOT_NEGATED}{0,16}?${ACT}`, 'i'),
	// wait until 03:17 / defer to tomorrow morning 09:00
	new RegExp(`${WAIT_TO}\\s*(?:${FUTURE_DAY})?\\s*${CLOCK}`, 'i'),
	// clock time as a trigger: 03:17 natural phase / 03:17 decision point
	new RegExp(`${CLOCK}\\s*(?:natural(?: phase| time| moment| trigger)?|decision point)`, 'i'),
	/\b(?:tonight|tomorrow(?: morning)?|overnight)\b|\bwait (?:until|till) \d{1,2}(?::\d{2})?\b/i,
];

/**
 * @param {string} text one assistant reply
 * @returns {{ phrase: string } | null} matched verbatim fragment (for correction messages and diagnostics)
 */
export function detectDeferral(text) {
	if (typeof text !== 'string' || text === '') return null;
	const candidate = text.replace(DENIED_WAIT, match => '.'.repeat(match.length));
	for (const pattern of PATTERNS) {
		const match = pattern.exec(candidate);
		if (match !== null) {
			const start = Math.max(0, match.index - 12);
			const end = Math.min(text.length, match.index + match[0].length + 12);
			return { phrase: text.slice(start, end).replace(/\s+/g, ' ').trim() };
		}
	}
	return null;
}

/**
 * Team progress discipline: system prompt injected into every team session (PMO host session + members).
 *
 * The host PMO session previously had no plugin procedure — it faces the Human directly yet was never told "do not wait for clock times, do not call off early,
 * verify before claiming". The members' procedures are spread across three SKILL files and had none of these rules either. This is the single source of these rules.
 */
const discipline = [
	'## Wenyuan Pavilion team discipline',
	'- Act now: do what can be done now instead of attaching actions to clock times (tonight, tomorrow morning, at some hour, next window). Scheduled tasks and the nightly loop are only fallbacks; if you need their result, run it manually now and read the exit code and logs.',
	'- When waiting for an external process or someone else\x27s delivery, check the current state first. Members may use team followup to register a bounded recheck, stating what will be checked and what to do on timeout.',
	'- Do not call off early: do what can be advanced now. Only with an external dependency may the turn end after seeing a followup receipt with status=scheduled; if the goal is achieved, the batch is exhausted, or a Human decision is needed, state the reason.',
	'- Verify before claiming: before saying "normal", "recovered", or "will run automatically", read the state, exit code, and log timestamps; do not rely on inference.',
	'- Background tasks do not survive the turn: long commands started in a session must finish in the foreground of this turn, or be split into Tasks. Do not end the turn to "wait for the batch to finish". followup wakes members and cannot keep a command alive.',
	'- With PMO auto-advance on, advance yourself: when the board is empty, create the next batch of Tasks from the goal without waiting for the Human to order "start the next wave"; stop only when the goal is achieved, the budget is exhausted, or a Human decision is truly needed.',
].join('\n');

export function teamDisciplineText(prompts, duty) {
	return [discipline, '## How to report to the user', prompts.report, '## Engineering habits', prompts.engineering,
		...(duty ? ['## Requirements for this role', prompts[duty]] : [])].join('\n');
}
export const TEAM_DISCIPLINE_TEXT = teamDisciplineText(DEFAULT_PROMPTS);

/**
 * Register the discipline section in host prompt assembly and correct "deferral to a clock time" when a team session's turn is about to end.
 *
 * Use the two official seams, no custom channel:
 * - `systemPrompt.section`: the text function is evaluated for the agent being assembled and returns content only for team sessions;
 * - `agent/turn-stopping`: if, when a turn is about to end, the last reply attaches actions to clock times, `agent.steer` delivers a correction,
 *   and the same turn continues (at most once per turn; the second stop is allowed — if the model states a real clock dependency, do not keep insisting).
 *
 * @param {{
 *   systemPrompt?: any,
 *   on?: (name: string, listener: Function) => (() => void),
 *   teamProjectOf: (sessionId: string) => ({ projectId: string, stopped: boolean } | null),
 *   diag?: { append?: (row: object) => void },
 *   newId: () => string,
 * }} options
 * @returns {{ observe: (session: any, event: any) => void, stopping: (payload: any) => Promise<void>, exempt: (sessionId: string) => void, isOneShot: (sessionId: string) => boolean, dispose: () => void }}
 */
export function registerTeamDiscipline({ systemPrompt, on, teamProjectOf, promptFor, reviewCorrection, diag, newId }) {
	const disposers = [];
	// Team sessions = self in the ledger (PMO host / bound member), or parent session in the ledger. The latter covers two cases:
	// the first turn of member activation (prompt assembly runs before the ledger records sessionId; r36 measured members missing the discipline section on their first window),
	// and PMO/member-spawned temporary subagents (il2c: PMO-spawned moyuan-tail267 took on the whole tail of the wave).
	// SkillOpt one-shot subagents (judges, handoff answers) are not team sessions: the discipline section and corrections would enter their
	// context and pollute scoring and the held-out validation gate (real il2c case: an answer cited the session text "tonight or tomorrow";
	// inserting a correction made the subagent call skillopt_status and invalidated the answer). Recognize them by the subagent/descriptor label;
	// the host side can also register them at startup (exempt).
	const oneShot = new Set();
	const projectFor = (sessionId, parentId) => {
		if (typeof sessionId !== 'string' || oneShot.has(sessionId)) return null;
		return teamProjectOf(sessionId) ?? (typeof parentId === 'string' && parentId !== '' ? teamProjectOf(parentId) : null);
	};
	const parentOf = (holder) => holder?.session?.header?.parentSession ?? holder?.header?.parentSession;
	if (typeof systemPrompt?.section === 'function') {
		let order = 600;
		try { order = systemPrompt.getSectionOrder?.('TEAM_POLICY') ?? order; } catch { /* older hosts lack this named position */ }
		disposers.push(systemPrompt.section({
			name: 'ai-team:team-discipline',
			order,
			interpolate: false,
			text: ({agent} = {}) => {
				const project = projectFor(agent?.id, parentOf(agent));
				if (!project) return '';
				const label = subagentLabel(agent.session);
				if (isOneShotLabel(label)) return '';
				return promptFor?.(project,agent,label) ?? TEAM_DISCIPLINE_TEXT;
			},
		}));
	} else {
		diag?.append?.({ ev: 'team.discipline.section.unavailable.fail' });
	}
	/** Last assistant reply of the current turn for each team session. */
	const lastText = new Map();
	/** Sessions already corrected this turn (sessionId → turn). */
	const steered = new Map();
	/** @param {{ id?: string, header?: { parentSession?: string } }} session host session/event session */
	const observe = (session, event) => {
		const sessionId = session?.id;
		if (typeof sessionId !== 'string') return;
		if (event?.type === 'subagent/descriptor' && isOneShotLabel(event?.data?.label)) {
			oneShot.add(sessionId);
			return;
		}
		if (event?.type === 'turn/start') {
			lastText.delete(sessionId);
			return;
		}
		if (event?.type === 'turn/end') {
			lastText.delete(sessionId);
			steered.delete(sessionId);
			return;
		}
		if (event?.type !== 'assistant/message' || projectFor(sessionId, parentOf(session)) === null) return;
		const content = event?.data?.message?.content;
		const text = (Array.isArray(content) ? content : [])
			.map((block) => (block?.type === 'text' ? block.text : ''))
			.filter(Boolean)
			.join('\n');
		if (text !== '') lastText.set(sessionId, text);
	};
	const stopping = async (payload) => {
		const agent = payload?.agent;
		const sessionId = agent?.id;
		if (typeof sessionId !== 'string' || typeof agent?.steer !== 'function') return;
		const project = projectFor(sessionId, parentOf(agent));
		if (project === null || project.stopped === true) return;
		if (steered.get(sessionId) === payload?.turn) return;
		const correction = !payload.signal?.aborted && !project.heapPressure && reviewCorrection?.(sessionId,payload.turn);
		const hit = detectDeferral(lastText.get(sessionId));
		if (!correction && hit === null) return;
		steered.set(sessionId, payload?.turn);
		try {
			agent.steer({
				id: newId(),
				role: 'user',
				content: [{ type: 'text', text: correction || deferralCorrection(hit.phrase) }],
				source: { kind: 'ai-team' },
			});
			diag?.append?.({ ev: correction?'delivery.resume':'team.deferral.steered', projectId: project.projectId, sessionId, turn: payload?.turn ?? null, phrase: hit?.phrase });
		} catch (error) {
			diag?.append?.({ ev: 'team.deferral.steer.fail', projectId: project.projectId, sessionId, message: error?.message ?? String(error) });
		}
	};
	if (typeof on === 'function') disposers.push(on('agent/turn-stopping', stopping));
	return {
		observe,
		stopping,
		exempt: (sessionId) => {
			if (typeof sessionId === 'string' && sessionId !== '') oneShot.add(sessionId);
		},
		isOneShot: (sessionId) => typeof sessionId === 'string' && oneShot.has(sessionId),
		dispose: () => {
			for (const dispose of disposers.splice(0)) {
				try { dispose?.(); } catch { /* already disposed */ }
			}
			lastText.clear();
			steered.clear();
			oneShot.clear();
		},
	};
}

/** SkillOpt one-shot subagent labels (judge skillopt-judge-*, generation skillopt-optimize-*, answers skillopt-reviewer-handoff-*). */
export function isOneShotLabel(label) {
	return typeof label === 'string' && label.startsWith('skillopt-');
}

// A member's first-turn session ID is not bound yet, and cold recovery does not resend the descriptor event. Look only at this spawn's descriptor.
export function subagentLabel(session) {
	if (typeof session?.eventAt !== 'function' || !(session.header?.parentSession || session.header?.origin === 'subagent')) return;
	const start = session.inheritedEventCount ?? (session.header.isSeeded ? null : 0);
	if (!Number.isSafeInteger(start) || start < 0) return;
	for (let seq = start; ; seq++) {
		const event = session.eventAt(seq);
		if (!event || event.type === 'turn/start') return;
		if (event.type === 'subagent/descriptor') return event.data?.label;
	}
}

/** Correction message: at most once per turn, with an explicit "exception" exit to avoid fighting genuine clock-dependent work. */
export function deferralCorrection(phrase) {
	return [
		`[Wenyuan Pavilion · progress discipline] You just deferred an action to a wall-clock time: "${phrase}".`,
		'Team work does not wait for the clock:',
		'1. Do what can be done now, now. Scheduled tasks and the nightly loop are only fallbacks; to use their result, run it manually now and read the exit code and logs.',
		'2. When waiting for an external result, check current state first and state the recheck time and deadline; a recheck already registered via team followup may be handed off by its receipt.',
		'3. You may wait only when the matter truly depends on a real clock (an agreed time with someone, a scheduled release), and state in one sentence what it depends on.',
		'Continue now: either execute immediately, give a plan for continuous monitoring, or state the real clock dependency.',
	].join('\n');
}
