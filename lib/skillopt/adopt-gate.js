/**
 * Pre-adopt gate (Darwin's validation gate): wrap `skillopt_adopt` so it
 * first runs paired independent judges; if the majority is revert/inconclusive, reject adopt,
 * and allow the original engine call only on keep. **Does not modify the vendored engine**; it only wraps tools.register.
 *
 * The gate needs both the "before vs after" texts: the improved candidate comes from the staged proposal
 * (readProposal injected by the caller); the before version comes from git (HEAD's SKILL.md) or a baseline
 * reader injected by the caller. If either is missing, the gate rejects as "cannot verify", matching darwin's
 * "no adopt without verification evidence".
 */

/**
 * @param {object} deps
 * @param {(projectDir: string) => Promise<{before: string|null, after: string|null, skillPath: string|null}>} deps.readPair
 * @param {(input: object) => Promise<{verdict:string, better:number, worse:number, ties:number, valid:number, votes:Array, errors:string[]}>} [deps.judge]
 *  When synchronous verification is impossible (tool execute cannot wait for subagents), use deps.hasKeepRecord.
 * @param {(input:{projectDir:string, skillPath:string|null}) => Promise<boolean>|boolean} [deps.hasKeepRecord]
 *   Synchronous criterion for the two-phase async mode: results.tsv contains a paired keep record for the skill.
 * @param {(line: string, extra?: object) => void} [deps.diag]
 * @returns {(args: object, exec?: object) => Promise<string|null>} rejection reason; null = allow
 */
export function createAdoptGate(deps) {
	const { readPair, judge, hasKeepRecord, diag } = deps;
	return async (args) => {
		const projectDir = typeof args?.project === 'string' && args.project.trim() !== '' ? args.project : null;
		if (projectDir === null) return 'adopt gate: project directory is required';
		let pair;
		try {
			pair = await readPair(projectDir);
		} catch (error) {
			const message = `adopt gate: cannot read proposal/baseline (${error?.message ?? error})`;
			diag?.(message, { ev: 'skillopt.adoptgate.fail' });
			return message;
		}
		if (pair?.after === null || pair?.after === undefined || pair?.before === null || pair?.before === undefined) {
			const message = 'adopt gate: cannot verify — staged proposal or baseline SKILL.md is missing (unverified adopt is refused)';
			diag?.(message, { ev: 'skillopt.adoptgate.fail', project: projectDir });
			return message;
		}
		// Two-phase async mode: the criterion comes from a persisted paired keep record (synchronously checkable).
		if (typeof hasKeepRecord === 'function') {
			let verified = false;
			try {
				verified = await hasKeepRecord({ projectDir, skillPath: pair.skillPath ?? null, candidate: pair.after });
			} catch (error) {
				const message = `adopt gate: cannot read judge records (${error?.message ?? error})`;
				diag?.(message, { ev: 'skillopt.adoptgate.fail', project: projectDir });
				return message;
			}
			diag?.('skillopt.adoptgate.decision', { ev: 'skillopt.adoptgate', project: projectDir, source: 'paired-keep-record', verified });
			if (verified) return null;
			return 'adopt gate: no paired keep record for this skill — run the optimize loop to a keep first (unverified adopt is refused)';
		}
		if (typeof judge !== 'function') return 'adopt gate: no verification source configured (unverified adopt is refused)';
		let result;
		try {
			result = await judge({ before: pair.before, after: pair.after, projectDir, skillPath: pair.skillPath ?? null });
		} catch (error) {
			const message = `adopt gate: judge unavailable (${error?.message ?? error}) — unverified adopt is refused`;
			diag?.(message, { ev: 'skillopt.adoptgate.fail', project: projectDir });
			return message;
		}
		diag?.('skillopt.adoptgate.decision', {
			ev: 'skillopt.adoptgate',
			project: projectDir,
			verdict: result.verdict,
			better: result.better,
			worse: result.worse,
			ties: result.ties,
			valid: result.valid,
		});
		if (result.verdict === 'keep') return null;
		const reasons = result.votes
			.filter((vote) => vote.vote === 'worse')
			.map((vote) => `judge ${vote.index}: ${vote.reason || 'worse'}`)
			.join(' | ');
		if (result.verdict === 'inconclusive') {
			return `adopt gate: inconclusive judge votes (${result.errors.join('; ') || 'no valid votes'}) — refusing unverified adopt`;
		}
		return `adopt gate: paired judge rejected the change (${result.better} better / ${result.worse} worse / ${result.ties} tie; ${result.valid} valid votes)${reasons ? ` — ${reasons}` : ''}`;
	};
}

/**
 * Wrap the tools service so `skillopt_adopt` execute passes through the adopt gate first.
 * @param {object} tools ctx.get('tools')
 * @param {(args: object, exec?: object) => Promise<string|null>} gate
 * @returns {object} tools proxy for applySkillOpt
 */
export function wrapToolsWithAdoptGate(tools, gate) {
	if (tools === null || tools === undefined || typeof tools.register !== 'function') return tools;
	return {
		...tools,
		register(definition, options) {
			if (definition?.name !== 'skillopt_adopt') return tools.register(definition, options);
			const originalExecute = definition.execute;
			const guarded = {
				...definition,
				async execute(args, exec) {
					const refused = await gate(args, exec);
					if (typeof refused === 'string' && refused !== '') return `[skillopt skillopt_adopt] ${refused}`;
					return originalExecute.call(definition, args, exec);
				},
			};
			return tools.register(guarded, options);
		},
	};
}
