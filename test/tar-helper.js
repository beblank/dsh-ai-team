// Shared by tests: an npm-package-shaped tgz (used by the fake registries for the online talent catalog and avatar library).
import { gzipSync } from 'node:zlib';

/** Tar packing for tests (ustar; long paths use pax headers), same shape as npm pack: every file lives under package/. */
export function tarOf(files) {
	const blocks = [];
	const header = (name, size, type) => {
		const block = Buffer.alloc(512);
		block.write(name.slice(0, 100), 0, 'utf8');
		block.write('0000644\0', 100); block.write('0000000\0', 108); block.write('0000000\0', 116);
		block.write(size.toString(8).padStart(11, '0') + '\0', 124);
		block.write('00000000000\0', 136);
		block.write('        ', 148);
		block.write(type, 156);
		block.write('ustar\0', 257); block.write('00', 263);
		let sum = 0; for (const byte of block) sum += byte;
		block.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
		return block;
	};
	const pad = (buf) => Buffer.concat([buf, Buffer.alloc((512 - (buf.length % 512)) % 512)]);
	for (const [path, content] of Object.entries(files)) {
		const name = `package/${path}`;
		const body = Buffer.from(content);
		if (Buffer.byteLength(name) > 100) {
			const rec = ` path=${name}\n`;
			let len = rec.length + 2; while (String(len).length + rec.length !== len) len = String(len).length + rec.length;
			const pax = Buffer.from(`${len}${rec}`);
			blocks.push(header('PaxHeader', pax.length, 'x'), pad(pax));
		}
		blocks.push(header(name, body.length, '0'), pad(body));
	}
	blocks.push(Buffer.alloc(1024));
	return gzipSync(Buffer.concat(blocks));
}
