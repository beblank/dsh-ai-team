import test from 'node:test';
import assert from 'node:assert/strict';
import { formatSkillCatalog } from '../lib/runtime/skill-catalog.js';

test('skill catalog exposes names, descriptions and when-to-use with bounds', async () => {
	const skills = {
		async list(options) {
			assert.equal(options.cwd, 'E:/works/demo');
			return [
				{ name: 'nuwa-skill', description: 'Create new skills', whenToUse: 'When a new role capability is needed' },
				{ name: 'distilly', description: 'x'.repeat(300) },
			];
		},
	};
	const text = await formatSkillCatalog(skills, { cwd: 'E:/works/demo', limit: 2 });
	assert.match(text, /nuwa-skill/);
	assert.match(text, /When a new role capability is needed/);
	assert.match(text, /distilly/);
	assert.match(text, /…/);
});

test('skill catalog is empty when the service or catalog is absent', async () => {
	assert.equal(await formatSkillCatalog(null), '');
	assert.equal(await formatSkillCatalog({ list: async () => [] }), '');
});

test('assigned catalog entries take priority over the general list limit', async () => {
	const skills = { list: () => [
		{ name: 'general-skill', description: 'general' },
		{ name: 'package-skill', description: 'package' },
		{ name: 'another-package', description: 'another package' },
		{ name: 'disabled-package', invocation: { modelInvocable: false } },
	] };
	const assigned = ['package-skill', 'another-package', 'disabled-package'];
	const prompt = await formatSkillCatalog(skills, { assigned, limit: 1 });
	assert.match(prompt, /package-skill \(configured for you\)/);
	assert.match(prompt, /another-package \(configured for you\)/);
	assert.doesNotMatch(prompt, /general-skill|disabled-package/);
	assert.match(prompt, /When needed, use the skill tool/);
});
