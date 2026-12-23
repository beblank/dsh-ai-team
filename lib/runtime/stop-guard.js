import { isOneShotLabel, subagentLabel } from './deferral-guard.js';

/**
 * Stop means stop: after a project is stopped, team sessions (PMO + members) must no longer wake or spawn agents.
 *
 * Real case (il2c, 11-14 20:14): Human stopped → the plugin interrupted all members (it worked; member turns ended with
 * aborted:user) → the host delivered "Background subagent … was stopped
 * before it finished" to the parent session (PMO) → the PMO started a new turn and used the host's built-in `send_message` to send a "resume wake-up" →
 * members kept working for 25 minutes. The plugin's own wake has a runState gate, but `send_message` is a host
 * built-in tool that bypasses it entirely. Here we add that gate on `tools.guard`: during a stop, team sessions' calls to
 * wake/spawn tools are rejected, and the reason is returned to the model so it ends the turn and waits for Human.
 */

/** Host built-in tools that wake an existing agent or spawn a new agent (tool-subagent-control / tool-subagent / ralph). */
export const AGENT_WAKE_TOOLS = new Set(['send_message', 'subagent', 'subagent_fork', 'subagent_oar', 'ralph']);

/**
 * @param {object} execution host ToolExecution (name / agent.id)
 * @param {(sessionId: string) => ({ stopped: boolean, projectId: string, projectName?: string } | null)} projectOf
 * @returns {{ projectId: string, reason: string } | null} reason when rejection is needed
 */
export function stoppedTeamDenial(execution, projectOf) {
	const name = String(execution?.name ?? '');
	if (!AGENT_WAKE_TOOLS.has(name)) return null;
	const sessionId = execution?.agent?.id;
	if (typeof sessionId !== 'string' || sessionId === '') return null;
	const project = projectOf(sessionId);
	if (project?.heapPressure) return {
		projectId: project.projectId,
		reason: 'The host is out of memory; pause waking or spawning members. Save progress and submit work, and do not retry until memory drops.',
	};
	if (project === null || project === undefined || project.stopped !== true) return null;
	const label = project.projectName ? `project "${project.projectName}"` : 'project';
	return {
		projectId: project.projectId,
		reason: `Blocked: ${label} has been stopped from dispatching by the Human; this turn can still wrap up and submit. Wait for the project to resume before waking or spawning members (${name}).`,
	};
}

/** First runs only deliver drafts in the ledger. Parent-session recognition covers the first call before the member's sessionId is bound. */
export function blueprintToolDenial(execution, projectOf) {
	if (execution?.name === 'team') return null;
	const sessionId = execution?.agent?.id;
	if (typeof sessionId !== 'string' || sessionId === '') return null;
	const parent = execution.agent?.session?.header?.parentSession;
	const project = projectOf(sessionId) ?? (typeof parent === 'string' && parent !== '' ? projectOf(parent) : null);
	if (project?.blueprint !== true) return null;
	return {
		projectId: project.projectId,
		reason: 'The first-run trial only delivers drafts with the team tool. Publishing, sending, deleting, paying, or permanent changes are escalated by the lead for explicit user decision and performed by the user.',
	};
}

// On resume the agent already has its own descriptor, but its seed does not emit session/event.
function hasOneShotDescriptor(session) {
	return isOneShotLabel(subagentLabel(session));
}

/**
 * SkillOpt one-shot subagents (handoff answers, judges, generation) answer only from the question text and must not call any tools.
 *
 * Real case il2c night 8: the answer subagent inherited the PMO host's danger-full-access, its working directory was the il2c
 * workspace, and during a replay question it actually read the repo and ledger to "gather evidence" — on a "fix csvstat gate" question it would really change
 * code and write the ledger. The host has no programmable read-only preset (only workspace-write+ask and
 * danger-full-access by default), so reject at the tool layer.
 *
 * @param {object} execution host ToolExecution (name / agent.id)
 * @param {(sessionId: string) => boolean} isOneShot
 * @returns {string | null} reason when rejection is needed
 */
export function oneShotToolDenial(execution, isOneShot) {
	const sessionId = execution?.agent?.id;
	if (typeof sessionId !== 'string' || sessionId === '' || isOneShot(sessionId) !== true) return null;
	return `Blocked: this is a one-shot SkillOpt answer; answer only from the question text and do not call any tools (${String(execution?.name ?? '')}). Do not read/write files or run commands; directly output the answer the question asks for.`;
}

/**
 * @param {object} options
 * @param {object} options.tools `ctx.tools`
 * @param {(sessionId: string) => boolean} options.isOneShot
 * @param {(sessionId: string) => boolean} [options.needsTeamTool] Keep the team schema on team sessions.
 * @param {(sessionId: string) => void} [options.exempt]
 * @param {Function} [options.on] Host lifecycle subscription.
 * @param {{ list: () => object[] }} [options.agents] Already active agents on plugin reload.
 * @param {{ append?: (row: object) => void }} [options.diag]
 * @returns {() => void} disposer
 */
export function registerOneShotToolGuard({ tools, isOneShot, needsTeamTool, exempt, on, agents, diag, deferred }) {
	if (tools === undefined || tools === null || typeof tools.guard !== 'function') return () => {};
	const removeGuard = tools.guard((execution) => {
		try {
			const reason = oneShotToolDenial(execution, isOneShot);
			if (reason === null) return undefined;
			diag?.append?.({ ev: 'skillopt.oneshot.tool.blocked', sessionId: execution?.agent?.id ?? null, tool: String(execution?.name ?? '') });
			return reason;
		} catch {
			return undefined;
		}
	});
	const masks = new Map();
	const restrict = ({ agent }) => {
		try {
			if (!agent || masks.has(agent)) return;
			const known = isOneShot(agent.id);
			const oneShot = known || hasOneShotDescriptor(agent.session);
			if (oneShot && !known) exempt?.(agent.id);
			const scopedTools = agent.ctx?.tools;
			if (typeof scopedTools?.restrict !== 'function') return;
			if (oneShot) {
				masks.set(agent, scopedTools.restrict({ allow: [] }));
				diag?.append?.({ ev: 'skillopt.oneshot.tools.hidden', sessionId: agent.id });
				return;
			}
			// Only members can execute team. A newly created child may not be
			// bound to its ledger yet, so never classify it as an ordinary root.
			const header = agent.session?.header;
			if (!needsTeamTool || !header) return;
			const member=header.parentSession || header.origin==='subagent' || needsTeamTool(agent.id);
			masks.set(agent, member ? () => {} : scopedTools.restrict({ deny: ['team'] }));
			deferred?.restrict(agent.id, scopedTools);
			if (member) return;
			diag?.append?.({ ev: 'team.tool.hidden', sessionId: agent.id });
		} catch (error) {
			diag?.append?.({ ev: 'tools.scope.hide.fail', sessionId: agent?.id, message: error?.message });
		}
	};
	const removeCreated = on?.('agent/created', restrict);
	// DSH releases the agent scope and its registrations before agent/disposed.
	const removeDisposed = on?.('agent/disposed', ({ agent }) => { masks.delete(agent); deferred?.forget(agent.id); });
	for (const agent of agents?.list?.() ?? []) restrict({ agent });
	return () => {
		removeCreated?.();
		removeDisposed?.();
		deferred?.dispose();
		for (const dispose of masks.values()) dispose();
		masks.clear();
		removeGuard();
	};
}

/**
 * @param {object} options
 * @param {object} options.tools `ctx.tools`
 * @param {(sessionId: string) => object | null} options.projectOf
 * @param {{ append?: (row: object) => void }} [options.diag]
 * @returns {() => void} disposer
 */
export function registerStopGuard({ tools, projectOf, diag }) {
	if (tools === undefined || tools === null || typeof tools.guard !== 'function') return () => {};
	return tools.guard((execution) => {
		try {
			const blueprint = blueprintToolDenial(execution, projectOf);
			const denial = blueprint ?? stoppedTeamDenial(execution, projectOf);
			if (denial === null) return undefined;
			diag?.append?.({ ev: blueprint ? 'blueprint.tool.blocked' : 'team.stopped.blocked', projectId: denial.projectId, sessionId: execution?.agent?.id ?? null, tool: String(execution?.name ?? '') });
			return denial.reason;
		} catch {
			// A guard error must never block a tool call.
			return undefined;
		}
	});
}
