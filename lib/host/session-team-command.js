import { realpathSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { DomainError, ERRORS, fail } from '../domain/errors.js';
import { ids, newId } from '../domain/ids.js';
import { memberLabel } from './session-project.js';
import { isRosterAction, rosterHelp } from './session-roster.js';
import { isTaskAction, planKickoff, taskDraftLines, taskHelp } from './session-tasks.js';
import { requireWorkspaceDirectory } from './workspace-path.js';

const HELP = `Use /ai-team create <goal> to generate a team draft, or /ai-team kickoff <goal> to preview the team and the first deliverable sample task together. For multiple goals, number them consecutively from 1. on separate lines; each goal previews one sample to accept in order. Use --team <presetId> to pick a team, or end the goal with ", with 6 people" to check headcount. create accepts --recommend to suggest a preset from the goal. Confirm or cancel with the commands in the draft.\n${rosterHelp}\n${taskHelp}`;

function sessionWorkspace(session) {
	const path = session?.header?.cwd;
	if (typeof session?.id !== 'string' || typeof path !== 'string' || !isAbsolute(path)) {
		fail(ERRORS.INVALID_ARGUMENT, 'Open a session in the project workspace first, then run a Wenyuan Pavilion command.');
	}
	return realpathSync(requireWorkspaceDirectory(path));
}

const draftSignature = ({ teamPreset, supplements, firstTask, kickoffGoals }) => JSON.stringify([
	teamPreset.id, teamPreset.source, teamPreset.dir, teamPreset.team, supplements, firstTask, kickoffGoals,
]);

const NUMBER_WORDS = {
	zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
	ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
	seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50,
	sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};

function parseCount(count) {
	const value = count.toLowerCase().trim();
	if (/^[+-]?\d+(?:\.\d+)?$/.test(value)) return Number(value);
	const words = value.split(/[\s-]+/);
	if (words.length === 1) return NUMBER_WORDS[words[0]] ?? NaN;
	if (words.length === 2 && words.every((word) => word in NUMBER_WORDS)) {
		return NUMBER_WORDS[words[0]] + NUMBER_WORDS[words[1]];
	}
	return NaN;
}

const NUMBER_WORD = '(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[\\s-](?:one|two|three|four|five|six|seven|eight|nine))?';

function parseRosterSize(goal) {
	const normalized = goal.normalize('NFKC');
	const suffix = new RegExp(`(?:^|[,;.\\r\\n])\\s*(?:with|for)?\\s*([+-]?\\d+(?:\\.\\d+)?|${NUMBER_WORD})\\s*(?:people|person|members?)\\s*\\.?$`, 'iu').exec(normalized);
	if (!suffix) return { requestedMembers: null, taskGoal: goal };
	const size = parseCount(suffix[1]);
	if (!Number.isSafeInteger(size) || size < 1) fail(ERRORS.INVALID_ARGUMENT, 'Enter a positive whole number of people, for example ", with 6 people".');
	return { requestedMembers: size, taskGoal: normalized.slice(0, suffix.index).trim() };
}

function parseKickoffJson(raw, workspacePath) {
	let input;
	try {
		input = JSON.parse(raw);
	} catch {
		fail(ERRORS.INVALID_ARGUMENT, 'Provide a valid JSON object after --json.');
	}
	if (!input || typeof input !== 'object' || Array.isArray(input) ||
		Object.keys(input).some(key => !['goal', 'team', 'members', 'workingDir'].includes(key))) {
		fail(ERRORS.INVALID_ARGUMENT, 'Kickoff accepts only the keys goal, team, members, and workingDir.');
	}
	if (typeof input.goal !== 'string' || !input.goal.trim()) fail(ERRORS.INVALID_ARGUMENT, 'goal must be a non-empty string.');
	if ('team' in input && (typeof input.team !== 'string' || !input.team.trim())) fail(ERRORS.INVALID_ARGUMENT, 'team must be a preset ID.');
	if ('members' in input && (!Number.isSafeInteger(input.members) || input.members < 1)) fail(ERRORS.INVALID_ARGUMENT, 'members must be a positive integer.');
	if ('workingDir' in input && (typeof input.workingDir !== 'string' || !isAbsolute(input.workingDir) ||
		realpathSync(requireWorkspaceDirectory(input.workingDir)) !== workspacePath)) {
		fail(ERRORS.INVALID_ARGUMENT, 'workingDir must match the current session workspace.');
	}
	return input;
}

/** Only the current user session can confirm its draft. */
export function sessionTeamCommand({ prepare, create, prepareRoster, prepareTasks, diag }) {
	const drafts = new WeakMap();
	const preview = (session, workspacePath, draft) => {
		if (drafts.get(session)?.pending) return { kind: 'error', text: 'The previous draft is still running; wait for it to finish.' };
		const id = draft.id ?? newId('draft');
		const projectId = draft.projectId ?? id;
		drafts.set(session, { ...draft, id, projectId, workspacePath, pending: null, result: null });
		diag.append({ ev: 'session.team.previewed', projectId, action: draft.action, ...draft.details });
		if (draft.jsonPreview) return { kind: 'success', text: JSON.stringify({ draftId: id, ...draft.jsonPreview }) };
		return { kind: 'success', text: [...draft.lines, `Confirm with /ai-team confirm ${id}`, `Cancel with /ai-team cancel ${id}`].join('\n') };
	};
	return {
		name: 'ai-team',
		description: 'Create teams and kick off work, adjust the Wenyuan Pavilion roster, and assign tasks in a session',
		input: { hint: 'create / kickoff / roster / adjust / talent / add / set-role / leave / task / assign / confirm / cancel' },
		async handler({ agent, rawInput, signal }) {
			const session = agent?.session;
			const [, action, argument = ''] = /^(\S+)(?:\s+([\s\S]*))?$/.exec(rawInput.trim()) ?? [];
			if (signal?.aborted) return { kind: 'error', text: 'This command was cancelled.' };
			try {
				if (action === undefined || action === 'help') return { kind: 'success', text: HELP };
				const prepareAction = isRosterAction(action) ? prepareRoster : isTaskAction(action) ? prepareTasks : null;
				const kickoff = action === 'kickoff';
				if (!kickoff && action !== 'create' && action !== 'confirm' && action !== 'cancel' && !prepareAction) return { kind: 'error', text: HELP };
				const workspacePath = sessionWorkspace(session);
				const existing = drafts.get(session);
				if (prepareAction) {
					const draft = await prepareAction({ action, argument, workspacePath });
					if (signal?.aborted) return { kind: 'error', text: 'This command was cancelled.' };
					return draft.apply ? preview(session, workspacePath, draft) : { kind: 'success', text: draft.text };
				}
				if (action === 'create' || kickoff) {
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
							const suggestions = project.suggestions.map(({ role, name, terms }) => `- ${name} · ${role} (${terms.join(', ')})`);
							const hint = suggestions.length > 0 ? `\nMatching supplement candidates are available; specify the needed duties in the goal.\n${suggestions.join('\n')}` : '';
							fail(ERRORS.INVALID_ARGUMENT, `Goal requests ${requestedMembers} people, but ${team.name} (${id}) has ${count} people. Use --team to choose a preset with a matching headcount, or adjust the preset in Wenyuan Pavilion and create the team again.${hint}`);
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
						id, action, cancelMessage: kickoff ? 'Kickoff draft cancelled.' : 'Create draft cancelled.',
						jsonPreview: structured && { goal, workingDir: workspacePath, team: proposed.teamPreset.id, members: members.map(({ id, name, role }) => ({ id, name, role })), firstTask, goals: kickoffGoals },
						details: { preset: proposed.teamPreset.id, members: members.length, requestedMembers, ...(firstTask ? { firstAssigneeId: firstTask.assigneeId } : {}) },
						lines: [
							`${kickoff ? 'Kickoff' : 'Create'} draft  ${input.name}`,
							`Goal  ${goal}`,
							`Workspace  ${workspacePath}`,
							`Preset  ${proposed.teamPreset.team.name} (${proposed.teamPreset.id})`,
							...(proposed.matchedTerms ? [`Match basis  ${proposed.matchedTerms.join(', ')}`] : []),
							`Roster  ${members.length} people${requestedMembers !== null ? ` (requested ${requestedMembers})` : ''}`,
							...members.map((member) => {
								const terms = supplementEvidence.get(member.id);
								return `- ${member.name} · ${member.role}${terms ? ` (supplement basis  ${terms.join(', ')})` : ''}`;
							}),
							...(kickoffGoals?.length > 1 ? ['Advance the numbered goals in order; dispatch the next only after each sample is accepted.'] : []),
							...taskLines,
							firstTask ? 'Confirm to create the project and dispatch the first sample. PMO automation starts off.' : 'Confirm to create the project; PMO automation starts off.',
						],
						async apply() {
							let approved;
							try {
								approved = prepareDraft();
							} catch (error) {
								if (error instanceof DomainError) fail(ERRORS.REVISION, 'The team preset or match evidence changed; regenerate the draft before confirming.');
								throw error;
							}
							if (draftSignature(approved) !== signature) {
								fail(ERRORS.REVISION, 'The team preset or match evidence changed; regenerate the draft before confirming.');
							}
							const { project, task } = await create(id, approved);
							if (structured) return JSON.stringify({ projectId: project.id, taskId: task.id });
							if (task) return `Created "${project.name}" (${project.id}); first task #${task.number} ${task.title} was written and entered dispatch. Track progress in Wenyuan Pavilion.`;
							return `Created "${project.name}" (${project.id}). View the team in Wenyuan Pavilion; enable PMO automation when ready.`;
						},
					});
				}
				if (!existing || argument.trim() !== existing.id || workspacePath !== existing.workspacePath) {
					return { kind: 'error', text: 'This draft does not belong to the current session and workspace. Regenerate it here.' };
				}
				if (action === 'cancel') {
					if (existing.pending || existing.result) return { kind: 'error', text: 'This draft has already been confirmed.' };
					drafts.delete(session);
					diag.append({ ev: 'session.team.cancelled', projectId: existing.projectId, action: existing.action });
					return { kind: 'success', text: existing.cancelMessage ?? (existing.action === 'create' ? 'Create draft cancelled.' : 'Roster draft cancelled.') };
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
				return { kind: 'error', text: error instanceof DomainError ? error.message : 'Wenyuan Pavilion could not complete the operation. Retry in the same session.' };
			}
		},
	};
}
