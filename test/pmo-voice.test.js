import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLedger } from '../lib/ledger/writer.js';
import { TeamService } from '../lib/host/service.js';
import { createTeamTool } from '../lib/host/member-tools.js';
import { canDeliverWake, describeWake, planWakes } from '../lib/host/waker.js';
import { planDispatch, planIdleStaffing } from '../lib/host/pmo.js';
import { fold } from '../lib/ledger/fold.js';

// Core model: the PMO is the team's single voice to Human in the Main stream —
// it answers chat directly, announces the tasks it opens, and reports results
// back when a wave is done. Before this, members had no way to post to the Main
// stream at all, so "在吗" was forced into a Task and finished work never came
// back to the conversation (r08: Human only saw their own message).

const human = { kind: 'human', memberId: 'h1' };

async function withTeam(run) {
	const root = await mkdtemp(join(tmpdir(), 'ai-team-voice-'));
	const ledger = openLedger({ dir: join(root, 'ledger'), projectId: 'prj_v', fsync: false });
	const service = new TeamService({ ledger });
	try {
		await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'h1', name: 'Human', kind: 'human' } });
		await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'lead', name: '墨渊', kind: 'agent' } });
		await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'coder', name: '玄策', kind: 'agent' } });
		await service.dispatch({ type: 'member.bind', actor: human, payload: { memberId: 'lead', sessionId: 's-lead' } });
		await service.dispatch({ type: 'member.bind', actor: human, payload: { memberId: 'coder', sessionId: 's-coder' } });
		await service.dispatch({ type: 'project.create', actor: human, payload: { workspacePath: process.cwd(), name: 'V', ownerId: 'lead' } });
		const tool = createTeamTool({ getState: () => service.state, dispatch: (command) => service.dispatch(command) });
		const as = (sessionId) => ({ agent: { id: sessionId } });
		await run({ service, tool, as });
	} finally {
		ledger.close();
		await rm(root, { recursive: true, force: true });
	}
}

test('only the PMO speaks in the Main stream, as a milestone that never reads as a Human instruction', async () => {
	await withTeam(async ({ service, tool, as }) => {
		const said = await tool.execute({ action: 'say', body: '在的，有什么需要？' }, as('s-lead'));
		assert.equal(said.ok, true);
		const entry = service.state.stream.at(-1);
		assert.equal(entry.authorId, 'lead');
		assert.equal(entry.kind, 'milestone');
		assert.equal(entry.body, '在的，有什么需要？');

		const denied = await tool.execute({ action: 'say', body: '我也来说两句' }, as('s-coder'));
		assert.equal(denied.ok, false);
		assert.equal(denied.error.code, 'E_UNAUTHORIZED');

		// A PMO post must not wake the PMO as if Human had spoken.
		const plans = planWakes(service.state, { event: { type: 'stream/posted', payload: entry, seq: entry.seq } }, { agentId: 'lead' });
		assert.deepEqual(plans, []);
	});
});

test('执行清单期间允许重取原交办回执，拒绝无法建卡的新交办，收尾后再发送可开新清单', async () => {
	await withTeam(async ({service}) => {
		const command = (type, payload, correlationId) => service.dispatch({type, projectId:'prj_v', actor:human, payload, correlationId});
		const dispatch = key => command('stream.post', {body:'新任务：核验订单'}, key);
		const sent = await dispatch('quick-first');
		const plan = await command('project.plan', {goals:[{title:'订单',steps:[{title:'复核',assigneeId:'coder',resultDefinition:'完成核对'}]}]});
		assert.equal(service.bootstrap('prj_v').planOptions.active, true);
		assert.deepEqual(await dispatch('quick-first'), sent);
		await assert.rejects(dispatch('quick-second'), {code:'E_TASK_BLOCKED'});
		assert.equal(service.state.stream.length, 1);
		await command('stream.post', {body:'请补充中文样例'});
		assert.equal(service.state.goalPlanLocked, true);
		const [task] = plan.tasks;
		await command('task.cancel', {taskId:task.id, expectedRevision:task.revision, note:'本轮已结束'});
		assert.equal(service.bootstrap('prj_v').planOptions.active, false);
		await dispatch('quick-second');
		assert.equal(service.state.goalPlanLocked, false);
	});
});

test('开工整批列目标，验收前不越过焦点，返工与重放按原卡保留进度', async () => {
	await withTeam(async ({ service, tool, as }) => {
		const projectId = 'prj_v';
		const command = (type, payload) => service.dispatch({ type, projectId, actor: human, payload });
		const lead = args => tool.execute(args, as('s-lead'));
		const worker = args => tool.execute(args, as('s-coder'));
		const step = title => ({ title, assigneeId: 'coder', resultDefinition: '可核实的' + title });
		const plan = { action: 'plan', goals: [
			{ title: '抽样', steps: [step('列出处'), step('核数量')] },
			{ title: '复核', steps: [step('交报告')] },
		] };
		await command('project.pmo.update', { pmoAuto: false });
		await command('stream.post', { body: '先抽样再复核' });
		assert.equal((await lead({ action: 'create', ...step('绕过计划') })).error.code, 'E_INVALID_STATE');
		assert.equal((await worker(plan)).error.code, 'E_UNAUTHORIZED');
		const bad = structuredClone(plan);
		bad.goals[1].steps[0].assigneeId = 'missing';
		assert.equal((await lead(bad)).error.code, 'E_INVALID_ARGUMENT');
		assert.deepEqual(service.state.tasks, {});
		const before = service.ledger.events.length;
		const [result, retry] = await Promise.all([lead(plan), lead(plan)]);
		assert.equal(result.ok, true, JSON.stringify(result));
		assert.equal(retry.error.code, 'E_CONFLICT');
		assert.equal(service.ledger.events.length, before + 1);
		const [one, two, three] = result.tasks;
		assert.deepEqual(result.tasks.map(task => task.blockedBy), [[], [one.id], [two.id]]);
		const wakes = planWakes(service.state, { event: service.ledger.events.at(-1) });
		assert.ok(wakes.length && wakes.every(wake => wake.taskId === one.id));
		const progress = () => service.bootstrap(projectId).goalProgress;
		assert.equal(progress().focus, one.id);
		const pmoAdvice = { text: '核对原始样本。', why: '清单缺少出处。', revision: 1, basedOn: service.state.lastSeq };
		await service.recordWake('coder', { ok: false, taskId: one.id, reason: 'task_assigned', pmoAdvice });
		assert.equal(progress().goals[0].advice, undefined);
		await service.recordWake('coder', { ok: true, taskId: one.id, reason: 'task_assigned', pmoAdvice });
		assert.equal(fold(service.ledger.events).pmoAdvice.text, pmoAdvice.text);
		assert.equal(progress().goals[0].advice.why, pmoAdvice.why);
		assert.equal(progress().goals[1].blocker.detail, 2);
		assert.equal((await lead({ action: 'create', ...step('旁支') })).error.code, 'E_TASK_BLOCKED');
		assert.equal((await worker({ action: 'claim', taskId: two.id, expectedRevision: 1 })).error.code, 'E_TASK_BLOCKED');
		const idleTeam = { ...service.state, members: { ...service.state.members, spare: { id: 'spare', kind: 'agent', role: '开发' } } };
		assert.equal(planIdleStaffing(idleTeam, { now: Date.now(), inTurn: () => false }), null);
		for (const task of [one, two, three]) {
			const taskId = task.id;
			const claimed = await worker({ action: 'claim', taskId, expectedRevision: 1 });
			if (task === one) assert.equal(progress().goals[0].advice.text, pmoAdvice.text);
			const submit = expectedRevision => worker({ action: 'submit', taskId, expectedRevision, summary: '完成', evidence: ['proof.txt'] });
			let submitted = await submit(claimed.task.revision);
			assert.equal(progress().focus, taskId);
			if (task === one) {
				const changes = await command('task.request_changes', { taskId, expectedRevision: submitted.task.revision, note: '缺第一条出处' });
				assert.equal(progress().goals[0].blocker.detail, '缺第一条出处');
				assert.equal(progress().goals[0].advice, undefined);
				submitted = await submit(changes.task.revision);
			}
			await command('task.accept', { taskId, expectedRevision: submitted.task.revision });
			const event = { type: 'task/accepted', payload: { taskId }, seq: service.state.lastSeq };
			const next = planWakes(service.state, { event }).filter(wake => wake.reason === 'task_assigned');
			assert.deepEqual(next.map(wake => wake.taskId), progress().focus ? [progress().focus] : []);
			if (task === two) assert.equal(progress().completed, 1);
		}
		assert.equal(progress().focus, null);
		assert.equal(progress().completed, 2);
		assert.deepEqual(fold(service.ledger.events).tasks, service.state.tasks);
		assert.equal(fold(service.ledger.events).goalPlanLocked, true);
		await command('project.pmo.update', { pmoAuto: true });
		const event = { type: 'task/accepted', payload: { taskId: three.id }, seq: service.state.lastSeq };
		const report = planWakes(service.state, { event }).find(wake => wake.reason === 'wave_done');
		assert.match(report.prompt, /逐项汇报.*不要续开/);
		assert.equal((await service.pmoGate(projectId)).admitted, false);
		assert.equal((await lead(plan)).error.code, 'E_TASK_BLOCKED');
		assert.equal((await lead({ action: 'create', ...step('自发续开') })).error.code, 'E_TASK_BLOCKED');
		await command('stream.post', { body: '再抽一组' });
		assert.equal((await lead({ action: 'create', ...step('跳过第二轮清单') })).error.code, 'E_INVALID_STATE');
		assert.equal((await lead(plan)).ok, true);
		assert.equal(progress().goals.length, 4);
	});
});

test('目标编排按全局序号并行开工，显式前置验收即解锁，省略前置汇合全部分支', async () => {
	await withTeam(async ({service, tool, as}) => {
		const command = (type, payload, actor = human) => service.dispatch({type, projectId:'prj_v', actor, payload});
		await command('member.add', {id:'writer', name:'文案', kind:'agent'});
		const step = (title, assigneeId, after) => ({title, assigneeId, after, writeScopes:[title], resultDefinition:'交付'+title});
		const before = service.ledger.events.length;
		const result = await tool.execute({action:'plan', goals:[
			{title:'开发', steps:[step('接口','coder'), step('文档','writer',[])]},
			{title:'验证', steps:[step('接口测试','lead',[1,1]), step('联调','coder'), step('交付','lead')]},
		]}, as('s-lead'));
		assert.equal(result.ok, true, JSON.stringify(result));
		assert.equal(service.ledger.events.length, before + 1);
		const [api, docs, check, integrate] = result.tasks;
		assert.deepEqual(result.tasks.map(task => task.blockedBy), [[], [], [api.id], [docs.id,check.id], [integrate.id]]);
		const wakes = planWakes(service.state, {event:service.ledger.events.at(-1)});
		assert.deepEqual(wakes.map(wake => wake.taskId), [api.id,docs.id]);
		const act = (action, task, memberId) => command('task.'+action, {
			taskId:task.id, expectedRevision:service.state.tasks[task.id].revision,
			summary:'提交', evidence:['result.md'], note:'验收',
		}, memberId ? {kind:'agent', memberId} : human);
		await Promise.all([act('claim',api,'coder'), act('claim',docs,'writer')]);
		await act('submit',api,'coder');
		await assert.rejects(act('claim',check,'lead'), {code:'E_TASK_BLOCKED'});
		await act('accept',api);
		await act('claim',check,'lead');
		assert.equal(service.state.tasks[docs.id].status, 'in_progress');
		await act('submit',check,'lead');
		await act('accept',check);
		await assert.rejects(act('claim',integrate,'coder'), {code:'E_TASK_BLOCKED'});
		await act('submit',docs,'writer');
		await act('accept',docs);
		await act('claim',integrate,'coder');
		assert.deepEqual(fold(service.ledger.events).tasks, service.state.tasks);
	});
});

test('编排拒绝非法前置且整批不落账，同人和写入冲突只等待实际相关的分支', async () => {
	await withTeam(async ({service}) => {
		const command = (type, payload) => service.dispatch({type, projectId:'prj_v', actor:human, payload});
		for (const id of ['web','api']) await command('member.add',{id,name:id,kind:'agent'});
		const step = (title, assigneeId, scope, after) => ({title, assigneeId, writeScopes:[scope], resultDefinition:title, after});
		const plan = steps => command('project.plan', {goals:[{title:'功能联调', steps}]});
		const one = step('准备接口','coder','src/api/**');
		const before = service.ledger.events.length;
		for (const invalid of [null, '1', 1, [0], [-1], [1.5], ['1'], [2], [1,3]]) {
			await assert.rejects(plan([one, step('页面','web','web/',invalid)]), {code:'E_INVALID_ARGUMENT'});
		}
		assert.equal(service.ledger.events.length, before);
		assert.deepEqual(service.state.tasks,{});
		const {tasks} = await plan([one, step('页面','web','web/',[]), step('补全接口','api','SRC/API/user.js',[]),
			step('更新说明','coder','README.md',[]), step('串联','lead','web/app.js',[3]),
			step('核对','lead','checks',[]), step('验收','coder','test')]);
		const [a,b,c,d,e,f] = tasks;
		assert.deepEqual(tasks.map(task=>task.blockedBy), [[],[],[a.id],[a.id],[b.id,c.id],[e.id],[d.id,f.id]]);
	});
});

test('编排先检查规模与在岗状态，提交过大的流程或失效预览不留半条路径', async t => {
	await withTeam(async ({service})=>{
		const command = (type,payload) => service.dispatch({type,projectId:'prj_v',actor:human,payload});
		const options = () => service.bootstrap('prj_v').planOptions;
		const plan = steps => command('project.plan',{goals:[{title:'可验收的目标',steps}]});
		const step = {title:'记录复现步骤',assigneeId:'coder',resultDefinition:'给出操作和预期结果'};
		const { limits, assignees } = options();
		assert.deepEqual(assignees,['lead','coder']);
		const seq = service.state.lastSeq;
		await assert.rejects(plan(Array(limits.steps+1).fill(step)), /拆分流程/);
		await assert.rejects(plan(Array.from({length:8},(_,i)=>({...step,title:'步骤'+i,resultDefinition:'验'.repeat(limits.result)}))), /拆分流程/);
		// 来源引用在请求里只出现一次，但会随每张卡落盘。整批超限时不应进入逐卡暂存。
		const create = t.mock.method(TeamService.prototype, 'createTask');
		const goals = [{ title:'复验', steps:[step,{...step,title:'验证修复'}] }];
		const originRefs = ['evt_' + 'a'.repeat(limits.bytes / 2)];
		await assert.rejects(command('project.plan',{goals,originRefs}), /拆分流程/);
		assert.equal(create.mock.callCount(),0);
		assert.deepEqual(service.state.tasks,{});
		assert.equal(service.state.lastSeq,seq);
		await command('member.fail',{memberId:'coder',reason:'模型不可用'});
		assert.deepEqual(options().assignees,['lead']);
		await assert.rejects(plan([{...step,assigneeId:'lead'},step]), /暂不可用/);
		assert.equal(service.state.lastSeq,seq+1);
		assert.deepEqual(service.state.tasks,{});
	});
});

test('工作台手动编排只唤醒当前执行人，跨成员返工复验后再交接，重放保持收尾', async () => {
	await withTeam(async ({ service, tool, as }) => {
		const projectId = 'prj_v';
		const command = (type, payload) => service.dispatch({ type, projectId, actor: human, payload });
		await command('member.add', { id: 'qa', name: '白砚', role: '验收', kind: 'agent' });
		await command('member.bind', { memberId: 'qa', sessionId: 's-qa' });
		const steps = ['复现注册失败', '修复并测试', '汇总结果'].map((title, i) => ({
			title, resultDefinition: title, assigneeId: i === 1 ? 'coder' : 'lead',
		}));
		const plan = () => command('project.plan', { goals: [{ title: '注册', steps }] });
		const { tasks } = await plan();
		const seq = service.state.lastSeq;
		await assert.rejects(plan, { code: 'E_CONFLICT' });
		assert.equal(service.state.lastSeq, seq);
		const progress = () => service.bootstrap(projectId).goalProgress;
		const wakes = (options, event = service.ledger.events.at(-1)) => planWakes(service.state, { event }, {}, options)
			.map(wake => [wake.reason, wake.memberId, wake.taskId]);
		const startup = () => wakes({}, { type: 'team/startup' });
		const dispatchable = () => Object.values(service.state.tasks).flatMap(task => {
			const member = planDispatch(task, service.state, { now: Date.now(), inTurn: () => false });
			return member ? [[task.id, member]] : [];
		});
		assert.deepEqual(wakes(), [['task_assigned', 'lead', tasks[0].id]]);
		for (const [i, { id: taskId, assigneeId }] of tasks.entries()) {
			assert.deepEqual(dispatchable(), [[taskId, assigneeId]]);
			const queued = (reason, memberId = assigneeId) => canDeliverWake(service.state, { reason, memberId, taskId });
			assert.equal(queued('task_created', 'lead'), false, 'discard duplicate pre-upgrade owner notices');
			if (i > 0) {
				const dispatch = { type: 'pmo/dispatch', payload: { taskId, completedId: tasks[i - 1].id } };
				assert.deepEqual(wakes({}, dispatch), [['pmo_dispatch', assigneeId, taskId]]);
			}
			const act = async (member, action, payload) => {
				const result = await tool.execute({
					action, taskId, expectedRevision: service.state.tasks[taskId].revision, ...payload,
				}, as('s-' + member));
				assert.equal(result.ok, true, result.error?.message);
			};
			const submit = async () => {
				await act(assigneeId, 'submit', { summary: steps[i].title, evidence: ['result.md'] });
				assert.deepEqual(dispatchable(), []);
				assert.equal(queued('startup_resume'), false);
				assert.deepEqual(wakes(), [['review_requested', 'qa', taskId]]);
				assert.deepEqual(startup(), wakes());
			};
			assert.deepEqual(startup(), [['startup_resume', assigneeId, taskId]]);
			await act(assigneeId, 'claim');
			assert.equal(queued('task_assigned'), false);
			assert.equal(queued('pmo_dispatch'), false);
			await submit();
			if (assigneeId === 'coder') {
				await act('qa', 'requestChanges', { note: '补回归用例' });
				assert.equal(queued('review_requested', 'qa'), false);
				assert.deepEqual(wakes(), [['changes_requested', 'coder', taskId]]);
				assert.deepEqual(dispatchable(), []);
				assert.equal(progress().focus, taskId);
				await submit();
				assert.equal(queued('changes_requested'), false);
			}
			await act('qa', 'accept', { note: '复核通过' });
			assert.equal(progress().focus, tasks[i + 1]?.id ?? null);
			const expected = i === tasks.length - 1 ? [['wave_done', 'lead', taskId]] : [];
			assert.deepEqual(wakes(), expected);
			assert.deepEqual(wakes({ reflect: true }), [['reflection_requested', assigneeId, taskId], ...expected]);
		}
		assert.deepEqual(dispatchable(), []);
		assert.equal(progress().completed, 1);
		assert.deepEqual(progress().goals[0].taskIds, tasks.map(task => task.id));
		const restored = fold(service.ledger.events);
		assert.equal(restored.tasks[tasks[1].id].reviewRound, 2);
		assert.deepEqual(planWakes(restored, { event: { type: 'team/startup' } }), []);
	});
});

test('say attaches only real task ids as cards', async () => {
	await withTeam(async ({ service, tool, as }) => {
		const created = await tool.execute({ action: 'create', title: '3 种排序', resultDefinition: 'node test.js 全部通过', ownerId: 'coder' }, as('s-lead'));
		const said = await tool.execute({ action: 'say', body: '已安排玄策实现', taskIds: [created.task.id, 'tsk_missing', created.task.id] }, as('s-lead'));
		assert.equal(said.ok, true);
		assert.deepEqual(service.state.stream.at(-1).taskIds, [created.task.id]);
	});
});

test('the last acceptance on the board wakes the PMO to report back; earlier ones do not', async () => {
	await withTeam(async ({ service, tool, as }) => {
		const first = await tool.execute({ action: 'create', title: 'A', resultDefinition: 'x', ownerId: 'coder' }, as('s-lead'));
		const second = await tool.execute({ action: 'create', title: 'B', resultDefinition: 'x', ownerId: 'coder' }, as('s-lead'));
		const finish = async (task) => {
			const claimed = await tool.execute({ action: 'claim', taskId: task.id, expectedRevision: task.revision }, as('s-coder'));
			const submitted = await tool.execute({ action: 'submit', taskId: task.id, expectedRevision: claimed.task.revision, summary: 'done', evidence: ['node test.js'] }, as('s-coder'));
			const accepted = await service.dispatch({ type: 'task.accept', actor: human, projectId: 'prj_v', payload: { taskId: task.id, expectedRevision: submitted.task.revision } });
			return planWakes(service.state, { event: { type: 'task/accepted', payload: { taskId: task.id }, seq: service.state.lastSeq }, task: accepted.task }, {});
		};
		const afterFirst = await finish(first.task);
		assert.equal(afterFirst.some((plan) => plan.reason === 'wave_done'), false, 'B is still open');
		const afterSecond = await finish(second.task);
		const report = afterSecond.find((plan) => plan.reason === 'wave_done');
		assert.equal(report?.memberId, 'lead');
		const prompt = describeWake(report, service.state);
		assert.match(prompt, /action=say/);
		// il2c 11-16：旧提示词「只汇报，不要在本回合续开新任务」+ wave_done 消耗新进展 = 看板空转 7 小时。
		// 自动推进开启时，汇报完在同一回合判断下一步（预算由建卡门禁把关）。
		assert.match(prompt, /同一回合里接着判断下一步/);
		assert.match(prompt, /不要把下一步推迟到某个时间点或等 Human 说「继续」/);
		assert.doesNotMatch(prompt, /不要在本回合续开新任务/);
		// 自动推进关闭：只汇报并写明建议，由 Human 决定。
		await service.dispatch({ type: 'project.pmo.update', actor: human, projectId: 'prj_v', payload: { projectId: 'prj_v', pmoAuto: false } });
		const replanned = planWakes(service.state, { event: { type: 'task/accepted', payload: { taskId: second.task.id }, seq: service.state.lastSeq } }, {});
		const manual = describeWake(replanned.find((plan) => plan.reason === 'wave_done'), service.state);
		assert.match(manual, /PMO 自动推进已关闭/);
		assert.doesNotMatch(manual, /同一回合里接着判断下一步/);
	});
});

test('a Human message no longer forces a Task: the PMO decides between answering and opening cards', async () => {
	await withTeam(async ({ service }) => {
		const posted = await service.dispatch({ type: 'stream.post', actor: human, payload: { body: '在吗' } });
		const plans = planWakes(service.state, { event: { type: 'stream/posted', payload: posted.entry, seq: posted.entry.seq } }, {});
		const wake = plans.find((plan) => plan.reason === 'human_message');
		assert.equal(wake.memberId, 'lead');
		const prompt = wake.prompt ?? describeWake(wake, service.state);
		assert.doesNotMatch(prompt, /必须.*创建至少一个 Task/);
		assert.match(prompt, /不建卡/);
		assert.match(prompt, /action=say/);
	});
});

test('a member Human @-mentioned answers that mention once in the Main stream, then the floor returns to the PMO (il2c 11-17 21:44)', async () => {
	// il2c 11-17 21:44：Human「@tony老师 hi」，tony 老师被直接叫醒，可 say 被拒，只能请墨渊代发。
	await withTeam(async ({ service, tool, as }) => {
		await service.dispatch({ type: 'stream.post', actor: human, projectId: 'prj_v', payload: { body: '@玄策 hi，进度如何？' } });
		const answered = await tool.execute({ action: 'say', body: '在推 #3，今晚交单。' }, as('s-coder'));
		assert.equal(answered.ok, true);
		assert.deepEqual([service.state.stream.at(-1).authorId, service.state.stream.at(-1).kind], ['coder', 'milestone']);
		const again = await tool.execute({ action: 'say', body: '再补一句' }, as('s-coder'));
		assert.equal(again.ok, false);
		assert.match(again.error.message, /@-mentioned/);
		// 下一次点名再换一次发言；没被点名的普通 Human 消息不给发言权。
		await service.dispatch({ type: 'stream.post', actor: human, projectId: 'prj_v', payload: { body: '大家辛苦' } });
		assert.equal((await tool.execute({ action: 'say', body: '不客气' }, as('s-coder'))).ok, false);
		await service.dispatch({ type: 'stream.post', actor: human, projectId: 'prj_v', payload: { body: '@玄策 再确认下' } });
		assert.equal((await tool.execute({ action: 'say', body: '确认，今晚交单。' }, as('s-coder'))).ok, true);
		assert.equal((await tool.execute({ action: 'say', body: '照常发言' }, as('s-lead'))).ok, true);
	});
});
