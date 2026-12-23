import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { listTalents, loadCatalog } from '../lib/domain/catalog.js';

// Talent market (2026-11-18): the first page of the "Add member" dialog picks a talent and prefills the form. client.js is a single browser file,
// so the pure functions are unit-tested via the <member-copy> marker (the same source the UI uses), with data from the real bundled talents.
const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
const between = (tag) => source.slice(source.indexOf(`// <${tag}>`), source.indexOf(`// </${tag}>`));
const market = vm.runInNewContext(`${between('member-copy')}\n({ hireTalentDraft, filterTalents, blankTalentForm, talentFormToBody, talentCreatorInit, teamDraftToBody, teamMembersLine })`);
const hostSkills = vm.runInNewContext(`${between('host-skill-import')}\n({ hostSkillCatalogPath, skillImportKind, skillPackRequest })`, {
	URLSearchParams,
	TextEncoder,
	FileReader: class {
		readAsDataURL(file) {
			this.result = 'data:application/octet-stream;base64,' + file.bytes.toString('base64');
			this.onload();
		}
	},
});
const plain = (value) => JSON.parse(JSON.stringify(value));
const talents = listTalents(loadCatalog());

// Run the real components' interaction callbacks; the search panel and workspace wiring are covered in client.render.test.js.
function entryViews() {
	const names = ['ProjectList', 'ProjectRow', 'Onboarding', 'TeamPreview', 'TalentMarket'];
	const components = names.map(name => {
		const start = source.indexOf('function ' + name + '(');
		return source.slice(start, source.indexOf('\n\t\t}', start) + 4);
	});
	return vm.runInNewContext(between('form-controls') + '\n' + components.join('\n') + '\n({' + names.join(',') + '})', {
		...market, React: { Fragment:'fragment' },
		h:(type,props,...children)=>({type:typeof type==='string'?type:type.name,props:props??{},children:children.flat().filter(Boolean)}),
		cx:(...classes)=>classes.filter(Boolean).join(' '), withIco:(_,text)=>text, Ico:'Ico', TalentInfo:'TalentInfo',
		tf:(t,key,params)=>t(key)+':'+Object.values(params).join(','),
	});
}
const t = key=>key;
const nodes = root => typeof root==='object' && root ? [root,...root.children.flatMap(nodes)] : [];

test('the project list reuses the find entry, the keyboard selects a paused project, and archived projects stay separate', () => {
	const { ProjectList, ProjectRow } = entryViews();
	const projects = Array.from({length:7}, (_,i)=>({id:i,name:'project-'+i}));
	projects[3].runState = 'stopped';
	const archived = [{id:'a',name:'archive',archived:true}];
	let selected;
	const render = ()=>nodes(ProjectList({t,projects,archived,activeId:3,onProject:item=>{ selected=item; },onFindOpen:()=>{ selected='find'; }}));
	render().find(node=>node.props['data-find-open']).props.onClick();
	assert.equal(selected,'find');
	const rows = render().filter(node=>node.type==='ProjectRow');
	assert.equal(rows.at(-1).props.project.id,'a');
	const item = ProjectRow(rows[3].props);
	assert.equal(item.props['aria-selected'],true);
	assert.match(JSON.stringify(item),/statePaused/);
	item.props.onKeyDown({key:'Enter',preventDefault(){}});
	assert.equal(selected,projects[3]);
	assert.equal(render().filter(node=>node.type==='ProjectRow').length,8);
	assert.equal(nodes(ProjectList({t,projects:[],archived:[]})).some(node=>node.type==='button'),false);
});

test('on first entry only valid AI members are counted; once ready, the team entry and draft example are reused', () => {
	const { Onboarding, TeamPreview } = entryViews();
	const agents = [{kind:'human'},{status:'retired'}];
	const actions = [];
	const render = project=>nodes(Onboarding({t,project,agents,onSetWorkspace:()=>actions.push('folder'),onTeam:()=>actions.push('team'),
		onAddAgent:()=>actions.push('add'),onExample:()=>actions.push('draft')}));
	render({}).filter(n=>n.type==='button').forEach(button=>button.props.onClick());
	agents.push({id:'active',name:'Qinglan',status:'idle'});
	const ready = render({workspacePath:'sample'});
	ready.filter(n=>n.type==='button').forEach(button=>button.props.onClick());
	assert.deepEqual(actions,['folder','add','draft','team','draft']);
	assert.ok(ready.some(n=>n.children.includes('obTeamReady:1')));
	const cards = nodes(TeamPreview({t,team:{name:'Team',lead:'active',members:agents.slice(2)}})).filter(n=>n.type==='TalentInfo');
	assert.equal(cards.length,1);
	assert.equal(cards[0].props.lead,true);
});

test('the talent market filters a stale category, Enter in search does not submit, real talents are hired, and filters reset at once', () => {
	const { TalentMarket } = entryViews();
	let query='architect',category='stale-category',hired,prevented=false;
	const render = ()=>nodes(TalentMarket({t,talents,query,category,onQuery:q=>{ query=q; },onCategory:c=>{ category=c; },onHire:item=>{ hired=item; }}));
	const page = render();
	assert.equal(page.filter(n=>n.type==='TalentInfo').length,1);
	page.find(n=>n.type==='input').props.onKeyDown({key:'Enter',preventDefault(){ prevented=true; }});
	assert.equal(prevented,true);
	page.find(n=>n.children.includes('talentHire')).props.onClick();
	assert.equal(hired,talents.find(item=>item.id==='architect'));
	page.find(n=>n.children.includes('talentReset')).props.onClick();
	assert.deepEqual([query,category],['','']);
	assert.equal(render().filter(n=>n.type==='TalentInfo').length,talents.length);
});

test('hiring a talent prefills the add-member draft with role, duty, personality, skills and the talent@version', () => {
	const reviewer = talents.find((talent) => talent.id === 'code-reviewer');
	const draft = plain(market.hireTalentDraft(reviewer, ['Moyuan', 'Xuance']));
	assert.deepEqual([draft.name, draft.role, draft.duty, draft.talent, draft.preset, draft.maxTokens], ['Pingshenguan', 'Reviewer', 'qa', { id: 'code-reviewer', version: '1.1.0' }, 'standard', null]);
	assert.equal(draft.personality, reviewer.personality);
	// If the name is taken, append a number; the recommended model comes with the draft.
	const again = plain(market.hireTalentDraft({ ...reviewer, skills: ['diff-scan', ''], model: { provider: 'qwen', model: 'q-max', reasoningEffort: 'high' } }, ['Pingshenguan', 'Pingshenguan2']));
	assert.deepEqual([again.name, again.sourceName, again.skills, again.provider, again.model, again.reasoningEffort], ['Pingshenguan3', 'Pingshenguan', ['diff-scan'], 'qwen', 'q-max', 'high']);
});

test('the market filters by category and by a keyword over name, role, tags, description and skills', () => {
	const ids = (list) => plain(list).map((talent) => talent.id).sort();
	assert.equal(market.filterTalents(talents, '', '').length, talents.length);
	const quality = ids(market.filterTalents(talents, '', 'Quality'));
	assert.ok(['code-reviewer', 'qa-acceptor', 'security-auditor'].every((id) => quality.includes(id)));
	assert.ok(quality.every((id) => talents.find((t) => t.id === id).category === 'Quality'));
	assert.deepEqual(ids(market.filterTalents(talents, 'architecture', '')), ['architect']);
	assert.deepEqual(ids(market.filterTalents(talents, 'ux-research', '')), ['ux-designer']);
	assert.deepEqual(ids(market.filterTalents([{ id: 'x', name: 'X', skills: ['Paper-Review'] }], 'paper', '')), ['x']);
	assert.deepEqual(plain(market.filterTalents(null, 'a', '')), []);
});

test('new-talent form -> POST body: tags split on commas/ideographic commas/whitespace, only three duties are accepted, fields are trimmed', () => {
	assert.deepEqual(plain(market.blankTalentForm()), { name: '', role: '', duty: 'executor', category: '', tags: '', personality: '', avatar: { gender: 'male', age: 'youth', race: 'asian' } });
	const body = plain(market.talentFormToBody({ name: '  Little Coach ', role: ' Speaking Coach ', duty: 'qa', category: 'Education', tags: 'English, Speaking, Listening  Writing', personality: ' Be encouraging ' }));
	assert.deepEqual(body, { name: 'Little Coach', role: 'Speaking Coach', duty: 'qa', category: 'Education', tags: ['English', 'Speaking', 'Listening', 'Writing'], personality: 'Be encouraging' });
	// Invalid duties fall back to executor; an empty form is safe.
	assert.equal(plain(market.talentFormToBody({ name: 'x', duty: 'boss' })).duty, 'executor');
	assert.deepEqual(plain(market.talentFormToBody({})), { name: '', role: '', duty: 'executor', category: '', tags: [], personality: '' });
});

test('save-as-talent keeps DSH references, stages skills copied from the member, and lists missing skills separately', () => {
	const init = plain(market.talentCreatorInit({ projectId: 'prj_a', memberId: 'mem_x', draft: { name: 'Qinglan', role: 'Executor', duty: 'executor', tags: ['a', 'b'], personality: 'p', model: { provider: 'qwen', model: 'q', reasoningEffort: '' }, skills: [{ name: 'delivery-checklist', found: true }, { name: 'dsh-workflow', found: true, host: true }, { name: 'ghost', found: false }] } }));
	assert.deepEqual(init.form, { name: 'Qinglan', role: 'Executor', duty: 'executor', category: '', tags: 'a, b', personality: 'p', avatar: { gender: 'male', age: 'youth', race: 'asian' } });
	assert.deepEqual(init.pending, [{ name: 'delivery-checklist', kind: 'member', fromProject: 'prj_a', fromMember: 'mem_x' }, { name: 'dsh-workflow', kind: 'host' }]);
	assert.deepEqual(init.missing, ['ghost']);
	assert.equal(init.model.provider, 'qwen');
	assert.equal(init.sourceName, 'Qinglan');
	const bare = plain(market.talentCreatorInit({ projectId: 'p', memberId: 'm', draft: { name: 'x', duty: 'boss' } }));
	assert.deepEqual([bare.form.duty, bare.pending, bare.missing, bare.model], ['executor', [], [], null]);
});

test('the DSH skill catalog queries by the talent personal scope or the member project scope', () => {
	assert.equal(hostSkills.hostSkillCatalogPath(), '/ai-team/api/host-skills');
	const member = new URL(hostSkills.hostSkillCatalogPath('project-a', 'member-Qinglan'), 'http://localhost');
	assert.equal(member.pathname, '/ai-team/api/host-skills');
	assert.deepEqual(Object.fromEntries(member.searchParams), { project: 'project-a', member: 'member-Qinglan' });
});

test('the unified import entry selects Markdown or a full skill pack by format', () => {
	assert.equal(hostSkills.skillImportKind({ name: 'SKILL.MD' }), 'markdown');
	assert.equal(hostSkills.skillImportKind({ name: 'notes.txt', type: 'text/plain' }), 'markdown');
	assert.equal(hostSkills.skillImportKind({ name: 'review.ZIP' }), 'archive');
	assert.equal(hostSkills.skillImportKind({ name: 'review.skill', type: 'text/plain' }), 'archive');
	assert.equal(hostSkills.skillImportKind({ name: 'manual.pdf', type: 'application/pdf' }), null);
});

test('a full skill pack keeps relative paths and raw bytes, and .skill keeps the ZIP upload payload', async () => {
	const main = Buffer.from('---\nname: review\n---\n');
	const ref = Buffer.from([0, 1, 2, 255]);
	const payload = await hostSkills.skillPackRequest('folder', [
		{ webkitRelativePath: 'review/SKILL.md', size: main.length, bytes: main },
		{ webkitRelativePath: 'review/references/sample.bin', size: ref.length, bytes: ref },
	]);
	assert.deepEqual(JSON.parse(payload), { files: [
		{ path: 'review/SKILL.md', contentBase64: main.toString('base64') },
		{ path: 'review/references/sample.bin', contentBase64: ref.toString('base64') },
	] });
	const archive = [{ name: 'review.skill', size: ref.length, bytes: ref }];
	assert.deepEqual(JSON.parse(await hostSkills.skillPackRequest('archive', archive)), { zipBase64: ref.toString('base64') });
});

test('skill pack preflight rejects unsupported formats and payloads over the JSON size limit before reading files', async () => {
	await assert.rejects(hostSkills.skillPackRequest('archive', [{ name: 'SKILL.md' }]), /tcHostArchiveType/);
	await assert.rejects(hostSkills.skillPackRequest('folder', [{ name: 'SKILL.md' }]), /tcHostFolderType/);
	await assert.rejects(hostSkills.skillPackRequest('archive', [{ name: 'big.zip', size: 48 * 1024 * 1024 }]), /tcHostPackLarge/);
});

test('team draft -> POST body: only talent ids and changed names are sent, an out-of-range lead falls back to the first; the member summary stars the lead', () => {
	const body = plain(market.teamDraftToBody({ name: ' Speaking Team ', description: ' Speaking practice ', members: [{ talent: 'executor', name: '' }, { talent: 'executor', name: ' Qinglan II ' }, { talent: '' }, { talent: 'qa-acceptor' }], lead: 2 }));
	assert.deepEqual(body, { name: 'Speaking Team', description: 'Speaking practice', members: [{ talent: 'executor' }, { talent: 'executor', name: 'Qinglan II' }, { talent: 'qa-acceptor' }], lead: 2 });
	assert.equal(plain(market.teamDraftToBody({ name: 'x', members: [{ talent: 'a' }], lead: 5 })).lead, 0);
	assert.deepEqual(plain(market.teamDraftToBody(null)), { name: '', description: '', members: [], lead: 0 });
	assert.equal(market.teamMembersLine({ lead: 'mem_b', members: [{ id: 'mem_a', name: 'Qinglan', role: 'Executor' }, { id: 'mem_b', name: 'Baiyan', role: 'QA Acceptor' }] }), 'Qinglan·Executor, ★Baiyan·QA Acceptor');
	assert.equal(market.teamMembersLine(null), '');
});
