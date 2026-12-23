// Copy the R2 objects the site's databases reference into the on-disk bucket the self-hosted
// site uses (src/lib/server/node/fsBucket.ts). Keys and content types come from the imported
// SQLite databases (scripts/import-d1-export.mjs); bytes come through `wrangler r2 object get`.
// D1 backups (_backups/) aren't copied: the databases themselves are.
// Objects already on disk are skipped (keys are never reused), so it can be re-run for a final sync.
//   node scripts/copy-r2-to-disk.mjs <bucket> <db-dir> <files-dir>
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { FsBucket } from '../src/lib/server/node/fsBucket.ts';

const run = promisify(execFile);
const [bucketName, dbDir, filesDir] = process.argv.slice(2);
if (!bucketName || !dbDir || !filesDir) {
	console.error('usage: copy-r2-to-disk.mjs <bucket> <db-dir> <files-dir>');
	process.exit(2);
}

// key -> content type, from every table that stores an R2 key.
const SOURCES = [
	['drive', 'SELECT r2_key AS k, mime_type AS t FROM drive_files'],
	['drive', 'SELECT r2_key AS k, mime_type AS t FROM drive_upload_pending'],
	['drive', 'SELECT input_r2_key AS k, mime_type AS t FROM studio_jobs'],
	['drive', 'SELECT output_r2_key AS k, output_mime AS t FROM studio_jobs'],
	['notes', 'SELECT r2_key AS k, mime_type AS t FROM note_assets'],
	['notes', 'SELECT r2_key AS k, mime_type AS t FROM note_uploads'],
	['notes', "SELECT voice_r2_key AS k, '' AS t FROM note_uploads"]
];
const wanted = new Map();
for (const [domain, sql] of SOURCES) {
	const db = new DatabaseSync(join(dbDir, `${domain}.sqlite`), { readOnly: true });
	for (const { k, t } of db.prepare(sql).all()) if (k) wanted.set(k, t || wanted.get(k) || '');
	db.close();
}

const bucket = new FsBucket(filesDir);
let copied = 0;
let skipped = 0;
let missing = 0;
let bytes = 0;
const keys = [...wanted.keys()];
async function copy(key) {
	if (await bucket.head(key)) {
		skipped++;
		return;
	}
	let data;
	try {
		const { stdout } = await run(
			'npx',
			['wrangler', 'r2', 'object', 'get', `${bucketName}/${key}`, '--remote', '--pipe'],
			{ encoding: 'buffer', maxBuffer: 1 << 30 }
		);
		data = stdout;
	} catch (err) {
		if (/does not exist|not found|10007/i.test(String(err.stderr ?? err))) {
			missing++;
			console.log(`  missing in R2: ${key}`);
			return;
		}
		throw err;
	}
	const type = wanted.get(key);
	await bucket.put(key, data, { httpMetadata: type ? { contentType: type } : {} });
	copied++;
	bytes += data.byteLength;
}
// a few wrangler processes at a time
const queue = [...keys];
await Promise.all(
	Array.from({ length: 8 }, async () => {
		for (let key = queue.shift(); key !== undefined; key = queue.shift()) {
			await copy(key);
			const done = copied + skipped + missing;
			if (done % 50 === 0) console.log(`  ${done}/${keys.length}...`);
		}
	})
);
bucket.close();
console.log(
	`${bucketName}: ${keys.length} referenced objects; ${copied} copied (${(bytes / 1e6).toFixed(1)} MB), ${skipped} already present, ${missing} missing in R2`
);
