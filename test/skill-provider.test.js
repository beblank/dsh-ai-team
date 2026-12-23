import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFileSkillProvider, installFileSkillProvider, pickProjectForCwd } from '../lib/runtime/skill-provider.js';

test('file skill provider discovers user and project skills', async (t) => {
	const root = mkdtempSync(join(tmpdir(), 'ai-team-skills-'));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const home = join(root, 'home');
	const cwd = join(root, 'project');
	mkdirSync(join(home, 'skills', 'alpha'), { recursive: true });
	mkdirSync(join(home, 'skills', 'huashu-nuwa'), { recursive: true });
	mkdirSync(join(cwd, '.dsh', 'skills', 'beta'), { recursive: true });
	writeFileSync(join(home, 'skills', 'alpha', 'SKILL.md'), '---\nname: alpha\ndescription: Alpha skill\nwhenToUse: use alpha\n---\n# alpha\n');
	writeFileSync(join(home, 'skills', 'huashu-nuwa', 'SKILL.md'), '---\nname: huashu-nuwa\ndescription: excluded\n---\n');
	writeFileSync(join(cwd, '.dsh', 'skills', 'beta', 'SKILL.md'), '---\nname: beta\ndescription: Beta skill\n---\n# beta\n');
	const provider = createFileSkillProvider({ dshHome: home, projectCwd: cwd });
	const list = await provider.list({ cwd });
	assert.deepEqual(list.map((skill) => skill.name), ['alpha', 'beta']);
	const loaded = await provider.get(list[1]);
	assert.match(loaded.content, /# beta/);
	assert.equal(loaded.source, 'project-dsh');
});

test('explicit cwd isolates projects, chooses the local version and keeps package resources', async (t) => {
	const root = mkdtempSync(join(tmpdir(), 'ai-team-skills-'));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const startup = join(root, 'startup');
	const workspace = join(root, 'workspace');
	const home = join(root, 'home');
	const startupSkills = join(startup, '.dsh', 'skills');
	const workspaceSkills = join(workspace, '.dsh', 'skills');
	const personal = join(home, 'skills');
	for (const [folder, name, content] of [
		[startupSkills, 'startup-only', 'startup'], [startupSkills, 'shared', 'startup'],
		[personal, 'shared', 'personal'], [workspaceSkills, 'shared', 'workspace'], [personal, 'personal-only', 'personal'],
	]) {
		mkdirSync(folder, { recursive: true });
		writeFileSync(join(folder, `${name}.md`), `---\nname: ${name}\ndescription: ${content}\n---\n${content}\n`, 'utf8');
	}
	const pack = join(workspaceSkills, 'package-skill');
	mkdirSync(join(pack, 'references'), { recursive: true });
	writeFileSync(join(pack, 'SKILL.md'), '---\nname: package-skill\ndescription: resources\n---\nRead `references/steps.md`\n', 'utf8');
	writeFileSync(join(pack, 'references', 'steps.md'), 'package resource', 'utf8');
	const provider = createFileSkillProvider({ projectCwd: startup, dshHome: home });
	const fromWorkspace = await provider.list({ cwd: workspace });
	assert.deepEqual(fromWorkspace.map((skill) => skill.name), ['package-skill', 'personal-only', 'shared']);
	assert.equal(fromWorkspace.find((skill) => skill.name === 'shared').description, 'workspace');
	assert.equal((await provider.list()).find((skill) => skill.name === 'shared').description, 'startup');
	const outside = await provider.list({ cwd: join(root, 'another-workspace') });
	assert.deepEqual(outside.map((skill) => skill.name), ['personal-only', 'shared']);
	assert.equal(outside.find((skill) => skill.name === 'shared').description, 'personal');
	const loaded = await provider.get(fromWorkspace.find((skill) => skill.name === 'package-skill'));
	assert.deepEqual(loaded.resourceBase, { kind: 'directory', path: pack });
	assert.equal(readFileSync(join(loaded.resourceBase.path, 'references', 'steps.md'), 'utf8'), 'package resource');
});

test('file skill provider rejects names the host registry would refuse', async (t) => {
	const root = mkdtempSync(join(tmpdir(), 'ai-team-skills-'));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const home = join(root, 'home');
	const cwd = join(root, 'project');
	// The host registry validates with `^[a-z0-9]+(?:-[a-z0-9]+)*$`; a trailing or
	// doubled hyphen passes a looser provider check but makes skills.snapshot throw.
	for (const [dir, name] of [['trailing-', 'trailing-'], ['double--dash', 'double--dash'], ['ok-one', 'ok-one']]) {
		mkdirSync(join(home, 'skills', dir), { recursive: true });
		writeFileSync(join(home, 'skills', dir, 'SKILL.md'), `---\nname: ${name}\ndescription: d\n---\n# ${name}\n`);
	}
	const provider = createFileSkillProvider({ dshHome: home, projectCwd: cwd });
	const list = await provider.list({ cwd });
	assert.deepEqual(list.map((skill) => skill.name), ['ok-one']);
});

test('file skill provider installs through the skills registry', () => {
	let registered = null;
	let invalidations = 0;
	let disposals = 0;
	const dispose = installFileSkillProvider({ registerProvider(factory) {
		registered = factory({ signal: new AbortController().signal, invalidate() { invalidations += 1; } });
		return () => { disposals += 1; };
	} }, {});
	assert.equal(registered.name, 'ai-team-files');
	assert.equal(typeof dispose, 'function');
	dispose.invalidate();
	dispose();
	assert.equal(invalidations, 1);
	assert.equal(disposals, 1);
});

test('file skill provider parses CRLF frontmatter (description on the last line)', async (t) => {
	const root = mkdtempSync(join(tmpdir(), 'ai-team-crlf-'));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const home = join(root, 'home');
	const cwd = join(root, 'project');
	mkdirSync(join(home, 'skills', 'crlf-skill'), { recursive: true });
	// Windows editors default to CRLF: `\r` is a JS line terminator, so `^...$` cannot cross it,
	// and the last line (often description) fails to match entirely, causing the skill to be dropped as "missing description".
	const crlf = ['---', 'name: crlf-skill', 'description: CRLF skill description.', '---', '# body', ''].join('\r\n');
	writeFileSync(join(home, 'skills', 'crlf-skill', 'SKILL.md'), crlf, 'utf8');
	const provider = createFileSkillProvider({ dshHome: home, projectCwd: cwd });
	const list = await provider.list({ cwd });
	assert.deepEqual(list.map((skill) => skill.name), ['crlf-skill']);
	assert.equal(list[0].description, 'CRLF skill description.');
});

test('the skill tool path renders {{GOAL}} too, resolving the project from cwd', async (t) => {
	// list() knows its cwd, while get() only knows the candidate — carry cwd with the candidate, then look up the project goal,
	// so a member loading through the skill tool never sees the literal placeholder.
	const dir = mkdtempSync(join(tmpdir(), 'aiteam-skill-provider-'));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const bundle = join(dir, 'skills', 'demo');
	mkdirSync(bundle, { recursive: true });
	writeFileSync(join(bundle, 'SKILL.md'), '---\nname: demo\ndescription: d\n---\nAnchor: {{GOAL}}\n', 'utf8');

	const provider = createFileSkillProvider({
		bundledDir: dir,
		resolveVars: ({ cwd }) => ({ GOAL: cwd === 'E:/works/local' ? 'Turn neighborhood errands into a 4-week experiment' : '(unlinked)' }),
	});
	const candidates = await provider.list({ cwd: 'E:/works/local' });
	const demo = candidates.find((entry) => entry.name === 'demo');
	assert.ok(demo, 'the bundled skill should be discovered');
	const loaded = await provider.get(demo);
	assert.match(loaded.content, /Turn neighborhood errands into a 4-week experiment/);
	assert.doesNotMatch(loaded.content, /\{\{GOAL\}\}/);

	// With no cwd, fall back to projectCwd; if neither exists, let resolveVars decide.
	const plain = createFileSkillProvider({ bundledDir: dir });
	const plainCandidates = await plain.list();
	const plainDemo = plainCandidates.find((entry) => entry.name === 'demo');
	assert.match((await plain.get(plainDemo)).content, /\{\{GOAL\}\}/, 'keep the placeholder when no variables exist');
});

test('cwd resolves to the owning project, preferring the longest prefix', () => {
	const projects = [
		{ id: 'p1', name: 'One', goal: 'Goal one', workspacePath: 'E:/works/app' },
		{ id: 'p2', name: 'Two', goal: 'Goal two', workspacePath: 'E:/works/app/inner' },
	];
	assert.equal(pickProjectForCwd(projects, 'E:\\works\\app').goal, 'Goal one');
	assert.equal(pickProjectForCwd(projects, 'E:/works/app/inner/src').goal, 'Goal two', 'a subdirectory matches a more specific project');
	// Case and separator differences do not make different paths
	assert.equal(pickProjectForCwd(projects, 'e:/WORKS/APP').id, 'p1');
	// With only one project, use it even if cwd does not match (the most common single-project deployment)
	assert.equal(pickProjectForCwd([projects[0]], 'D:/elsewhere').id, 'p1');
	assert.equal(pickProjectForCwd([], 'E:/works/app'), undefined);
	assert.equal(pickProjectForCwd(projects, 'D:/elsewhere'), undefined);
});
