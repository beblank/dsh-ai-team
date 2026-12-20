import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { listTalents, loadCatalog } from '../lib/domain/catalog.js';

// 人才市场（2026-11-18）：「添加成员」弹窗第一页挑人才预填表单。client.js 是浏览器单文件，
// 按 <member-copy> 标记取出纯函数单测（与界面用的是同一份源码），数据用真实的内置人才。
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

// 运行实际组件的交互回调，搜索面板与工作区联动另见 client.render.test.js。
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

test('项目目录复用查找入口，键盘选中暂停项目，归档项目保持独立', () => {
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

test('首次进入仅统计有效 AI，准备完毕后复用团队入口和草稿示例', () => {
	const { Onboarding, TeamPreview } = entryViews();
	const agents = [{kind:'human'},{status:'retired'}];
	const actions = [];
	const render = project=>nodes(Onboarding({t,project,agents,onSetWorkspace:()=>actions.push('folder'),onTeam:()=>actions.push('team'),
		onAddAgent:()=>actions.push('add'),onExample:()=>actions.push('draft')}));
	render({}).filter(n=>n.type==='button').forEach(button=>button.props.onClick());
	agents.push({id:'active',name:'青岚',status:'idle'});
	const ready = render({workspacePath:'sample'});
	ready.filter(n=>n.type==='button').forEach(button=>button.props.onClick());
	assert.deepEqual(actions,['folder','add','draft','team','draft']);
	assert.ok(ready.some(n=>n.children.includes('obTeamReady:1')));
	const cards = nodes(TeamPreview({t,team:{name:'团队',lead:'active',members:agents.slice(2)}})).filter(n=>n.type==='TalentInfo');
	assert.equal(cards.length,1);
	assert.equal(cards[0].props.lead,true);
});

test('人才市场过滤失效分类，搜索回车不提交，按真实人才招聘，可一次重置筛选', () => {
	const { TalentMarket } = entryViews();
	let query='架构',category='已失效',hired,prevented=false;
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
	const draft = plain(market.hireTalentDraft(reviewer, ['墨渊', '玄策']));
	assert.deepEqual([draft.name, draft.role, draft.duty, draft.talent, draft.preset, draft.maxTokens], ['评审官', '评审', 'qa', { id: 'code-reviewer', version: '1.1.0' }, 'standard', null]);
	assert.equal(draft.personality, reviewer.personality);
	// 名字已被占用时加序号；推荐模型随草稿带入。
	const again = plain(market.hireTalentDraft({ ...reviewer, skills: ['diff-scan', ''], model: { provider: 'qwen', model: 'q-max', reasoningEffort: 'high' } }, ['评审官', '评审官2']));
	assert.deepEqual([again.name, again.sourceName, again.skills, again.provider, again.model, again.reasoningEffort], ['评审官3', '评审官', ['diff-scan'], 'qwen', 'q-max', 'high']);
});

test('the market filters by category and by a keyword over name, role, tags, description and skills', () => {
	const ids = (list) => plain(list).map((talent) => talent.id).sort();
	assert.equal(market.filterTalents(talents, '', '').length, talents.length);
	const quality = ids(market.filterTalents(talents, '', '质量'));
	assert.ok(['code-reviewer', 'qa-acceptor', 'security-auditor'].every((id) => quality.includes(id)));
	assert.ok(quality.every((id) => talents.find((t) => t.id === id).category === '质量'));
	assert.deepEqual(ids(market.filterTalents(talents, '架构', '')), ['architect']);
	assert.deepEqual(ids(market.filterTalents(talents, 'ui', '')), ['ux-designer']);
	assert.deepEqual(ids(market.filterTalents([{ id: 'x', name: 'X', skills: ['Paper-Review'] }], 'paper', '')), ['x']);
	assert.deepEqual(plain(market.filterTalents(null, 'a', '')), []);
});

test('新建人才表单 → POST 体：标签按逗号/顿号/空白拆开，职责只认三种，字段 trim', () => {
	assert.deepEqual(plain(market.blankTalentForm()), { name: '', role: '', duty: 'executor', category: '', tags: '', personality: '', avatar: { gender: 'male', age: 'youth', race: 'asian' } });
	const body = plain(market.talentFormToBody({ name: '  小教练 ', role: ' 口语陪练 ', duty: 'qa', category: '教育', tags: '英语, 口语、听力  写作', personality: ' 多鼓励 ' }));
	assert.deepEqual(body, { name: '小教练', role: '口语陪练', duty: 'qa', category: '教育', tags: ['英语', '口语', '听力', '写作'], personality: '多鼓励' });
	// 非法职责兜底 executor；空表单安全。
	assert.equal(plain(market.talentFormToBody({ name: 'x', duty: 'boss' })).duty, 'executor');
	assert.deepEqual(plain(market.talentFormToBody({})), { name: '', role: '', duty: 'executor', category: '', tags: [], personality: '' });
});

test('存为人才保留 DSH 引用，暂存可从成员复制的技能，单列找不到的技能', () => {
	const init = plain(market.talentCreatorInit({ projectId: 'prj_a', memberId: 'mem_x', draft: { name: '青岚', role: '执行', duty: 'executor', tags: ['a', 'b'], personality: 'p', model: { provider: 'qwen', model: 'q', reasoningEffort: '' }, skills: [{ name: 'delivery-checklist', found: true }, { name: 'dsh-workflow', found: true, host: true }, { name: 'ghost', found: false }] } }));
	assert.deepEqual(init.form, { name: '青岚', role: '执行', duty: 'executor', category: '', tags: 'a, b', personality: 'p', avatar: { gender: 'male', age: 'youth', race: 'asian' } });
	assert.deepEqual(init.pending, [{ name: 'delivery-checklist', kind: 'member', fromProject: 'prj_a', fromMember: 'mem_x' }, { name: 'dsh-workflow', kind: 'host' }]);
	assert.deepEqual(init.missing, ['ghost']);
	assert.equal(init.model.provider, 'qwen');
	assert.equal(init.sourceName, '青岚');
	const bare = plain(market.talentCreatorInit({ projectId: 'p', memberId: 'm', draft: { name: 'x', duty: 'boss' } }));
	assert.deepEqual([bare.form.duty, bare.pending, bare.missing, bare.model], ['executor', [], [], null]);
});

test('DSH 技能选择按人才的个人范围或成员的项目范围查询', () => {
	assert.equal(hostSkills.hostSkillCatalogPath(), '/ai-team/api/host-skills');
	const member = new URL(hostSkills.hostSkillCatalogPath('project-a', 'member-青岚'), 'http://localhost');
	assert.equal(member.pathname, '/ai-team/api/host-skills');
	assert.deepEqual(Object.fromEntries(member.searchParams), { project: 'project-a', member: 'member-青岚' });
});

test('统一导入文件入口按格式选择 Markdown 或完整技能包', () => {
	assert.equal(hostSkills.skillImportKind({ name: 'SKILL.MD' }), 'markdown');
	assert.equal(hostSkills.skillImportKind({ name: 'notes.txt', type: 'text/plain' }), 'markdown');
	assert.equal(hostSkills.skillImportKind({ name: 'review.ZIP' }), 'archive');
	assert.equal(hostSkills.skillImportKind({ name: 'review.skill', type: 'text/plain' }), 'archive');
	assert.equal(hostSkills.skillImportKind({ name: 'manual.pdf', type: 'application/pdf' }), null);
});

test('完整技能包保留文件夹内的相对路径和原始字节，.skill 沿用 ZIP 上传载荷', async () => {
	const main = Buffer.from('---\nname: review\n---\n');
	const ref = Buffer.from([0, 1, 2, 255]);
	const payload = await hostSkills.skillPackRequest('folder', [
		{ webkitRelativePath: 'review/SKILL.md', size: main.length, bytes: main },
		{ webkitRelativePath: 'review/references/示例.bin', size: ref.length, bytes: ref },
	]);
	assert.deepEqual(JSON.parse(payload), { files: [
		{ path: 'review/SKILL.md', contentBase64: main.toString('base64') },
		{ path: 'review/references/示例.bin', contentBase64: ref.toString('base64') },
	] });
	const archive = [{ name: 'review.skill', size: ref.length, bytes: ref }];
	assert.deepEqual(JSON.parse(await hostSkills.skillPackRequest('archive', archive)), { zipBase64: ref.toString('base64') });
});

test('技能包预检在读取文件前拒绝不支持的格式和超过 JSON 大小限制的载荷', async () => {
	await assert.rejects(hostSkills.skillPackRequest('archive', [{ name: 'SKILL.md' }]), /tcHostArchiveType/);
	await assert.rejects(hostSkills.skillPackRequest('folder', [{ name: 'SKILL.md' }]), /tcHostFolderType/);
	await assert.rejects(hostSkills.skillPackRequest('archive', [{ name: 'big.zip', size: 48 * 1024 * 1024 }]), /tcHostPackLarge/);
});

test('组队草稿 → POST 体：只带人才 id 与改过的名字，负责人越界退回第一位；成员摘要给负责人打星', () => {
	const body = plain(market.teamDraftToBody({ name: ' 口语组 ', description: ' 陪练 ', members: [{ talent: 'executor', name: '' }, { talent: 'executor', name: ' 青岚二号 ' }, { talent: '' }, { talent: 'qa-acceptor' }], lead: 2 }));
	assert.deepEqual(body, { name: '口语组', description: '陪练', members: [{ talent: 'executor' }, { talent: 'executor', name: '青岚二号' }, { talent: 'qa-acceptor' }], lead: 2 });
	assert.equal(plain(market.teamDraftToBody({ name: 'x', members: [{ talent: 'a' }], lead: 5 })).lead, 0);
	assert.deepEqual(plain(market.teamDraftToBody(null)), { name: '', description: '', members: [], lead: 0 });
	assert.equal(market.teamMembersLine({ lead: 'mem_b', members: [{ id: 'mem_a', name: '青岚', role: '执行' }, { id: 'mem_b', name: '白砚', role: '验收' }] }), '青岚·执行、★白砚·验收');
	assert.equal(market.teamMembersLine(null), '');
});
