import { realpathSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { DomainError, ERRORS, fail } from '../domain/errors.js';
import { ids, newId } from '../domain/ids.js';
import { memberLabel } from './session-project.js';
import { isRosterAction, rosterHelp } from './session-roster.js';
import { isTaskAction, planKickoff, taskDraftLines, taskHelp } from './session-tasks.js';
import { requireWorkspaceDirectory } from './workspace-path.js';

const HELP = `用 /ai-team 建队 目标 生成团队草稿，或用 /ai-team 开工 目标 同时预览团队和首发样稿任务。多个目标请从 1. 开始逐行连续编号，每项目标各预览一张样稿，依次验收。可用 --team 预设ID 指定团队，或在目标末尾加「，配 6 个人」核对编制。建队可用 --recommend 按目标建议预设。按草稿中的命令确认或取消。\n${rosterHelp}\n${taskHelp}`;

function sessionWorkspace(session) {
	const path = session?.header?.cwd;
	if (typeof session?.id !== 'string' || typeof path !== 'string' || !isAbsolute(path)) {
		fail(ERRORS.INVALID_ARGUMENT, '请先在项目所在工作区打开一个会话，再运行文渊阁命令。');
	}
	return realpathSync(requireWorkspaceDirectory(path));
}

const draftSignature = ({ teamPreset, supplements, firstTask, kickoffGoals }) => JSON.stringify([
	teamPreset.id, teamPreset.source, teamPreset.dir, teamPreset.team, supplements, firstTask, kickoffGoals,
]);

function parseRosterSize(goal) {
	const normalized = goal.normalize('NFKC');
	const suffix = /(?:^|[,;。\r\n])\s*配\s*([+-]?\d+(?:\.\d+)?|[零〇一二两三四五六七八九十]+)\s*(?:[个名位]\s*)?(?:人|成员)\s*[。.!]?$/u.exec(normalized);
	if (!suffix) return { requestedMembers: null, taskGoal: goal };
	const count = suffix[1];
	const digits = '零一二三四五六七八九';
	const chinese = /^(?:([一二三四五六七八九]?)十)?([零一二三四五六七八九]?)$/u.exec(count.replaceAll('两', '二').replaceAll('〇', '零'));
	let size = Number(count);
	if (chinese) {
		const [, tens, ones] = chinese;
		const tensDigit = tens === '' ? 1 : digits.indexOf(tens ?? '零');
		size = 10 * tensDigit + digits.indexOf(ones || '零');
	}
	if (!Number.isSafeInteger(size) || size < 1) fail(ERRORS.INVALID_ARGUMENT, '请填写正整数人数，例如「，配 6 个人」。');
	return { requestedMembers: size, taskGoal: normalized.slice(0, suffix.index).trim() };
}

function parseKickoffJson(raw, workspacePath) {
	let input;
	try {
		input = JSON.parse(raw);
	} catch {
		fail(ERRORS.INVALID_ARGUMENT, '请在 --json 后提供有效的 JSON 对象。');
	}
	if (!input || typeof input !== 'object' || Array.isArray(input) ||
		Object.keys(input).some(key => !['goal', 'team', 'members', 'workingDir'].includes(key))) {
		fail(ERRORS.INVALID_ARGUMENT, '开工参数支持 goal、team、members 和 workingDir。');
	}
	if (typeof input.goal !== 'string' || !input.goal.trim()) fail(ERRORS.INVALID_ARGUMENT, 'goal 必须是非空字符串。');
	if ('team' in input && (typeof input.team !== 'string' || !input.team.trim())) fail(ERRORS.INVALID_ARGUMENT, 'team 必须是预设编号。');
	if ('members' in input && (!Number.isSafeInteger(input.members) || input.members < 1)) fail(ERRORS.INVALID_ARGUMENT, 'members 必须是正整数。');
	if ('workingDir' in input && (typeof input.workingDir !== 'string' || !isAbsolute(input.workingDir) ||
		realpathSync(requireWorkspaceDirectory(input.workingDir)) !== workspacePath)) {
		fail(ERRORS.INVALID_ARGUMENT, 'workingDir 必须与当前会话的工作目录一致。');
	}
	return input;
}

/** 只有当前用户会话能确认它的草稿。 */
export function sessionTeamCommand({ prepare, create, prepareRoster, prepareTasks, diag }) {
	const drafts = new WeakMap();
	const preview = (session, workspacePath, draft) => {
		if (drafts.get(session)?.pending) return { kind: 'error', text: '上一份草稿正在执行，请等它完成。' };
		const id = draft.id ?? newId('draft');
		const projectId = draft.projectId ?? id;
		drafts.set(session, { ...draft, id, projectId, workspacePath, pending: null, result: null });
		diag.append({ ev: 'session.team.previewed', projectId, action: draft.action, ...draft.details });
		if (draft.jsonPreview) return { kind: 'success', text: JSON.stringify({ draftId: id, ...draft.jsonPreview }) };
		return { kind: 'success', text: [...draft.lines, `确认用 /ai-team 确认 ${id}`, `取消用 /ai-team 取消 ${id}`].join('\n') };
	};
	return {
		name: 'ai-team',
		description: '在会话里建队开工、调整文渊阁编制及分派任务',
		input: { hint: '建队 / 开工 / 编制 / 调整 / 人才 / 任务 / 分派 / 确认 / 取消' },
		async handler({ agent, rawInput, signal }) {
			const session = agent?.session;
			const [, action, argument = ''] = /^(\S+)(?:\s+([\s\S]*))?$/.exec(rawInput.trim()) ?? [];
			if (signal?.aborted) return { kind: 'error', text: '这次命令已取消。' };
			try {
				if (action === undefined || action === '帮助') return { kind: 'success', text: HELP };
				const prepareAction = isRosterAction(action) ? prepareRoster : isTaskAction(action) ? prepareTasks : null;
				const kickoff = action === '开工';
				if (!kickoff && action !== '建队' && action !== '确认' && action !== '取消' && !prepareAction) return { kind: 'error', text: HELP };
				const workspacePath = sessionWorkspace(session);
				const existing = drafts.get(session);
				if (prepareAction) {
					const draft = await prepareAction({ action, argument, workspacePath });
					if (signal?.aborted) return { kind: 'error', text: '这次命令已取消。' };
					return draft.apply ? preview(session, workspacePath, draft) : { kind: 'success', text: draft.text };
				}
				if (action === '建队' || kickoff) {
					const structured = kickoff && /^--json(?:\s|$)/.test(argument) ? parseKickoffJson(argument.slice(6), workspacePath) : null;
					const selected = /^--team\s+(\S+)\s+([\s\S]+)$/.exec(argument);
					const recommendFlag = /^--recommend(?:\s|$)/.test(argument);
					const goal = structured?.goal ?? (recommendFlag ? argument.slice('--recommend'.length) : selected?.[2] ?? argument).trim();
					if (goal === '' || (!selected && argument.startsWith('--team'))) return { kind: 'error', text: HELP };
					const { requestedMembers, taskGoal } = structured ? { requestedMembers: structured.members ?? null, taskGoal: goal } : parseRosterSize(goal);
					const team = structured?.team ?? selected?.[1] ?? '';
					const recommend = recommendFlag || (kickoff && !team);
					const input = { name: goal.trim().split(/\r?\n/, 1)[0], goal, workspacePath, team, recommend, requestedMembers, action };
					const prepareDraft = () => {
						const project = prepare(input);
						const count = project.teamPreset.team.members.length;
						if (requestedMembers !== null && count !== requestedMembers) {
							const { id, team } = project.teamPreset;
							const suggestions = project.suggestions.map(({ role, name, terms }) => `- ${name} · ${role}（${terms.join('、')}）`);
							const hint = suggestions.length > 0 ? `\n匹配到这些补位候选，可在目标中明确所需分工。\n${suggestions.join('\n')}` : '';
							fail(ERRORS.INVALID_ARGUMENT, `目标要求 ${requestedMembers} 人，${team.name}（${id}）有 ${count} 人。请用 --team 选择匹配人数的预设，或在文渊阁调整预设后重新建队。${hint}`);
						}
						return kickoff ? { ...project, ...planKickoff(project.teamPreset, taskGoal) } : project;
					};
					const proposed = prepareDraft();
					const members = proposed.teamPreset.team.members;
					const id = ids.project();
					const signature = draftSignature(proposed);
					const supplementEvidence = new Map(proposed.supplements.map(({ member, terms }) => [member.id, terms]));
					const { firstTask, kickoffGoals } = proposed;
					const samples = kickoffGoals?.flatMap(goal => goal.steps) ?? [];
					const taskLines = samples.flatMap(task => taskDraftLines(task, memberLabel(members.find(({ id }) => id === task.assigneeId))));
					return preview(session, workspacePath, {
						id, action, cancelMessage: kickoff ? '已取消开工草稿。' : '已取消建队草稿。',
						jsonPreview: structured && { goal, workingDir: workspacePath, team: proposed.teamPreset.id, members: members.map(({ id, name, role }) => ({ id, name, role })), firstTask, goals: kickoffGoals },
						details: { preset: proposed.teamPreset.id, members: members.length, requestedMembers, ...(firstTask ? { firstAssigneeId: firstTask.assigneeId } : {}) },
						lines: [
							`${kickoff ? '开工' : '建队'}草稿　${input.name}`,
							`目标　${goal}`,
							`工作目录　${workspacePath}`,
							`预设　${proposed.teamPreset.team.name}（${proposed.teamPreset.id}）`,
							...(proposed.matchedTerms ? [`匹配依据　${proposed.matchedTerms.join('、')}`] : []),
							`编制　${members.length} 人${requestedMembers !== null ? `（目标 ${requestedMembers} 人）` : ''}`,
							...members.map((member) => {
								const terms = supplementEvidence.get(member.id);
								return `- ${member.name} · ${member.role}${terms ? `（补位依据　${terms.join('、')}）` : ''}`;
							}),
							...(kickoffGoals?.length > 1 ? ['目标清单按编号推进，每张样稿验收通过后再派下一张。'] : []),
							...taskLines,
							firstTask ? '确认后创建项目并派发首发样稿。PMO 自动初始关闭。' : '确认后创建项目，PMO 自动为关闭状态。',
						],
						async apply() {
							let approved;
							try {
								approved = prepareDraft();
							} catch (error) {
								if (error instanceof DomainError) fail(ERRORS.REVISION, '团队预设或匹配证据已更新，请重新生成草稿后再确认。');
								throw error;
							}
							if (draftSignature(approved) !== signature) {
								fail(ERRORS.REVISION, '团队预设或匹配证据已更新，请重新生成草稿后再确认。');
							}
							const { project, task } = await create(id, approved);
							if (structured) return JSON.stringify({ projectId: project.id, taskId: task.id });
							if (task) return `已创建「${project.name}」（${project.id}），首发任务 #${task.number} ${task.title} 已写入并进入派发。可在文渊阁跟踪进展。`;
							return `已创建「${project.name}」（${project.id}）。可在文渊阁查看团队，准备好后开启 PMO 自动。`;
						},
					});
				}
				if (!existing || argument.trim() !== existing.id || workspacePath !== existing.workspacePath) {
					return { kind: 'error', text: '当前会话和工作区没有这份草稿。请在这里重新生成。' };
				}
				if (action === '取消') {
					if (existing.pending || existing.result) return { kind: 'error', text: '这份草稿已经确认。' };
					drafts.delete(session);
					diag.append({ ev: 'session.team.cancelled', projectId: existing.projectId, action: existing.action });
					return { kind: 'success', text: existing.cancelMessage ?? (existing.action === '建队' ? '已取消建队草稿。' : '已取消编制草稿。') };
				}
				if (existing.result) return existing.result;
				if (existing.pending) return await existing.pending;
				existing.pending = existing.apply(existing.id).then((text) => {
					const result = { kind: 'success', text };
					existing.result = result;
					diag.append({ ev: 'session.team.confirmed', projectId: existing.projectId, action: existing.action });
					return result;
				}).catch((error) => {
					if (error instanceof DomainError && error.code === ERRORS.REVISION) drafts.delete(session);
					throw error;
				}).finally(() => { existing.pending = null; });
				return await existing.pending;
			} catch (error) {
				diag.append({ ev: 'session.team.fail', code: error?.code ?? 'E_RUNTIME', message: error?.message ?? String(error) });
				return { kind: 'error', text: error instanceof DomainError ? error.message : '文渊阁暂未能完成操作。可在相同会话中重试。' };
			}
		},
	};
}
