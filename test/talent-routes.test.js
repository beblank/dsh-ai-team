// Talent market step 2, 2a: HTTP routes for creating a custom talent and installing skills (an in-process server hits the real endpoints).
// Covers creating a talent in the user root, installing skills (written / forked from bundled), the read-only guard, fallback ids for non-Latin names, and validation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { apply } from '../index.js';
import { ProjectRegistry } from '../lib/host/project-registry.js';

function makeCtx(routes) {
	return {
		effect(fn) { fn(); },
		on() { return () => {}; },
		get(id) {
			if (id === 'connection') return { requestRejection: () => undefined };
			if (id === 'webServer') return { register(route) { routes.push(route); return () => {}; } };
			if (id === 'permissionPresets') return { catalog: () => ({ defaultPreset: 'danger-full-access', options: [], defaultOptions: [] }), resolve: () => ({ sandbox: 'danger-full-access', approval: 'never' }), set: () => {} };
			if (id === 'sandboxPolicy') return { defaultMode: 'danger-full-access', overrideOf: () => 'danger-full-access' };
			return undefined;
		},
	};
}

test('talent market 2a: create a custom talent, install a written skill and a forked one', async (t) => {
	const routes = [];
	const root = await mkdtemp(join(tmpdir(), 'ai-team-talent-'));
	const prevHome = process.env.DSH_HOME;
	const prevProfile = process.env.DSH_PROFILE;
	process.env.DSH_HOME = root;
	process.env.DSH_PROFILE = 'talent';
	const consoleErrors = [];
	const realError = console.error; const realWarn = console.warn;
	console.error = (...a) => consoleErrors.push(a.map(String).join(' '));
	console.warn = (...a) => consoleErrors.push(a.map(String).join(' '));
	let server = null;
	t.after(async () => {
		console.error = realError; console.warn = realWarn;
		if (server) await new Promise((r) => server.close(r));
		if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome;
		if (prevProfile === undefined) delete process.env.DSH_PROFILE; else process.env.DSH_PROFILE = prevProfile;
		await rm(root, { recursive: true, force: true });
	});

	apply(makeCtx(routes));
	server = createServer((req, res) => routes[0].handler(req, res));
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	const base = `http://127.0.0.1:${server.address().port}`;
	const get = async (path) => { const r = await fetch(base + path, { headers: { accept: 'application/json' } }); return { status: r.status, body: await r.json().catch(() => null) }; };
	const post = async (path, body) => { const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => null) }; };

	// 1. Create a custom talent (explicit Latin id): it lands in the user root, appears in the market, and is marked user.
	// The client talentFormToBody splits tags into an array before POSTing; the server contract is an array.
	const created = await post('/ai-team/api/talents', { id: 'my-coach', name: 'Little Coach', role: 'Speaking Coach', duty: 'executor', category: 'Education', tags: ['English', 'Speaking'], personality: 'Practice with simple sentences; be encouraging.' });
	assert.equal(created.status, 200, JSON.stringify(created.body));
	assert.equal(created.body.talent.id, 'my-coach');
	assert.equal(created.body.talent.source, 'user');
	assert.equal(created.body.talent.duty, 'executor');
	assert.deepEqual(created.body.talent.tags, ['English', 'Speaking']);
	assert.ok(existsSync(join(root, 'ai-team', 'catalog', 'user', 'talents', 'my-coach', 'talent.yml')), 'talent.yml lands in the user root');
	const market = await get('/ai-team/api/talents');
	const mine = market.body.talents.find((x) => x.id === 'my-coach');
	assert.ok(mine && mine.source === 'user', 'the new talent enters the market');

	// 2. Install a written skill: talent.skills includes it, SKILL.md lands on disk, and the content reads back.
	const wrote = await post('/ai-team/api/talents/my-coach/skills', { name: 'speaking-drill', markdown: '---\nname: speaking-drill\n---\nSpeaking practice: demonstrate first, then correct pronunciation.' });
	assert.equal(wrote.status, 200, JSON.stringify(wrote.body));
	assert.deepEqual(wrote.body.talent.skills, ['speaking-drill']);
	const skFile = join(root, 'ai-team', 'catalog', 'user', 'talents', 'my-coach', 'skills', 'speaking-drill', 'SKILL.md');
	assert.ok(existsSync(skFile), 'SKILL.md written to disk');
	assert.match(readFileSync(skFile, 'utf8'), /demonstrate first, then correct pronunciation/);

	// 3. Fork a skill from a bundled talent (copywriter's copywriting): content matches the source.
	const srcContent = await get('/ai-team/api/skills-install/content?talent=copywriter&name=copywriting');
	assert.equal(srcContent.status, 200);
	assert.ok(srcContent.body.markdown.length > 0);
	const forked = await post('/ai-team/api/talents/my-coach/skills', { name: 'copywriting', fromTalent: 'copywriter', fromSkill: 'copywriting' });
	assert.equal(forked.status, 200, JSON.stringify(forked.body));
	assert.deepEqual(forked.body.talent.skills, ['speaking-drill', 'copywriting']);
	const forkedFile = join(root, 'ai-team', 'catalog', 'user', 'talents', 'my-coach', 'skills', 'copywriting', 'SKILL.md');
	assert.equal(readFileSync(forkedFile, 'utf8'), srcContent.body.markdown, 'forked content matches the source');

	// 4. Skills copyable from a talent have a body. A talent storing only DSH skill references can still be hired.
	const reference = await post('/ai-team/api/talents', { id: 'skill-reference', name: 'Skill pack user', role: 'Coach', skills: ['host-package'] });
	assert.equal(reference.status, 200, JSON.stringify(reference.body));
	assert.deepEqual(reference.body.talent.skills, ['host-package']);
	const install = await get('/ai-team/api/skills-install');
	const names = install.body.skills.map((s) => s.name);
	assert.ok(names.includes('copywriting'), 'list bundled skills');
	assert.ok(names.includes('speaking-drill'), 'list custom-talent skills');
	assert.ok(!names.includes('host-package'), 'DSH references have no talent body to copy');

	// 5. Read-only guard: installing a skill into a bundled talent is rejected (409 E_READONLY).
	const readonly = await post('/ai-team/api/talents/copywriter/skills', { name: 'x', markdown: 'y' });
	assert.equal(readonly.status, 409);
	assert.equal(readonly.body.error.code, 'E_READONLY');

	// 6. A name with no ASCII slug characters can still be created: when the derived id is empty, a fallback id is generated (non-empty, valid slug).
	const zh = await post('/ai-team/api/talents', { name: 'ñ', role: 'Tester', duty: 'qa' });
	assert.equal(zh.status, 200, JSON.stringify(zh.body));
	assert.match(zh.body.talent.id, /^[a-z0-9][a-z0-9-]*$/, 'the fallback id is a valid slug');

	// 7. Validation: empty name 400; an invalid duty is normalized to executor (parseTalent's duty validation fallback sits outside the write layer, so only the empty name is checked here).
	const empty = await post('/ai-team/api/talents', { name: '', role: 'x' });
	assert.equal(empty.status, 400);
	assert.equal(empty.body.error.code, 'E_INVALID_ARGUMENT');

	// 8. Delete the custom talent; bundled talents cannot be deleted (409).
	const del = await post('/ai-team/api/talents/delete', { id: 'my-coach' });
	assert.equal(del.status, 200);
	assert.ok(!existsSync(join(root, 'ai-team', 'catalog', 'user', 'talents', 'my-coach')), 'directory deleted');
	const delBundled = await post('/ai-team/api/talents/delete', { id: 'copywriter' });
	assert.equal(delBundled.status, 409);

	// 9. 2b save-as-talent: member draft (duty derived from identity, skills without a body marked) -> create talent -> copy skills via the member's skill-reading path.
	const pid = (await get('/ai-team/api/bootstrap')).body.project.id;
	const leadDraft = await get(`/ai-team/api/projects/${pid}/members/mem_lead/talent-draft`);
	assert.equal(leadDraft.status, 200);
	assert.equal(leadDraft.body.draft.duty, 'lead', 'the project lead is recognized as lead by identity');
	const ghostAdded = await post(`/ai-team/api/projects/${pid}/commands`, { type: 'member.skill', payload: { memberId: 'mem_maker', name: 'ghost-skill' } });
	assert.equal(ghostAdded.status, 200, JSON.stringify(ghostAdded.body));
	const draft = (await get(`/ai-team/api/projects/${pid}/members/mem_maker/talent-draft`)).body.draft;
	assert.equal(draft.duty, 'executor');
	assert.deepEqual(draft.skills, [{ name: 'delivery-checklist', found: true }, { name: 'ghost-skill', found: false }]);
	const saved = await post('/ai-team/api/talents', { name: draft.name, role: draft.role, duty: draft.duty, personality: draft.personality });
	assert.equal(saved.status, 200, JSON.stringify(saved.body));
	const savedId = saved.body.talent.id;
	assert.equal(saved.body.talent.personality, draft.personality, 'personality is carried over verbatim');
	const copied = await post(`/ai-team/api/talents/${savedId}/skills`, { name: 'delivery-checklist', fromProject: pid, fromMember: 'mem_maker' });
	assert.equal(copied.status, 200, JSON.stringify(copied.body));
	const original = await get('/ai-team/api/skills-install/content?talent=executor&name=delivery-checklist');
	assert.equal(readFileSync(join(root, 'ai-team', 'catalog', 'user', 'talents', savedId, 'skills', 'delivery-checklist', 'SKILL.md'), 'utf8'), original.body.markdown, 'the copied file is exactly what the member reads');
	const ghost = await post(`/ai-team/api/talents/${savedId}/skills`, { name: 'ghost-skill', fromProject: pid, fromMember: 'mem_maker' });
	assert.equal(ghost.status, 400, 'a skill without a body is not installed');
	assert.equal((await get(`/ai-team/api/projects/${pid}/members/mem_nope/talent-draft`)).status, 404);

	// 10. Creating never silently overwrites: the same id again gets a numeric suffix; clashing with a bundled id also gets a suffix; only explicit overwrite rewrites.
	const dup1 = await post('/ai-team/api/talents', { id: 'dup', name: 'A', role: 'r' });
	const dup2 = await post('/ai-team/api/talents', { id: 'dup', name: 'B', role: 'r' });
	assert.deepEqual([dup1.body.talent.id, dup2.body.talent.id], ['dup', 'dup-2']);
	assert.equal((await post('/ai-team/api/talents', { name: 'editor', role: 'Editor' })).body.talent.id, 'editor-2', 'does not shadow the bundled editor');
	const over = await post('/ai-team/api/talents', { id: 'dup', name: 'A2', role: 'r', overwrite: true });
	assert.deepEqual([over.body.talent.id, over.body.talent.name], ['dup', 'A2']);

	// 11. 2d team building: the default team comes first in the list; pick talents to create a team (hiring the same talent twice auto-dedupes member ids; lead is by index).
	const teams = await get('/ai-team/api/teams');
	assert.equal(teams.status, 200);
	assert.equal(teams.body.teams[0].id, 'default');
	assert.equal(teams.body.defaultTeam, 'default');
	assert.ok(teams.body.teams.some((x) => x.id === 'science' && x.source === 'bundled' && !x.broken));
	const team = await post('/ai-team/api/teams', { name: 'speaking', description: 'Speaking coaching group', members: [{ talent: 'executor' }, { talent: 'executor', name: 'Qinglan II' }, { talent: 'qa-acceptor' }], lead: 2 });
	assert.equal(team.status, 200, JSON.stringify(team.body));
	assert.equal(team.body.team.id, 'speaking');
	assert.equal(team.body.team.source, 'user');
	assert.deepEqual(team.body.team.members.map((m) => [m.id, m.name]), [['mem_executor', 'Qinglan'], ['mem_executor_2', 'Qinglan II'], ['mem_qa_acceptor', 'Baiyan']]);
	assert.equal(team.body.team.lead, 'mem_qa_acceptor');
	assert.ok(existsSync(join(root, 'ai-team', 'catalog', 'user', 'teams', 'speaking', 'team.yml')));
	assert.equal((await post('/ai-team/api/teams', { name: 'speaking', members: [{ talent: 'executor' }] })).body.team.id, 'speaking-2', 'a new name clash gets a numeric suffix');
	assert.equal((await post('/ai-team/api/teams', { name: 'science', members: [{ talent: 'executor' }] })).body.team.id, 'science-2', 'does not shadow the bundled team');
	assert.equal((await post('/ai-team/api/teams', { name: 'bad', members: [{ talent: 'nobody' }] })).status, 400, 'referencing a nonexistent talent is rejected');
	assert.equal((await post('/ai-team/api/teams', { name: 'empty', members: [] })).status, 400, 'an empty team is rejected');

	// 12. Team selection when creating a project: seed members from the team and the lead becomes the project lead; a nonexistent team is 400.
	const ws = await mkdtemp(join(tmpdir(), 'ai-team-talent-ws-'));
	t.after(() => rm(ws, { recursive: true, force: true }));
	const create = { type: 'project.create', correlationId:'project-retry', payload: { name: 'Speaking project', workspacePath: ws, team: 'speaking' } };
	const submit = (command=create) => post(`/ai-team/api/projects/${pid}/commands`, command);
	const [proj, concurrent] = await Promise.all([submit(),submit()]);
	assert.equal(proj.status, 200, JSON.stringify(proj.body));
	const newId = proj.body.project.id;
	assert.equal(concurrent.body.project.id,newId,'concurrent retries share a single roster');
	assert.equal((await submit()).body.project.id,newId,'replaying a lost receipt cannot create a second project');
	assert.equal((await submit({...create,payload:{...create.payload,team:'science'}})).status,409,'a changed payload must not reuse a receipt');
	const newBoot = (await get(`/ai-team/api/bootstrap?project=${newId}`)).body;
	assert.equal(newBoot.projects.filter(project=>project.name===create.payload.name).length,1);
	assert.ok(newBoot.projects.every(project=>!Object.hasOwn(project,'creationReceipt')));
	const registry=ProjectRegistry.load(join(root,'ai-team','talent'));
	const receipt=registry.projects.find(project=>project.id===newId)?.creationReceipt;
	assert.ok(receipt?.key && receipt.fingerprint);
	assert.equal(registry.findCreation(receipt.key).id,newId,'the persisted receipt survives a registry reload');
	assert.deepEqual(newBoot.agents.map((a) => [a.id, a.team, a.talent]).sort(), [['mem_executor', 'speaking', 'executor'], ['mem_executor_2', 'speaking', 'executor'], ['mem_qa_acceptor', 'speaking', 'qa-acceptor']]);
	assert.equal(newBoot.project.owner, 'mem_qa_acceptor');
	const sci = await post(`/ai-team/api/projects/${pid}/commands`, { type: 'project.create', payload: { name: 'Research project', workspacePath: ws, team: 'science' } });
	assert.equal(sci.status, 200);
	const sciAgents = (await get(`/ai-team/api/bootstrap?project=${sci.body.project.id}`)).body.agents;
	assert.ok(sciAgents.length > 0 && sciAgents.every((a) => a.team === 'science'), 'bundled research teams can also be selected directly');
	assert.equal((await post(`/ai-team/api/projects/${pid}/commands`, { type: 'project.create', payload: { name: 'x', workspacePath: ws, team: 'no-such' } })).status, 400);
	// Without a team selection, the default team is still used.
	const plainProj = await post(`/ai-team/api/projects/${pid}/commands`, { type: 'project.create', payload: { name: 'Regular project', workspacePath: ws } });
	assert.ok((await get(`/ai-team/api/bootstrap?project=${plainProj.body.project.id}`)).body.agents.every((a) => a.team === 'default'));

	// 13. Delete team: user teams can be deleted, bundled teams are 409.
	assert.equal((await post('/ai-team/api/teams/delete', { id: 'speaking-2' })).status, 200);
	assert.equal((await post('/ai-team/api/teams/delete', { id: 'science' })).status, 409);

	// 14. 2c fork: copy a bundled talent into an editable same-id copy under the user root (with skills/), marked forked in the list; forking again is 409; the copy can install skills; deleting it restores the bundled one.
	const forkRes = await post('/ai-team/api/talents/copywriter/fork', {});
	assert.equal(forkRes.status, 200, JSON.stringify(forkRes.body));
	assert.deepEqual([forkRes.body.forked, forkRes.body.talent.source, forkRes.body.talent.forked], [true, 'user', true]);
	const userCopy = join(root, 'ai-team', 'catalog', 'user', 'talents', 'copywriter');
	assert.ok(existsSync(join(userCopy, 'talent.yml')) && existsSync(join(userCopy, 'skills', 'copywriting', 'SKILL.md')));
	assert.equal((await post('/ai-team/api/talents/copywriter/fork', {})).status, 409);
	assert.equal((await post('/ai-team/api/talents/copywriter/skills', { name: 'hooks', markdown: '---\nname: hooks\ndescription: t\n---\nWrite the hook first\n' })).status, 200, 'the copy can install skills');
	assert.equal((await post('/ai-team/api/talents/nobody/fork', {})).status, 404);
	assert.equal((await post('/ai-team/api/talents/delete', { id: 'copywriter' })).status, 200);
	const restored = (await get('/ai-team/api/talents')).body.talents.find((x) => x.id === 'copywriter');
	assert.deepEqual([restored.source, restored.forked], ['bundled', false], 'deleting the copy restores the bundled talent');

	// 15. 2c skill evolution: if the member's skill is in a bundled talent -> fork the talent first so the skill lands in a writable copy; message the member through the two SkillOpt steps.
	const evolve = await post(`/ai-team/api/projects/${pid}/members/mem_maker/skills/evolve`, { name: 'delivery-checklist' });
	assert.equal(evolve.status, 200, JSON.stringify(evolve.body));
	assert.equal(evolve.body.forked, true);
	assert.equal(evolve.body.talent, 'executor');
	const userSkill = join(root, 'ai-team', 'catalog', 'user', 'talents', 'executor', 'skills', 'delivery-checklist', 'SKILL.md');
	assert.equal(evolve.body.skillPath, userSkill, 'the user copy is modified, not the bundled file in the plugin');
	assert.ok(existsSync(userSkill));
	const again = await post(`/ai-team/api/projects/${pid}/members/mem_maker/skills/evolve`, { name: 'delivery-checklist' });
	assert.deepEqual([again.body.forked, again.body.skillPath], [false, userSkill], 'the second time uses the existing copy directly');
	const ledgerHits = [];
	const walk = async (dir) => { for (const e of await readdir(dir, { withFileTypes: true })) { const f = join(dir, e.name); if (e.isDirectory()) await walk(f); else if (/\.jsonl$/.test(e.name) && (await readFile(f, 'utf8')).includes('skillopt_optimize (skillPath=')) ledgerHits.push(f); } };
	await walk(root);
	assert.ok(ledgerHits.length > 0, 'the direct message entered the ledger');
	assert.equal((await post(`/ai-team/api/projects/${pid}/members/mem_maker/skills/evolve`, { name: 'ai-team-core' })).status, 400, 'role procedures cannot evolve here');
	assert.equal((await post(`/ai-team/api/projects/${pid}/members/mem_nope/skills/evolve`, { name: 'x' })).status, 404);

	// The trimmed test shell does not wire the tool registry, so SkillOpt registration logs an environment notice — unrelated to this test; filter it out.
	const faults = consoleErrors.filter((line) => !line.includes('SkillOpt tools not registered'));
	assert.deepEqual(faults, [], 'no runtime console.error/warn: ' + faults.join(' | '));
});
