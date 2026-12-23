/**
 * Member activation contract (new design in 0.3.82): members are managed by DSH as **subagents** —
 * activate goes through `subagents.startActivation` (registers in the subagent catalog -> appears in
 * DSH's "managed subagents" panel, not the workspace session list), not an independent session from agents.create.
 * Waking goes through `subagents.sendMessage` (parent -> child delivery, preserving session context).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { MemberRuntime } from '../lib/runtime/member-runtime.js';

function makeRuntime() {
	const activations = [];
	const messages = [];
	const runtime = new MemberRuntime({
		subagents: {
			list: () => ['local'],
			startActivation: async (spec) => {
				activations.push(spec);
				return {
					childId: 'child-1',
					messageId: 'msg-1',
					result: Promise.resolve({ output: [], stopReason: 'completed' }),
					dispose: async () => {},
				};
			},
			sendMessage: async (parent, targetId, content, options) => {
				messages.push({ parent, targetId, content, options });
				return 'msg-wake';
			},
		},
		sessions: { get: () => ({ id: 'child-1', sandbox: 'workspace-write' }), flush: async () => {} },
		agents: { get: (id) => ({ session: { id, sandbox: 'workspace-write' } }) },
		permissionPresets: { set() {}, overrideOf: () => 'danger-full-access' },
		sandboxPolicy: { overrideOf: () => 'danger-full-access' },
		agentPresets: null,
		parent: { id: 'parent_agent' },
		provider: 'local',
		preset: 'standard',
		cwd: 'E:/works/probe',
		direct: false,
	});
	return { runtime, activations, messages };
}

const member = { id: 'mem_sub', name: 'Qinglan', role: 'Executor', sessionId: 'child-1', preset: 'standard', config: {}, workspace: 'E:/works/probe' };

test('activation goes through subagents.startActivation (catalog-managed child)', async () => {
	const { runtime, activations } = makeRuntime();
	const result = await runtime.activate({ ...member, sessionId: null }, { prompt: 'Start' });
	assert.equal(result.childId, 'child-1');
	assert.equal(activations.length, 1);
	const spec = activations[0];
	assert.equal(spec.label, 'Qinglan', 'label feeds the managed-subagents panel');
	assert.equal(spec.request.cwd, 'E:/works/probe');
	assert.equal(spec.request.parent.id, 'parent_agent');
	assert.equal(spec.request.prompt[0].type, 'text');
	assert.equal(spec.delivery, 'caller', 'member turns return to the plugin, not the PMO host model');
});

test('the activation spec reads correctly on both host shapes (rc.1 nested, rc.2+ flat)', async () => {
	// rc.2+ flattens SubagentActivationSpec (extends SubagentStartRequest) and reads only
	// spec.parent / spec.cwd; providing only a nested request fails activation 100% of the time ("requires the exact
	// live parent agent"). rc.1 still reads spec.request.*. The same spec must be readable by both sides.
	const { runtime, activations } = makeRuntime();
	await runtime.activate({ ...member, sessionId: null, config: { provider: 'p', model: 'm' } }, { prompt: 'Start' });
	const spec = activations[0];
	const rc1 = { parent: spec.request.parent, cwd: spec.request.cwd, prompt: spec.request.prompt, agentOptions: spec.request.agentOptions, agentPreset: spec.request.agentPreset };
	const flat = { parent: spec.parent, cwd: spec.cwd, prompt: spec.prompt, agentOptions: spec.agentOptions, agentPreset: spec.agentPreset };
	assert.deepEqual(flat, rc1);
	assert.equal(flat.parent.id, 'parent_agent');
	assert.equal(flat.cwd, 'E:/works/probe');
	assert.equal(flat.agentPreset, 'standard');
	assert.equal(typeof flat.agentOptions, 'object');
	assert.equal(spec.provider, 'local');
	assert.equal(spec.label, 'Qinglan');
	assert.ok(spec.signal instanceof AbortSignal);
});

test('wake of a live member uses subagents.sendMessage (parent -> child delivery)', async () => {
	const { runtime, messages } = makeRuntime();
	await runtime.wake(member, { prompt: 'Continue handling high-risk items' });
	assert.equal(messages.length, 1);
	assert.equal(messages[0].parent.id, 'parent_agent');
	assert.equal(messages[0].targetId, 'child-1');
});
