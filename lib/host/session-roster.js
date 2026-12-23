import { listTalents } from '../domain/catalog.js';
import { DomainError, ERRORS, fail } from '../domain/errors.js';
import { unfinishedTasksFor } from '../domain/member-profile.js';
import { activeSessionMembers, memberLabel, resolveName, selectSessionProject, workspaceProject } from './session-project.js';

const USAGE = {
	roster: '/ai-team roster [projectId]',
	adjust: '/ai-team adjust [projectId] <describe each change>',
	talent: '/ai-team talent [keyword]',
	add: '/ai-team add <projectId> <talentId>',
	'set-role': '/ai-team set-role <projectId> <memberId> <newRole>',
	leave: '/ai-team leave <projectId> <memberId> [successorId]',
};

export const rosterHelp = Object.values(USAGE).join('\n');
export const isRosterAction = (action) => Object.hasOwn(USAGE, action);

const ROSTER_SENTENCE_HELP = "Be specific about each change. Example: add a copywriter to the team, and change Jiaoshu's role to Documentation Coordinator.";

function readRosterAction(statement, runtime, catalog) {
	if (/[.;\r\n]|\b(?:and|then|also)\s+(?:add|change|remove|have)\b/i.test(statement)) fail(ERRORS.INVALID_ARGUMENT, ROSTER_SENTENCE_HELP);
	const hire = /^add\s+(?:a|an|one)\s+(.+?)\s+to\s+the\s+team$/iu.exec(statement);
	if (hire) {
		const target = resolveName(listTalents(catalog()), hire[1], 'talent', ({ name, role }) => [name, role]);
		return { action: 'add', target, value: '' };
	}
	const members = activeSessionMembers(runtime.service.state);
	const findMember = (name) => resolveName(members, name, 'member');
	const edit = /^change\s+(.+?)(?:'s|’s)\s+role\s+to\s+(.+)$/iu.exec(statement);
	if (edit) return { action: 'set-role', target: findMember(edit[1]), value: edit[2].trim() };
	const handoff = /^have\s+(.+?)\s+hand\s+off\s+their\s+tasks\s+to\s+(.+?)\s+before\s+leaving$/iu.exec(statement);
	if (handoff) return { action: 'leave', target: findMember(handoff[1]), value: findMember(handoff[2]) };
	const leave = /^remove\s+(.+?)\s+from\s+the\s+team$/iu.exec(statement);
	if (leave) return { action: 'leave', target: findMember(leave[1]), value: '' };
	fail(ERRORS.INVALID_ARGUMENT, ROSTER_SENTENCE_HELP);
}

function readRosterSentence(sentence, runtime, catalog) {
	const statement = sentence.trim().replace(/[.!?]$/u, '');
	const separator = /(?:\s*[,;]\s*(?:and\s+|then\s+|also\s+)?|\s+(?:and|then|also)\s+|\s*\.\s+|\r?\n+\s*)(?=(?:add|change|remove|have)\b)/iu;
	return statement.split(separator).map((part) => readRosterAction(part.trim(), runtime, catalog));
}

function describeRoster(runtime, project) {
	const state = runtime.service.state;
	const members = Object.values(state.members ?? {}).filter((member) => member.kind === 'agent');
	return [
		`Roster for "${project.name}" (${project.id})`,
		...members.map((member) => {
			const unfinished = unfinishedTasksFor(state, member.id).length;
			const role = member.role ? ` · ${member.role}` : '';
			const departed = member.status === 'retired' ? ' · left' : '';
			return `- ${memberLabel(member)}${role}${departed} · ${unfinished} unfinished task${unfinished === 1 ? '' : 's'}`;
		}),
		'Use /ai-team talent to see available talent.',
	].join('\n');
}

function planChange(runtime, action, target, value, catalog) {
	const reason = 'Session roster draft confirmation';
	if (action === 'add') {
		const talent = catalog().talents.get(target);
		if (!talent) fail(ERRORS.NOT_FOUND, 'Talent not found in the catalog. Use /ai-team talent to see available talent.');
		return {
			type: 'member.add',
			payload: {
				name: talent.name, role: talent.role, duty: talent.duty,
				personality: talent.personality, skills: talent.skills, avatar: talent.avatar,
				talent: talent.id, talentVersion: talent.version,
			},
			lines: [`Add  ${talent.name} · ${talent.role} (${talent.id})`],
		};
	}
	if (action === 'set-role') {
		const member = runtime.service.state.members?.[target];
		if (member?.kind !== 'agent' || member.status === 'retired') fail(ERRORS.NOT_FOUND, 'No active member with that ID in this project.');
		if (member.role === value) fail(ERRORS.INVALID_ARGUMENT, 'This member already holds that role.');
		return {
			type: 'member.profile.update', payload: { memberId: target, role: value, reason },
			lines: [`Role  ${memberLabel(member)} changed from "${member.role || 'unset'}" to "${value}"`],
		};
	}
	const payload = { memberId: target, ...(value ? { successorId: value } : {}), reason };
	const { member, successor, unfinished } = runtime.service.describeMemberDeparture(runtime.id, payload, { reviewed: true });
	return {
		type: 'member.leave', payload,
		lines: [
			`Leave  ${memberLabel(member)} moved to the talent pool`,
			...(successor === null ? [] : [`Successor  ${memberLabel(successor)}`]),
			...(unfinished.length === 0 ? ['This member has no unfinished tasks.'] : unfinished.map((task) => `- #${task.number} ${task.title} (${task.status})`)),
		],
		taskRevisions: unfinished.map(({ id, revision }) => [id, revision]),
	};
}

function checkRosterActions(actions) {
	const targets = new Set();
	const leaving = new Set(actions.filter(({ action }) => action === 'leave').map(({ target }) => target));
	for (const { action, target, value } of actions) {
		if (action === 'add') continue;
		if (targets.has(target)) fail(ERRORS.CONFLICT, `Multiple changes in this draft involve member ${target}; keep only one.`);
		targets.add(target);
		if (action === 'leave' && leaving.has(value)) fail(ERRORS.CONFLICT, 'The successor is also leaving in this draft; name a member who will stay.');
	}
}

function planChanges(runtime, actions, catalog) {
	const plans = actions.map(({ action, target, value }) => planChange(runtime, action, target, value, catalog));
	const transferred = new Set();
	for (const { taskRevisions = [] } of plans) {
		for (const [id] of taskRevisions) {
			if (transferred.has(id)) fail(ERRORS.CONFLICT, 'One original task involves multiple leaving members; state the handoff order first.');
			transferred.add(id);
		}
	}
	return plans;
}

export function createSessionRoster({ runtimes, isAvailable, catalog, actor, disposeMemberActivation }) {
	return async function prepareRoster({ action: requested, argument, workspacePath }) {
		if (requested === 'talent') {
			const query = argument.trim().toLowerCase();
			const talents = listTalents(catalog()).filter((talent) => [talent.id, talent.name, talent.role].some((value) => value.toLowerCase().includes(query)));
			return { text: talents.length === 0 ? 'No matching talent.' : talents.map((talent) => `- ${talent.id} · ${talent.name} · ${talent.role}`).join('\n') };
		}
		const input = argument.trim();
		const [, first, supplied, rest = ''] = /^(\S+)(?:\s+(\S+))?(?:\s+([\s\S]+))?$/.exec(input) ?? [];
		const requestedSentence = requested === 'adjust';
		const requestedProject = requestedSentence && !first?.startsWith('prj_') ? undefined : first;
		if (!requestedSentence) {
			const wrongTarget = requested === 'roster' ? supplied !== undefined : supplied === undefined;
			if (wrongTarget || (requested === 'add' && rest !== '') || (requested === 'set-role' && rest === '')
				|| (requested === 'leave' && /\s/.test(rest))) fail(ERRORS.INVALID_ARGUMENT, `Use ${USAGE[requested]}.`);
		}
		const usage = requestedSentence ? '/ai-team adjust <projectId> <sentence>' : '/ai-team roster <projectId>';
		const selection = await selectSessionProject({ runtimes, isAvailable, workspacePath, projectId: requestedProject, usage });
		if (selection.text) return selection;
		const { runtime, project } = selection;
		if (requested === 'roster') return { text: describeRoster(runtime, project) };
		const actions = requestedSentence
			? readRosterSentence(requestedProject ? input.slice(first.length) : input, runtime, catalog)
			: [{ action: requested, target: supplied, value: rest }];
		const projectId = project.id;
		checkRosterActions(actions);
		const changes = planChanges(runtime, actions, catalog);
		const commands = changes.map(({ type, payload }) => ({ type, payload }));
		for (const { type, payload } of commands) runtime.service.checkBlueprintCommand({ type, actor, projectId }, payload);
		const approved = JSON.stringify(changes);
		const verifyDraft = () => {
			const currentProject = isAvailable(runtime) ? workspaceProject(runtime, workspacePath) : null;
			if (!currentProject || currentProject.name !== project.name) {
				fail(ERRORS.REVISION, 'The project or workspace changed; regenerate the draft.');
			}
			let current;
			try {
				current = planChanges(runtime, actions, catalog);
			} catch (error) {
				if (error instanceof DomainError) fail(ERRORS.REVISION, `${error.message} Check the roster and regenerate the draft.`);
				throw error;
			}
			if (JSON.stringify(current) !== approved) fail(ERRORS.REVISION, 'Members, talent, or tasks changed; regenerate the draft.');
		};
		const grouped = changes.length > 1;
		return {
			projectId, action: grouped ? 'adjust' : actions[0].action, details: { changes: changes.length },
			lines: [`Roster draft  ${project.name} (${projectId})`, ...changes.flatMap(({ lines }) => lines)],
			async apply(draftId) {
				const committed = await runtime.service.dispatchRoster({
					commands, actor, projectId, correlationId: draftId, verifyDraft,
				});
				const lines = [];
				for (const [index, result] of committed.entries()) {
					const { action, target } = actions[index];
					if (action === 'leave') {
						await disposeMemberActivation(runtime, target, commands[index].type);
						lines.push(`Moved ${memberLabel(result.member)} to the talent pool and handed off ${result.transferredTasks?.length ?? 0} original task(s).`);
					} else if (action === 'add') {
						lines.push(`Added ${memberLabel(result.member)}.`);
					} else {
						lines.push(`Updated ${memberLabel(result.member)}'s role to "${result.member.role}".`);
					}
				}
				return grouped ? [`Confirmed ${changes.length} roster adjustments.`, ...lines].join('\n') : lines[0];
			},
		};
	};
}
