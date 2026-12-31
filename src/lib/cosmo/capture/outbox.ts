/**
 * What was captured and isn't in Cosmo yet. It stays in this browser (IndexedDB) until the server says it
 * has it: a recording arrives here in pieces of a few seconds while it runs, a file is copied in first.
 * So a crash, an empty battery or a closed page loses seconds at most.
 *
 * Pieces are plain bytes. Safari has lost Blobs it stored, and what a phone's file picker gives is gone
 * once the page is. What a browser won't store stays in memory, and `safe` says so.
 */
import { flatten } from './mp4.ts';
import type { Source } from '../sendParts.ts';

export interface Capture {
	/** The id its file will have in Cosmo. */
	id: string;
	kind: 'recording' | 'photo' | 'file';
	name: string;
	mime: string;
	at: number;
	/** Bytes and pieces so far. */
	size: number;
	pieces: number;
	/** Being recorded or copied in; `ready` once it's all here. */
	state: 'filling' | 'ready';
	/** How long it was recorded, by the clock. */
	seconds?: number;
	/** Something the person should know about it. */
	note?: string;
}

/** An id as Cosmo makes them (server/cosmo/rows.ts). */
export const newId = (at: number) => `fil_${at.toString(36)}_${[...crypto.getRandomValues(new Uint8Array(5))].map((b) => b.toString(16).padStart(2, '0')).join('')}`;

const lockOf = (id: string) => `capture ${id}`;
/** Marks a capture as being filled, until the function this gives is called or the page is gone. */
export const hold = (id: string): Promise<() => void> => new Promise((held) => void navigator.locks.request(lockOf(id), () => new Promise<void>((letGo) => held(letGo))));
/** Does `work` if no page is filling this one any more. */
export const ifLeft = (id: string, work: () => Promise<void>): Promise<void> => navigator.locks.request(lockOf(id), { ifAvailable: true }, async (free) => void (free && (await work())));

/** A file is cut into these. Small enough for a phone's memory, and a part that's sent is a few of them. */
const PIECE = 5 * 1024 * 1024;

const open = () =>
	new Promise<IDBDatabase>((done, fail) => {
		const asked = indexedDB.open('capture', 1);
		asked.onupgradeneeded = () => {
			asked.result.createObjectStore('captures', { keyPath: 'id' });
			asked.result.createObjectStore('pieces'); // under [id, number]
		};
		asked.onsuccess = () => done(asked.result);
		asked.onerror = () => fail(asked.error);
		// Some versions of Safari never answer.
		setTimeout(() => fail(new Error('no answer')), 5000);
	});

type Piece = ArrayBuffer | Blob;

export class Outbox {
	#db: Promise<IDBDatabase> | null = null;
	/** What only the memory has. */
	#loose = new Map<string, { capture: Capture; pieces: Map<number, Piece> }>();

	async #do<T>(mode: IDBTransactionMode, work: (captures: IDBObjectStore, pieces: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
		for (let again = false; ; again = true) {
			const db = await (this.#db ??= open());
			try {
				return await new Promise<T>((done, fail) => {
					// Strict: on the disk, not only on its way there.
					const t = db.transaction(['captures', 'pieces'], mode, { durability: 'strict' });
					const asked = work(t.objectStore('captures'), t.objectStore('pieces'));
					t.oncomplete = () => done((asked as IDBRequest<T>)?.result);
					t.onabort = () => fail(t.error ?? new Error('stopped'));
				});
			} catch (err) {
				// iOS cuts the connection to the database while a page is in the background. A new one works.
				if (again || (err as Error).name === 'QuotaExceededError') throw err;
				db.close();
				this.#db = null;
			}
		}
	}

	/** Can this browser store anything at all? */
	async works(): Promise<boolean> {
		const id = `test ${Math.random()}`;
		try {
			await this.#do('readwrite', (_, pieces) => pieces.put(new ArrayBuffer(1), [id, 0]));
			await this.#do('readwrite', (_, pieces) => pieces.delete([id, 0]));
			return true;
		} catch {
			return false;
		}
	}

	/** Oldest first. */
	async list(): Promise<Capture[]> {
		const kept = await this.#do<Capture[]>('readonly', (captures) => captures.getAll()).catch(() => []);
		const loose = [...this.#loose.values()].map((l) => l.capture);
		return [...kept.filter((c) => !this.#loose.has(c.id)), ...loose].sort((a, b) => a.at - b.at);
	}

	/** False: some of it is only in memory, and goes with the page. */
	safe = (id: string) => !this.#loose.has(id);

	#hold(c: Capture, piece?: Piece) {
		const l = this.#loose.get(c.id) ?? { capture: c, pieces: new Map<number, Piece>() };
		l.capture = c;
		if (piece) l.pieces.set(c.pieces - 1, piece);
		this.#loose.set(c.id, l);
	}

	async save(c: Capture): Promise<void> {
		// With a piece missing on the disk it mustn't say there that it's ready.
		if (!this.safe(c.id)) return this.#hold(c);
		await this.#do('readwrite', (captures) => captures.put(c)).catch(() => this.#hold(c));
	}

	/** The next piece. `instead` is what to keep in memory if it can't be stored. */
	async add(c: Capture, bytes: ArrayBuffer, instead: Piece = bytes): Promise<Capture> {
		const next = { ...c, size: c.size + bytes.byteLength, pieces: c.pieces + 1 };
		if (!this.safe(c.id)) this.#hold(next, instead);
		else
			await this.#do('readwrite', (captures, pieces) => {
				pieces.put(bytes, [c.id, c.pieces]);
				captures.put(next);
			}).catch(() => this.#hold(next, instead));
		return next;
	}

	/** Copies a file in, piece by piece. */
	async fill(c: Capture, file: Blob): Promise<Capture> {
		await this.save(c);
		for (let at = 0; at < file.size; at += PIECE) {
			const part = file.slice(at, at + PIECE);
			c = await this.add(c, await part.arrayBuffer(), part);
		}
		c = { ...c, state: 'ready' };
		await this.save(c);
		return c;
	}

	async remove(id: string): Promise<void> {
		this.#loose.delete(id);
		await this.#do('readwrite', (captures, pieces) => {
			captures.delete(id);
			pieces.delete(IDBKeyRange.bound([id, 0], [id, Infinity]));
		});
	}

	/** Pieces `from` to `to`, both included. What's in memory always comes after what was stored. */
	async #pieces(id: string, from: number, to: number): Promise<Piece[]> {
		const kept = await this.#do<Piece[]>('readonly', (_, pieces) => pieces.getAll(IDBKeyRange.bound([id, from], [id, to]))).catch(() => []);
		const all = [...kept, ...[...(this.#loose.get(id)?.pieces ?? [])].filter(([n]) => n >= from && n <= to).map(([, p]) => p)];
		if (all.length !== to - from + 1) throw new Error('A piece of it can’t be read on this device');
		return all;
	}

	/** The capture as it goes to Cosmo. A file is read a part at a time, whatever its size. */
	async source(c: Capture): Promise<Source> {
		if (c.kind === 'recording') return (await this.recording(c)).blob;
		return {
			size: c.size,
			slice: async (from, to) => {
				const first = Math.floor(from / PIECE);
				const pieces = await this.#pieces(c.id, first, Math.ceil(to / PIECE) - 1);
				return new Blob(pieces).slice(from - first * PIECE, to - first * PIECE);
			}
		};
	}

	/** A recording as one file that plays, and how long it is, if that can be told. */
	async recording(c: Capture): Promise<{ blob: Blob; seconds: number | null }> {
		const bytes = new Uint8Array(c.size);
		let at = 0;
		for (let n = 0; n < c.pieces; n += 200)
			for (const p of (await this.#pieces(c.id, n, Math.min(n + 200, c.pieces) - 1)) as ArrayBuffer[]) {
				bytes.set(new Uint8Array(p), at);
				at += p.byteLength;
			}
		let flat = null;
		try {
			flat = flatten(bytes);
		} catch (err) {
			console.warn('[capture] sent as it was recorded:', err);
		}
		return { blob: new Blob(flat ? [flat.head, ...flat.media] : [bytes], { type: c.mime }), seconds: flat?.seconds ?? null };
	}
}
