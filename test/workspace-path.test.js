import test from 'node:test';
import assert from 'node:assert/strict';
import { checkWorkspacePath, hostPlatform, windowsToWsl, workspaceExample } from '../lib/host/workspace-path.js';

test('a Windows path is rejected on a POSIX host and translated for WSL', () => {
	// Real incident: in WSL, entering `D:\\works\\localservice` was treated as "missing" instead of "platform mismatch".
	const wsl = checkWorkspacePath('D:\\works\\localservice', { platform: 'linux', wsl: true });
	assert.equal(wsl.ok, false);
	assert.equal(wsl.code, 'E_PLATFORM_PATH');
	assert.equal(wsl.suggestion, '/mnt/d/works/localservice');
	assert.match(wsl.message, /\/mnt\/d\/works\/localservice/);

	const posix = checkWorkspacePath('D:/works/localservice', { platform: 'linux', wsl: false });
	assert.equal(posix.ok, false);
	assert.equal(posix.suggestion, '/mnt/d/works/localservice');
	assert.match(posix.message, /Windows path/);
});

test('UNC paths cannot be used by a Linux host', () => {
	const result = checkWorkspacePath('\\\\wsl.localhost\\Ubuntu-26.04\\home\\suifei', { platform: 'linux', wsl: true });
	assert.equal(result.ok, false);
	assert.equal(result.code, 'E_PLATFORM_PATH');
	assert.match(result.message, /UNC/);
});

test('native paths pass on both families, and Windows rejects POSIX absolutes', () => {
	assert.deepEqual(checkWorkspacePath('/mnt/d/works/localservice', { platform: 'linux', wsl: true }), { ok: true });
	assert.deepEqual(checkWorkspacePath('/home/suifei/works', { platform: 'linux', wsl: false }), { ok: true });
	assert.deepEqual(checkWorkspacePath('D:/works/localservice', { platform: 'win32' }), { ok: true });
	// Reject the reverse too: pasting WSL's /mnt/... onto Windows points to the wrong place (Node interprets it as the current drive root).
	const inverted = checkWorkspacePath('/mnt/d/works', { platform: 'win32' });
	assert.equal(inverted.ok, false);
	assert.match(inverted.message, /POSIX path/);

	// Empty values report separately so an empty string is never treated as a valid path.
	assert.equal(checkWorkspacePath('   ', { platform: 'linux', wsl: true }).code, 'E_EMPTY');
});

test('the dialog example follows the host platform', () => {
	assert.equal(workspaceExample('win32'), 'D:/works/my-project');
	assert.equal(workspaceExample('linux', { wsl: true }), '/mnt/d/works/my-project');
	assert.equal(workspaceExample('linux', { wsl: false }), '/home/user/works/my-project');
	assert.equal(hostPlatform('win32'), 'win32');
	assert.equal(hostPlatform('linux', true), 'wsl');
	assert.equal(hostPlatform('linux', false), 'posix');
	assert.equal(windowsToWsl('E:\\a\\b\\'), '/mnt/e/a/b');
	assert.equal(windowsToWsl('/already/posix'), null);
});
