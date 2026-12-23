/**
 * Talent market catalog: talent → team → project member.
 *
 *   talents/<talent>/talent.yml               an agent that can do a specific job: duty, personality, skills, recommended model
 *   talents/<talent>/skills/<skill>/SKILL.md   skills bundled with the talent
 *   teams/<team>/team.yml                   pick people from talents to form a team (references talents only) and choose the team's role procedures
 *   teams/<team>/skills/<procedure>/SKILL.md team working style: three role procedures (lead / QA / executor)
 *
 * Multiple sources share the same format and override in order (first with the same name wins): user-built `~/.dsh/ai-team/catalog/user/`
 * → official online catalog `~/.dsh/ai-team/catalog/official/<version>/` (synced by lib/domain/catalog-sync.js) → plugin bundled. Members hired into a project are ledger instances that record the source talent and version;
 * later changes to talent files never silently change the personality or duty of already-hired members.
 * Malformed files do not block: log a `.fail` diagnostic line and skip it (a lower-priority entry with the same name takes over).
 */

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, stringify } from 'yaml';
import { parseAvatar } from './avatar.js';
import { compareVersions, officialRoot } from './catalog-sync.js';

/** Plugin bundled catalog (package root, with talents/ and teams/ below). */
export const BUNDLED_CATALOG_DIR = fileURLToPath(new URL('../../', import.meta.url));
export const DEFAULT_TEAM = 'default';
/** Three duties, each with one role procedure. */
export const DUTIES = Object.freeze(['lead', 'qa', 'executor']);
export const DEFAULT_PROCEDURES = Object.freeze({ lead: 'ai-team-core', qa: 'ai-team-qa', executor: 'ai-team-executor' });

const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MEMBER_ID = /^mem_[a-z0-9_]{1,60}$/;
const SKILL_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const VERSION = /^\d+\.\d+\.\d+$/;
const text = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

function readYaml(source, label) {
	let doc;
	try {
		doc = parse(source);
	} catch (error) {
		throw new Error(`${label}: failed to parse YAML: ${error.message}`);
	}
	if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) throw new Error(`${label}: top level must be an object`);
	return doc;
}

function skillName(value, at) {
	const name = text(value, 64);
	if (!SKILL_NAME.test(name) || name.includes('..')) throw new Error(`${at} is not a valid skill name: ${String(value)}`);
	return name;
}

function skillList(value, at) {
	if (value === undefined || value === null) return [];
	if (!Array.isArray(value)) throw new Error(`${at} must be a list`);
	return [...new Set(value.map((skill, i) => skillName(skill, `${at}[${i}]`)))];
}

function duty(value, at) {
	if (value === undefined || value === null) return null;
	if (!DUTIES.includes(value)) throw new Error(`${at} only accepts ${DUTIES.join(' / ')}`);
	return value;
}

/**
 * talent.yml → normalized talent; throws on invalid input (saying where).
 * @param {string} source
 * @param {string} [label]
 */
export function parseTalent(source, label = 'talent') {
	const doc = readYaml(source, label);
	const name = text(doc.name, 40);
	const role = text(doc.role, 40);
	if (name === '') throw new Error(`${label}: name must not be empty`);
	if (role === '') throw new Error(`${label}: role must not be empty`);
	const version = doc.version === undefined ? '1.0.0' : text(String(doc.version), 32);
	if (!VERSION.test(version)) throw new Error(`${label}: version must look like 1.2.3`);
	if (doc.tags !== undefined && !Array.isArray(doc.tags)) throw new Error(`${label}: tags must be a list`);
	let model = null;
	if (doc.model !== undefined && doc.model !== null) {
		if (typeof doc.model !== 'object' || Array.isArray(doc.model)) throw new Error(`${label}: model must be an object (provider / model / reasoningEffort)`);
		model = {
			provider: text(doc.model.provider, 80),
			model: text(doc.model.model, 160),
			reasoningEffort: text(doc.model.reasoningEffort, 20),
		};
	}
	return {
		version,
		name,
		role,
		duty: duty(doc.duty, `${label}: duty`),
		category: text(doc.category, 20),
		tags: (doc.tags ?? []).map((tag) => text(String(tag), 20)).filter(Boolean).slice(0, 12),
		description: text(doc.description, 400),
		personality: text(doc.personality, 2000),
		skills: skillList(doc.skills, `${label}: skills`),
		model,
		avatar: parseAvatar(doc.avatar, `${label}: avatar`),
	};
}

/**
 * team.yml → normalized team (members still reference talents, see resolveTeam); throws on invalid input.
 * @param {string} source
 * @param {string} [label]
 */
export function parseTeam(source, label = 'team') {
	const doc = readYaml(source, label);
	if (!Array.isArray(doc.members) || doc.members.length === 0) throw new Error(`${label}: members needs at least one member`);
	const procedures = { ...DEFAULT_PROCEDURES };
	if (doc.procedures !== undefined && doc.procedures !== null) {
		if (typeof doc.procedures !== 'object' || Array.isArray(doc.procedures)) throw new Error(`${label}: procedures must be an object`);
		for (const [kind, name] of Object.entries(doc.procedures)) {
			if (!DUTIES.includes(kind)) throw new Error(`${label}: procedures.${kind} is not a duty (only accepts ${DUTIES.join(' / ')})`);
			procedures[kind] = skillName(name, `${label}: procedures.${kind}`);
		}
	}
	const ids = new Set();
	const members = doc.members.map((raw, index) => {
		const at = `${label}: members[${index}]`;
		if (raw === null || typeof raw !== 'object') throw new Error(`${at} must be an object`);
		const talent = text(raw.talent, 64);
		if (!SLUG.test(talent)) throw new Error(`${at}.talent must be a talent id (lowercase letters, digits, hyphens)`);
		const id = raw.id === undefined ? `mem_${talent.replace(/-/g, '_')}` : text(raw.id, 64);
		if (!MEMBER_ID.test(id)) throw new Error(`${at}.id must look like mem_xxx (lowercase letters, digits, underscores)`);
		if (ids.has(id)) throw new Error(`${at}.id is duplicated: ${id} (give each its own id when hiring the same talent twice)`);
		ids.add(id);
		return {
			id,
			talent,
			name: text(raw.name, 40),
			role: text(raw.role, 40),
			duty: duty(raw.duty, `${at}.duty`),
			personality: text(raw.personality, 2000),
			skills: skillList(raw.skills, `${at}.skills`),
		};
	});
	const lead = doc.lead === undefined || doc.lead === null ? members[0].id : text(doc.lead, 64);
	if (!ids.has(lead)) throw new Error(`${label}: lead "${lead}" is not among the members ids`);
	return { name: text(doc.name, 60), description: text(doc.description, 400), lead, procedures, members };
}

/** User-built catalog directory (writable); custom talents and user teams both live here. */
export function userCatalogDir(dshHome) {
	if (typeof dshHome !== 'string' || dshHome === '') throw new Error('userCatalogDir: dshHome is required');
	return join(dshHome, 'ai-team', 'catalog', 'user');
}

/** User-built → official online catalog (only if synced) → plugin bundled. */
export function catalogRoots({ dshHome, bundledDir = BUNDLED_CATALOG_DIR } = {}) {
	const home = typeof dshHome === 'string' && dshHome !== '';
	const official = home ? officialRoot(dshHome) : null;
	return [
		...(home ? [{ source: 'user', dir: userCatalogDir(dshHome) }] : []),
		...(official !== null ? [{ source: 'official', dir: official.dir }] : []),
		{ source: 'bundled', dir: bundledDir },
	];
}

function scan(roots, kind, file, parser, diag) {
	const found = new Map();
	for (const { source, dir } of roots) {
		const base = join(dir, kind);
		if (!existsSync(base)) continue;
		for (const id of readdirSync(base)) {
			if (!SLUG.test(id)) continue;
			const path = join(base, id, file);
			if (!existsSync(path)) continue;
			const prior = found.get(id);
			if (prior !== undefined) {
				// A same-id entry in the user root shadows lower layers (a forked editable copy): record the shadowed source and mark it "customized" in the UI.
				if (prior.source === 'user') prior.shadows ??= source;
				// When the bundled talent has a higher version after a plugin upgrade but the local online catalog is older: use the newer bundled version (the online catalog stays used when same or newer).
				if (!(prior.source === 'official' && source === 'bundled')) continue;
			}
			try {
				const entry = { id, source, dir: join(base, id), ...parser(readFileSync(path, 'utf8'), path) };
				if (prior !== undefined && !(compareVersions(entry.version, prior.version) > 0)) continue;
				found.set(id, entry);
			} catch (error) {
				diag?.append?.({ ev: 'catalog.load.fail', kind, id, source, message: error.message });
			}
		}
	}
	return found;
}

/**
 * Read all talents and teams (re-read each time: file changes do not need a restart).
 * @param {{ roots?: Array<{source: string, dir: string}>, diag?: { append?: (row: object) => void } }} [options]
 */
export function loadCatalog({ roots = catalogRoots(), diag } = {}) {
	return {
		talents: scan(roots, 'talents', 'talent.yml', parseTalent, diag),
		teams: scan(roots, 'teams', 'team.yml', parseTeam, diag),
	};
}

/** Talent market list (for the "Add Member" dialog): sorted by category and name. */
export function listTalents(catalog) {
	return [...catalog.talents.values()]
		.map(({ id, source, version, name, role, duty: d, category, tags, description, personality, skills, model, avatar, shadows }) => ({ id, source, version, name, role, duty: d, category, tags, description, personality, skills, model, avatar: avatar ?? null, forked: source === 'user' && shadows !== undefined }))
		.sort((a, b) => a.category.localeCompare(b.category, 'zh') || a.name.localeCompare(b.name, 'zh'));
}

function resolvedTeamMember(talent, member) {
	return {
		id: member.id,
		name: member.name || talent.name,
		role: member.role || talent.role,
		duty: member.duty ?? talent.duty,
		personality: member.personality || talent.personality,
		skills: [...new Set([...talent.skills, ...(member.skills ?? [])])],
		talent: { id: talent.id, version: talent.version, source: talent.source },
		model: talent.model,
		avatar: talent.avatar ?? null,
	};
}

/**
 * Team → roster ready to create members: each member gets name, role, duty, personality, and skills from the referenced talent
 * (values written in the team override the talent's). A missing/malformed team or a reference to a missing talent falls back to the default team and logs `.fail`.
 * @returns {{ id: string, source: string, dir: string, team: { name: string, description: string, lead: string, procedures: Record<string, string>, members: object[] } }}
 */
export function resolveTeam(catalog, name = DEFAULT_TEAM, { diag } = {}) {
	const wanted = typeof name === 'string' && SLUG.test(name) ? name : DEFAULT_TEAM;
	if (wanted !== name) diag?.append?.({ ev: 'catalog.team.fail', name, reason: 'invalid team name' });
	const entry = catalog.teams.get(wanted);
	try {
		if (entry === undefined) throw new Error(`team ${wanted} not found`);
		const members = entry.members.map((member) => {
			const talent = catalog.talents.get(member.talent);
			if (talent === undefined) throw new Error(`team ${wanted}: talent ${member.talent} not found`);
			return resolvedTeamMember(talent, member);
		});
		return { id: wanted, source: entry.source, dir: entry.dir, team: { name: entry.name || wanted, description: entry.description, lead: entry.lead, procedures: entry.procedures, members } };
	} catch (error) {
		if (wanted === DEFAULT_TEAM) throw error; // The built-in default team is covered by tests; if it is broken, the installation is broken.
		diag?.append?.({ ev: 'catalog.team.fail', name: wanted, message: error.message });
		return resolveTeam(catalog, DEFAULT_TEAM, { diag });
	}
}

/**
 * Role procedure body for a duty (including front-matter; the caller strips it): look in the team's own skills/ first,
 * falling back to the built-in default team's procedure for the same duty.
 */
export function procedureText(preset, kind, { bundledDir = BUNDLED_CATALOG_DIR } = {}) {
	const d = DUTIES.includes(kind) ? kind : 'executor';
	const candidates = [];
	if (preset?.dir) candidates.push(join(preset.dir, 'skills', preset.team?.procedures?.[d] ?? DEFAULT_PROCEDURES[d], 'SKILL.md'));
	candidates.push(join(bundledDir, 'teams', DEFAULT_TEAM, 'skills', DEFAULT_PROCEDURES[d], 'SKILL.md'));
	for (const file of candidates) if (existsSync(file)) return readFileSync(file, 'utf8');
	throw new Error(`bundled procedure missing: ${candidates.at(-1)}`);
}

// —— Write layer (step 2, 2a: install skill + create custom talent) ——
// Write only to the user root; never touch built-ins; a same-name user entry shadowing a built-in is an "override". Validation reuses parseTalent:
// stringify then parse; if validation fails, throw and never write, so on-disk files always load back with loadCatalog.

/** Normalize a talent id: lowercase letters, digits, hyphens, ≤64 chars (same ruler as the SLUG used for scanning). */
export function talentIdFrom(value) {
	const id = text(value, 64).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').replace(/-{2,}/g, '-');
	return SLUG.test(id) ? id : '';
}

function talentDoc(input) {
	const doc = { version: text(String(input?.version ?? '1.0.0'), 32) || '1.0.0', name: text(input?.name, 40), role: text(input?.role, 40) };
	if (input?.duty) doc.duty = input.duty;
	if (text(input?.category, 20)) doc.category = text(input.category, 20);
	const tags = Array.isArray(input?.tags) ? input.tags.map((t) => text(String(t), 20)).filter(Boolean).slice(0, 12) : [];
	if (tags.length) doc.tags = tags;
	if (text(input?.description, 400)) doc.description = text(input.description, 400);
	if (text(input?.personality, 2000)) doc.personality = text(input.personality, 2000);
	const skills = skillList(input?.skills, 'skills');
	if (skills.length) doc.skills = skills;
	const m = input?.model;
	if (m && (text(m.provider, 80) || text(m.model, 160))) doc.model = { provider: text(m.provider, 80), model: text(m.model, 160), reasoningEffort: text(m.reasoningEffort, 20) };
	const avatar = parseAvatar(input?.avatar);
	if (avatar) doc.avatar = avatar;
	return doc;
}

/**
 * Write a user custom talent: `<userRoot>/talents/<id>/talent.yml`. Throws and writes nothing if validation fails.
 * @returns {{ id: string, source: 'user', dir: string } & ReturnType<typeof parseTalent>}
 */
export function writeTalent(userRoot, id, input) {
	if (typeof userRoot !== 'string' || userRoot === '') throw new Error('writeTalent: userRoot is required');
	if (typeof id !== 'string' || !SLUG.test(id)) throw new Error('Talent id must be lowercase letters, digits, hyphens, ≤64 chars');
	const yaml = stringify(talentDoc(input), { lineWidth: 0 });
	const talent = parseTalent(yaml, `talent ${id}`); // validate first, then write
	const dir = join(userRoot, 'talents', id);
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, 'talent.yml'), yaml, 'utf8');
	return { id, source: 'user', dir, ...talent };
}

/** Delete a user custom talent (including its bundled skills). Only under the user root. */
export function deleteTalent(userRoot, id) {
	if (typeof id !== 'string' || !SLUG.test(id)) throw new Error('Invalid talent id');
	rmSync(join(userRoot, 'talents', id), { recursive: true, force: true });
}

/**
 * Fork a bundled talent into an editable copy under the user root: copy the whole same-id folder (talent.yml + skills/).
 * It shadows the built-in by the same id; hired members will read the copy's skills on next activation; deleting the copy restores the bundled version.
 * Existing user copies are not overwritten (returns forked: false) so edited copies are not clobbered.
 */
export function forkTalent(userRoot, talent) {
	if (typeof userRoot !== 'string' || userRoot === '') throw new Error('forkTalent: userRoot is required');
	if (!talent || !SLUG.test(talent.id ?? '')) throw new Error('Invalid talent id');
	const dir = join(userRoot, 'talents', talent.id);
	if (existsSync(join(dir, 'talent.yml'))) return { forked: false, dir };
	if (talent.source === 'user') return { forked: false, dir: talent.dir };
	cpSync(talent.dir, dir, { recursive: true });
	return { forked: true, dir };
}

function talentSkillPath(talentDir, name) {
	return join(talentDir, 'skills', name, 'SKILL.md');
}

/** Install one skill into a talent's own folder: `<talentDir>/skills/<name>/SKILL.md`. Returns the normalized skill name. */
export function installSkill(talentDir, name, markdown) {
	if (typeof talentDir !== 'string' || talentDir === '') throw new Error('installSkill: talentDir is required');
	const safe = skillName(name, 'skill name');
	const file = talentSkillPath(talentDir, safe);
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, typeof markdown === 'string' ? markdown : '', 'utf8');
	return safe;
}

/** Read a talent's bundled skill body (for preview and fork). */
export function readSkillText(talentDir, name) {
	return readFileSync(talentSkillPath(talentDir, skillName(name, 'skill name')), 'utf8');
}

/**
 * Pick a non-colliding id on creation: if any source (user or bundled) already uses it, append -2, -3...
 * Creation never silently overwrites someone else's talent or unexpectedly shadows a same-name built-in (override requires explicit overwrite).
 */
export function uniqueTalentId(catalog, base) {
	return uniqueIn(catalog.talents, base);
}

/** Same for a new team: append a number if it collides with an existing team (including bundled). */
export function uniqueTeamId(catalog, base) {
	return uniqueIn(catalog.teams, base);
}

function uniqueIn(taken, base) {
	if (!SLUG.test(base)) return '';
	if (!taken.has(base)) return base;
	for (let n = 2; n < 1000; n += 1) {
		const id = `${base.slice(0, 60)}-${n}`;
		if (!taken.has(id)) return id;
	}
	return '';
}

/**
 * Team list (new-project team picker, team panel): members get names, roles, and duties from talents; a reference to a missing talent is marked broken
 * — such a team falls back to the default team when creating a project and cannot be selected in the UI.
 */
export function listTeams(catalog) {
	return [...catalog.teams.values()]
		.map((entry) => {
			const members = entry.members.map((m) => {
				const t = catalog.talents.get(m.talent);
				return { id: m.id, talent: m.talent, name: m.name || t?.name || m.talent, role: m.role || t?.role || '', duty: m.duty ?? t?.duty ?? null, description: t?.description ?? '', category: t?.category ?? '', skills: [...new Set([...(t?.skills ?? []), ...(m.skills ?? [])])], avatar: t?.avatar ?? null, missing: t === undefined };
			});
			return { id: entry.id, source: entry.source, name: entry.name || entry.id, description: entry.description, lead: entry.lead, members, broken: members.some((m) => m.missing) };
		})
		.sort((a, b) => (a.id === DEFAULT_TEAM ? -1 : b.id === DEFAULT_TEAM ? 1 : 0) || a.source.localeCompare(b.source) || a.name.localeCompare(b.name, 'zh'));
}

const PRESET_GOAL_TERMS = {
	docs: ['documentation', 'manual', 'knowledge base', 'readme', 'api documentation'],
	content: ['public account', 'blog', 'social media', 'copywriting', 'content strategy'],
	education: ['courseware', 'textbook', 'question bank', 'lesson plan', 'exam review', 'exam revision', 'study review', 'course', 'quiz'],
	video: ['video', 'storyboard', 'editing', 'subtitles', 'subtitle'],
	game: ['mini game', 'game development', 'game prototype', 'gameplay', 'game design'],
};

const goalTerm = (term) => term.normalize('NFKC').toLowerCase().trim();

function goalClauses(goal) {
	return goalTerm(goal).split(/[.,;!?\r\n]+/u)
		.filter((clause) => !/\b(?:not|no|without|exclude)\b/u.test(clause));
}

function matchingGoalTerms(clauses, terms) {
	return terms.filter((value) => {
		const term = goalTerm(value);
		if (term === '') return false;
		if (/^[a-z\d][a-z\d -]*$/u.test(term)) {
			const word = new RegExp(`\\b${term}\\b`, 'u');
			return clauses.some((clause) => word.test(clause));
		}
		return clauses.some((clause) => clause.includes(term));
	});
}

const recommendableTeams = (catalog) => listTeams(catalog).filter((team) =>
	Object.hasOwn(PRESET_GOAL_TERMS, team.id) && !team.broken && team.source !== 'user');

/** Find candidates only by the deliverables of existing presets. When several directions match, keep the candidates for the user to choose. */
export function matchTeamPresets(catalog, goal) {
	const clauses = goalClauses(goal);
	return recommendableTeams(catalog).flatMap(({ id, name }) => {
		const terms = matchingGoalTerms(clauses, PRESET_GOAL_TERMS[id]);
		return terms.length > 0 ? [{ id, name, terms }] : [];
	});
}

function claimMemberId(talent, used) {
	const base = `mem_${talent.replace(/-/g, '_')}`.slice(0, 60);
	let id = base;
	for (let n = 2; used.has(id); n += 1) id = `${base.slice(0, 56)}_${n}`;
	used.add(id);
	return id;
}

/** Fill a goal's gaps using only recommended presets and talents with explicitly matched roles or tags. */
export function suggestTeamSupplements(catalog, preset, goal, requestedMembers) {
	const members = preset.team.members;
	const empty = { preset, suggestions: [], added: [] };
	if (!Number.isSafeInteger(requestedMembers) || requestedMembers <= members.length || preset.source === 'user') return empty;
	const gap = requestedMembers - members.length;
	const teams = recommendableTeams(catalog);
	if (!teams.some(({ id }) => id === preset.id)) return empty;

	const talentIds = new Set(members.map(({ talent }) => talent.id));
	const coveredTerms = new Set(members.flatMap(({ role, talent }) =>
		[role, ...(catalog.talents.get(talent.id)?.tags ?? [])]).map(goalTerm));
	const pool = new Set(teams.flatMap(({ members: teamMembers }) => teamMembers.map(({ talent }) => talent)));
	const clauses = goalClauses(goal);
	const suggestions = [];
	const termCounts = new Map();
	for (const id of pool) {
		const talent = catalog.talents.get(id);
		if (talentIds.has(id) || talent.source === 'user' || talent.duty === 'lead') continue;
		const terms = matchingGoalTerms(clauses, [talent.role, ...talent.tags]);
		const uncovered = [...new Map(terms.map((term) => [goalTerm(term), term]))]
			.filter(([term]) => !coveredTerms.has(term));
		if (uncovered.length === 0) continue;
		for (const [term] of uncovered) termCounts.set(term, (termCounts.get(term) ?? 0) + 1);
		suggestions.push({ id, name: talent.name, role: talent.role, terms: uncovered.map(([, term]) => term) });
	}
	const hasSharedOnlyEvidence = suggestions.some(({ terms }) =>
		terms.every((term) => termCounts.get(goalTerm(term)) !== 1));
	if (suggestions.length !== gap || hasSharedOnlyEvidence) {
		return { ...empty, suggestions };
	}
	const used = new Set(members.map(({ id }) => id));
	const added = suggestions.map(({ id, terms }) => ({
		member: resolvedTeamMember(catalog.talents.get(id), { id: claimMemberId(id, used) }),
		terms,
	}));
	return { preset: { ...preset, team: { ...preset.team, members: [...members, ...added.map(({ member }) => member)] } }, suggestions, added };
}

/**
 * Team building: write a user team `<userRoot>/teams/<id>/team.yml`.
 * `members` is [{ talent, name? }] (the same talent can be hired multiple times; member ids are generated and unique); `lead` is a member index or member id (defaults to the first).
 * Referenced talents must be in the catalog; validation reuses parseTeam, and nothing is written on failure.
 */
export function writeTeam(userRoot, id, input, catalog) {
	if (typeof userRoot !== 'string' || userRoot === '') throw new Error('writeTeam: userRoot is required');
	if (typeof id !== 'string' || !SLUG.test(id)) throw new Error('Team id must be lowercase letters, digits, hyphens, ≤64 chars');
	const name = text(input?.name, 60);
	if (name === '') throw new Error('A team needs a name');
	const raw = Array.isArray(input?.members) ? input.members : [];
	if (raw.length === 0) throw new Error('A team needs at least one member');
	const used = new Set();
	const members = raw.map((m, i) => {
		const talent = text(m?.talent, 64);
		if (!SLUG.test(talent) || (catalog && !catalog.talents.has(talent))) throw new Error(`Member ${i + 1} references a missing talent: ${String(m?.talent)}`);
		const memberId = claimMemberId(talent, used);
		const label = text(m?.name, 40);
		return { talent, id: memberId, ...(label ? { name: label } : {}) };
	});
	const leadIndex = Number.isInteger(input?.lead) ? input.lead : members.findIndex((m) => m.id === input?.lead);
	const doc = { name, ...(text(input?.description, 400) ? { description: text(input.description, 400) } : {}), lead: (members[leadIndex] ?? members[0]).id, members };
	const yaml = stringify(doc, { lineWidth: 0 });
	const team = parseTeam(yaml, `team ${id}`); // validate first, then write
	const dir = join(userRoot, 'teams', id);
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, 'team.yml'), yaml, 'utf8');
	return { id, source: 'user', dir, ...team };
}

/** Delete a user team (only under the user root). */
export function deleteTeam(userRoot, id) {
	if (typeof id !== 'string' || !SLUG.test(id)) throw new Error('Invalid team id');
	rmSync(join(userRoot, 'teams', id), { recursive: true, force: true });
}

/**
 * Project member → talent draft ("save as talent"): carries its current role, duty, personality (including growth from retrospection), model, and skill names;
 * no notes, sessions, or tasks — those are this member's own history. duty is determined by the caller and passed in.
 */
export function talentFromMember(member, duty) {
	const config = member?.config ?? {};
	const provider = text(config.provider, 80);
	const model = text(config.model, 160);
	return {
		name: text(member?.name, 40),
		role: text(member?.role, 40),
		duty: DUTIES.includes(duty) ? duty : 'executor',
		category: '',
		tags: [],
		personality: text(member?.personality, 2000),
		model: provider || model ? { provider, model, reasoningEffort: text(config.reasoningEffort, 20) } : null,
		avatar: member?.avatar ?? null,
		skills: (Array.isArray(member?.skills) ? member.skills : []).map((s) => text(String(s), 64)).filter((s) => SKILL_NAME.test(s)),
	};
}

/** List installable skills: each talent's bundled skills in the current catalog (name + source talent), for "install from existing". */
export function listInstallableSkills(catalog) {
	const out = [];
	for (const t of catalog.talents.values()) {
		for (const name of t.skills) {
			if (existsSync(talentSkillPath(t.dir, name))) out.push({ name, talent: t.id, talentName: t.name, source: t.source });
		}
	}
	return out.sort((a, b) => a.name.localeCompare(b.name) || a.talent.localeCompare(b.talent));
}
