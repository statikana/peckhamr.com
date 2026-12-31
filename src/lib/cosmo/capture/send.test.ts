/** The sender against the server's own code, with a connection that fails at every point it can. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { UPLOAD_PART_BYTES, uploadPart, type PartStore } from '../../server/cosmo/keys.ts';
import { OWNER_UPLOAD, completeOwnerUpload, resumeOwnerUpload } from '../../server/cosmo/ownerUploads.ts';
import { openSqlite } from '../../server/platform/sqlite.ts';
import { tempStore } from '../../server/platform/testStore.ts';
import { SendError } from '../sendParts.ts';
import { StillHere, sendCapture, type Ways } from './send.ts';

const NOW = 1_800_000_000_000;
const capture = { id: 'fil_mjtest01_0123456789', name: '2026-12-31 14.05 Recording.m4a', mime: 'audio/mp4', at: NOW - 5000 };
const body = new Blob([new Uint8Array(UPLOAD_PART_BYTES).fill(1), new Uint8Array(UPLOAD_PART_BYTES).fill(2), 'the end']);

/** `fails(what)`: 'before' the site heard of it, or 'after' it did it and before we heard back. */
function connection(fails: (what: string) => 'before' | 'after' | null) {
	const db = openSqlite(':memory:', { migrate: ['drive'] });
	const { bucket } = tempStore();
	const store = bucket as unknown as PartStore;
	let sent = 0;
	const through = async <T>(what: string, work: () => Promise<T>, lost: Error): Promise<T> => {
		const at = fails(what);
		if (at === 'before') throw lost;
		const done = await work();
		if (at === 'after') throw lost;
		return done;
	};
	const ways: Pick<Ways, 'post' | 'put' | 'sleep'> = {
		sleep: async () => {},
		post: (async (b: Record<string, any>) =>
			through(
				b.action,
				async () => (b.action === 'upload_start' ? resumeOwnerUpload(db, store, 'me', b.file_id, { name: b.name, mime: b.mime, size: b.size }, NOW) : { file: await completeOwnerUpload(db, store, 'me', b.file_id, '', b.parts, NOW, undefined, b.made) }),
				new StillHere('offline', 'gone')
			)) as Ways['post'],
		put: async (url, blob) => {
			const n = Number(new URL(url, 'http://x').searchParams.get('part'));
			return through(`part ${n}`, async () => (sent++, uploadPart(db, store, OWNER_UPLOAD, capture.id, n, blob.size, await blob.arrayBuffer())), new SendError('The connection dropped'));
		}
	};
	const files = async () => (await db.prepare('SELECT id, name, size_bytes, created_at FROM drive_files').all<{ id: string; name: string; size_bytes: number; created_at: number }>()).results.map((r) => ({ ...r }));
	return { ways, files, bucket, sent: () => sent };
}
const go = (ways: Pick<Ways, 'post' | 'put' | 'sleep'>, onProgress = (_: number) => {}) => sendCapture(capture, body, { signal: new AbortController().signal, onProgress, ...ways });

test('whatever fails, and on whichever side of the answer, it ends as one whole file', async () => {
	for (const when of ['before', 'after'] as const) {
		for (const what of ['upload_start', 'part 1', 'part 2', 'part 3', 'upload_complete']) {
			let left = 1;
			const { ways, files, bucket } = connection((w) => (w === what && left-- > 0 ? when : null));
			let tries = 1;
			while (!(await go(ways).catch(() => null))) tries++;
			assert.ok(tries <= 2, `${what}, ${when}`);
			assert.deepEqual(await files(), [{ id: capture.id, name: capture.name, size_bytes: body.size, created_at: capture.at }], `${what}, ${when}`);
			const kept = new Uint8Array(await (await bucket.get(`drive/me/${capture.id}`))!.arrayBuffer());
			assert.deepEqual([kept[0], kept[UPLOAD_PART_BYTES], new TextDecoder().decode(kept.subarray(2 * UPLOAD_PART_BYTES))], [1, 2, 'the end'], `${what}, ${when}`);
		}
	}
});

test('after a long break only what’s missing goes', async () => {
	let broken = 'part 3';
	const { ways, files, sent } = connection((what) => (what === broken ? 'before' : null));
	await assert.rejects(go(ways), StillHere);
	broken = 'upload_start';
	await assert.rejects(go(ways), (err: StillHere) => err.reason === 'offline');
	assert.deepEqual([sent(), await files()], [2, []]);

	broken = '';
	const progress: number[] = [];
	await go(ways, (bytes) => progress.push(bytes));
	assert.deepEqual([sent(), (await files()).length], [3, 1]);
	assert.equal(progress[1], 2 * UPLOAD_PART_BYTES, 'what was there counts from the start');
});
