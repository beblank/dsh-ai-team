import { isOneShotLabel, subagentLabel } from './deferral-guard.js';

/**
 * 停止即停：项目停止后，团队会话（PMO + 成员）不得再唤醒或派生智能体。
 *
 * 实机（il2c，11-14 20:14）：Human 停止 → 插件中断全部成员（生效，成员回合以
 * aborted:user 结束）→ 宿主给父会话（PMO）递送「Background subagent … was stopped
 * before it finished」→ PMO 开新回合，用宿主内置的 `send_message` 发「续跑唤醒」→
 * 成员接着干了 25 分钟。插件自己的唤醒有 runState 闸，但 `send_message` 是宿主
 * 内置工具，完全绕过它。这里在 `tools.guard` 上补这道闸：停止期间团队会话调用
 * 唤醒 / 派生类工具一律拒绝，拒绝理由回给模型，让它结束本回合等 Human。
 */

/** 宿主内置的、会唤醒已有智能体或派生新智能体的工具（tool-subagent-control / tool-subagent / ralph）。 */
export const AGENT_WAKE_TOOLS = new Set(['send_message', 'subagent', 'subagent_fork', 'subagent_oar', 'ralph']);

/**
 * @param {object} execution 宿主 ToolExecution（name / agent.id）
 * @param {(sessionId: string) => ({ stopped: boolean, projectId: string, projectName?: string } | null)} projectOf
 * @returns {{ projectId: string, reason: string } | null} 需要拒绝时返回理由
 */
export function stoppedTeamDenial(execution, projectOf) {
	const name = String(execution?.name ?? '');
	if (!AGENT_WAKE_TOOLS.has(name)) return null;
	const sessionId = execution?.agent?.id;
	if (typeof sessionId !== 'string' || sessionId === '') return null;
	const project = projectOf(sessionId);
	if (project?.heapPressure) return {
		projectId: project.projectId,
		reason: '宿主内存不足，暂缓唤醒或派生成员。请保存进度并交单，内存回落前不要重试。',
	};
	if (project === null || project === undefined || project.stopped !== true) return null;
	const label = project.projectName ? `项目「${project.projectName}」` : '项目';
	return {
		projectId: project.projectId,
		reason: `已阻止：${label}已被 Human 停止派发，当前回合可继续收尾并交单。请等项目恢复后再唤醒或派生成员（${name}）。`,
	};
}

/** 首发只在账本交付草稿。父会话识别覆盖成员绑定 sessionId 以前的首次调用。 */
export function blueprintToolDenial(execution, projectOf) {
	if (execution?.name === 'team') return null;
	const sessionId = execution?.agent?.id;
	if (typeof sessionId !== 'string' || sessionId === '') return null;
	const parent = execution.agent?.session?.header?.parentSession;
	const project = projectOf(sessionId) ?? (typeof parent === 'string' && parent !== '' ? projectOf(parent) : null);
	if (project?.blueprint !== true) return null;
	return {
		projectId: project.projectId,
		reason: '首发试跑只用 team 工具交付草稿。发布、发送、删除、付费或永久变更由负责人提请用户明确决定并由用户操作。',
	};
}

// On resume the agent already has its own descriptor, but its seed does not emit session/event.
function hasOneShotDescriptor(session) {
	return isOneShotLabel(subagentLabel(session));
}

/**
 * SkillOpt 一次性子代理（handoff 作答、判官、生成）只凭题面文字作答，不得调用任何工具。
 *
 * il2c night 8 实机：作答子代理继承 PMO 宿主的 danger-full-access，工作目录就是 il2c
 * 工作区，回放题里它真的去读仓库与账本「取证」——题目若是「修复 csvstat 门禁」它就会真改
 * 代码、写账本。宿主没有可编程的只读预设（默认只有 workspace-write+ask 与
 * danger-full-access），所以在工具层拒绝。
 *
 * @param {object} execution 宿主 ToolExecution（name / agent.id）
 * @param {(sessionId: string) => boolean} isOneShot
 * @returns {string | null} 需要拒绝时返回理由
 */
export function oneShotToolDenial(execution, isOneShot) {
	const sessionId = execution?.agent?.id;
	if (typeof sessionId !== 'string' || sessionId === '' || isOneShot(sessionId) !== true) return null;
	return `已阻止：这是 SkillOpt 的一次性作答，只凭题面文字回答，不得调用任何工具（${String(execution?.name ?? '')}）。不要读写文件、不要执行命令，直接输出题目要求的答案。`;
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
			// 守卫自身出错绝不能阻断工具调用。
			return undefined;
		}
	});
}
