import test from 'node:test';
import assert from 'node:assert/strict';
import { AGENT_WAKE_TOOLS, oneShotToolDenial, registerOneShotToolGuard, registerStopGuard, stoppedTeamDenial } from '../lib/runtime/stop-guard.js';

import { createSkillDisclosure } from '../lib/skillopt/tool-access.js';
test('ordinary sessions enable deferred skills locally while keeping team hidden', () => {
	const deferred=createSkillDisclosure();
	deferred.names.add('skillopt_run');
	const masks=new Set(),listeners=new Map();
	const make=id=>({id,session:{header:{}},ctx:{tools:{restrict:({deny})=>{
		const key=id+deny[0]; masks.add(key); return ()=>masks.delete(key);
	}}}});
	const dispose=registerOneShotToolGuard({tools:{guard:()=>()=>{}},needsTeamTool:id=>id==='team',isOneShot:()=>false,
		deferred,agents:{list:()=>['a','b','team'].map(make)},on:(name,fn)=>{listeners.set(name,fn);return ()=>listeners.delete(name);}});
	assert.deepEqual([...masks],['ateam','askillopt_run','bteam','bskillopt_run','teamskillopt_run']);
	const event=deferred.observe;
	event({id:'team',header:{parentSession:'parent'}},{type:'agent/inbox/spliced',data:{inserted:[{role:'user',content:[{text:'default skill'}]}]}});
	assert.ok(masks.has('teamskillopt_run'));
	event({id:'team'},{type:'tool/call',data:{name:'skillopt_status'}});
	event({id:'a'},{type:'agent/inbox/spliced',data:{inserted:[{role:'user',content:[{text:'optimize skill'}]}]}});
	assert.deepEqual([...masks],['ateam','bteam','bskillopt_run']);
	event({id:'b'},{type:'tool/call',data:{name:'skillopt_status'}});
	assert.deepEqual([...masks],['ateam','bteam']);
	dispose();
	assert.equal(masks.size,0);
});

test('when memory is tight, teams cannot bypass the queue to spawn more members, but can wrap up and submit', () => {
	const projectOf = id => id === 'member' ? {projectId:'p',heapPressure:true} : null;
	const run = (name,id='member')=>stoppedTeamDenial({name,agent:{id}},projectOf);
	for(const tool of AGENT_WAKE_TOOLS)assert.match(run(tool).reason,/out of memory/);
	assert.equal(run('team'),null);
	assert.equal(run('send_message','other'),null);
});
import { registerTeamDiscipline } from '../lib/runtime/deferral-guard.js';
import { isErrorEvent } from '../lib/diaglog.js';

// Real run (il2c 11-14 20:14): member turns were interrupted after the stop (it worked), but after the PMO received the 'member stopped' notice
// it used the host's built-in send_message to send a 'resume wake', and the member ran for another 25 minutes.

const teams = {
	'pmo-1': { projectId: 'prj_a', projectName: 'il2c', stopped: true },
	'mem-1': { projectId: 'prj_a', projectName: 'il2c', stopped: true },
	'mem-2': { projectId: 'prj_b', projectName: 'B', stopped: false },
};
const projectOf = (sessionId) => teams[sessionId] ?? null;

test('while stopped, team sessions cannot wake or spawn agents through host tools', () => {
	for (const name of ['send_message', 'subagent', 'subagent_fork', 'subagent_oar', 'ralph']) {
		assert.ok(AGENT_WAKE_TOOLS.has(name));
		const denial = stoppedTeamDenial({ name, agent: { id: 'pmo-1' } }, projectOf);
		assert.equal(denial?.projectId, 'prj_a', `${name} from the PMO is refused`);
		assert.match(denial.reason, /project "il2c" has been stopped from dispatching by the Human/);
		assert.match(denial.reason, /this turn can still wrap up and submit/);
	}
	assert.ok(stoppedTeamDenial({ name: 'send_message', agent: { id: 'mem-1' } }, projectOf), 'members too');
	assert.equal(stoppedTeamDenial({ name: 'send_message', agent: { id: 'mem-2' } }, projectOf), null, 'a running project is untouched');
	assert.equal(stoppedTeamDenial({ name: 'send_message', agent: { id: 'someone-else' } }, projectOf), null, 'sessions outside any team are untouched');
	assert.equal(stoppedTeamDenial({ name: 'pwsh', agent: { id: 'mem-1' } }, projectOf), null, 'other tools are untouched');
	assert.equal(stoppedTeamDenial({ name: 'send_message' }, projectOf), null);
});

test('the guard registers on tools.guard, logs a visible row, and never breaks a call on its own error', () => {
	let guard = null;
	const rows = [];
	const dispose = registerStopGuard({ tools: { guard: (fn) => { guard = fn; return () => { guard = null; }; } }, projectOf, diag: { append: (row) => rows.push(row) } });
	assert.match(guard({ name: 'send_message', agent: { id: 'mem-1' } }), /has been stopped from dispatching by the Human/);
	assert.deepEqual(rows, [{ ev: 'team.stopped.blocked', projectId: 'prj_a', sessionId: 'mem-1', tool: 'send_message' }]);
	assert.equal(isErrorEvent('team.stopped.blocked'), true, 'visible at the shipped errors level');
	assert.equal(guard({ name: 'send_message', agent: { id: 'mem-2' } }), undefined);
	const broken = registerStopGuard({ tools: { guard: (fn) => { guard = fn; return () => {}; } }, projectOf: () => { throw new Error('boom'); } });
	assert.equal(guard({ name: 'send_message', agent: { id: 'mem-1' } }), undefined);
	broken();
	dispose();
	assert.equal(typeof registerStopGuard({ tools: {} , projectOf }), 'function', 'no guard API: no-op disposer');
});

// il2c night 8: answer subagents inherited danger-full-access with il2c as cwd and actually read the repo and ledger to 'gather evidence' in replay questions.
test('SkillOpt one-shot children may not call any tool; other sessions are untouched', () => {
	let guard = null;
	const rows = [];
	const discipline = registerTeamDiscipline({ teamProjectOf: (id) => (id === 'pmo-1' ? { projectId: 'prj_a', stopped: false } : null), newId: () => 'x' });
	discipline.observe({ id: 'answer-1', header: { parentSession: 'pmo-1' } }, { type: 'subagent/descriptor', data: { label: 'skillopt-reviewer-handoff-846de7a7f7d2943d' } });
	discipline.exempt('judge-1');
	const dispose = registerOneShotToolGuard({ tools: { guard: (fn) => { guard = fn; return () => { guard = null; }; } }, isOneShot: discipline.isOneShot, diag: { append: (row) => rows.push(row) } });
	for (const name of ['read_file', 'pwsh', 'write_file', 'team', 'skillopt_status']) {
		assert.match(guard({ name, agent: { id: 'answer-1' } }), /answer only from the question text/, name);
	}
	assert.match(guard({ name: 'bash', agent: { id: 'judge-1' } }), /do not call any tools \(bash\)/);
	assert.equal(guard({ name: 'pwsh', agent: { id: 'pmo-1' } }), undefined, 'the PMO itself keeps its tools');
	assert.equal(guard({ name: 'pwsh', agent: { id: 'mem-9' } }), undefined);
	assert.equal(oneShotToolDenial({ name: 'pwsh', agent: {} }, () => true), null, 'agentless calls are not judged');
	assert.deepEqual(rows[0], { ev: 'skillopt.oneshot.tool.blocked', sessionId: 'answer-1', tool: 'read_file' });
	assert.equal(isErrorEvent('skillopt.oneshot.tool.blocked'), true, 'visible at the shipped errors level');
	registerOneShotToolGuard({ tools: { guard: (fn) => { guard = fn; return () => {}; } }, isOneShot: () => { throw new Error('boom'); } });
	assert.equal(guard({ name: 'pwsh', agent: { id: 'answer-1' } }), undefined, 'a guard error never breaks a call');
	dispose();
});

test('hide inherited tools only for a child with its own SkillOpt identity, including on cold resume', () => {
	const listeners = new Map(), masks = new Set(), known = new Set(), tools = { guard: () => () => {} };
	const makeChild = (id, labels, inheritedEventCount = 0) => ({
		id,
		session: { header: { parentSession: 'p' }, inheritedEventCount, eventAt: seq => labels[seq] },
		ctx: { tools: { restrict(filter) {
			assert.deepEqual(filter, { allow: [] });
			assert.equal(masks.has(id), false);
			masks.add(id);
			return () => masks.delete(id);
		} } },
	});
	const descriptor = label => ({ type: 'subagent/descriptor', data: { label } });
	const inherited = descriptor('skillopt-judge-old');
	const member = makeChild('member', [inherited, descriptor('QA')], 1);
	const child = makeChild('child', [descriptor('team-member'), { type: 'session/end-seed' }, descriptor('skillopt-judge-new')], 1);
	const late = makeChild('late', [{ type: 'turn/start' }, inherited]);
	const dispose = registerOneShotToolGuard({
		tools, isOneShot: id => known.has(id), exempt: id => known.add(id),
		agents: { list: () => [member, child, late] },
		on: (name, listener) => { listeners.set(name, listener); return () => listeners.delete(name); },
	});
	const fresh = makeChild('fresh', []);
	known.add(fresh.id);
	listeners.get('agent/created')({ agent: fresh });
	listeners.get('agent/created')({ agent: child });
	assert.deepEqual([...masks], ['child', 'fresh']);
	assert.ok(known.has('child'));
	dispose();
	assert.equal(masks.size, 0);
	assert.equal(listeners.size, 0);
});

test('SkillOpt one-shot children return their result to the caller only, so the PMO is not woken per child', async () => {
	// il2c 11-16: answer/judge subagents used parent delivery; from 16:30 the PMO host received 104 'subagent finished' notices and opened 51 turns.
	const { readFileSync } = await import('node:fs');
	const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
	for (const path of ['lib/skillopt/job-runner.js', 'lib/skillopt/judge-runner.js', 'lib/skillopt/optimize-wiring.js']) {
		assert.doesNotMatch(read(path), /delivery: 'parent'/, path);
		assert.match(read(path), /delivery: 'caller'/, path);
	}
	const index = read('index.js');
	const handoff = index.slice(index.indexOf('const answerHandoff'), index.indexOf('const pmoTick'));
	assert.match(handoff, /delivery: 'caller'/, 'handoff answers');
	assert.match(read('lib/runtime/member-runtime.js'), /delivery: 'caller'/, 'members return to the plugin too (il2c 11-17)');
});
test('ordinary root sessions omit the unusable team schema without affecting members, hosts or newly created children', () => {
	const hidden = new Set();
	const make = (id,header={}) => ({ id, session:{header}, ctx:{tools:{restrict(filter) {
		assert.deepEqual(filter,{deny:['team']});
		hidden.add(id);
		return () => hidden.delete(id);
	}}} });
	const listeners = new Map();
	const dispose = registerOneShotToolGuard({
		tools:{guard:()=>()=>{}}, isOneShot:()=>false,
		needsTeamTool:id=>['member','host'].includes(id),
		agents:{list:()=>[make('ordinary'),make('member'),make('host'),make('new',{origin:'subagent'}),make('child',{parentSession:'p'})]},
		on:(name,fn)=>{ listeners.set(name,fn); return ()=>listeners.delete(name); },
	});
	listeners.get('agent/created')({agent:make('another')});
	assert.deepEqual([...hidden],['ordinary','another']);
	dispose();
	assert.equal(hidden.size,0);
});
