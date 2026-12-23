import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import { installSkillPack } from '../lib/host/skill-import.js';

function skillText(name) {
	return '---\nname: ' + name + ' # package name\ndescription: >-\n  Packaged skill with reference files\n---\nRead references/guide.md.\n';
}

async function skillRoot(t) {
	const root = await mkdtemp(join(tmpdir(), 'ai-team-skill-import-'));
	t.after(() => rm(root, { recursive: true, force: true }));
	return realpath(root);
}

function archive(entries) {
	const local = [];
	const central = [];
	let offset = 0;
	let centralSize = 0;
	for (const { path, data, mode = 0o100644, checksum } of entries) {
		const name = Buffer.from(path);
		const original = Buffer.from(data);
		const compressed = deflateRawSync(original);
		const crc = checksum ?? crc32(original);
		const header = Buffer.alloc(30);
		header.writeUInt32LE(0x04034b50);
		header.writeUInt16LE(20, 4);
		header.writeUInt16LE(0x0800, 6);
		header.writeUInt16LE(8, 8);
		header.writeUInt32LE(crc, 14);
		header.writeUInt32LE(compressed.length, 18);
		header.writeUInt32LE(original.length, 22);
		header.writeUInt16LE(name.length, 26);
		local.push(header, name, compressed);
		const record = Buffer.alloc(46);
		record.writeUInt32LE(0x02014b50);
		record.writeUInt16LE(0x0314, 4);
		header.copy(record, 6, 4, 28);
		record.writeUInt32LE((mode << 16) >>> 0, 38);
		record.writeUInt32LE(offset, 42);
		central.push(record, name);
		centralSize += record.length + name.length;
		offset += header.length + name.length + compressed.length;
	}
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50);
	end.writeUInt16LE(entries.length, 8);
	end.writeUInt16LE(entries.length, 10);
	end.writeUInt32LE(centralSize, 12);
	end.writeUInt32LE(offset, 16);
	return { zipBase64: Buffer.concat([...local, ...central, end]).toString('base64') };
}

test('ZIP skill import retains all files below the manifest and publishes the manifest before confirmation', async (t) => {
	const baseDir = await skillRoot(t);
	const manifest = '\uFEFF' + skillText('zipped-skill');
	const asset = Buffer.from([0, 17, 128, 255]);
	const result = await installSkillPack(archive([
		{ path: 'download/wrapped/SKILL.md', data: manifest },
		{ path: 'download/wrapped/references/guide.md', data: 'acceptance reference' },
		{ path: 'download/wrapped/assets/diagram.bin', data: asset },
		{ path: 'download/wrapped/examples/demo/SKILL.md', data: '# Example' },
	]), {
		baseDir, project: false,
		async confirm(ready) {
			assert.equal(await readFile(ready.path, 'utf8'), manifest);
			assert.deepEqual(await readFile(join(baseDir, 'skills', ready.name, 'assets', 'diagram.bin')), asset);
			return ready;
		},
	});
	assert.equal(result.name, 'zipped-skill');
	assert.equal(await readFile(join(baseDir, 'skills', result.name, 'references', 'guide.md'), 'utf8'), 'acceptance reference');
	assert.equal(await readFile(join(baseDir, 'skills', result.name, 'examples', 'demo', 'SKILL.md'), 'utf8'), '# Example');
	assert.deepEqual(await readdir(join(baseDir, 'skills')), ['zipped-skill']);
});

test('invalid archive paths, links, and ambiguous manifests leave the destination untouched', async (t) => {
	const baseDir = await skillRoot(t);
	const options = { baseDir, project: false, confirm() { assert.fail('invalid pack must not be published'); } };
	const manifest = { path: 'bundle/SKILL.md', data: skillText('test-pack') };
	for (const entry of [
		{ path: 'bundle/../outside.txt', data: 'outside' },
		{ path: 'bundle/COM1.txt', data: 'device' },
		{ path: 'bundle/link', data: 'another-directory', mode: 0o120777 },
		{ path: 'bundle/skill.md', data: 'duplicate path' },
		{ path: 'second/SKILL.md', data: skillText('second-skill') },
	]) {
		await assert.rejects(installSkillPack(archive([manifest, entry]), options), { code: 'E_INVALID_SKILL_PACK' });
	}
	assert.deepEqual(await readdir(baseDir), []);
});

test('failed verification or corrupt ZIP contents roll back the staging directory', async (t) => {
	const baseDir = await skillRoot(t);
	const manifest = { path: 'SKILL.md', data: skillText('rollback-pack') };
	const corrupt = archive([manifest, { path: 'assets/bad.bin', data: 'bad', checksum: 0 }]);
	await assert.rejects(installSkillPack(corrupt, {
		baseDir, project: true, confirm() { assert.fail('corrupt pack must not be published'); },
	}), /checksum/);
	const root = join(baseDir, '.dsh', 'skills');
	assert.deepEqual(await readdir(root), []);
	await assert.rejects(installSkillPack(archive([manifest]), {
		baseDir, project: true, async confirm({ path }) {
			assert.equal(await readFile(path, 'utf8'), manifest.data);
			throw new Error('catalog rejected the package');
		},
	}), /catalog rejected/);
	assert.deepEqual(await readdir(root), []);
});

test('a skill cannot replace an existing directory or take precedence over a flat skill', async (t) => {
	const baseDir = await skillRoot(t);
	const root = join(baseDir, 'skills');
	const target = join(root, 'existing-skill');
	await mkdir(target, { recursive: true });
	await writeFile(join(root, 'flat-skill.md'), '# Existing skill', 'utf8');
	const options = {
		baseDir, project: false, confirm() { assert.fail('conflicting pack must not be published'); },
	};
	for (const name of ['existing-skill', 'flat-skill']) {
		await assert.rejects(installSkillPack(archive([{ path: 'SKILL.md', data: skillText(name) }]), options), {
			code: 'E_SKILL_EXISTS', status: 409,
		});
	}
	assert.deepEqual(await readdir(target), []);
	assert.deepEqual(await readdir(root), ['existing-skill', 'flat-skill.md']);
});

test('the staged skill stays outside discovery and publication retries a temporary Windows lock', async (t) => {
	const baseDir = await skillRoot(t);
	const root = join(baseDir, 'skills');
	const text = skillText('retry-skill');
	let moves = 0;
	const result = await installSkillPack(archive([{ path: 'SKILL.md', data: text }]), {
		baseDir, project: false,
		async moveDirectory(source, target) {
			assert.equal(dirname(source), baseDir);
			assert.equal(await readFile(join(source, 'SKILL.md'), 'utf8'), text);
			assert.deepEqual(await readdir(root), []);
			moves += 1;
			if (moves === 1) throw Object.assign(new Error('temporary rename lock'), { code: 'EPERM' });
			await rename(source, target);
		},
		confirm(skill) { return skill; },
	});
	assert.equal(moves, 2);
	assert.equal(await readFile(result.path, 'utf8'), text);
	assert.deepEqual(await readdir(baseDir), ['skills']);
});
