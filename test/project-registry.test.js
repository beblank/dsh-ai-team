import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProjectRegistry } from '../lib/host/project-registry.js';

test('ProjectRegistry persists projects and the active project atomically', (t) => {
	const root = mkdtempSync(join(tmpdir(), 'ai-team-registry-'));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const registry = ProjectRegistry.load(root);
	assert.equal(registry.activeProjectId, 'prj_main');
	assert.equal(registry.list().length, 1);
	registry.add({ id: 'prj_ui', name: 'UI' });
	registry.setActive('prj_ui');
	const reopened = ProjectRegistry.load(root);
	assert.equal(reopened.activeProjectId, 'prj_ui');
	assert.deepEqual(reopened.list().map((project) => project.name), ['My Project', 'UI']);
	const onDisk = JSON.parse(readFileSync(join(root, 'projects.json'), 'utf8'));
	assert.equal(onDisk.activeProjectId, 'prj_ui');
	assert.throws(() => registry.setActive('missing'), /unknown project/);
});

test('setWorkspace updates the index once and is idempotent', (t) => {
	const root = mkdtempSync(join(tmpdir(), 'aiteam-reg-'));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const registry = ProjectRegistry.load(root, { defaultWorkspacePath: '' });
	assert.equal(registry.list()[0].workspacePath ?? '', '');
	assert.equal(registry.setWorkspace('prj_main', root), true);
	assert.equal(registry.list()[0].workspacePath, root);
	// The same value is not rewritten to disk
	assert.equal(registry.setWorkspace('prj_main', root), false);
	// Unknown ids do not throw
	assert.equal(registry.setWorkspace('nope', root), false);
});

test('a deleted default project stays deleted as long as other projects exist', (t) => {
	// Real incident: after the user deleted prj_main it silently came back (load unshifted a default project whenever one was missing).
	// The default project should be seeded only when there are no projects at all.
	const root = mkdtempSync(join(tmpdir(), 'aiteam-reg-remove-'));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const file = join(root, 'projects.json');
	writeFileSync(file, JSON.stringify({
		projects: [{ id: 'prj_keep', name: 'Kept Project' }],
		activeProjectId: 'prj_keep',
	}), 'utf8');

	const loaded = ProjectRegistry.load(root);
	assert.deepEqual(loaded.list().map((project) => project.id), ['prj_keep']);
	assert.equal(loaded.activeProjectId, 'prj_keep');

	// Only when there are no projects is the default project added (the first-run entry), and it becomes active.
	writeFileSync(file, JSON.stringify({ projects: [], activeProjectId: null }), 'utf8');
	const empty = ProjectRegistry.load(root);
	assert.deepEqual(empty.list().map((project) => project.id), ['prj_main']);
	assert.equal(empty.activeProjectId, 'prj_main');
});
