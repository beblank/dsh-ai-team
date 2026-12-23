import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
const start = source.indexOf('async function bootstrapResponseError(');
const end = source.indexOf('function Workbench(', start);
assert.ok(start >= 0 && end > start);
const describe = runInNewContext(source.slice(start, end) + '\nbootstrapResponseError');
const t = (key) => key;

test('recognized bootstrap 503 codes offer specific next steps without raw server details', async () => {
	for (const [code, key] of [['BOOT_FAILED', 'bootFailure503'], ['E_TRUST_FENCE_UNAVAILABLE', 'bootConnection503']]) {
		const result = await describe({ status: 503, json: async () => ({ error: { code, details: 'not for display' } }) }, t);
		assert.equal(result.message, 'HTTP 503 for /ai-team/api/bootstrap (' + code + '). ' + key);
	}
});

test('connection errors point both locales to the built-in desktop and web profiles', async () => {
	const localeStart = source.indexOf('const zh = {');
	const localeEnd = source.indexOf('const STATUS = {', localeStart);
	assert.ok(localeStart >= 0 && localeEnd > localeStart);
	const locales = runInNewContext(source.slice(localeStart, localeEnd) + '\n[zh, en]');
	for (const locale of locales) {
		const result = await describe({ status: 503, json: async () => ({ error: { code: 'E_TRUST_FENCE_UNAVAILABLE' } }) }, (key) => locale[key]);
		assert.match(result.message, /desktop\b.*\bweb\b/);
		assert.doesNotMatch(result.message, /dedicated|ai-team profile/);
	}
});

test('empty or unrecognized bootstrap 503 stays unattributed', async () => {
	for (const json of [async () => { throw new SyntaxError('empty'); }, async () => ({ error: { code: 'unexpected' } })]) {
		const result = await describe({ status: 503, json }, t);
		assert.equal(result.message, 'HTTP 503 for /ai-team/api/bootstrap. bootUnknown503');
	}
});

test('non-503 bootstrap failure keeps the existing status and path', async () => {
	const result = await describe({ status: 403, json: () => assert.fail('should not parse') }, t);
	assert.equal(result.message, 'HTTP 403 for /ai-team/api/bootstrap');
});
