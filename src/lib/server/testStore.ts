/** For tests: the real file store, in a folder that goes away with the process. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FileStore } from './node/fileStore.ts';

const dirs: string[] = [];
process.on('exit', () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

export function tempStore() {
	const dir = mkdtempSync(join(tmpdir(), 'bucket-'));
	dirs.push(dir);
	const bucket = new FileStore(join(dir, 'files'));
	return { dir, bucket, has: async (key: string) => !!(await bucket.head(key)), text: async (key: string) => (await bucket.get(key))?.text() };
}
