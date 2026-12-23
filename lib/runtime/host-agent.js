/**
 * Resolve one project's PMO session: the parent Agent of that project's members.
 *
 * Core model: one PMO per project, resident in the project's workspace; every
 * member is its subagent child, so member sessions live in the same workspace.
 * The PMO session is owned by the plugin — it never borrows the Human's own
 * chat session (doing so parented members under whatever conversation the
 * Human had open, in whatever workspace, and delivered their results into it).
 *
 * Order: the project's persisted PMO session (live or cold-resumed) when its
 * cwd is the project workspace; otherwise a fresh one created in that cwd.
 *
 * IMPORTANT — the PMO session must never be archived. Members are subagent
 * descendants of it, and `archived-session-gate` (dsh-api-session-controller)
 * rejects every `agent/pre-step` whose Session, or any Session above it in the
 * subagent lineage, is archived. The loop then ends the turn as
 * `{kind:'blocked'}` **without issuing a model request**, so archiving it
 * silently disables the whole team (observed: 453 blocked turns, 0 completed).
 * Earlier revisions archived it to hide it from the session list; that is
 * repaired here by unarchiving on resolve.
 */
import { randomUUID } from 'node:crypto';
import { reportFail } from '../diaglog.js';

/** Windows paths are case-insensitive; a trailing separator should not affect the check either. */
const samePath = (left, right) => {
	const norm = (value) => String(value).replace(/[\\/]+$/, '').replace(/\\/g, '/').toLowerCase();
	return norm(left) === norm(right);
};

export class HostAgentError extends Error {
	constructor(code, message, details = {}) {
		super(message);
		this.name = 'HostAgentError';
		this.code = code;
		this.details = details;
	}
}

/**
 * @param {{
 *   agents: any,
 *   agentDefaultModel: any,
 *   workspaceRegistry?: any,
 *   sessions?: any,
 *   cwd: string,
 *   newSessionId?: () => string
 * }} options
 */
export async function ensureHostAgent(options) {
	const agents = options.agents;
	if (agents === undefined || typeof agents.create !== 'function') {
		throw new HostAgentError('E_RUNTIME_UNAVAILABLE', 'agents service is unavailable');
	}
	const selection = typeof options.agentDefaultModel?.currentSelection === 'function'
		? options.agentDefaultModel.currentSelection()
		: null;
	let agentOptions;
	if (typeof selection?.provider === 'string' && selection.provider !== ''
		&& typeof selection?.model === 'string' && selection.model !== '') {
		agentOptions = { provider: selection.provider, model: selection.model };
		if (typeof selection.reasoningEffort === 'string' && selection.reasoningEffort !== '') {
			agentOptions.reasoningEffort = selection.reasoningEffort;
		}
	}
	// Repair a Host Agent archived by an earlier revision: the archive gate
	// covers the host's whole subagent lineage, so every member turn would end
	// blocked before any model request. `unarchiveSession` resolves without
	// writing when the id is not archived, so no read-back is needed — and
	// gating on the undocumented `archivedSessionIds` accessor is what silently
	// skipped this repair before.
	const unarchiveHost = async (sessionId) => {
		const registry = options.workspaceRegistry;
		if (typeof registry?.unarchiveSession !== 'function') return;
		try {
			await registry.unarchiveSession(sessionId);
		} catch (error) {
			reportFail('host.unarchive.fail', { sessionId: sessionId ?? null }, '[ai-team] could not unarchive Team Host session: ' + (error?.message ?? error));
		}
	};
	// Persist the resolved route into the session log. Live AgentOptions die
	// with the process; without a recorded selection a restored session renders
	// prompts with an unresolvable {{model}} variable.
	const persistSelection = (sessionId) => {
		if (agentOptions === undefined) return;
		try {
			const session = options.sessions?.get?.(sessionId);
			session?.append?.('model/selection', agentOptions);
		} catch (error) {
			reportFail('host.model.persist.fail', {}, '[ai-team] host model selection persist failed: ' + (error?.message ?? error));
		}
	};
	if (typeof options.resumeSessionId === 'string' && options.resumeSessionId !== '') {
		const live = typeof agents.get === 'function' ? agents.get(options.resumeSessionId) : undefined;
		let agent = live;
		let release = async () => {};
		if (agent === undefined) {
			try {
				// The inbox can wake before resume returns. Supply the initial route
				// at construction, leaving any persisted selection to the host.
				const request = { resumeSessionId: options.resumeSessionId };
				if (agentOptions !== undefined) request.agentOptions = agentOptions;
				const handle = await agents.resume(request);
				agent = handle?.agent;
				release = async () => { try { await handle?.dispose?.(); } catch { /* already gone */ } };
			} catch (error) {
				// A persisted PMO session must be resumed: creating another one would
				// break the existing members' direct-child adjacency.
				throw new HostAgentError('E_HOST_AGENT', `Team Host Agent resume failed: ${error?.message ?? error}`, {
					sessionId: options.resumeSessionId,
				});
			}
		}
		// A session's cwd is immutable after creation and member child sessions inherit it. Do not reuse a session whose cwd is not this project's workspace
		// (real case: the host kept the plugin data directory, so 30 members worked inside the data directory and attach was rejected hundreds of times per day;
		// when one host is shared by multiple projects, project B's members land in project A's workspace). Online and cold recovery use the same check.
		const expectedCwd = typeof options.cwd === 'string' ? options.cwd.trim() : '';
		const actualCwd = agent?.session?.header?.cwd ?? options.sessions?.get?.(options.resumeSessionId)?.header?.cwd ?? null;
		if (expectedCwd !== '' && typeof actualCwd === 'string' && actualCwd !== '' && samePath(actualCwd, expectedCwd) === false) {
			if (live === undefined) await release();
			reportFail(
				'host.resume.cwd-mismatch.fail',
				{ sessionId: options.resumeSessionId, expectedCwd, actualCwd, live: live !== undefined },
				'[ai-team] PMO session cwd does not match the project workspace; creating a fresh one',
			);
		} else {
			await unarchiveHost(options.resumeSessionId);
			if (live !== undefined && live.model?.current?.() === undefined) persistSelection(options.resumeSessionId);
			return { agent, created: false, resumed: true, sessionId: options.resumeSessionId, dispose: release };
		}
	}

	if (agentOptions === undefined) {
		throw new HostAgentError('E_RUNTIME_UNAVAILABLE', 'no default provider/model is configured for the Team Host Agent');
	}
	const sessionId = options.newSessionId?.() ?? `session-team-host-${randomUUID()}`;
	let handle;
	try {
		handle = await agents.create({
			sessionId,
			meta: { cwd: options.cwd },
			agentOptions,
		});
	} catch (error) {
		throw new HostAgentError('E_HOST_AGENT', `Team Host Agent creation failed: ${error?.message ?? error}`, {
			cause: error?.code ?? null,
		});
	}
	persistSelection(sessionId);
	const host = handle.agent;
	await unarchiveHost(sessionId);
	return {
		agent: host,
		created: true,
		sessionId,
		dispose: async () => {
			try { await handle.dispose?.(); } catch { /* teardown already started */ }
		},
	};
}
