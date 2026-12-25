// Read from the self-hosted file bucket (src/lib/server/platform/fileStore.ts), e.g. a nightly
// database dump on the rig or in the laptop's copy of it:
//   node scripts/file-store-get.mjs <files-dir>                     list the backups
//   node scripts/file-store-get.mjs <files-dir> <prefix>/           list keys under a prefix
//   node scripts/file-store-get.mjs <files-dir> <key> <out-file>    save one object
import { writeFile } from 'node:fs/promises';
import { FileStore } from '../src/lib/server/platform/fileStore.ts';

const [dir, key = '_backups/', out] = process.argv.slice(2);
if (!dir) {
	console.error('usage: file-store-get.mjs <files-dir> [<prefix>/ | <key> <out-file>]');
	process.exit(2);
}
const bucket = new FileStore(dir);
if (key.endsWith('/') || !out) {
	let cursor;
	do {
		const page = await bucket.list({ prefix: key, cursor });
		for (const o of page.objects) console.log(`${o.uploaded.toISOString()}  ${String(o.size).padStart(10)}  ${o.key}`);
		cursor = page.truncated ? page.cursor : undefined;
	} while (cursor);
} else {
	const obj = await bucket.get(key);
	if (!obj) {
		console.error(`no object ${key}`);
		process.exit(1);
	}
	await writeFile(out, new Uint8Array(await obj.arrayBuffer()));
	console.log(`wrote ${out} (${obj.size} bytes)`);
}
bucket.close();
