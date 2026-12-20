import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeScope, overlappingWrites, scopesOverlap } from '../lib/domain/policy.js';
import { claimTask } from '../lib/domain/task.js';
import { TeamService } from '../lib/host/service.js';
import { initialState, applyEvent } from '../lib/ledger/fold.js';
import { planDispatch } from '../lib/host/pmo.js';
import { planWakes } from '../lib/host/waker.js';

const windows = path => path.replaceAll('/', String.fromCharCode(92));

test('equivalent workspace paths reserve the same files across platforms', () => {
	for (const alias of ['src/./x.js', 'src/temp/../x.js', '././src//x.js', 'src/../src/x.js', windows('SRC/./X.JS')]) {
		assert.equal(normalizeScope(alias), 'src/x.js', alias);
		assert.equal(scopesOverlap(alias, 'src/x.js'), true);
	}
	assert.equal(scopesOverlap('café/a.js', 'cafe\u0301/a.js'), true);
	for (const scope of ['src/**', './src/./*', 'src//**/', 'src/**/*.ts', 'src/']) {
		assert.equal(scopesOverlap(scope, 'src/sub/a.ts'), true);
		assert.equal(scopesOverlap(scope, 'src2/sub/a.ts'), false);
	}
	assert.equal(scopesOverlap('src/tmp/../a.js', 'src/b.js'), false);
	assert.equal(overlappingWrites([], ['.']), undefined, 'read-only work has no write scope');
});

test('absolute, ambiguous and escaping paths cannot bypass reservations', () => {
	for (const scope of ['/Users/test/file', windows('//host/share/f'), windows('C:/src/f'), 'c:relative',
		'./../f', 'src/../../f', 'a/../..', 'a/**/../f', 'src./f', 'src /f', '~/file', 'src/..']) {
		assert.equal(normalizeScope(scope), '', scope);
		assert.equal(scopesOverlap(scope, 'elsewhere/f'), true, scope);
	}
});

test('planning, PMO dispatch and claim all respect a path alias while unrelated work starts', async () => {
	const ledger = {
		projectId:'p', state:initialState(), events:[],
		async append(draft) {
			const event = {...draft, projectId:'p', seq:this.events.length + 1};
			this.state = applyEvent(this.state, event);
			this.events.push(event);
			return event;
		},
	};
	const service = new TeamService({ledger});
	const command = (type, payload, id) => service.dispatch({type, projectId:'p', payload,
		actor:id ? {kind:'agent', memberId:id} : {kind:'human', memberId:'human'}});
	for (const id of ['human','lead','a','b','c']) {
		await command('member.add',{id, name:id, kind:id==='human'?'human':'agent'});
	}
	await command('project.create',{name:'scope', ownerId:'lead', workspacePath:process.cwd()});
	const steps = ['src/x.js','src/lib/.././x.js','src/y.js'].map((path,index)=>({
		title:path, resultDefinition:'deliver '+path, writeScopes:[path], assigneeId:['a','b','c'][index], after:[],
	}));
	const {tasks:[first,second,third]} = await command('project.plan',{goals:[{title:'parallel',steps}]});
	assert.deepEqual(second.blockedBy, [first.id]);
	assert.deepEqual(planWakes(service.state, {event:ledger.events.at(-1)}).map(plan=>plan.taskId), [first.id,third.id]);
	const claim = task=>command('task.claim',{taskId:task.id,expectedRevision:task.revision},task.assigneeId);
	await assert.rejects(claim(second), {code:'E_TASK_BLOCKED'});
	// Old cards may not yet carry an explicit edge. Check dispatch and claim independently.
	const legacy = {...second, blockedBy:[]};
	assert.equal(planDispatch(legacy, service.state, {inTurn:()=>false,now:Date.now(),reservedScopes:first.writeScopes}), null);
	await Promise.all([claim(first),claim(third)]);
	const tasks = {...service.state.tasks, [second.id]:legacy};
	assert.throws(()=>claimTask(legacy, {kind:'agent', memberId:second.assigneeId}, tasks), {code:'E_CONFLICT'});
});
