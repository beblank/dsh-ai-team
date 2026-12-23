#!/usr/bin/env node
// Build the official online talent catalog @suifei/dsh-ai-team-catalog: generate a directory publishable with `npm publish` from the repo's talents/ + teams/.
//   node bin/build-catalog.mjs <outputDir> --version 1.0.0
// Copy only allowlisted files (isCatalogPath in lib/domain/catalog-sync.js) and write index.json (path / byte size / sha256).
// Before packaging, read every talent and team with the plugin's parser: a malformed entry fails the build instead of shipping.
import { mkdirSync, readFileSync, rmSync, writeFileSync, copyFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildIndex, CATALOG_PACKAGE } from '../lib/domain/catalog-sync.js';
import { loadCatalog, resolveTeam } from '../lib/domain/catalog.js';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const out = args.find((a) => !a.startsWith('--'));
const vi = args.indexOf('--version');
const version = vi >= 0 ? args[vi + 1] : undefined;
if (!out || !version) {
	console.error('Usage: node bin/build-catalog.mjs <outputDir> --version x.y.z');
	process.exit(2);
}

const diag = [];
const catalog = loadCatalog({ roots: [{ source: 'bundled', dir: repo }], diag: { append: (row) => diag.push(row) } });
for (const id of catalog.teams.keys()) resolveTeam(catalog, id, { diag: { append: (row) => diag.push(row) } });
if (diag.length > 0) {
	console.error('The catalog contains malformed entries; not packaging:\n' + diag.map((row) => JSON.stringify(row)).join('\n'));
	process.exit(1);
}

const { index, skipped } = buildIndex(repo, { version });
const dir = resolve(out);
if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
for (const file of index.files) {
	const target = join(dir, ...file.path.split('/'));
	mkdirSync(dirname(target), { recursive: true });
	copyFileSync(join(repo, ...file.path.split('/')), target);
}
writeFileSync(join(dir, 'index.json'), JSON.stringify(index, null, 2) + '\n');
const plugin = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'));
writeFileSync(join(dir, 'package.json'), JSON.stringify({
	name: CATALOG_PACKAGE,
	version,
	description: 'Wenyuan Pavilion (@suifei/dsh-ai-team) official online talent catalog: talents/ and teams/; the plugin syncs and verifies each file via index.json',
	license: plugin.license,
	author: plugin.author,
	homepage: plugin.homepage,
	repository: plugin.repository,
	keywords: ['deepseek-harness', 'dsh', 'ai-team', 'talents', 'catalog'],
	files: ['index.json', 'talents/**/*', 'teams/**/*', 'README.md', 'LICENSE'],
	publishConfig: { access: 'public' },
}, null, 2) + '\n');
writeFileSync(join(dir, 'README.md'), `# ${CATALOG_PACKAGE}\n\nWenyuan Pavilion ([@suifei/dsh-ai-team](https://www.npmjs.com/package/@suifei/dsh-ai-team)) official online talent catalog: ${catalog.talents.size} talents and ${catalog.teams.size} teams.\n\nNo manual installation: in Wenyuan Pavilion's "Add Member → Talent Market", click "Sync Online Catalog"; the plugin downloads each file per \`index.json\`, verifies sha256, and stores it under \`~/.dsh/ai-team/catalog/official/<version>/\`.\n`);
copyFileSync(join(repo, 'LICENSE'), join(dir, 'LICENSE'));
console.log(JSON.stringify({ out: dir, version, files: index.files.length, talents: catalog.talents.size, teams: catalog.teams.size, skipped }, null, 2));
