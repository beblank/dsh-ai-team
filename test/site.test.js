import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root));
const shots = JSON.parse(read('site/screens.json'));

test('the screenshot index keeps the original share numbers, and the image folder contains only reviewed PNGs', () => {
	const keys = shots.map(row => row[2]);
	assert.deepEqual(keys.slice(0, 24), [
		'single-qa', 'add-qa', 'dual-qa', 'parallel-review', 'conversation', 'new-project',
		'quick-find', 'board', 'tasks', 'overview', 'team', 'inbox', 'workflow', 'large-canvas',
		'fit-canvas', 'independent', 'compare', 'compact-tasks', 'compact-inbox', 'dark-canvas',
		'dark-overview', 'dispatch', 'source', 'replay',
	]);
	assert.deepEqual(readdirSync(new URL('site/screens/', root)).sort(), keys.map(key => key + '.png').sort());
	for (const key of keys) {
		const image = read('site/screens/' + key + '.png');
		assert.equal(image.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
		let start = 8, chunk;
		while (start < image.length) {
			chunk = image.toString('ascii', start + 4, start + 8);
			assert.ok(['IHDR','IDAT','IEND','sRGB','pHYs'].includes(chunk), key + ' image contains extra data ' + chunk);
			start += image.readUInt32BE(start) + 12;
		}
		assert.equal(start, image.length);
		assert.equal(chunk, 'IEND');
	}
});

test('every Wenyuan Pavilion screenshot in README resolves to its scenario', () => {
	const home = JSON.parse(read('package.json')).homepage;
	assert.equal(home, 'https://suifei.github.io/dsh-ai-team/');
	const lines = read('README.md').toString('utf8').split('\n').filter(line => line.includes('/site/screens/'));
	assert.ok(lines.length >= 3);
	for (const line of lines) {
		const [, key, number] = line.match(/\/site\/screens\/([a-z-]+)\.png\)\]\((?:https:[^#]+)#(\d+)\)/) ?? [];
		assert.ok(key && line.includes(home + 'gallery.html#' + number + ')'), line);
		assert.equal(shots[number-1]?.[2], key);
	}
});
