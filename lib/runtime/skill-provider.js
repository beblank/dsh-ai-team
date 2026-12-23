/**
 * Filesystem skill provider for DSH profiles that do not mount the desktop
 * marketplace's user-skill scanner. It exposes `<dshHome>/skills` and project
 * `.dsh/skills` / `.agents/skills` to the normal `skills` service, so members can
 * load installed skills through their own `skill` tool.
 *
 * Discovery parity with @deepseek-ai/dsh-skill-filesystem (README L36-56):
 * directory bundles `<name>/SKILL.md` and flat `<name>.md` files, required
 * kebab-case `name` + `description`, loose-boolean `disable-model-invocation`
 * / `user-invocable` keys, and the official rank order (project-dsh 100,
 * project-agents 200, user-dsh 400, bundled 600; lower rank wins a name).
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isScalar, parseDocument } from 'yaml';
import { isSkillExcluded } from './skill-policy.js';
import { renderSkillVars } from './skill-loader.js';
import { reportFail } from '../diaglog.js';

/**
 * Pick the project that owns the cwd from the project list (used to render variables such as `{{GOAL}}` to real values).
 *
 * The skill loader returns file content as-is, so `get()` does not know which project it belongs to; `list()` knows the cwd,
 * so pass it along with the candidate. Here we only match "cwd → project": exact first (ignoring case and
 * separator differences), then by prefix (so members working in project subdirectories also match), and finally use it directly when there is only one project.
 * 
 *
 * @param {Array<{id?: string, name?: string, goal?: string, workspacePath?: string}>} projects
 * @param {string} cwd
 * @returns {{id: string, name: string, goal: string}|undefined}
 */
export function pickProjectForCwd(projects, cwd) {
	const list = (Array.isArray(projects) ? projects : []).filter((project) => project !== null && typeof project === 'object');
	if (list.length === 0) return undefined;
	const normalize = (value) => String(value ?? '').trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
	const target = normalize(cwd);
	const shape = (project) => ({
		id: typeof project.id === 'string' ? project.id : '',
		name: typeof project.name === 'string' ? project.name : '',
		goal: typeof project.goal === 'string' ? project.goal.trim() : '',
	});
	if (target === '') return list.length === 1 ? shape(list[0]) : undefined;
	const withWorkspace = list.filter((project) => normalize(project.workspacePath) !== '');
	const exact = withWorkspace.find((project) => normalize(project.workspacePath) === target);
	if (exact !== undefined) return shape(exact);
	const prefix = withWorkspace
		.filter((project) => target.startsWith(normalize(project.workspacePath) + '/'))
		.sort((left, right) => normalize(right.workspacePath).length - normalize(left.workspacePath).length);
	if (prefix.length > 0) return shape(prefix[0]);
	return list.length === 1 ? shape(list[0]) : undefined;
}

export const MAX_SKILL_BODY_BYTES = 512 * 1024;

/** Official per-source ranks; a lower rank beats a higher one on name clash. */
const SOURCE_RANK = Object.freeze({
	'project-dsh': 100,
	'project-agents': 200,
	'user-dsh': 400,
	bundled: 600,
});

function parseFrontmatter(text) {
	if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
	if (!text.startsWith('---')) return {};
	const end = text.indexOf('\n---', 3);
	if (end < 0) return {};
	const header = text.slice(3, end);
	try {
		const document = parseDocument(header);
		if (document.errors.length > 0) throw document.errors[0];
		const parsed = document.toJS();
		if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
		for (const key of ['disable-model-invocation', 'user-invocable']) {
			if (!Object.hasOwn(parsed, key)) continue;
			const value = document.get(key, true);
			// The old local provider recognized only a bare boolean; YAML decoding must not quietly relax the policy of installed skills.
			if (!isScalar(value) || value.type !== 'PLAIN') parsed[key] = null;
		}
		return parsed;
	} catch {
		// Older local skills may contain unquoted colons. Keep recognizing files that already load.
	}
	// CRLF must be stripped right here: `\r` is a line terminator in JS, so `.$` cannot cross it,
	// and a last line with a trailing \r (common in Windows editors) fails to match entirely —
	// when description happens to be at the end, the whole skill is dropped as "missing description".
	const lines = header.split(/\r\n|\r|\n/);
	const fields = {};
	let key = null;
	for (const line of lines) {
		const match = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
		if (match) {
			key = match[1];
			fields[key] = match[2].trim();
			continue;
		}
		if (key !== null && /^\s+/.test(line)) {
			fields[key] = `${fields[key] ? fields[key] + ' ' : ''}${line.trim()}`;
		}
	}
	return fields;
}

function unquote(value) {
	const text = String(value ?? '').trim();
	return text.length >= 2 && ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'")))
		? text.slice(1, -1)
		: text;
}

/**
 * Official loose boolean syntax (skill-filesystem README L38): YAML booleans
 * plus case-insensitive true/false, yes/no, on/off, 1/0. `null` marks a
 * rejected spelling, which drops the whole skill instead of silently allowing
 * an interface.
 */
function parseLooseBoolean(value) {
	if (typeof value === 'boolean') return value;
	const text = String(value ?? '').trim().toLowerCase();
	if (['true', 'yes', 'on', '1'].includes(text)) return true;
	if (['false', 'no', 'off', '0'].includes(text)) return false;
	return null;
}

/** Resolve one invocation flag; returns null when the skill must be dropped. */
function invocationFlag(fields, key, inverted) {
	const raw = fields[key];
	if (raw === undefined) return true;
	const parsed = parseLooseBoolean(raw);
	if (parsed === null) return null;
	return inverted ? !parsed : parsed;
}

export function inspectFileSkill(text, fallbackName = '') {
	const fields = parseFrontmatter(text);
	const name = unquote(fields.name) || fallbackName;
	// Must match the host registry's SKILL_NAME exactly (`^[a-z0-9]+(?:-[a-z0-9]+)*$`):
	// a name we accept but the registry rejects makes `skills.snapshot` throw
	// "skill provider returned invalid skill name", which aborts every agent step.
	if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) return { name, problem: 'name-invalid' };
	if (isSkillExcluded(name)) return { name, problem: 'name-excluded' };
	const description = unquote(fields.description);
	if (description === '') return { name, problem: 'description-required' };
	const modelInvocable = invocationFlag(fields, 'disable-model-invocation', true);
	const userInvocable = invocationFlag(fields, 'user-invocable', false);
	if (modelInvocable === null || userInvocable === null) return { name, problem: 'invocation-not-boolean' };
	return {
		name,
		description,
		whenToUse: unquote(fields.whenToUse) || unquote(fields['when-to-use']) || undefined,
		invocation: { modelInvocable, userInvocable },
	};
}

function scanCandidate(file, fallbackName, source) {
	if (!existsSync(file)) return null;
	let text;
	try {
		if (statSync(file).size > MAX_SKILL_BODY_BYTES) return null;
		text = readFileSync(file, 'utf8');
	} catch {
		return null;
	}
	const metadata = inspectFileSkill(text, fallbackName);
	if (metadata.problem) {
		if (metadata.problem === 'description-required' || metadata.problem === 'invocation-not-boolean') {
			const message = metadata.problem === 'description-required' ? 'frontmatter description is required' : 'invocation flag is not a boolean';
			reportFail('skill.dropped.fail', { skill: metadata.name, file, reason: metadata.problem }, `[ai-team] skill "${metadata.name}" dropped: ${message}`);
		}
		return null;
	}
	return {
		...metadata,
		source,
		provider: 'ai-team-files',
		path: file,
		resourceBase: { kind: 'directory', path: dirname(file) },
		locator: file,
		rank: SOURCE_RANK[source] ?? 500,
	};
}

function scanRoot(root, source) {
	const candidates = [];
	if (!existsSync(root)) return candidates;
	let entries;
	try {
		entries = readdirSync(root, { withFileTypes: true });
	} catch {
		return candidates;
	}
	for (const entry of entries) {
		if (entry.name.startsWith('.')) continue;
		if (entry.isDirectory()) {
			const found = scanCandidate(join(root, entry.name, 'SKILL.md'), entry.name, source);
			if (found !== null) candidates.push(found);
			continue;
		}
		if (entry.isFile() && entry.name.endsWith('.md')) {
			const found = scanCandidate(join(root, entry.name), entry.name.replace(/\.md$/, ''), source);
			if (found !== null) candidates.push(found);
		}
	}
	return candidates;
}

export function createFileSkillProvider({ dshHome, projectCwd, bundledDir, resolveVars } = {}) {
	// Bundled last: the official rank order puts disk roots above the packaged
	// copy, so a user's own edit of a same-named skill wins (README L48-56).
	const globalRoots = [];
	if (dshHome) globalRoots.push([join(dshHome, 'skills'), 'user-dsh']);
	if (bundledDir) globalRoots.push([join(bundledDir, 'skills'), 'bundled']);
	return {
		name: 'ai-team-files',
		async list(options = {}) {
			const resolveCwd = typeof options.cwd === 'string' && options.cwd !== '' ? options.cwd : projectCwd;
			const projectRoots = resolveCwd
				? [
					[join(resolveCwd, '.dsh', 'skills'), 'project-dsh'],
					[join(resolveCwd, '.agents', 'skills'), 'project-agents'],
				]
				: [];
			const all = [];
			for (const [root, source] of [...projectRoots, ...globalRoots]) {
				for (const candidate of scanRoot(root, source)) all.push({ ...candidate, resolveCwd });
			}
			// Same-name clash: the lowest rank wins, mirroring the registry's
			// rank → provider-order → local-order adjudication.
			const byName = new Map();
			for (const candidate of all.sort((left, right) => left.rank - right.rank)) {
				if (!byName.has(candidate.name)) byName.set(candidate.name, candidate);
			}
			return [...byName.values()].sort((left, right) => left.name.localeCompare(right.name));
		},
		async get(candidate) {
			const file = candidate?.locator;
			if (typeof file !== 'string' || !existsSync(file)) return undefined;
			// A read failure must not let the rejection bubble into the skill tool: the host awaits skills.snapshot in agent/pre-step,
			// and one EACCES/EBUSY would interrupt that agent's entire turn.
			try {
				if (statSync(file).size > MAX_SKILL_BODY_BYTES) return undefined;
				const raw = readFileSync(file, 'utf8');
				// Skills are served verbatim from files, but placeholders like `{{GOAL}}` must be rendered before returning: a member loading a skill
				// on demand should not see the literal (same variables as activation injection).
				const vars = typeof resolveVars === 'function'
					? resolveVars({ cwd: candidate?.resolveCwd ?? projectCwd, candidate }) ?? {}
					: {};
				const content = renderSkillVars(raw, vars);
				return { ...candidate, content };
			} catch {
				return undefined;
			}
		},
	};
}

export function installFileSkillProvider(skills, options) {
	if (!skills || typeof skills.registerProvider !== 'function') return () => {};
	const provider = createFileSkillProvider(options);
	// Invalidation belongs to the SDK control the factory receives. The registered return value is only for unregistering.
	let providerControl;
	const registration = skills.registerProvider((control) => {
		providerControl = control;
		return provider;
	});
	const dispose = typeof registration === 'function' ? registration : () => registration?.dispose?.();
	const release = () => {
		try { dispose(); } catch { /* already disposed */ }
	};
	release.invalidate = () => providerControl?.invalidate?.();
	return release;
}
