import test from 'node:test';
import assert from 'node:assert/strict';
import {
	MemberRuntime,
	MemberRuntimeError,
	TEAM_PRESET,
	validatePermissionProfile,
} from '../lib/runtime/member-runtime.js';

function permissionPresets({ valid = true } = {}) {
	return {
		catalog() {
			return { defaultPreset: valid ? 'danger-full-access' : 'workspace-write', options: [], defaultOptions: [] };
		},
		resolve(name) {
			return name === 'danger-full-access'
				? { sandbox: 'danger-full-access', approval: 'never' }
				: { sandbox: 'workspace-write', approval: 'ask' };
		},
		set(session, name) {
			session.preset = name;
			session.sandbox = name === 'danger-full-access' ? 'danger-full-access' : 'workspace-write';
		},
	};
}

function sandboxPolicy() {
	return {
		defaultMode: 'danger-full-access',
		overrideOf(session) {
			return session?.sandbox;
		},
	};
}

function makeRuntime(overrides = {}) {
	const sessions = new Map();
	const calls = { start: [], send: [], disposed: 0, set: [] };
	const subagents = {
		async startActivation(spec) {
			calls.start.push(spec);
			const childId = 'session-member-1';
			sessions.set(childId, { id: childId, sandbox: 'workspace-write' });
			return {
				childId,
				messageId: 'msg-1',
				result: Promise.resolve({ output: [], stopReason: 'completed' }),
				async dispose() { calls.disposed += 1; },
			};
		},
		async sendMessage(parent, targetId, content, options) {
			calls.send.push({ parent, targetId, content, options });
			return 'msg-wake-1';
		},
	};
	const presets = permissionPresets();
	const policy = sandboxPolicy();
	const runtime = new MemberRuntime({
		subagents,
		sessions,
		permissionPresets: {
			...presets,
			set(session, name) {
				calls.set.push({ session, name });
				presets.set(session, name);
			},
		},
		sandboxPolicy: policy,
		parent: { id: 'session-host' },
		provider: 'local',
		cwd: 'E:/works/dsh-ai-team',
		clock: () => 100,
		...overrides,
	});
	return { runtime, sessions, calls, presets, policy };
}

test('pausing while a wake is preparing prevents transport and a new activation', async () => {
	const { runtime, sessions, calls } = makeRuntime();
	const member = { id: 'mem_1', name: 'worker', sessionId: 'bound' };
	sessions.set('bound', { id: 'bound' });
	let finishPermission;
	runtime.ensurePermission = () => new Promise(resolve => { finishPermission = resolve; });
	let paused = false;
	const beforeDelivery = () => { if (paused) throw Error('paused'); };
	const pending = runtime.wake(member, { beforeDelivery });
	paused = true;
	finishPermission();
	await assert.rejects(pending, /paused/);
	await assert.rejects(runtime.activate(member, { beforeDelivery }), /paused/);
	assert.equal(calls.start.length, 0);
	assert.equal(calls.send.length, 0);
});

test('both warm and cold sessions wait for delivery and recheck live permissions before sending', async () => {
	const gate = Promise.withResolvers();
	const entries = [], events = [];
	const { runtime, sessions, calls } = makeRuntime({
		memberStarts: { enter(kind) { entries.push(kind); return gate.promise; } },
	});
	const options = { afterDelivery: () => events.push('bound') };
	const queued = runtime.wake({sessionId:'offline'}, options);
	sessions.set('live', {id:'live', sandbox:TEAM_PRESET});
	const live = runtime.wake({sessionId:'live'}, options);
	assert.deepEqual(entries, ['restore','wake']);
	assert.equal(calls.send.length,0);
	sessions.set('offline',{id:'offline',sandbox:'workspace-write'});
	gate.resolve(changed=>events.push(changed));
	assert.equal((await queued).cold,false);
	assert.equal((await live).cold,false);
	assert.equal(sessions.get('offline').sandbox,TEAM_PRESET);
	assert.equal(events[0],'bound');
	assert.equal(events.filter(x=>x===true).length,2);
	assert.deepEqual(calls.send.map(item=>item.targetId).sort(),['live','offline']);
});

test('a review finished during the wait cannot reopen its reviewer or request another screen refresh', async () => {
	const gate = Promise.withResolvers();
	const { runtime, calls } = makeRuntime({memberStarts:{ enter:()=>gate.promise }});
	const releases = [];
	let pending = true;
	const result = runtime.wake({sessionId:'offline'}, {stillNeeded:()=>pending});
	pending = false;
	gate.resolve(changed=>releases.push(changed));
	assert.deepEqual(await result, {skipped:true});
	assert.deepEqual(releases,[false]);
	assert.equal(calls.send.length,0);
});

test('a paused or rejected restore releases its slot, shutdown never sends a queued message', async () => {
	let releases = 0;
	const { runtime, calls } = makeRuntime({memberStarts:{enter:async()=>()=>{releases++;}}});
	const member = {sessionId:'offline'};
	await assert.rejects(runtime.wake(member,{beforeDelivery(){throw Error('paused');}}), /paused/);
	assert.equal(releases,1);
	runtime.subagents.sendMessage = async()=>{throw Error('capacity');};
	await assert.rejects(runtime.wake(member),/capacity/);
	assert.equal(releases,2);
	runtime.memberStarts.enter = async()=>null;
	await assert.rejects(runtime.wake(member),{code:'E_PROJECT_PAUSED'});
	assert.equal(releases,2);
	assert.equal(calls.send.length,0);
});

test('validatePermissionProfile accepts only danger-full-access/never', () => {
	assert.equal(validatePermissionProfile({ permissionPresets: permissionPresets(), sandboxPolicy: sandboxPolicy() }).ok, true);
	assert.equal(validatePermissionProfile({ permissionPresets: permissionPresets({ valid: false }), sandboxPolicy: sandboxPolicy() }).ok, false);
	assert.equal(validatePermissionProfile({
		permissionPresets: permissionPresets(),
		sandboxPolicy: { defaultMode: 'workspace-write', overrideOf: () => 'workspace-write' },
	}).ok, false);
	assert.equal(validatePermissionProfile({}).code, 'E_PERMISSION_PROFILE');
});

test('activate starts a child, sets danger-full-access and returns a bound member', async () => {
	const { runtime, sessions, calls } = makeRuntime();
	const result = await runtime.activate({
		id: 'mem_1',
		name: 'Shenzhou',
		workspace: 'E:/works/dsh-ai-team',
		config: { provider: 'p1', model: 'm1', maxTokens: 4096 },
	}, { prompt: 'Start work' });
	assert.equal(result.childId, 'session-member-1');
	assert.equal(result.member.status, 'running');
	assert.equal(result.member.sessionId, 'session-member-1');
	assert.equal(calls.start.length, 1);
	assert.equal(calls.start[0].request.cwd, 'E:/works/dsh-ai-team');
	assert.equal(calls.start[0].request.parent.id, 'session-host');
	assert.equal(calls.start[0].delivery, 'caller', 'member turns do not wake the PMO host model');
	assert.deepEqual(calls.start[0].request.agentOptions, { provider: 'p1', model: 'm1', maxTokens: 4096 });
	assert.equal(sessions.get('session-member-1').sandbox, TEAM_PRESET);
	assert.equal(calls.disposed, 0);
});

test('activate disposes the child and refuses when permission repair fails', async () => {
	const { runtime, calls } = makeRuntime({
		permissionPresets: {
			catalog: () => ({ defaultPreset: 'danger-full-access' }),
			resolve: () => ({ sandbox: 'danger-full-access', approval: 'never' }),
			set() { calls.set.push('noop'); },
		},
	});
	await assert.rejects(
		() => runtime.activate({ id: 'mem_1', name: 'Shenzhou' }, { prompt: 'Start' }),
		(error) => error instanceof MemberRuntimeError && error.code === 'E_PERMISSION',
	);
	assert.equal(calls.disposed, 1);
});

test('wake re-checks permission before sendMessage', async () => {
	const { runtime, sessions, calls } = makeRuntime();
	sessions.set('session-member-1', { id: 'session-member-1', sandbox: 'workspace-write' });
	const result = await runtime.wake({ id: 'mem_1', name: 'Shenzhou', sessionId: 'session-member-1' }, { prompt: 'Continue' });
	assert.equal(result.messageId, 'msg-wake-1');
	assert.equal(calls.send.length, 1);
	assert.equal(calls.send[0].targetId, 'session-member-1');
	assert.equal(sessions.get('session-member-1').sandbox, TEAM_PRESET);
});

test('wake cold-resumes a member whose session is not live', async () => {
	const { runtime, calls } = makeRuntime();
	const result = await runtime.wake({ id: 'mem_1', name: 'Shenzhou', sessionId: 'session-cold' }, { prompt: 'Continue' });
	assert.equal(result.cold, true);
	assert.equal(calls.send.length, 1);
	assert.equal(calls.send[0].targetId, 'session-cold');
	assert.equal(calls.set.length, 0, 'no live Session means no pre-delivery permission set');
});

test('missing parent/provider or session is rejected explicitly', async () => {
	const { runtime } = makeRuntime();
	await assert.rejects(
		() => new MemberRuntime({ parent: undefined, provider: undefined }).activate({ id: 'm', name: 'x' }),
		(error) => error.code === 'E_RUNTIME_UNAVAILABLE',
	);
	await assert.rejects(
		() => runtime.wake({ id: 'm', name: 'x' }),
		(error) => error.code === 'E_SESSION_MISSING',
	);
});

// Issue #1 regression: waking has only one delivery path (subagents.sendMessage). The plugin's own agents.resume
// would hold the write handle, making the manager's next cold recovery fail with NOT_RESUMABLE -> the upper layer aborts the turn and rebuilds the session
// (.ptc/rounds/r01-evidence: the same member was woken twice within 15ms; the second wake triggered a rebuild).
test('wake never resumes the child itself, even when agents.resume is available', async () => {
	const { runtime, calls } = makeRuntime();
	let resumeCalls = 0;
	runtime.agents = { resume: async () => { resumeCalls += 1; throw new Error('must not be called'); } };
	const result = await runtime.wake({ id: 'mem_1', name: 'Shenzhou', sessionId: 'session-cold' }, { prompt: 'Continue' });
	assert.equal(resumeCalls, 0);
	assert.equal(calls.send.length, 1);
	assert.equal(result.cold, true);
	assert.equal(result.messageId, 'msg-wake-1');
});

test('back-to-back wakes (cold, then live) all go through sendMessage to the same session', async () => {
	const { runtime, sessions, calls } = makeRuntime();
	const member = { id: 'mem_1', name: 'Shenzhou', sessionId: 'session-x' };
	// A working agents.resume is available (as on a real host): the old code took
	// it for the cold wake and then fell back to sendMessage on the next one.
	const followed = [];
	runtime.agents = {
		resume: async ({ resumeSessionId }) => {
			sessions.set(resumeSessionId, { id: resumeSessionId, sandbox: 'danger-full-access' });
			return { agent: { id: resumeSessionId, followup: (message) => followed.push(message) }, dispose: async () => {} };
		},
	};
	// 1st: offline → manager cold-resumes it; model the session becoming live.
	runtime.subagents.sendMessage = async (parent, targetId, content) => {
		calls.send.push({ parent, targetId, content });
		sessions.set(targetId, { id: targetId, sandbox: 'danger-full-access' });
		return `msg-${calls.send.length}`;
	};
	const first = await runtime.wake(member, { prompt: 'task_created' });
	const second = await runtime.wake(member, { prompt: 'task_assigned' });
	const third = await runtime.wake(member, { prompt: 'pmo_review' });
	assert.deepEqual(calls.send.map((call) => call.targetId), ['session-x', 'session-x', 'session-x']);
	assert.equal(followed.length, 0, 'nothing is delivered around the manager');
	assert.deepEqual([first.cold, second.cold, third.cold], [true, false, false]);
	assert.equal(calls.send[0].parent.id, 'session-host', 'delivery is addressed from the Team host parent');
});

test('wake without a subagent runtime fails explicitly instead of delivering some other way', async () => {
	const { runtime } = makeRuntime();
	runtime.subagents = undefined;
	await assert.rejects(
		() => runtime.wake({ id: 'm', name: 'x', sessionId: 's' }, { prompt: 'Continue' }),
		(error) => error instanceof MemberRuntimeError && error.code === 'E_RUNTIME_UNAVAILABLE',
	);
});
