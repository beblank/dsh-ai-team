import { DomainError, ERRORS, fail } from '../domain/errors.js';
import { activeSessionMembers, memberLabel, resolveName, selectSessionProject, workspaceProject } from './session-project.js';

const USAGE = {
	任务: '/ai-team 任务 [项目ID] 标题 | 执行人 | 交付标准 [| 独立验收项]（一行一张）',
	分派: '/ai-team 分派 [项目ID] #任务编号 执行人',
};

export const taskHelp = Object.values(USAGE).join('\n');
export const isTaskAction = (action) => Object.hasOwn(USAGE, action);

const FIRST_SAMPLES = {
	docs: { talent: 'tech-writer', output: '一小节文档样稿，包含用途、一个例子和需补充的事实' },
	content: { talent: 'copywriter', output: '一份可审阅的短文样稿，标明读者、要点和事实出处' },
	education: { talent: 'curriculum-designer', output: '一个最小课例，包含学习目标、一题练习、答案和判断依据' },
	video: { talent: 'scriptwriter', output: '一个可审阅的短场景脚本，标明起止内容和素材缺口' },
	game: { talent: 'game-designer', output: '一段最小玩法说明，包含初始状态、一次操作和预期结果' },
};

/** 只把明确且连续编号的清单拆开，保留普通多行目标的原文。 */
export function planKickoff(preset, goal) {
	const items = goal.trim().split(/\r?\n/u).filter(line => line.trim())
		.map(line => /^\s*#?(\d+)[.、．)）]\s*(\S.*)$/u.exec(line));
	const numbered = items.length >= 2 && items.every((item, i) => item && Number(item[1]) === i + 1);
	const titles = numbered ? items.map(item => item[2]) : [goal];
	const kickoffGoals = titles.map(title => ({
		title: title.length > 200 ? Array.from(title).slice(0, 96).join('') + '…' : title,
		steps: [planFirstTask(preset, title)],
	}));
	return { firstTask: kickoffGoals[0].steps[0], kickoffGoals };
}

/** 每项目标先跑一张可验收的样稿，沿用现有岗位与看板验收。 */
function planFirstTask(preset, goal) {
	if (goal === '') fail(ERRORS.INVALID_ARGUMENT, '请填写要交付的目标，例如「整理接口文档」。');
	const sample = preset.source === 'user' ? undefined : FIRST_SAMPLES[preset.id];
	const executors = preset.team.members.filter(({ id, duty }) => duty === 'executor' && id !== preset.team.lead);
	const executor = executors.find(({ talent }) => talent.id === sample?.talent) ?? executors[0];
	if (!executor) fail(ERRORS.INVALID_ARGUMENT, '这个团队没有独立执行人，请选择包含执行岗位的团队。');
	const scope = Array.from(goal.replace(/\s+/gu, ' '));
	const label = scope.slice(0, 80).join('');
	const output = sample?.output ?? '一份最小可审阅的交付样稿，包含一个实例和可以逐项复核的结果';
	return {
		title: `首发样稿 · ${label}${scope.length > 80 ? '…' : ''}`,
		assigneeId: executor.id,
		resultDefinition: `从项目目标中选一个最小样本，基于现有材料提交${output}。交付时注明采用的范围、原始材料出处和待确认项，供复核。`,
		qaRequired: true,
		qaChecklist: ['样稿覆盖所选样本，交付项可逐项核对', '出处可追溯，缺少材料或待确认项已标明'],
	};
}

export function taskDraftLines(task, assignee) {
	return [
		`- ${task.title} → ${assignee}`,
		`  交付标准　${task.resultDefinition}`,
		...(task.qaRequired ? [`  独立验收　${task.qaChecklist.join('；')}`] : []),
	];
}

function planTasks(input, assigneeFor) {
	return input.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean).map((line, index) => {
		const fields = line.split(/[|｜]/u).map((field) => field.trim());
		const [title, executor, resultDefinition, checks] = fields;
		if (fields.length > 4 || !title || !executor || !resultDefinition || checks === '') {
			fail(ERRORS.INVALID_ARGUMENT, `第 ${index + 1} 行须提供标题、执行人和交付标准。用 ${USAGE.任务}。`);
		}
		const qaChecklist = checks?.split(/[；;]/u).map((check) => check.trim()).filter(Boolean) ?? [];
		const assignee = assigneeFor(executor);
		return {
			command: { type: 'task.create', payload: { title, resultDefinition, assigneeId: assignee.id, qaRequired: checks !== undefined, qaChecklist } },
			assignee: memberLabel(assignee),
		};
	});
}

function planAssignment(input, state, assigneeFor) {
	const match = /^(#\d+|tsk_\S+)\s+(.+)$/u.exec(input);
	if (!match) fail(ERRORS.INVALID_ARGUMENT, `用 ${USAGE.分派}。`);
	const [, reference, executor] = match;
	const task = reference.startsWith('#')
		? Object.values(state.tasks).find(({ number }) => number === Number(reference.slice(1)))
		: state.tasks[reference];
	if (!task || task.tombstone) fail(ERRORS.NOT_FOUND, `同一项目中找不到任务 ${reference}。`);
	const assignee = assigneeFor(executor);
	const previous = state.members?.[task.assigneeId];
	return [{
		command: { type: 'task.assign', payload: { taskId: task.id, expectedRevision: task.revision, assigneeId: assignee.id } },
		assignee: memberLabel(assignee),
		previous: previous ? memberLabel(previous) : task.assigneeId ?? '未分派',
		title: task.title,
	}];
}

export function createSessionTasks({ runtimes, isAvailable, actor }) {
	return async function prepareTasks({ action, argument, workspacePath }) {
		const input = argument.trim();
		const explicit = /^(prj_\S+)(?:\s+|$)/u.exec(input);
		const body = input.slice(explicit?.[0].length ?? 0);
		if (body === '') fail(ERRORS.INVALID_ARGUMENT, `用 ${USAGE[action]}。`);
		const usage = USAGE[action].replace('[项目ID]', '项目ID');
		const selection = await selectSessionProject({ runtimes, isAvailable, workspacePath, projectId: explicit?.[1], usage });
		if (selection.text) return selection;
		const { runtime, project } = selection;
		const projectId = project.id;
		const creating = action === '任务';
		const readPlan = () => {
			const current = isAvailable(runtime) ? workspaceProject(runtime, workspacePath) : null;
			if (!current) fail(ERRORS.NOT_FOUND, '项目或工作目录已变化。');
			const state = runtime.service.state;
			const members = activeSessionMembers(state);
			const assigneeFor = (value) => state.members[resolveName(members, value, '执行人')];
			const entries = creating ? planTasks(body, assigneeFor) : planAssignment(body, state, assigneeFor);
			const ownerId = creating ? current.ownerMemberId ?? current.ownerId : null;
			const owner = state.members?.[ownerId];
			return { entries, projectName: current.name, owner: owner ? memberLabel(owner) : ownerId };
		};
		const plan = readPlan();
		const signature = JSON.stringify(plan);
		const verifyDraft = () => {
			let current;
			try {
				current = readPlan();
			} catch (error) {
				if (error instanceof DomainError) fail(ERRORS.REVISION, `${error.message} 请重新生成任务草稿。`);
				throw error;
			}
			if (JSON.stringify(current) !== signature) fail(ERRORS.REVISION, '项目、执行人或任务已变化，请重新生成任务草稿。');
		};
		const draft = { actor, projectId, verifyDraft, commands: plan.entries.map(({ command }) => command) };
		const preview = await runtime.service.dispatchTaskDraft(draft, { preview: true });
		const lines = preview.flatMap(({ task }, index) => {
			const { assignee, command, previous } = plan.entries[index];
			if (!creating) return [`任务　#${task.number} ${task.title}`, `当前执行人　${previous}`, `新执行人　${assignee}`];
			if (task.qaChecklist.length !== command.payload.qaChecklist.length) {
				fail(ERRORS.INVALID_ARGUMENT, `每张任务最多填写 ${task.qaChecklist.length} 项独立验收。`);
			}
			return taskDraftLines(task, assignee);
		});
		return {
			projectId, action, cancelMessage: '已取消任务草稿。', details: { tasks: preview.length },
			lines: [
				`${creating ? '建卡草稿' : '分派草稿'}　${plan.projectName}（${projectId}）`,
				...(creating && plan.owner ? [`任务负责人　${plan.owner}`] : []),
				...lines,
				'确认后写入看板，按项目现有规则派发。',
			],
			async apply(correlationId) {
				const results = await runtime.service.dispatchTaskDraft({ ...draft, correlationId });
				return [
					creating ? `已建卡并分派 ${results.length} 张任务。` : '已分派原任务。',
					...results.map(({ task }, index) => `- #${task.number} ${task.title} → ${plan.entries[index].assignee}`),
				].join('\n');
			},
		};
	};
}
