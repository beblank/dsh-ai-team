import { DomainError, ERRORS, fail } from '../domain/errors.js';
import { activeSessionMembers, memberLabel, resolveName, selectSessionProject, workspaceProject } from './session-project.js';

const USAGE = {
	task: '/ai-team task [projectId] Title | Assignee | Result definition [| Independent QA item] (one per line)',
	assign: '/ai-team assign [projectId] #taskNo Assignee',
};

export const taskHelp = Object.values(USAGE).join('\n');
export const isTaskAction = (action) => Object.hasOwn(USAGE, action);

const FIRST_SAMPLES = {
	docs: { talent: 'tech-writer', output: 'a short documentation sample covering its purpose, one example, and facts still to be added' },
	content: { talent: 'copywriter', output: 'a reviewable short-form sample identifying the reader, key points, and sources' },
	education: { talent: 'curriculum-designer', output: 'a minimal lesson sample with learning objectives, one exercise, an answer, and the rationale' },
	video: { talent: 'scriptwriter', output: 'a reviewable short scene script stating its boundaries and missing material' },
	game: { talent: 'game-designer', output: 'a minimal gameplay description with the initial state, one action, and the expected result' },
};

/** Split only an explicitly and consecutively numbered list; keep ordinary multiline goals verbatim. */
export function planKickoff(preset, goal) {
	const items = goal.trim().split(/\r?\n/u).filter(line => line.trim())
		.map(line => /^\s*#?(\d+)[.)]\s*(\S.*)$/u.exec(line));
	const numbered = items.length >= 2 && items.every((item, i) => item && Number(item[1]) === i + 1);
	const titles = numbered ? items.map(item => item[2]) : [goal];
	const kickoffGoals = titles.map(title => ({
		title: title.length > 200 ? Array.from(title).slice(0, 96).join('') + '…' : title,
		steps: [planFirstTask(preset, title)],
	}));
	return { firstTask: kickoffGoals[0].steps[0], kickoffGoals };
}

/** Run one reviewable sample per goal, using existing roles and board acceptance. */
function planFirstTask(preset, goal) {
	if (goal === '') fail(ERRORS.INVALID_ARGUMENT, 'Enter the goal to deliver, for example "organize the API documentation".');
	const sample = preset.source === 'user' ? undefined : FIRST_SAMPLES[preset.id];
	const executors = preset.team.members.filter(({ id, duty }) => duty === 'executor' && id !== preset.team.lead);
	const executor = executors.find(({ talent }) => talent.id === sample?.talent) ?? executors[0];
	if (!executor) fail(ERRORS.INVALID_ARGUMENT, 'This team has no independent executor; choose a team with an executor role.');
	const scope = Array.from(goal.replace(/\s+/gu, ' '));
	const label = scope.slice(0, 80).join('');
	const output = sample?.output ?? 'a minimal reviewable deliverable sample with one example and item-by-item verifiable results';
	return {
		title: `First deliverable sample · ${label}${scope.length > 80 ? '…' : ''}`,
		assigneeId: executor.id,
		resultDefinition: `Choose a minimal sample from the project goal and, based on existing material, submit ${output}. State the scope used, sources of original material, and open items for review.`,
		qaRequired: true,
		qaChecklist: ['The sample covers the chosen scope and each deliverable item can be checked', 'Sources are traceable and missing material or open items are marked'],
	};
}

export function taskDraftLines(task, assignee) {
	return [
		`- ${task.title} → ${assignee}`,
		`  Result definition  ${task.resultDefinition}`,
		...(task.qaRequired ? [`  Independent QA  ${task.qaChecklist.join('; ')}`] : []),
	];
}

function planTasks(input, assigneeFor) {
	return input.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean).map((line, index) => {
		const fields = line.split(/[|]/u).map((field) => field.trim());
		const [title, executor, resultDefinition, checks] = fields;
		if (fields.length > 4 || !title || !executor || !resultDefinition || checks === '') {
			fail(ERRORS.INVALID_ARGUMENT, `Line ${index + 1} needs a title, assignee, and result definition. Use ${USAGE.task}.`);
		}
		const qaChecklist = checks?.split(/[;]/u).map((check) => check.trim()).filter(Boolean) ?? [];
		const assignee = assigneeFor(executor);
		return {
			command: { type: 'task.create', payload: { title, resultDefinition, assigneeId: assignee.id, qaRequired: checks !== undefined, qaChecklist } },
			assignee: memberLabel(assignee),
		};
	});
}

function planAssignment(input, state, assigneeFor) {
	const match = /^(#\d+|tsk_\S+)\s+(.+)$/u.exec(input);
	if (!match) fail(ERRORS.INVALID_ARGUMENT, `Use ${USAGE.assign}.`);
	const [, reference, executor] = match;
	const task = reference.startsWith('#')
		? Object.values(state.tasks).find(({ number }) => number === Number(reference.slice(1)))
		: state.tasks[reference];
	if (!task || task.tombstone) fail(ERRORS.NOT_FOUND, `Task ${reference} not found in this project.`);
	const assignee = assigneeFor(executor);
	const previous = state.members?.[task.assigneeId];
	return [{
		command: { type: 'task.assign', payload: { taskId: task.id, expectedRevision: task.revision, assigneeId: assignee.id } },
		assignee: memberLabel(assignee),
		previous: previous ? memberLabel(previous) : task.assigneeId ?? 'unassigned',
		title: task.title,
	}];
}

export function createSessionTasks({ runtimes, isAvailable, actor }) {
	return async function prepareTasks({ action, argument, workspacePath }) {
		const input = argument.trim();
		const explicit = /^(prj_\S+)(?:\s+|$)/u.exec(input);
		const body = input.slice(explicit?.[0].length ?? 0);
		if (body === '') fail(ERRORS.INVALID_ARGUMENT, `Use ${USAGE[action]}.`);
		const usage = USAGE[action].replace('[projectId]', 'projectId');
		const selection = await selectSessionProject({ runtimes, isAvailable, workspacePath, projectId: explicit?.[1], usage });
		if (selection.text) return selection;
		const { runtime, project } = selection;
		const projectId = project.id;
		const creating = action === 'task';
		const readPlan = () => {
			const current = isAvailable(runtime) ? workspaceProject(runtime, workspacePath) : null;
			if (!current) fail(ERRORS.NOT_FOUND, 'The project or workspace changed.');
			const state = runtime.service.state;
			const members = activeSessionMembers(state);
			const assigneeFor = (value) => state.members[resolveName(members, value, 'assignee')];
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
				if (error instanceof DomainError) fail(ERRORS.REVISION, `${error.message} Regenerate the task draft.`);
				throw error;
			}
			if (JSON.stringify(current) !== signature) fail(ERRORS.REVISION, 'The project, assignee, or task changed; regenerate the task draft.');
		};
		const draft = { actor, projectId, verifyDraft, commands: plan.entries.map(({ command }) => command) };
		const preview = await runtime.service.dispatchTaskDraft(draft, { preview: true });
		const lines = preview.flatMap(({ task }, index) => {
			const { assignee, command, previous } = plan.entries[index];
			if (!creating) return [`Task  #${task.number} ${task.title}`, `Current assignee  ${previous}`, `New assignee  ${assignee}`];
			if (task.qaChecklist.length !== command.payload.qaChecklist.length) {
				fail(ERRORS.INVALID_ARGUMENT, `Each task accepts at most ${task.qaChecklist.length} independent QA items.`);
			}
			return taskDraftLines(task, assignee);
		});
		return {
			projectId, action, cancelMessage: 'Task draft cancelled.', details: { tasks: preview.length },
			lines: [
				`${creating ? 'Task-card draft' : 'Assignment draft'}  ${plan.projectName} (${projectId})`,
				...(creating && plan.owner ? [`Task owner  ${plan.owner}`] : []),
				...lines,
				'Confirm to write to the board and dispatch by the project current rules.',
			],
			async apply(correlationId) {
				const results = await runtime.service.dispatchTaskDraft({ ...draft, correlationId });
				return [
					creating ? `Created and assigned ${results.length} task${results.length === 1 ? '' : 's'}.` : 'Assigned the existing task.',
					...results.map(({ task }, index) => `- #${task.number} ${task.title} → ${plan.entries[index].assignee}`),
				].join('\n');
			},
		};
	};
}
