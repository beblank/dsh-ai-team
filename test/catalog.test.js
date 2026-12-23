import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLedger } from '../lib/ledger/writer.js';
import { TeamService } from '../lib/host/service.js';
import { seedDefaultRoster } from '../lib/host/default-roster.js';
import { catalogRoots, forkTalent, listTalents, listTeams, loadCatalog, matchTeamPresets, parseTalent, parseTeam, procedureText, resolveTeam, suggestTeamSupplements } from '../lib/domain/catalog.js';
import { findSkill, findSkillText, loadSkillContext } from '../lib/runtime/skill-loader.js';

// Talent market (2026-11-18): talent talents/<talent>/ -> team teams/<team>/ (references talents only) -> project members (ledger instances).
// Previously the default roster was a JS constant and the three role procedures sat in skills/ guessed from role text; roster and prompts were scattered and teams could not be assembled freely.

const human = { kind: 'human', memberId: 'mem_human' };

test('preset matching keeps positive evidence, ambiguity, and unavailable templates distinct', () => {
	const catalog = loadCatalog();
	assert.deepEqual(matchTeamPresets(catalog, 'Organize the documentation and update README'), [
		{ id: 'docs', name: 'Documentation Team', terms: ['documentation', 'readme'] },
	]);
	assert.deepEqual(matchTeamPresets(catalog, 'No video editing; organize the knowledge base').map(({ id }) => id), ['docs']);
	assert.deepEqual(matchTeamPresets(catalog, 'Write a textbook and shoot a video').map(({ id }) => id).sort(), ['education', 'video']);
	assert.deepEqual(matchTeamPresets(catalog, 'Advance the work'), []);
	assert.deepEqual(matchTeamPresets(catalog, 'archive-readmebackup'), []);
	const docs = catalog.teams.get('docs');
	catalog.teams.set('docs', { ...docs, source: 'official' });
	assert.equal(matchTeamPresets(catalog, 'Organize documentation')[0].id, 'docs');
	catalog.teams.set('docs', { ...docs, source: 'user' });
	assert.deepEqual(matchTeamPresets(catalog, 'Organize documentation'), []);
	catalog.teams.set('docs', docs);
	catalog.talents.delete(docs.members[0].talent);
	assert.deepEqual(matchTeamPresets(catalog, 'Organize documentation'), []);
});

test('roster supplements fill only the requested gap with distinct goal evidence', () => {
	const catalog = loadCatalog();
	const docs = resolveTeam(catalog, 'docs');
	const review = 'Organize the interface documentation, do an interaction experience review';
	const six = suggestTeamSupplements(catalog, docs, review, 6);
	assert.deepEqual(six.added.map(({ member, terms }) => [member.talent.id, terms]), [['ux-designer', ['Experience', 'Interaction']]]);
	assert.equal(six.preset.team.lead, docs.team.lead);
	assert.deepEqual(six.preset.team.members.slice(0, -1), docs.team.members);
	assert.equal(docs.team.members.length, 5);
	assert.equal(six.preset.team.members.length, 6);
	for (const goal of ['Organize the interface documentation', 'Organize the interface documentation, no interaction experience review needed']) {
		assert.deepEqual(suggestTeamSupplements(catalog, docs, goal, 6).added, []);
	}
	for (const size of [null, 4, 5, 7]) {
		assert.equal(suggestTeamSupplements(catalog, docs, review, size).preset, docs);
	}
	const education = resolveTeam(catalog, 'education');
	assert.deepEqual(suggestTeamSupplements(catalog, education, 'do an interaction experience review', 7).suggestions, [], 'UX is already covered');
	const independent = `${review} and independent acceptance`;
	assert.equal(suggestTeamSupplements(catalog, docs, independent, 6).suggestions.length, 2);
	assert.deepEqual(suggestTeamSupplements(catalog, docs, independent, 6).added, []);
	assert.equal(suggestTeamSupplements(catalog, docs, independent, 7).added.length, 2);
	for (const id of ['qa-acceptor', 'ux-designer']) {
		catalog.talents.set(id, { ...catalog.talents.get(id), tags: ['Demo'] });
	}
	const shared = suggestTeamSupplements(catalog, docs, 'Organize the interface documentation and complete the demo', 7);
	assert.equal(shared.suggestions.length, 2);
	assert.equal(shared.preset, docs, 'a shared phrase is not two independent requirements');
});

async function put(root, rel, body) {
	const path = join(root, rel);
	await mkdir(join(path, '..'), { recursive: true });
	await writeFile(path, body);
}
const skillMd = (name, body) => `---\nname: ${name}\ndescription: test\n---\n${body}\n`;
async function withUser(run) {
	const home = await mkdtemp(join(tmpdir(), 'ai-team-catalog-'));
	try {
		const user = join(home, 'ai-team', 'catalog', 'user');
		await run({ home, user, catalog: (diag) => loadCatalog({ roots: catalogRoots({ dshHome: home }), diag }) });
	} finally {
		await rm(home, { recursive: true, force: true });
	}
}

test('the bundled default team picks six talents from the market and keeps the shipped ids, names and duties', () => {
	const preset = resolveTeam(loadCatalog());
	assert.deepEqual([preset.id, preset.source, preset.team.lead], ['default', 'bundled', 'mem_lead']);
	assert.deepEqual(preset.team.members.map((m) => [m.id, m.name, m.role, m.duty, m.talent.id]), [
		['mem_lead', 'Moyuan', 'PMO Lead', 'lead', 'pmo-lead'],
		['mem_maker', 'Qinglan', 'Executor', 'executor', 'executor'],
		['mem_check', 'Baiyan', 'QA Acceptor', 'qa', 'qa-acceptor'],
		['mem_coder', 'Xuance', 'Engineer', 'executor', 'engineer'],
		['mem_ux', 'Zhiwei', 'UX Designer', 'executor', 'ux-designer'],
		['mem_biz', 'Guanlan', 'Business Analyst', 'executor', 'biz-analyst'],
	]);
	assert.ok(preset.team.members.every((m) => m.personality.length > 10 && /^\d+\.\d+\.\d+$/.test(m.talent.version)));
	assert.match(procedureText(preset, 'lead'), /Delivery Scheduling/);
	assert.match(procedureText(preset, 'qa'), /AI Team QA member/);
	assert.match(procedureText(preset, 'executor'), /AI Team executor member/);
	// The talent market also has roles outside the default team that can be hired.
	const market = listTalents(loadCatalog());
	assert.ok(market.length >= 10);
	assert.ok(market.some((t) => t.id === 'code-reviewer' && t.duty === 'qa'));
	assert.ok(market.every((t) => t.source === 'bundled' && t.name && t.role && t.category && t.description));
});

test('the bundled reverse-engineering team seeds seven RE talents, each with its own skill and the right duty', () => {
	const c = loadCatalog();
	const rev = resolveTeam(c, 'reverse');
	assert.deepEqual([rev.id, rev.source, rev.team.lead], ['reverse', 'bundled', 'mem_re_lead']);
	assert.deepEqual(rev.team.members.map((m) => [m.talent.id, m.duty, m.skills]), [
		['re-lead', 'lead', []],
		['binary-analyst', 'executor', ['static-analysis']],
		['dynamic-debugger', 'executor', ['dynamic-debugging']],
		['deobfuscator', 'executor', ['deobfuscation']],
		['mobile-re', 'executor', ['mobile-re']],
		['algo-reimplementer', 'executor', ['reimplementation']],
		['re-verifier', 'qa', ['behavior-diff']],
	]);
	// Without its own procedures, fall back to the three built-in default-team procedures.
	assert.match(procedureText(rev, 'lead'), /Delivery Scheduling/);
	assert.match(procedureText(rev, 'executor'), /AI Team executor member/);
	// RE talents are all in the talent market, categorized as Reverse Engineering.
	const re = listTalents(c).filter((t) => t.category === 'Reverse Engineering');
	assert.equal(re.length, 7);
	assert.ok(re.every((t) => t.description && t.personality));
});

test('talent.yml and team.yml are validated with messages that name the field', () => {
	assert.throws(() => parseTalent('role: x', 'a.yml'), /name must not be empty/);
	assert.throws(() => parseTalent('name: A\nrole: B\nduty: boss'), /only accepts lead \/ qa \/ executor/);
	assert.throws(() => parseTalent('name: A\nrole: B\nversion: v2'), /version must look like 1\.2\.3/);
	assert.throws(() => parseTalent('name: A\nrole: B\nskills: [../x]'), /is not a valid skill name/);
	assert.throws(() => parseTalent('name: [', 'a.yml'), /failed to parse YAML/);
	assert.throws(() => parseTeam('members: []'), /members needs at least one member/);
	assert.throws(() => parseTeam('members:\n  - { talent: Bad_Id }'), /talent must be a talent id/);
	assert.throws(() => parseTeam('members:\n  - { talent: dev }\n  - { talent: dev }'), /id is duplicated: mem_dev \(give each its own id when hiring the same talent twice\)/);
	assert.throws(() => parseTeam('lead: mem_x\nmembers:\n  - { talent: dev }'), /lead "mem_x" is not among the members ids/);
	assert.throws(() => parseTeam('procedures: { boss: x }\nmembers:\n  - { talent: dev }'), /procedures\.boss is not a duty/);
	const team = parseTeam('members:\n  - { talent: dev-ops }\n  - { talent: dev-ops, id: mem_ops2, name: Number Two }');
	assert.deepEqual([team.lead, team.members.map((m) => m.id), team.procedures.lead], ['mem_dev_ops', ['mem_dev_ops', 'mem_ops2'], 'ai-team-core']);
});

test('user talents and teams override bundled ones by id; broken files are skipped with a .fail row', async () => {
	await withUser(async ({ user, catalog }) => {
		await put(user, 'talents/engineer/talent.yml', 'name: Ama\nrole: Full-stack\nversion: 2.0.0\n');
		await put(user, 'talents/broken/talent.yml', 'name: [');
		await put(user, 'teams/duo/team.yml', 'members:\n  - { talent: engineer }\n  - { talent: nobody }\n');
		const rows = [];
		const diag = { append: (row) => rows.push(row) };
		const c = catalog(diag);
		assert.deepEqual([c.talents.get('engineer').name, c.talents.get('engineer').source, c.talents.get('executor').source], ['Ama', 'user', 'bundled']);
		assert.equal(c.talents.has('broken'), false);
		// A team references a nonexistent talent -> fall back to the default team.
		assert.equal(resolveTeam(c, 'duo', { diag }).id, 'default');
		assert.equal(resolveTeam(c, '../etc', { diag }).id, 'default');
		assert.deepEqual(rows.map((row) => row.ev), ['catalog.load.fail', 'catalog.team.fail', 'catalog.team.fail']);
		assert.match(rows[0].message, /failed to parse YAML/);
	});
});

test("a member gets its team's procedure for its duty and finds skills in its talent folder first", async () => {
	await withUser(async ({ user, catalog }) => {
		await put(user, 'talents/research-assistant/talent.yml', 'name: Research Assistant\nrole: Research Assistant\nduty: executor\nskills: [paper-review]\n');
		await put(user, 'talents/research-assistant/skills/paper-review/SKILL.md', skillMd('paper-review', 'Review checklist: methods, data, reproducibility.'));
		await put(user, 'talents/pi/talent.yml', 'name: Advisor\nrole: Advisor\nduty: lead\n');
		await put(user, 'teams/lab/team.yml', 'procedures: { executor: lab-exec }\nmembers:\n  - { talent: pi }\n  - { talent: research-assistant }\n');
		await put(user, 'teams/lab/skills/lab-exec/SKILL.md', skillMd('lab-exec', 'You are the research assistant of the lab group: check the literature before acting.'));
		const c = catalog();
		const preset = resolveTeam(c, 'lab');
		const ra = preset.team.members[1];
		assert.deepEqual([ra.id, ra.skills, ra.talent], ['mem_research_assistant', ['paper-review'], { id: 'research-assistant', version: '1.0.0', source: 'user' }]);
		const text = await loadSkillContext({ id: ra.id, role: ra.role, duty: ra.duty, skills: ra.skills }, [c.talents.get('research-assistant').dir], { vars: {}, ownerId: 'mem_pi', preset });
		assert.match(text, /research assistant of the lab group/);
		assert.match(text, /### paper-review\n[\s\S]*Review checklist/);
		// Procedures not supplied by the team fall back to built-in ones; an explicit duty beats role text.
		assert.match(await loadSkillContext({ id: 'mem_pi', role: 'Advisor', duty: 'lead' }, [], { vars: {}, preset }), /Delivery Scheduling/);
		assert.match(await loadSkillContext({ id: 'mem_x', role: 'Quality Inspector', duty: 'qa' }, [], { vars: {}, preset }), /AI Team QA member/);
	});
});

async function withProject(run) {
	const root = await mkdtemp(join(tmpdir(), 'ai-team-seed-'));
	const ledger = openLedger({ dir: join(root, 'ledger'), projectId: 'prj_s', fsync: false });
	try {
		const service = new TeamService({ ledger });
		await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'mem_human', name: 'You', kind: 'human' } });
		await service.dispatch({ type: 'project.create', actor: human, payload: { id: 'prj_s', name: 'S', ownerId: 'mem_human', workspacePath: root } });
		await run(service, root);
	} finally {
		ledger.close();
		await rm(root, { recursive: true, force: true });
	}
}

test('a new Project is seeded from the chosen team: members remember team, talent@version, duty and skills', async () => {
	await withProject(async (service, root) => {
		await put(root, 'ai-team/catalog/user/talents/dev/talent.yml', 'name: Ama\nrole: Engineer\nduty: executor\nversion: 1.2.0\nskills: [tdd]\npersonality: Write tests first\n');
		await put(root, 'ai-team/catalog/user/teams/duo/team.yml', 'lead: mem_pm\nmembers:\n  - { talent: dev }\n  - { talent: pmo-lead, id: mem_pm, name: Ace }\n');
		const preset = resolveTeam(loadCatalog({ roots: catalogRoots({ dshHome: root }) }), 'duo');
		assert.deepEqual(await seedDefaultRoster(service, 'prj_s', { preset }), { seeded: true, members: ['mem_dev', 'mem_pm'], renamed: [] });
		const dev = service.state.members.mem_dev;
		assert.deepEqual([dev.team, dev.talent, dev.talentVersion, dev.duty, dev.skills, dev.personality], ['duo', 'dev', '1.2.0', 'executor', ['tdd'], 'Write tests first']);
		const pm = service.state.members.mem_pm;
		assert.deepEqual([pm.name, pm.role, pm.talent, pm.duty], ['Ace', 'PMO Lead', 'pmo-lead', 'lead']);
		assert.equal(service.state.projects.prj_s.ownerMemberId, 'mem_pm');
		// Hiring info also enters the member view (to label source and version in the UI).
		const boot = service.bootstrap('prj_s');
		const view = [...(boot.agents ?? []), ...(boot.members ?? [])].find((m) => m.id === 'mem_dev');
		assert.deepEqual([view.talent, view.talentVersion, view.duty], ['dev', '1.2.0', 'executor']);
	});
});

test('an existing Project is left alone by a user team; only the bundled team back-fills missing roles', async () => {
	await withProject(async (service, root) => {
		await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'mem_lead', name: 'Moyuan', role: 'PMO Lead', kind: 'agent' } });
		assert.deepEqual([service.state.members.mem_lead.team, service.state.members.mem_lead.talent], [null, null]);
		await put(root, 'ai-team/catalog/user/teams/duo/team.yml', 'members:\n  - { talent: engineer }\n');
		const custom = resolveTeam(loadCatalog({ roots: catalogRoots({ dshHome: root }) }), 'duo');
		assert.deepEqual(await seedDefaultRoster(service, 'prj_s', { preset: custom }), { seeded: false, members: [], renamed: [] });
		const bundled = await seedDefaultRoster(service, 'prj_s');
		assert.deepEqual(bundled.members, ['mem_maker', 'mem_check', 'mem_coder', 'mem_ux', 'mem_biz']);
		assert.deepEqual([service.state.members.mem_check.duty, service.state.members.mem_check.talent], ['qa', 'qa-acceptor']);
	});
});

test('2d: back-fill only runs for the bundled default team on default-team projects; another bundled team never stuffs existing projects', async () => {
	// Since 0.4.124 there is more than one bundled team: after switching the setting to science and restarting, the old logic (only checking source === 'bundled')
	// stuffed Qiyuan, Liyan, ... into every existing project.
	await withProject(async (service) => {
		await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'mem_lead', name: 'Moyuan', role: 'PMO Lead', kind: 'agent' } });
		const science = resolveTeam(loadCatalog(), 'science');
		assert.equal(science.source, 'bundled');
		assert.deepEqual(await seedDefaultRoster(service, 'prj_s', { preset: science }), { seeded: false, members: [], renamed: [] });
		assert.equal(Object.values(service.state.members).filter((m) => m.kind === 'agent').length, 1, 'science team members were not stuffed into old projects');
	});
	// A project created with science opens on the default team after restart: do not back-fill default-team roles.
	await withProject(async (service) => {
		assert.equal((await seedDefaultRoster(service, 'prj_s', { preset: resolveTeam(loadCatalog(), 'science') })).seeded, true);
		const before = Object.keys(service.state.members).length;
		assert.deepEqual((await seedDefaultRoster(service, 'prj_s')).members, [], 'a science project is not back-filled with UX/business');
		assert.equal(Object.keys(service.state.members).length, before);
	});
});

test('hiring from the market through member.add records the talent and duty; a bad duty is refused', async () => {
	await withProject(async (service) => {
		const { member } = await service.dispatch({ type: 'member.add', actor: human, payload: { name: 'Pingshenguan', role: 'Reviewer', kind: 'agent', talent: 'code-reviewer', talentVersion: '1.0.0', duty: 'qa' } });
		assert.deepEqual([service.state.members[member.id].talent, service.state.members[member.id].talentVersion, service.state.members[member.id].duty], ['code-reviewer', '1.0.0', 'qa']);
		await assert.rejects(service.dispatch({ type: 'member.add', actor: human, payload: { name: 'X', kind: 'agent', duty: 'boss' } }), /duty must be one of/);
	});
});

test('2b: uniqueTalentId never reuses a taken id; talentFromMember carries role, duty, personality, model and skills but not notes', async () => {
	const { uniqueTalentId, talentFromMember } = await import('../lib/domain/catalog.js');
	const catalog = { talents: new Map([['coach', {}], ['coach-2', {}], ['editor', {}]]) };
	assert.equal(uniqueTalentId(catalog, 'fresh'), 'fresh');
	assert.equal(uniqueTalentId(catalog, 'coach'), 'coach-3');
	assert.equal(uniqueTalentId(catalog, 'editor'), 'editor-2');
	assert.equal(uniqueTalentId(catalog, 'Bad Id'), '');
	const member = { name: 'Qinglan', role: 'Executor', personality: 'Deliver first, then report', notes: ['Private experience'], skills: ['delivery-checklist', '../etc', 'ok.v2'], config: { provider: 'qwen', model: 'q-max', reasoningEffort: 'high' } };
	assert.deepEqual(talentFromMember(member, 'qa'), { name: 'Qinglan', role: 'Executor', duty: 'qa', category: '', tags: [], personality: 'Deliver first, then report', model: { provider: 'qwen', model: 'q-max', reasoningEffort: 'high' }, avatar: null, skills: ['delivery-checklist', 'ok.v2'] });
	assert.equal(talentFromMember({ name: 'x' }, 'boss').duty, 'executor');
	assert.equal(talentFromMember({ name: 'x' }, 'lead').model, null);
});

test('2c: forkTalent copies a bundled talent with its skills into the user root under the same id; it shadows the bundled one and never overwrites an existing copy', async () => {
	await withUser(async ({ user, catalog }) => {
		const bundled = catalog().talents.get('executor');
		assert.equal(bundled.source, 'bundled');
		const first = forkTalent(user, bundled);
		assert.deepEqual(first, { forked: true, dir: join(user, 'talents', 'executor') });
		const copy = catalog().talents.get('executor');
		assert.deepEqual([copy.source, copy.version, copy.skills], ['user', bundled.version, bundled.skills]);
		assert.equal(listTalents(catalog()).find((x) => x.id === 'executor').forked, true);
		assert.equal(listTalents(catalog()).find((x) => x.id === 'editor').forked, false);
		// An edited copy is not overwritten by a second fork.
		await put(user, 'talents/executor/skills/delivery-checklist/SKILL.md', skillMd('delivery-checklist', 'Evolved version'));
		assert.equal(forkTalent(user, bundled).forked, false);
		assert.match(await findSkillText([copy.dir], 'delivery-checklist'), /Evolved version/);
		// findSkill reports the matching root and path: the first match wins.
		const hit = await findSkill([copy.dir, bundled.dir], 'delivery-checklist');
		assert.deepEqual([hit.root, hit.path, hit.name], [copy.dir, join(copy.dir, 'skills', 'delivery-checklist', 'SKILL.md'), 'delivery-checklist']);
		assert.equal(await findSkill([copy.dir], '../etc'), null);
	});
});

test('listTeams gives each member the talent description, category and skills for the new-project member cards', () => {
	const team = listTeams(loadCatalog()).find((x) => x.id === 'default');
	const maker = team.members.find((m) => m.id === 'mem_maker');
	assert.equal(maker.talent, 'executor');
	assert.ok(maker.description.length > 0);
	assert.ok(maker.skills.includes('delivery-checklist'));
	assert.equal(typeof maker.category, 'string');
});
