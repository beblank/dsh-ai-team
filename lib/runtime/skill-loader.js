import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { isSkillExcluded } from './skill-policy.js';
import { coreSkillTextFor, skillKindForMember } from './core-skill.js';

const MAX_SKILL_CHARS = 1800;

/**
 * Render `{{KEY}}` from variables supplied by the caller.
 *
 * Real case (2026-11-13): the user rewrote `ai-team-core` into a "review and navigation PMO" prompt whose body included
 * [Goal anchor] `{{GOAL}}` — the plugin had no interpolation, so members saw the literal `{{GOAL}}`,
 * making the whole goal line noise. Unknown keys stay as-is (better to show a placeholder than silently turn into an empty line).
 */
export function renderSkillVars(text, vars = {}) {
	if (typeof text !== 'string' || text === '') return '';
	return text.replace(/\{\{\s*([A-Za-z_][\w]*)\s*\}\}/g, (match, key) => {
		const value = vars?.[key] ?? vars?.[key.toUpperCase()] ?? vars?.[key.toLowerCase()];
		return typeof value === 'string' && value.trim() !== '' ? value.trim() : match;
	});
}

/** Skill name normalization (prevents path traversal): keep only letters, digits, and ._- from the filename; return empty string if invalid. */
export function skillFileName(raw) {
	const name = basename(String(raw ?? '')).replace(/[^a-zA-Z0-9._-]/g, '');
	return name === '' || name === '.' || name === '..' || name.startsWith('.') ? '' : name;
}

/**
 * Find a skill body by root order: `<root>/skills/<name>/SKILL.md` or `<root>/skills/<name>.md`, first match wins;
 * null if not found. Member activation injection and "save as talent" skill copying share this lookup, so what is copied is what members actually read.
 */
export async function findSkillText(roots, raw) {
	return (await findSkill(roots, raw))?.text ?? null;
}

/** Like findSkillText, but also returns the matched file path (skill evolution needs to know which file to edit). Root order, first match wins. */
export async function findSkill(roots, raw) {
	const name = skillFileName(raw);
	if (name === '') return null;
	for (const root of Array.isArray(roots) ? roots : [roots]) {
		if (typeof root !== 'string' || root === '') continue;
		for (const candidate of [join(root, 'skills', name, 'SKILL.md'), join(root, 'skills', `${name}.md`)]) {
			try {
				return { name, path: candidate, root, text: await readFile(candidate, 'utf8') };
			} catch (error) {
				if (error?.code !== 'ENOENT') break;
			}
		}
	}
	return null;
}

/**
 * Read bounded SKILL.md files for member-declared skills from the profile skill library.
 *
 * The third parameter accepts two forms: a variable table directly (`{ GOAL }`), or `{ vars, ownerId }` —
 * the latter selects the built-in skill by identity (lead=review procedure / QA=verification procedure / others=executor procedure).
 */
export async function loadSkillContext(member, dataDir, options = {}) {
	const hasParts = options !== null && typeof options === 'object'
		&& Object.prototype.hasOwnProperty.call(options, 'vars');
	const vars = hasParts ? (options.vars ?? {}) : (options ?? {});
	const ownerId = hasParts && typeof options.ownerId === 'string' ? options.ownerId : undefined;
	// The member's team (lib/domain/catalog.js): role procedures come from the team, and skills are looked up in the team's skills/ first.
	const preset = hasParts ? (options.preset ?? null) : null;
	const skills = Array.isArray(member?.skills) ? member.skills : [];
	const kind = skillKindForMember(member, { ownerId });
	const core = renderSkillVars(coreSkillTextFor(kind, preset).replace(/^---[\s\S]*?\n---\s*/, '').trim(), vars);
	const chunks = [core];
	// One root or several roots can be passed (workspace `.dsh/skills`, user `~/.dsh/skills`, plugin data directory).
	// With only one root, skills the member declares silently disappear — the caller passed the project ledger directory, which
	// never has a `skills/` underneath.
	const roots = [preset?.dir, ...(Array.isArray(dataDir) ? dataDir : [dataDir])]
		.filter((root) => typeof root === 'string' && root !== '');
	for (const raw of skills.slice(0, 4)) {
		const name = skillFileName(raw);
		if (name === '' || isSkillExcluded(name)) continue;
		const text = await findSkillText(roots, name);
		if (text !== null) chunks.push(`### ${name}\n${text.slice(0, MAX_SKILL_CHARS)}`);
	}
	return chunks.length === 0 ? '' : `\n\n[Skill reference]\n${chunks.join('\n\n')}`;
}
