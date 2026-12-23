/**
 * Bounded, invocation-neutral view of the DSH skill catalog for a member
 * prompt. Full bodies stay with the `skill` tool; this only makes names,
 * descriptions and "when to use" discoverable so a member can load one on
 * demand instead of guessing.
 */

import { isSkillExcluded } from './skill-policy.js';

function clean(value, limit) {
	const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
	return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

export async function readSkillCatalog(skills, { cwd } = {}) {
	if (typeof skills?.list !== 'function') return [];
	const summaries = await skills.list(cwd ? { cwd } : {});
	return Array.isArray(summaries) ? summaries : [];
}

export function modelInvocableSkills(summaries) {
	// Inject only skills the model can invoke itself: skills with `disable-model-invocation: true` are
	// meant for explicit Human use; listing them in a member prompt would point the member at an entry it has no right to call.
	// SkillSummary puts these two switches under `invocation`; reading the top-level fields would make the filter always
	// pass (the fields are always undefined), and disabled skills would still be written into the prompt.
	return summaries.filter((skill) => {
		if (typeof skill?.name !== 'string' || skill.name === '' || isSkillExcluded(skill.name)) return false;
		const modelInvocable = skill?.invocation?.modelInvocable ?? skill?.modelInvocable;
		const disabled = skill?.invocation?.disableModelInvocation ?? skill?.disableModelInvocation;
		if (modelInvocable === false || disabled === true) return false;
		return true;
	});
}

export function formatSkillSummaries(summaries, options = {}) {
	const assigned = new Set(Array.isArray(options.assigned) ? options.assigned : []);
	const available = modelInvocableSkills(summaries);
	if (available.length === 0) return '';
	const selected = available.filter((skill) => assigned.has(skill.name));
	const limit = Number.isSafeInteger(options.limit) && options.limit > 0 ? options.limit : 12;
	const discoverable = available.filter((skill) => !assigned.has(skill.name)).slice(0, Math.max(0, limit - selected.length));
	const rows = [...selected, ...discoverable].map((skill) => {
		const name = skill.name;
		const description = clean(skill?.description, 240);
		const when = clean(skill?.whenToUse, 180);
		return `- ${name}${assigned.has(name) ? ' (configured for you)' : ''}: ${description}${when ? ` (when to use: ${when})` : ''}`;
	});
	if (rows.length === 0) return '';
	const priority = selected.length > 0 ? 'Prefer the skills configured for you when handling matching tasks.' : '';
	return `\n\n## Available DSH skills\n${rows.join('\n')}\n${priority}When needed, use the skill tool to load the full skill instructions by name; do not invent steps from the description.`;
}

export async function formatSkillCatalog(skills, options = {}) {
	const summaries = await readSkillCatalog(skills, options).catch(() => []);
	return formatSkillSummaries(summaries, options);
}
