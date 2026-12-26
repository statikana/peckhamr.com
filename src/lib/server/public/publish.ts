/**
 * The folder with what's published, and nothing else: posts and notes from their day on, and the
 * pictures they show. The public site (SITE_ROLE=public, server/site/main.ts) runs as a program of its
 * own that can read this folder and none of the real ones, so a mistake in it can't show a stranger
 * anything private.
 *
 *   <root>/cosmo/Blog/...            as in Cosmo
 *   <root>/vault/classes/...         as in the vault, and Lecture Data/ next to it
 *
 * It's a copy. Whatever is in there and shouldn't be goes with the next run.
 */
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, readdir, readFile, rename, rm, rmdir, utimes, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { dayOf } from '../../blog/post.ts';
import { publicFiles } from '../blog/posts.ts';
import { PUBLIC, type NotesIndex } from '../notes/vaultIndex.ts';
import { services } from '../platform/services.ts';

/** A copy of a file, or a text as it is, with the time to give it. */
type Source = { file: string } | { text: string; at: number };

async function wanted(notes: NotesIndex | null, today: string): Promise<Map<string, Source>> {
	const out = new Map<string, Source>();
	for (const f of await publicFiles()) out.set(`cosmo/Blog/${f.name}`, { file: services().files.pathOf(f.r2_key) });
	if (!notes) return out;
	const { index } = services();
	// From the index, not the disk: of a note that's held back, the last good version is the public one.
	const { results } = await index.prepare(`SELECT path, content, updated_at FROM notes WHERE ${PUBLIC}`).bind(today).all<{ path: string; content: string; updated_at: number }>();
	for (const n of results) out.set(`vault/classes/${n.path}`, { text: n.content, at: n.updated_at });
	for (const a of (await index.prepare(`SELECT path FROM note_assets WHERE ${PUBLIC}`).bind(today).all<{ path: string }>()).results) {
		const file = await notes.open(a.path);
		if (file) out.set(notes.pathOf(a.path).replace(notes.root, 'vault'), { file });
	}
	return out;
}

/** Brings the folder in step. Returns how many files changed. */
export async function publish(root: string, notes: NotesIndex | null, today = dayOf()): Promise<number> {
	const want = await wanted(notes, today);
	for (const dir of ['cosmo/Blog', 'cosmo/.trash', 'cosmo/.incoming', 'vault/classes', 'vault/Lecture Data']) await mkdir(join(root, dir), { recursive: true });
	// The public site reads this as Cosmo's folder, and can't set one up itself.
	await writeFile(join(root, 'cosmo/.cosmo'), 'What’s published. The site fills this folder; see src/lib/server/public/publish.ts.\n', { flag: 'wx' }).catch((err) => {
		if (err.code !== 'EEXIST') throw err;
	});
	let changed = 0;

	const have = (await readdir(root, { recursive: true, withFileTypes: true })).map((e) => ({ dir: e.isDirectory(), path: join(e.parentPath, e.name).slice(root.length + 1) }));
	for (const { path, dir } of have) {
		if (dir || want.has(path) || path === 'cosmo/.cosmo') continue;
		await rm(join(root, path), { force: true });
		changed++;
	}

	for (const [path, from] of want) {
		const to = join(root, path);
		const is = await lstat(to).catch(() => null);
		if ('file' in from) {
			const src = await lstat(from.file).catch(() => null);
			if (!src?.isFile() || (is && is.size === src.size && Math.round(is.mtimeMs) === Math.round(src.mtimeMs))) continue;
			await place(to, async (tmp) => (await copyFile(from.file, tmp, constants.COPYFILE_FICLONE), src.mtimeMs));
		} else {
			if (is && (await readFile(to, 'utf8')) === from.text) continue;
			await place(to, async (tmp) => (await writeFile(tmp, from.text), from.at));
		}
		changed++;
	}

	// Folders that are empty now, the deepest first. Those that still hold something refuse.
	const keep = new Set(['cosmo', 'vault', 'cosmo/Blog', 'cosmo/.trash', 'cosmo/.incoming', 'vault/classes', 'vault/Lecture Data']);
	for (const { path } of have.filter((e) => e.dir && !keep.has(e.path)).sort((a, b) => b.path.length - a.path.length)) await rmdir(join(root, path)).catch(() => {});
	return changed;

	/** Written aside and swapped in, so nobody reads half a file. */
	async function place(to: string, write: (tmp: string) => Promise<number>) {
		const tmp = join(root, `.${randomUUID()}`);
		try {
			const at = await write(tmp);
			await utimes(tmp, at / 1000, at / 1000);
			await mkdir(dirname(to), { recursive: true });
			await rename(tmp, to);
		} catch (err) {
			await rm(tmp, { force: true });
			throw err;
		}
	}
}
