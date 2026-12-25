/**
 * The file store: ordinary files in ordinary folders under `root`, each at the path its key names.
 *
 *   <key>                  a stored file, e.g. backups/2026-12-24/peckhamr_drive.sql.gz
 *   .incoming/             files being written, renamed into place once they're whole
 *   .parts/<upload id>/    an upload in parts: `key`, `part-bytes`, `whole` (the file being put
 *                          together, each part written at its place) and `<n>.md5` per part received
 *
 * A key is a path: parts separated by `/`, none empty and none starting with a dot. Content types
 * are kept by whoever stored the file (its database row), not here.
 *
 * Until 2026-12-24 files were kept under hashed names with an index in index.sqlite, a copy of
 * Cloudflare R2's API. `convertOldLayout` moves them to their keys' paths the first time it runs.
 */
import { createHash, randomUUID } from 'node:crypto';
import { constants, createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmdirSync } from 'node:fs';
import { copyFile, open, readdir, readFile, rename, rm, rmdir, stat, statfs, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { DatabaseSync } from 'node:sqlite';

export type PutValue = string | ArrayBuffer | ArrayBufferView | ReadableStream | Blob | null | undefined;
export type Range = { offset?: number; length?: number; suffix?: number };

const INCOMING = '.incoming';
const PARTS = '.parts';

/** Throws unless `key` is a path inside the store. */
export function checkKey(key: string): string {
	if (!key || key.split('/').some((part) => !part || part.startsWith('.') || part.includes('\0'))) {
		throw new Error(`Not a file key: ${JSON.stringify(key)}`);
	}
	return key;
}

export class StoredFile {
	readonly key: string;
	readonly size: number;
	/** Changes whenever the contents do (size and modification time). */
	readonly etag: string;
	readonly uploaded: Date;

	constructor(key: string, size: number, mtimeMs: number) {
		this.key = key;
		this.size = size;
		this.etag = `${size.toString(36)}-${Math.round(mtimeMs).toString(36)}`;
		this.uploaded = new Date(mtimeMs);
	}
}

export class StoredFileBody extends StoredFile {
	readonly #path: string;
	readonly #start: number;
	readonly #end: number; // inclusive; -1 when empty
	/** Set when only part of the file was asked for: what was actually given. */
	readonly range?: { offset: number; length: number };

	constructor(key: string, size: number, mtimeMs: number, path: string, range?: Range) {
		super(key, size, mtimeMs);
		let start = 0;
		let end = size - 1;
		if (range) {
			if (range.suffix !== undefined) {
				start = Math.max(0, size - range.suffix);
			} else {
				start = Math.min(range.offset ?? 0, size);
				if (range.length !== undefined) end = Math.min(end, start + range.length - 1);
			}
			this.range = { offset: start, length: Math.max(0, end - start + 1) };
		}
		this.#path = path;
		this.#start = start;
		this.#end = end;
	}

	get body(): ReadableStream {
		if (this.#end < this.#start) return new Blob([]).stream();
		return Readable.toWeb(createReadStream(this.#path, { start: this.#start, end: this.#end })) as unknown as ReadableStream;
	}

	async bytes(): Promise<Uint8Array> {
		if (this.#end < this.#start) return new Uint8Array(0);
		const file = await open(this.#path, 'r');
		try {
			const out = new Uint8Array(this.#end - this.#start + 1);
			for (let done = 0; done < out.byteLength; ) {
				const { bytesRead } = await file.read(out, done, out.byteLength - done, this.#start + done);
				if (!bytesRead) break;
				done += bytesRead;
			}
			return out;
		} finally {
			await file.close();
		}
	}

	async arrayBuffer(): Promise<ArrayBuffer> {
		return (await this.bytes()).buffer as ArrayBuffer;
	}

	async text(): Promise<string> {
		return new TextDecoder().decode(await this.bytes());
	}
}

/** Writes `value` to `path` by way of a temporary file beside it, so `path` is never half written. */
export async function writeValue(path: string, value: PutValue): Promise<number> {
	let size = 0;
	const tmp = `${path}.${randomUUID()}.tmp`;
	try {
		if (value instanceof ReadableStream || value instanceof Blob) {
			const web = value instanceof Blob ? value.stream() : value;
			const src = Readable.fromWeb(web as import('node:stream/web').ReadableStream);
			src.on('data', (chunk: Buffer) => void (size += chunk.length));
			await pipeline(src, createWriteStream(tmp));
		} else {
			let bytes: Uint8Array;
			if (value === null || value === undefined) bytes = new Uint8Array(0);
			else if (typeof value === 'string') bytes = new TextEncoder().encode(value);
			else if (value instanceof ArrayBuffer) bytes = new Uint8Array(value);
			else bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
			size = bytes.byteLength;
			await writeFile(tmp, bytes);
		}
		await rename(tmp, path);
	} catch (err) {
		await rm(tmp, { force: true });
		throw err;
	}
	return size;
}

export class FileStore {
	readonly root: string;

	constructor(root: string) {
		this.root = root;
		mkdirSync(join(root, INCOMING), { recursive: true });
		mkdirSync(join(root, PARTS), { recursive: true });
		convertOldLayout(root);
	}

	/** Size and free space of the disk underneath. */
	async capacity(): Promise<{ total: number; free: number }> {
		const fs = await statfs(this.root);
		return { total: fs.blocks * fs.bsize, free: fs.bavail * fs.bsize };
	}

	/** Where a stored file is on disk. */
	pathOf(key: string): string {
		return join(this.root, checkKey(key));
	}

	async head(key: string): Promise<StoredFile | null> {
		const st = await stat(this.pathOf(key)).catch(() => null);
		return st?.isFile() ? new StoredFile(key, st.size, st.mtimeMs) : null;
	}

	async get(key: string, options?: { range?: Range | Headers }): Promise<StoredFileBody | null> {
		const path = this.pathOf(key);
		const st = await stat(path).catch(() => null);
		return st?.isFile() ? new StoredFileBody(key, st.size, st.mtimeMs, path, FileStore.rangeOf(options?.range)) : null;
	}

	static rangeOf(range: Range | Headers | undefined): Range | undefined {
		if (!(range instanceof Headers)) return range;
		const m = /^bytes=(\d*)-(\d*)$/.exec(range.get('range') ?? '');
		if (!m) return undefined;
		return m[1] === ''
			? { suffix: Number(m[2]) }
			: { offset: Number(m[1]), length: m[2] === '' ? undefined : Number(m[2]) - Number(m[1]) + 1 };
	}

	/** Moves a finished file from .incoming into place. */
	async #place(tmp: string, key: string): Promise<StoredFile> {
		const path = this.pathOf(key);
		mkdirSync(dirname(path), { recursive: true });
		await rename(tmp, path);
		return (await this.head(key))!;
	}

	async put(key: string, value: PutValue): Promise<StoredFile> {
		checkKey(key);
		const tmp = join(this.root, INCOMING, randomUUID());
		await writeValue(tmp, value);
		return this.#place(tmp, key);
	}

	/** Store a copy of a file already on this machine. On btrfs it shares the original's space and is instant. */
	async putFile(key: string, from: string): Promise<StoredFile> {
		checkKey(key);
		const tmp = join(this.root, INCOMING, randomUUID());
		try {
			await copyFile(from, tmp, constants.COPYFILE_FICLONE);
			return await this.#place(tmp, key);
		} catch (err) {
			await rm(tmp, { force: true });
			throw err;
		}
	}

	/** Deletes the files, and folders they leave empty. Missing ones are no error. */
	async delete(keys: string | string[]): Promise<void> {
		for (const key of Array.isArray(keys) ? keys : [keys]) {
			let path = this.pathOf(key);
			await unlink(path).catch(() => {});
			for (let i = key.split('/').length - 1; i > 0; i--) {
				path = dirname(path);
				if (!(await rmdir(path).then(() => true, () => false))) break;
			}
		}
	}

	/** Every stored key that starts with `prefix`, sorted. */
	async list(prefix = ''): Promise<string[]> {
		const out: string[] = [];
		const base = prefix.includes('/') ? prefix.slice(0, prefix.lastIndexOf('/')) : '';
		const walk = async (rel: string) => {
			const entries = await readdir(rel ? join(this.root, rel) : this.root, { withFileTypes: true }).catch(() => []);
			for (const e of entries) {
				if (e.name.startsWith('.')) continue;
				const key = rel ? `${rel}/${e.name}` : e.name;
				if (e.isDirectory()) {
					if (key.startsWith(prefix) || prefix.startsWith(`${key}/`)) await walk(key);
				} else if (e.isFile() && key.startsWith(prefix)) out.push(key);
			}
		};
		await walk(base);
		return out.sort();
	}

	/** An upload in parts of `partBytes` each (the last may be shorter), sent in any order. */
	async createMultipartUpload(key: string, options: { partBytes: number }): Promise<PartialUpload> {
		checkKey(key);
		if (!(options.partBytes > 0)) throw new Error('An upload in parts needs a part length.');
		const uploadId = randomUUID();
		const dir = join(this.root, PARTS, uploadId);
		mkdirSync(dir, { recursive: true });
		await writeFile(join(dir, 'key'), key);
		await writeFile(join(dir, 'part-bytes'), String(options.partBytes));
		await writeFile(join(dir, 'whole'), '');
		return new PartialUpload(this, key, uploadId);
	}

	resumeMultipartUpload(key: string, uploadId: string): PartialUpload {
		return new PartialUpload(this, key, uploadId);
	}
}

/**
 * An upload in parts. Each part goes straight to its place in one file, so finishing is only a
 * rename, however big the file is.
 */
export class PartialUpload {
	readonly key: string;
	readonly uploadId: string;
	readonly #store: FileStore;

	constructor(store: FileStore, key: string, uploadId: string) {
		this.#store = store;
		this.key = key;
		this.uploadId = uploadId;
	}

	#dir(): string {
		if (!/^[\w-]+$/.test(this.uploadId)) throw new Error('The specified multipart upload does not exist.');
		return join(this.#store.root, PARTS, this.uploadId);
	}

	/** The part length, after checking the upload exists and is for this key. */
	async #partBytes(): Promise<number> {
		const key = await readFile(join(this.#dir(), 'key'), 'utf8').catch(() => null);
		if (key !== this.key) throw new Error('The specified multipart upload does not exist.');
		return Number(await readFile(join(this.#dir(), 'part-bytes'), 'utf8'));
	}

	async uploadPart(partNumber: number, value: PutValue): Promise<{ partNumber: number; etag: string }> {
		const partBytes = await this.#partBytes();
		if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000) {
			throw new Error('Part number must be between 1 and 10000.');
		}
		if (!(value instanceof ArrayBuffer) || value.byteLength > partBytes) throw new Error('Parts must be buffers no longer than the part length.');
		const bytes = new Uint8Array(value);
		const md5 = createHash('md5').update(bytes).digest('hex');
		const note = join(this.#dir(), `${partNumber}.md5`);
		await rm(note, { force: true }); // sent again: not there until it's written
		const file = await open(join(this.#dir(), 'whole'), 'r+');
		try {
			for (let done = 0; done < bytes.byteLength; ) {
				done += (await file.write(bytes, done, bytes.byteLength - done, (partNumber - 1) * partBytes + done)).bytesWritten;
			}
		} finally {
			await file.close();
		}
		await writeFile(note, md5);
		return { partNumber, etag: md5 };
	}

	async abort(): Promise<void> {
		await rm(this.#dir(), { recursive: true, force: true });
	}

	async complete(parts: Array<{ partNumber: number; etag: string }>): Promise<StoredFile> {
		await this.#partBytes();
		for (const part of parts) {
			const got = await readFile(join(this.#dir(), `${part.partNumber}.md5`), 'utf8').catch(() => '');
			if (!got) throw new Error(`Part ${part.partNumber} was not uploaded.`);
			if (got !== part.etag) throw new Error(`Part ${part.partNumber} etag does not match.`);
		}
		const path = this.#store.pathOf(this.key);
		mkdirSync(dirname(path), { recursive: true });
		await rename(join(this.#dir(), 'whole'), path);
		await this.abort();
		return (await this.#store.head(this.key))!;
	}
}

/** Where a key of the old layout lives now: the nightly dumps left `_backups/d1/` for `backups/`. */
export function keyAfterConversion(key: string): string {
	if (key.startsWith('_backups/d1/')) return `backups/${key.slice('_backups/d1/'.length)}`;
	if (key.startsWith('_backups/')) return `backups/${key.slice('_backups/'.length)}`;
	return key;
}

/**
 * Moves files from the old layout (blobs/ab/<sha256 of the key>, listed in index.sqlite) to their
 * keys' paths. Only renames, so it's quick and loses nothing; safe to run again if interrupted.
 * The old index, and anything that couldn't move, ends up in .before-plain-folders/.
 */
export function convertOldLayout(root: string): void {
	const index = join(root, 'index.sqlite');
	if (!existsSync(index)) return;
	const db = new DatabaseSync(index);
	const keys = (db.prepare('SELECT key FROM objects').all() as Array<{ key: string }>).map((r) => r.key);
	db.close();
	let moved = 0;
	const stayed: string[] = [];
	for (const key of keys) {
		const h = createHash('sha256').update(key).digest('hex');
		const from = join(root, 'blobs', h.slice(0, 2), h);
		if (!existsSync(from)) continue; // moved on an earlier run, or never there
		try {
			const to = join(root, checkKey(keyAfterConversion(key)));
			if (existsSync(to)) throw new Error('already there');
			mkdirSync(dirname(to), { recursive: true });
			renameSync(from, to);
			moved++;
		} catch (err) {
			stayed.push(`${key} (${err instanceof Error ? err.message : err})`);
		}
	}
	// Hash folders the moves emptied go, so whatever is left in blobs/ is what didn't move.
	const blobs = existsSync(join(root, 'blobs')) ? readdirSync(join(root, 'blobs'), { withFileTypes: true }) : [];
	for (const sub of blobs.filter((e) => e.isDirectory())) {
		try {
			rmdirSync(join(root, 'blobs', sub.name));
		} catch {
			// not empty
		}
	}
	const aside = join(root, '.before-plain-folders');
	mkdirSync(aside, { recursive: true });
	for (const name of ['index.sqlite', 'index.sqlite-wal', 'index.sqlite-shm', 'blobs', 'multipart']) {
		if (existsSync(join(root, name))) renameSync(join(root, name), join(aside, name));
	}
	console.log(`[files] moved ${moved} of ${keys.length} files to plain folders; the old index is in ${aside}`);
	for (const s of stayed) console.error(`[files] left in ${aside}/blobs: ${s}`);
}
