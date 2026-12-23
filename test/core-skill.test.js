import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadSkillContext, renderSkillVars } from '../lib/runtime/skill-loader.js';
import { CORE_SKILL_TEXT, EXECUTOR_SKILL_TEXT, QA_SKILL_TEXT, skillKindForMember } from '../lib/runtime/core-skill.js';

test('the three built-in skills keep their own contract', () => {
	// Lead/PMO: delivery scheduling, does not read deliverables
	assert.match(CORE_SKILL_TEXT, /Delivery Scheduling/);
	assert.match(CORE_SKILL_TEXT, /read the content of deliverables/);
	assert.match(CORE_SKILL_TEXT, /\{\{GOAL\}\}/);
	assert.match(CORE_SKILL_TEXT, /STATUS: CONTINUE \| DONE \| NEED_HUMAN/);
	// Executor: deliver against resultDefinition, require evidence, do not overstep
	assert.match(EXECUTOR_SKILL_TEXT, /AI Team executor member/);
	assert.match(EXECUTOR_SKILL_TEXT, /resultDefinition/);
	assert.match(EXECUTOR_SKILL_TEXT, /Do only what was asked/);
	assert.doesNotMatch(EXECUTOR_SKILL_TEXT, /read-only, write no code/, 'an executor member must never be told "write no code"');
	// QA: re-run independently, do not take the executor's word
	assert.match(QA_SKILL_TEXT, /AI Team QA member/);
	assert.match(QA_SKILL_TEXT, /Run the verification yourself/);
	assert.match(QA_SKILL_TEXT, /Reject/);
	// All three ship with the package
	const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
	assert.ok(pkg.files.includes('skills/**/*'));
});

test('each member gets the skill that matches its identity', () => {
	// The ledger project owner -> lead procedure
	assert.equal(skillKindForMember({ id: 'a1', role: 'Business Analyst' }, { ownerId: 'a1' }), 'lead');
	// Lead/PMO in the role name also counts
	assert.equal(skillKindForMember({ id: 'a2', role: 'PMO Lead' }), 'lead');
	assert.equal(skillKindForMember({ id: 'a3', role: 'PMO' }), 'lead');
	// QA roles (same rule as isQaMember)
	assert.equal(skillKindForMember({ id: 'a4', role: 'QA' }), 'qa');
	assert.equal(skillKindForMember({ id: 'a5', role: 'QA Acceptor' }), 'qa');
	// Everything else is executor
	assert.equal(skillKindForMember({ id: 'a6', role: 'Executor' }), 'executor');
	assert.equal(skillKindForMember({ id: 'a7' }), 'executor');
	assert.equal(skillKindForMember(null), 'executor');
});

test('member skill context assembles by identity and renders variables', async () => {
	const lead = await loadSkillContext({ id: 'a1', role: 'Business Analyst' }, undefined, {
		vars: { GOAL: 'Turn neighborhood errands into a 4-week experiment' },
		ownerId: 'a1',
	});
	assert.match(lead, /Delivery Scheduling/);
	assert.match(lead, /Turn neighborhood errands into a 4-week experiment/);
	assert.doesNotMatch(lead, /\{\{GOAL\}\}/, 'the placeholder must be rendered');

	// Executor members get the executor procedure, without harmful restrictions like "write no code"
	const executor = await loadSkillContext({ id: 'a2', role: 'Executor' }, undefined, { ownerId: 'a1' });
	assert.match(executor, /AI Team executor member/);
	assert.doesNotMatch(executor, /Delivery Scheduling/);
	assert.doesNotMatch(executor, /read-only, write no code/);

	// QA members get the re-run procedure
	const qa = await loadSkillContext({ id: 'a3', role: 'QA' }, undefined, { ownerId: 'a1' });
	assert.match(qa, /AI Team QA member/);
	assert.doesNotMatch(qa, /Delivery Scheduling/);
});

test('legacy third-argument form (a bare variable table) still works', async () => {
	// The 0.4.85 call style: the third argument is the variable table directly.
	const text = await loadSkillContext({ id: 'a1', role: 'PMO Lead' }, undefined, { GOAL: 'legacy call style' });
	assert.match(text, /legacy call style/);
});

test('the {{GOAL}} placeholder is rendered with the project goal, never shipped literally', async () => {
	const rendered = await loadSkillContext({ id: 'a1', role: 'PMO Lead' }, undefined, { GOAL: 'Turn neighborhood errands into a verifiable 4-week experiment' });
	assert.match(rendered, /Turn neighborhood errands into a verifiable 4-week experiment/);
	assert.doesNotMatch(rendered, /\{\{GOAL\}\}/);
	const fallback = await loadSkillContext({ id: 'a1', role: 'PMO Lead' }, undefined, { GOAL: '(this project has no goal yet)' });
	assert.doesNotMatch(fallback, /\{\{GOAL\}\}/);
	// Unknown keys stay as-is: showing the placeholder is better than silently becoming an empty line.
	assert.equal(renderSkillVars('Anchor: {{OTHER}}', { GOAL: 'x' }), 'Anchor: {{OTHER}}');
	assert.equal(renderSkillVars('{{goal}}', { GOAL: 'lowercase keys are accepted too' }), 'lowercase keys are accepted too');
	assert.equal(renderSkillVars('   ', { GOAL: 'x' }), '   ');
});
