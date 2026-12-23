/**
 * Caller authorization for SkillOpt tools.
 *
 * These tools are registered by the plugin in the **global** tool table (`tools.register` has no scope), so any
 * agent in the process can see and call them: `skillopt_adopt` writes live `SKILL.md` and `skillopt_schedule`
 * installs a system cron job. One-shot worker subagents (judge/generator etc.) must not have this power, or
 * a subagent fed a malicious work item could silently change skills.
 *
 * Two allowed caller classes:
 *   1. Team members (`runtimeForAgent(id) !== null`) — they have explicit duties while the team runs;
 *   2. a Human facing a root session (`session.header.origin !== 'subagent'`).
 * All others (delegated subagents) are rejected, with the rejection returned as a tool result rather than an exception.
 */

// Removing this mask never lifts the separate team mask or execution guards.
export function createSkillDisclosure(diag) {
	const names = new Set();
	const masks = new Map();
	return {
		names,
		restrict(id, tools) {
			if (names.size) masks.set(id, tools.restrict({deny:[...names]}));
		},
		observe(session, event) {
			const unmask = masks.get(session?.id);
			if (!unmask || !event) return;
			const requested = !session.header?.parentSession && session.header?.origin!=='subagent' &&
				event.type === 'agent/inbox/spliced' && event.data?.inserted?.some?.(message =>
				message?.role === 'user' && message.content?.some?.(part => /skill|skillopt|\bskills?\b/i.test(part?.text)));
			if (!requested && !(event.type === 'tool/call' && event.data?.name === 'skillopt_status')) return;
			try {
				unmask();
				masks.delete(session.id);
				diag?.append?.({ev:'tools.scope.skillopt', sessionId:session.id});
			} catch (error) { diag?.append?.({ev:'tools.scope.show.fail',message:error.message}); }
		},
		forget(id) { masks.delete(id); },
		dispose() { for (const dispose of masks.values()) dispose(); masks.clear(); },
	};
}

/** Tools that change live files / system state / consume review budget. */
export const GUARDED_SKILLOPT_TOOLS = Object.freeze(new Set([
	'skillopt_run',
	'skillopt_adopt',
	'skillopt_schedule',
	'skillopt_unschedule',
	'skillopt_optimize',
	'skillopt_jobs',
	'skillopt_judge',
]));

/**
 * @param {object} tools ctx.get('tools')
 * @param {(exec: object|undefined) => boolean} isAllowed
 * @returns {object} tools proxy for applySkillOpt
 */
export function wrapToolsWithSkilloptAccess(tools, isAllowed, deferred) {
	if (tools === null || tools === undefined || typeof tools.register !== 'function') return tools;
	return {
		...tools,
		register(definition, options) {
			if (deferred && definition?.name === 'skillopt_status') {
				return tools.register({...definition, description:definition.description +
					' Call first to enable all SkillOpt tools (run, schedule, optimize, rubric, judge, jobs, adopt) in this session.'}, options);
			}
			if (definition?.name?.startsWith('skillopt_')) deferred?.add(definition.name);
			if (!GUARDED_SKILLOPT_TOOLS.has(definition?.name)) return tools.register(definition, options);
			const originalExecute = definition.execute;
			const guarded = {
				...definition,
				async execute(args, exec) {
					let allowed = false;
					try {
						allowed = isAllowed(exec) === true;
					} catch {
						allowed = false;
					}
					if (!allowed) {
						return `[skillopt ${String(definition.name).replace(/^skillopt_/, '')}] refusing: this tool mutates live files or the host schedule and is limited to Team members and Human-facing sessions`;
					}
					return originalExecute.call(definition, args, exec);
				},
			};
			return tools.register(guarded, options);
		},
	};
}
