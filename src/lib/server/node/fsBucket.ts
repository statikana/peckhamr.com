/**
 * An R2Bucket stand-in on the local disk, for running the site under Node (self-hosted).
 * Implements the slice of R2 the app uses: get (with ranges), head, put, delete, list
 * (prefix, delimiter, cursor) and multipart uploads.
 *
 * Layout under `root`:
 *   index.sqlite          one row per object (key, size, etag, metadata) and per open upload
 *   blobs/ab/<sha256>     object bytes, named by the SHA-256 of the key (keys can hold any text)
 *   multipart/<id>/<n>    parts of an unfinished multipart upload
 */
import { createHash, randomUUID } from 'node:crypto';
import { constants, createReadStream, createWriteStream, mkdirSync, rmSync, statSync } from 'node:fs';
import { copyFile, open, readFile, rename, rm, stat, statfs, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { DatabaseSync } from 'node:sqlite';

type HttpMetadata = Record<string, string | undefined>;
type CustomMetadata = Record<string, string>;
export type PutValue = string | ArrayBuffer | ArrayBufferView | ReadableStream | Blob | null | undefined;
export type Range = { offset?: number; length?: number; suffix?: number };

interface ObjectRow {
	key: string;
	size: number;
	etag: string;
	uploaded: number;
	http_metadata: string | null;
	custom_metadata: string | null;
}

const HTTP_HEADER_NAMES: Record<string, string> = {
	contentType: 'content-type',
	contentLanguage: 'content-language',
	contentDisposition: 'content-disposition',
	contentEncoding: 'content-encoding',
	cacheControl: 'cache-control',
	cacheExpiry: 'expires'
};

function normalizeHttpMetadata(m: unknown): HttpMetadata {
	if (!m) return {};
	if (m instanceof Headers) {
		const out: HttpMetadata = {};
		for (const [field, header] of Object.entries(HTTP_HEADER_NAMES)) {
			const v = m.get(header);
			if (v) out[field] = v;
		}
		return out;
	}
	const out: HttpMetadata = {};
	for (const [k, v] of Object.entries(m as Record<string, unknown>)) {
		if (v === undefined || v === null) continue;
		out[k] = v instanceof Date ? v.toUTCString() : String(v);
	}
	return out;
}

export class FsObject {
	readonly key: string;
	readonly version: string;
	readonly size: number;
	readonly etag: string;
	readonly httpEtag: string;
	readonly uploaded: Date;
	readonly httpMetadata: HttpMetadata;
	readonly customMetadata: CustomMetadata;
	readonly checksums = {};
	readonly storageClass = 'Standard';
	range?: Range;

	constructor(row: ObjectRow) {
		this.key = row.key;
		this.version = row.etag;
		this.size = row.size;
		this.etag = row.etag;
		this.httpEtag = `"${row.etag}"`;
		this.uploaded = new Date(row.uploaded);
		this.httpMetadata = row.http_metadata ? JSON.parse(row.http_metadata) : {};
		this.customMetadata = row.custom_metadata ? JSON.parse(row.custom_metadata) : {};
	}

	writeHttpMetadata(headers: Headers): void {
		for (const [field, header] of Object.entries(HTTP_HEADER_NAMES)) {
			const v = this.httpMetadata[field];
			if (v) headers.set(header, v);
		}
	}
}

export class FsObjectBody extends FsObject {
	readonly #path: string;
	readonly #start: number;
	readonly #end: number; // inclusive; -1 when empty
	#used = false;

	constructor(row: ObjectRow, path: string, range?: Range) {
		super(row);
		let start = 0;
		let end = row.size - 1;
		if (range) {
			if (range.suffix !== undefined) {
				start = Math.max(0, row.size - range.suffix);
			} else {
				start = Math.min(range.offset ?? 0, row.size);
				if (range.length !== undefined) end = Math.min(end, start + range.length - 1);
			}
			this.range = { offset: start, length: Math.max(0, end - start + 1) };
		}
		this.#path = path;
		this.#start = start;
		this.#end = end;
	}

	get bodyUsed(): boolean {
		return this.#used;
	}

	get body(): ReadableStream {
		this.#used = true;
		if (this.#end < this.#start) return new Blob([]).stream();
		return Readable.toWeb(
			createReadStream(this.#path, { start: this.#start, end: this.#end })
		) as unknown as ReadableStream;
	}

	async arrayBuffer(): Promise<ArrayBuffer> {
		this.#used = true;
		if (this.#end < this.#start) return new ArrayBuffer(0);
		const fh = await open(this.#path, 'r');
		try {
			const buf = Buffer.alloc(this.#end - this.#start + 1);
			await fh.read(buf, 0, buf.length, this.#start);
			return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
		} finally {
			await fh.close();
		}
	}

	async bytes(): Promise<Uint8Array> {
		return new Uint8Array(await this.arrayBuffer());
	}

	async text(): Promise<string> {
		return new TextDecoder().decode(await this.arrayBuffer());
	}

	async json<T = unknown>(): Promise<T> {
		return JSON.parse(await this.text()) as T;
	}

	async blob(): Promise<Blob> {
		return new Blob([await this.arrayBuffer()], { type: this.httpMetadata.contentType });
	}
}

export async function writeValue(path: string, value: PutValue): Promise<{ size: number; md5: string }> {
	const hash = createHash('md5');
	let size = 0;
	const tmp = `${path}.${randomUUID()}.tmp`;
	try {
		if (value instanceof ReadableStream || value instanceof Blob) {
			const web = value instanceof Blob ? value.stream() : value;
			const src = Readable.fromWeb(web as import('node:stream/web').ReadableStream);
			src.on('data', (chunk: Buffer) => {
				hash.update(chunk);
				size += chunk.length;
			});
			await pipeline(src, createWriteStream(tmp));
		} else {
			let bytes: Uint8Array;
			if (value === null || value === undefined) bytes = new Uint8Array(0);
			else if (typeof value === 'string') bytes = new TextEncoder().encode(value);
			else if (value instanceof ArrayBuffer) bytes = new Uint8Array(value);
			else bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
			hash.update(bytes);
			size = bytes.byteLength;
			await writeFile(tmp, bytes);
		}
		await rename(tmp, path);
	} catch (err) {
		await rm(tmp, { force: true });
		throw err;
	}
	return { size, md5: hash.digest('hex') };
}

export class FsBucket {
	readonly root: string;
	readonly #db: DatabaseSync;

	constructor(root: string) {
		this.root = root;
		mkdirSync(join(root, 'blobs'), { recursive: true });
		mkdirSync(join(root, 'multipart'), { recursive: true });
		this.#db = new DatabaseSync(join(root, 'index.sqlite'), { timeout: 5000 });
		this.#db.exec(`PRAGMA journal_mode = WAL;
			CREATE TABLE IF NOT EXISTS objects (
				key TEXT PRIMARY KEY,
				size INTEGER NOT NULL,
				etag TEXT NOT NULL,
				uploaded INTEGER NOT NULL,
				http_metadata TEXT,
				custom_metadata TEXT
			);
			CREATE TABLE IF NOT EXISTS uploads (
				upload_id TEXT PRIMARY KEY,
				key TEXT NOT NULL,
				http_metadata TEXT,
				custom_metadata TEXT,
				created INTEGER NOT NULL
			);`);
	}

	/** Size and free space of the disk underneath. */
	async capacity(): Promise<{ total: number; free: number }> {
		const fs = await statfs(this.root);
		return { total: fs.blocks * fs.bsize, free: fs.bavail * fs.bsize };
	}

	/** Where an object's bytes live. */
	blobPath(key: string): string {
		const h = createHash('sha256').update(key).digest('hex');
		return join(this.root, 'blobs', h.slice(0, 2), h);
	}

	#row(key: string): ObjectRow | undefined {
		return this.#db.prepare('SELECT * FROM objects WHERE key = ?').get(key) as ObjectRow | undefined;
	}

	#record(key: string, size: number, etag: string, http: HttpMetadata, custom: CustomMetadata): ObjectRow {
		const row: ObjectRow = {
			key,
			size,
			etag,
			uploaded: Date.now(),
			http_metadata: JSON.stringify(http),
			custom_metadata: JSON.stringify(custom)
		};
		this.#db
			.prepare(
				`INSERT INTO objects (key, size, etag, uploaded, http_metadata, custom_metadata)
				 VALUES (?, ?, ?, ?, ?, ?)
				 ON CONFLICT(key) DO UPDATE SET size = excluded.size, etag = excluded.etag,
				   uploaded = excluded.uploaded, http_metadata = excluded.http_metadata,
				   custom_metadata = excluded.custom_metadata`
			)
			.run(row.key, row.size, row.etag, row.uploaded, row.http_metadata, row.custom_metadata);
		return row;
	}

	async head(key: string): Promise<FsObject | null> {
		const row = this.#row(key);
		return row ? new FsObject(row) : null;
	}

	async get(key: string, options?: { range?: Range | Headers }): Promise<FsObjectBody | null> {
		const row = this.#row(key);
		return row ? new FsObjectBody(row, this.blobPath(key), FsBucket.rangeOf(options?.range)) : null;
	}

	static rangeOf(range: Range | Headers | undefined): Range | undefined {
		if (!(range instanceof Headers)) return range;
		const m = /^bytes=(\d*)-(\d*)$/.exec(range.get('range') ?? '');
		if (!m) return undefined;
		return m[1] === ''
			? { suffix: Number(m[2]) }
			: { offset: Number(m[1]), length: m[2] === '' ? undefined : Number(m[2]) - Number(m[1]) + 1 };
	}

	async put(
		key: string,
		value: PutValue,
		options?: { httpMetadata?: unknown; customMetadata?: CustomMetadata }
	): Promise<FsObject> {
		const path = this.blobPath(key);
		mkdirSync(join(path, '..'), { recursive: true });
		const { size, md5 } = await writeValue(path, value);
		return new FsObject(
			this.#record(key, size, md5, normalizeHttpMetadata(options?.httpMetadata), options?.customMetadata ?? {})
		);
	}

	/** Store a copy of a file already on this machine. On btrfs it shares the original's space and is instant. */
	async putFile(key: string, from: string, options?: { httpMetadata?: unknown }): Promise<FsObject> {
		const path = this.blobPath(key);
		mkdirSync(join(path, '..'), { recursive: true });
		const tmp = `${path}.${randomUUID()}.tmp`;
		try {
			await copyFile(from, tmp, constants.COPYFILE_FICLONE);
			await rename(tmp, path);
		} catch (err) {
			await rm(tmp, { force: true });
			throw err;
		}
		const { size, mtimeMs } = await stat(path);
		return new FsObject(this.#record(key, size, `${size.toString(36)}-${Math.round(mtimeMs).toString(36)}`, normalizeHttpMetadata(options?.httpMetadata), {}));
	}

	async delete(keys: string | string[]): Promise<void> {
		for (const key of Array.isArray(keys) ? keys : [keys]) {
			this.#db.prepare('DELETE FROM objects WHERE key = ?').run(key);
			await unlink(this.blobPath(key)).catch(() => {});
		}
	}

	async list(options: {
		prefix?: string;
		delimiter?: string;
		cursor?: string;
		startAfter?: string;
		limit?: number;
		include?: string[];
	} = {}): Promise<{ objects: FsObject[]; delimitedPrefixes: string[]; truncated: boolean; cursor?: string }> {
		const prefix = options.prefix ?? '';
		const limit = Math.max(1, Math.min(options.limit ?? 1000, 1000));
		const after = options.cursor ?? options.startAfter ?? '';
		const rows = this.#db
			.prepare(
				`SELECT * FROM objects WHERE key >= ? AND key < ? AND key > ? ORDER BY key LIMIT ?`
			)
			.all(prefix, prefix + '￿', after, limit * 50 + 1) as unknown as ObjectRow[];
		const objects: FsObject[] = [];
		const prefixes: string[] = [];
		let last = '';
		let count = 0;
		let i = 0;
		for (; i < rows.length && count < limit; i++) {
			const row = rows[i];
			if (row.key <= last) continue; // inside a prefix already reported
			const rest = row.key.slice(prefix.length);
			const at = options.delimiter ? rest.indexOf(options.delimiter) : -1;
			if (at >= 0) {
				const p = prefix + rest.slice(0, at + options.delimiter!.length);
				prefixes.push(p);
				last = p + '￿';
			} else {
				objects.push(new FsObject(row));
				last = row.key;
			}
			count++;
		}
		const more = rows.slice(i).some((r) => r.key > last);
		return more
			? { objects, delimitedPrefixes: prefixes, truncated: true, cursor: last }
			: { objects, delimitedPrefixes: prefixes, truncated: false };
	}

	async createMultipartUpload(
		key: string,
		/** `partBytes`: every part but the last is exactly this long. See FsMultipartUpload. */
		options?: { httpMetadata?: unknown; customMetadata?: CustomMetadata; partBytes?: number }
	): Promise<FsMultipartUpload> {
		const uploadId = randomUUID();
		const dir = join(this.root, 'multipart', uploadId);
		mkdirSync(dir, { recursive: true });
		if (options?.partBytes) {
			await writeFile(join(dir, WHOLE), '');
			await writeFile(join(dir, PART_BYTES), String(options.partBytes));
		}
		this.#db
			.prepare('INSERT INTO uploads (upload_id, key, http_metadata, custom_metadata, created) VALUES (?, ?, ?, ?, ?)')
			.run(
				uploadId,
				key,
				JSON.stringify(normalizeHttpMetadata(options?.httpMetadata)),
				JSON.stringify(options?.customMetadata ?? {}),
				Date.now()
			);
		return new FsMultipartUpload(this, key, uploadId);
	}

	resumeMultipartUpload(key: string, uploadId: string): FsMultipartUpload {
		return new FsMultipartUpload(this, key, uploadId);
	}

	/** @internal */
	upload(uploadId: string, key: string): { http_metadata: string; custom_metadata: string } {
		const row = this.#db
			.prepare('SELECT http_metadata, custom_metadata FROM uploads WHERE upload_id = ? AND key = ?')
			.get(uploadId, key) as { http_metadata: string; custom_metadata: string } | undefined;
		if (!row) throw new Error('The specified multipart upload does not exist.');
		return row;
	}

	/** @internal */
	finishUpload(uploadId: string, key: string, size: number, etag: string): FsObject {
		const up = this.upload(uploadId, key);
		this.#db.prepare('DELETE FROM uploads WHERE upload_id = ?').run(uploadId);
		rmSync(join(this.root, 'multipart', uploadId), { recursive: true, force: true });
		return new FsObject(
			this.#record(key, size, etag, JSON.parse(up.http_metadata), JSON.parse(up.custom_metadata))
		);
	}

	/** @internal */
	dropUpload(uploadId: string): void {
		this.#db.prepare('DELETE FROM uploads WHERE upload_id = ?').run(uploadId);
		rmSync(join(this.root, 'multipart', uploadId), { recursive: true, force: true });
	}

	close(): void {
		this.#db.close();
	}
}

/** In an upload's folder, when its parts have a fixed length: the file being put together, and that length. */
const WHOLE = 'whole';
const PART_BYTES = 'part-bytes';

/**
 * An upload in parts, in any order. When the part length is known from the start, each part goes
 * straight to its place in one file and finishing is only a rename, however big it is. Otherwise
 * the parts are kept apart and joined at the end.
 */
export class FsMultipartUpload {
	readonly key: string;
	readonly uploadId: string;
	readonly #bucket: FsBucket;

	constructor(bucket: FsBucket, key: string, uploadId: string) {
		this.#bucket = bucket;
		this.key = key;
		this.uploadId = uploadId;
	}

	#dir(): string {
		return join(this.#bucket.root, 'multipart', this.uploadId);
	}

	async uploadPart(partNumber: number, value: PutValue): Promise<{ partNumber: number; etag: string }> {
		this.#bucket.upload(this.uploadId, this.key);
		if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000) {
			throw new Error('Part number must be between 1 and 10000.');
		}
		const partBytes = await this.#partBytes();
		if (!partBytes) {
			const { md5 } = await writeValue(join(this.#dir(), String(partNumber)), value);
			return { partNumber, etag: md5 };
		}
		if (!(value instanceof ArrayBuffer) || value.byteLength > partBytes) throw new Error('Parts of a fixed length must be buffers no longer than that.');
		const bytes = new Uint8Array(value);
		const md5 = createHash('md5').update(bytes).digest('hex');
		const note = join(this.#dir(), `${partNumber}.md5`);
		await rm(note, { force: true }); // sent again: not there until it's written
		const file = await open(join(this.#dir(), WHOLE), 'r+');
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

	async #partBytes(): Promise<number> {
		return Number(await readFile(join(this.#dir(), PART_BYTES), 'utf8').catch(() => 0));
	}

	async abort(): Promise<void> {
		this.#bucket.dropUpload(this.uploadId);
	}

	async complete(parts: Array<{ partNumber: number; etag: string }>): Promise<FsObject> {
		this.#bucket.upload(this.uploadId, this.key);
		const dest = this.#bucket.blobPath(this.key);
		mkdirSync(join(dest, '..'), { recursive: true });
		const md5s = createHash('md5');
		if (await this.#partBytes()) {
			for (const part of parts) {
				const got = await readFile(join(this.#dir(), `${part.partNumber}.md5`), 'utf8').catch(() => '');
				if (!got) throw new Error(`Part ${part.partNumber} was not uploaded.`);
				if (got !== part.etag) throw new Error(`Part ${part.partNumber} etag does not match.`);
				md5s.update(Buffer.from(part.etag, 'hex'));
			}
			await rename(join(this.#dir(), WHOLE), dest);
			return this.#bucket.finishUpload(this.uploadId, this.key, (await stat(dest)).size, `${md5s.digest('hex')}-${parts.length}`);
		}
		const tmp = `${dest}.${randomUUID()}.tmp`;
		let size = 0;
		try {
			const out = createWriteStream(tmp);
			for (const part of parts) {
				const p = join(this.#dir(), String(part.partNumber));
				const s = await stat(p).catch(() => null);
				if (!s) throw new Error(`Part ${part.partNumber} was not uploaded.`);
				const bytes = await readFile(p);
				if (createHash('md5').update(bytes).digest('hex') !== part.etag) {
					throw new Error(`Part ${part.partNumber} etag does not match.`);
				}
				md5s.update(Buffer.from(part.etag, 'hex'));
				size += bytes.byteLength;
				if (!out.write(bytes)) await new Promise((r) => out.once('drain', r));
			}
			await new Promise<void>((resolve, reject) => out.end((err?: Error | null) => (err ? reject(err) : resolve())));
			await rename(tmp, dest);
		} catch (err) {
			await rm(tmp, { force: true });
			throw err;
		}
		return this.#bucket.finishUpload(this.uploadId, this.key, size, `${md5s.digest('hex')}-${parts.length}`);
	}
}

/** Size on disk of an object's bytes (for tests and checks). */
export function blobSize(bucket: FsBucket, key: string): number {
	try {
		return statSync(bucket.blobPath(key)).size;
	} catch {
		return -1;
	}
}
