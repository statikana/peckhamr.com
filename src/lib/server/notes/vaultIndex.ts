/**
 * The class notes, read from the vault's folder on the rig. The folder is the truth; the notes
 * database is an index of it that this keeps in step, like cosmo/tree.ts does for Cosmo.
 *
 * $VAULT_ROOT is the vault (/srv/vault on the rig, where this process can see only classes/ and
 * "Lecture Data"/, and only read). What goes in is decided here:
 *   - notes inside a course folder: classes/<course>/...md, no dotfiles
 *   - not a version marked `note_check: held`; the last good one stays
 *   - files those notes embed, from the same two folders, and no others
 * All of it is Ryan's to read. Everyone else gets a note only from the day in its `published:` on,
 * like a post on the blog, and the files it shows with it (PUBLIC).
 */
import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { extractFrontmatterMeta, inferCourseFromPath, normalizeNotePath } from '../../notes/organization.ts';
import { LECTURE_DATA, embedsOf, resolveNotePath, sectionsOf } from '../../notes/sections.ts';
import { sha256Hex } from '../platform/crypto.ts';
import { deletePassages, noteSource, replacePassages } from '../search/store.ts';

const HELD = /^---\n(?:.*\n)*?note_check:\s*["']?held\b/;
/** For notes and note_assets: what anyone may read on a day (blog/post.ts, dayOf). Takes the day as its value. */
export const PUBLIC = "published <> '' AND published <= ?";

/** In note_assets.r2_key: a file in the vault, not one in the file bucket. */
export const VAULT_KEY = 'vault:';

const IMAGE_TYPES: Record<string, string> = {
	png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', svg: 'image/svg+xml', pdf: 'application/pdf'
};

const metaOf = (path: string, text: string) => extractFrontmatterMeta(text, path.split('/').pop()!.replace(/\.md$/i, ''));

interface Seen {
	stamp: string;
	embeds: string[];
}

export class NotesIndex {
	readonly root: string;
	readonly #db: Database;
	readonly #mayBeEmpty: boolean;
	#seen = new Map<string, Seen>();
	#running: Promise<number> | null = null;

	/** `mayBeEmpty`: having no notes is an answer, not a missing disk (the public site, public/publish.ts). */
	constructor(db: Database, root: string, mayBeEmpty = false) {
		this.#db = db;
		this.#mayBeEmpty = mayBeEmpty;
		this.root = root;
	}

	/** Brings the index in step. Returns how many notes changed. One run at a time. */
	sync(): Promise<number> {
		return (this.#running ??= this.#sync().finally(() => (this.#running = null)));
	}

	async #walk(): Promise<Map<string, string>> {
		const found = new Map<string, string>();
		const classes = join(this.root, 'classes');
		// If this fails the folder isn't there. Better to keep the old index than to empty it.
		const entries = await readdir(classes, { recursive: true, withFileTypes: true });
		for (const e of entries) {
			if (!e.isFile() || !e.name.endsWith('.md')) continue;
			const rel = join(e.parentPath, e.name).slice(classes.length + 1).split(sep).join('/');
			if (!rel.includes('/') || normalizeNotePath(rel) !== rel || rel.includes('.sync-conflict-')) continue;
			const st = await lstat(join(classes, rel)).catch(() => null);
			if (st) found.set(rel, `${st.size}:${Math.round(st.mtimeMs)}`);
		}
		return found;
	}

	async #sync(): Promise<number> {
		const disk = await this.#walk();
		const rows = (await this.#db.prepare('SELECT path, sha256, title, doc_date, recording, published FROM notes').all<{ path: string; sha256: string; title: string; doc_date: string; recording: string; published: string }>()).results;
		if (!disk.size && rows.length && !this.#mayBeEmpty) throw new Error('The vault has no notes. Keeping the index as it is');
		// A restored backup has the notes but an empty search index: those are read again.
		// (Its words, not only its passages: a copy restored from a dump has passages but no word index.)
		const searchable = this.#seen.size
			? null
			: new Set((await this.#db.prepare("SELECT DISTINCT substr(p.source, 6) AS path FROM passage_words w JOIN passages p ON p.id = w.rowid WHERE p.kind = 'note'").all<{ path: string }>()).results.map((r) => r.path));
		const known = new Map(rows.map((r) => [r.path, searchable?.has(r.path) === false ? '' : r.sha256]));
		const said = new Map(rows.map((r) => [r.path, r]));
		let changed = 0;

		for (const [path, stamp] of disk) {
			if (this.#seen.get(path)?.stamp === stamp) continue;
			const text = await readFile(join(this.root, 'classes', path), 'utf8').catch(() => null);
			if (text === null) continue; // gone or half-written; next time
			if (!text.trim()) {
				disk.delete(path);
				continue;
			}
			if (HELD.test(text)) {
				this.#seen.set(path, { stamp, embeds: embedsOf(text) });
				// Taking a note back counts at once, whatever else is wrong with this version.
				if (said.get(path)?.published && !metaOf(path, text).published) await this.#db.prepare("UPDATE notes SET published = '' WHERE path = ?").bind(path).run();
				continue;
			}
			const sha = await sha256Hex(text);
			this.#seen.set(path, { stamp, embeds: embedsOf(text) });
			if (known.get(path) === sha) {
				// The same text, but this version of the site may read its title or day differently.
				const { title, date, recording, published } = metaOf(path, text);
				const old = said.get(path)!;
				if (title !== old.title || date !== old.doc_date || recording !== old.recording || published !== old.published) await this.#db.prepare('UPDATE notes SET title = ?, doc_date = ?, recording = ?, published = ? WHERE path = ?').bind(title, date, recording, published, path).run();
				continue;
			}
			await this.#store(path, text, sha, Number(stamp.split(':')[1]));
			changed++;
		}
		const gone = [...known.keys()].filter((p) => !disk.has(p));
		for (const path of gone) {
			this.#seen.delete(path);
			await this.#db.batch([this.#db.prepare('DELETE FROM notes WHERE path = ?').bind(path), ...deletePassages(this.#db, noteSource(path))]);
			changed++;
		}
		await this.#files();
		return changed;
	}

	async #store(path: string, text: string, sha: string, mtime: number) {
		const meta = metaOf(path, text);
		const course = inferCourseFromPath(path);
		await this.#db.batch([
			this.#db
				.prepare(
					`INSERT OR REPLACE INTO notes (path, course, title, content, sha256, size_bytes, updated_at, doc_date, tags_json, recording, published)
					 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
				)
				.bind(path, course, meta.title, text, sha, Buffer.byteLength(text), mtime, meta.date, JSON.stringify(meta.tags), meta.recording, meta.published),
			...(await replacePassages(
				this.#db,
				noteSource(path),
				sectionsOf(text).map((s) => ({ kind: 'note' as const, title: meta.title, course, place: s.heading, at: 0, body: s.body }))
			))
		]);
	}

	/** Which files the notes embed, and from which day anyone may see each. Only these can be opened. */
	async #files() {
		const notes = new Map((await this.#db.prepare('SELECT path, published FROM notes').all<{ path: string; published: string }>()).results.map((r) => [r.path, r.published]));
		const want = new Map<string, { stamp: string; published: string }>();
		for (const [path, { embeds }] of this.#seen) {
			const published = notes.get(path);
			if (published === undefined) continue;
			for (const e of embeds) {
				const rel = resolveNotePath(path, e);
				if (!rel || !IMAGE_TYPES[rel.split('.').pop()!.toLowerCase()]) continue;
				const had = want.get(rel);
				if (had) {
					if (published && (!had.published || published < had.published)) had.published = published;
					continue;
				}
				const stamp = await this.#file(rel);
				if (stamp) want.set(rel, { stamp, published });
			}
		}
		const have = new Map((await this.#db.prepare('SELECT path, sha256, published FROM note_assets').all<{ path: string; sha256: string; published: string }>()).results.map((r) => [r.path, r]));
		const stmts: Statement[] = [];
		for (const [rel, { stamp, published }] of want) {
			const old = have.get(rel);
			if (old?.sha256 === stamp && old.published === published) continue;
			stmts.push(
				this.#db
					.prepare('INSERT OR REPLACE INTO note_assets (path, mime_type, sha256, size_bytes, r2_key, updated_at, published) VALUES (?, ?, ?, ?, ?, ?, ?)')
					.bind(rel, IMAGE_TYPES[rel.split('.').pop()!.toLowerCase()], stamp, Number(stamp.split('-')[0]), VAULT_KEY + rel, Date.now(), published)
			);
		}
		for (const rel of have.keys()) if (!want.has(rel)) stmts.push(this.#db.prepare('DELETE FROM note_assets WHERE path = ?').bind(rel));
		for (let i = 0; i < stmts.length; i += 200) await this.#db.batch(stmts.slice(i, i + 200));
	}

	/** Size and time of a file notes may show, or null. */
	async #file(rel: string): Promise<string | null> {
		const st = await lstat(this.pathOf(rel)).catch(() => null);
		return st?.isFile() ? `${st.size}-${Math.round(st.mtimeMs)}` : null;
	}

	/** Where a note's file is on disk: `Lecture Data/...` is next to classes/, the rest inside it. */
	pathOf(rel: string): string {
		return rel.startsWith(LECTURE_DATA) ? join(this.root, rel) : join(this.root, 'classes', rel);
	}

	/** A file from note_assets, safe to send: still inside the two folders once links are followed. */
	async open(rel: string): Promise<string | null> {
		const real = await realpath(this.pathOf(rel)).catch(() => null);
		const root = await realpath(this.root).catch(() => null);
		if (!real || !root) return null;
		return [join(root, 'classes'), join(root, 'Lecture Data')].some((d) => real.startsWith(d + sep)) ? real : null;
	}
}
