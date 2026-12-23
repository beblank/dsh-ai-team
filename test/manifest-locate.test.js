// #26: When the DSH Desktop host has no loader.internal, locatePkgJson in dsh-client-modules takes the CJS fallback:
//   createRequire(baseUrl).resolve(`${name}/package.json`); failures are swallowed by catch -> the client row is dropped silently -> no sidebar entry.
// This test reproduces that fallback branch with the same call from the repo root (package self-reference, equivalent to the profile's node_modules resolution).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const pkgPath = fileURLToPath(new URL('../package.json', import.meta.url));
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));

test('#26 the manifest resolves through the CJS fallback that Desktop uses', () => {
	const located = createRequire(pkgPath).resolve(`${pkg.name}/package.json`);
	assert.equal(located, pkgPath);
});

test('#26 the client entry the host reads from dsh.client still resolves', () => {
	assert.equal(pkg.dsh.client.platform, 'web');
	const client = createRequire(pkgPath).resolve(`${pkg.name}/client`);
	assert.equal(client, fileURLToPath(new URL('../client.js', import.meta.url)));
});
