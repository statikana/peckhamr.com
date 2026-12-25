/**
 * The same file in Cosmo more than once. Only files of the same size can be the same, so only those
 * are ever read (their sha256 stays in index.sqlite: file_hashes). It's said quietly, in a few words
 * under a folder's list and on /status/storage, until someone wants to keep them all
 * (site.sqlite: kept_duplicates).
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { COSMO_KEY, type CosmoTree } from './tree.ts';

/** Nobody misses the room smaller ones take. */
const MIN_BYTES = 20_000;

export interface Twin {
	id: string;
	name: string;
	folder_id: string;
}
export interface Duplicates {
	hash: string;
	size_bytes: number;
	files: Twin[];
}

const stampOf = (f: { size_bytes: number; updated_at: number }) => `${f.size_bytes}:${f.updated_at}`;

/** Reads what needs reading, for a while at most: recordings are big. Runs in the background. */
export async function syncHashes(site: Database, index: Database, tree: Pick<CosmoTree, 'abs'>, budgetMs = 10_000): Promise<{ read: number; left: number }> {
	const started = Date.now();
	const files = (
		await site
			.prepare(
				`SELECT id, size_bytes, updated_at, r2_key FROM drive_files WHERE trashed_at = 0 AND r2_key LIKE 'cosmo:%' AND size_bytes IN
				 (SELECT size_bytes FROM drive_files WHERE trashed_at = 0 AND size_bytes >= ? GROUP BY size_bytes HAVING COUNT(*) > 1)`
			)
			.bind(MIN_BYTES)
			.all<{ id: string; size_bytes: number; updated_at: number; r2_key: string }>()
	).results;
	const live = new Map(files.map((f) => [f.id, f]));
	const known = new Map((await index.prepare('SELECT file_id, stamp FROM file_hashes').all<{ file_id: string; stamp: string }>()).results.map((r) => [r.file_id, r.stamp]));
	for (const id of known.keys()) if (!live.has(id)) await index.prepare('DELETE FROM file_hashes WHERE file_id = ?').bind(id).run();
	const todo = files.filter((f) => known.get(f.id) !== stampOf(f));
	let read = 0;
	for (const f of todo) {
		if (Date.now() - started > budgetMs) break;
		const hash = createHash('sha256');
		try {
			await pipeline(createReadStream(tree.abs(f.r2_key.slice(COSMO_KEY.length))), hash);
		} catch {
			continue; // moved or gone since; the next sync knows
		}
		await index.prepare('INSERT OR REPLACE INTO file_hashes (file_id, stamp, hash) VALUES (?, ?, ?)').bind(f.id, stampOf(f), hash.digest('hex')).run();
		read++;
	}
	return { read, left: todo.length - read };
}

/** Every file that is in Cosmo more than once, the biggest first. */
export async function findDuplicates(site: Database, index: Database): Promise<Duplicates[]> {
	const rows = (await index.prepare('SELECT hash, file_id, stamp FROM file_hashes WHERE hash IN (SELECT hash FROM file_hashes GROUP BY hash HAVING COUNT(*) > 1)').all<{ hash: string; file_id: string; stamp: string }>()).results;
	if (!rows.length) return [];
	const [kept, files] = await Promise.all([
		site.prepare('SELECT hash FROM kept_duplicates').all<{ hash: string }>(),
		site
			.prepare(`SELECT id, name, folder_id, size_bytes, updated_at FROM drive_files WHERE trashed_at = 0 AND id IN (${rows.map(() => '?').join(', ')})`)
			.bind(...rows.map((r) => r.file_id))
			.all<Twin & { size_bytes: number; updated_at: number }>()
	]);
	const byId = new Map(files.results.map((f) => [f.id, f]));
	const keep = new Set(kept.results.map((k) => k.hash));
	const sets = new Map<string, Duplicates>();
	for (const r of rows) {
		const f = byId.get(r.file_id);
		if (!f || keep.has(r.hash) || stampOf(f) !== r.stamp) continue; // changed since it was read
		const set = sets.get(r.hash) ?? { hash: r.hash, size_bytes: f.size_bytes, files: [] };
		set.files.push({ id: f.id, name: f.name, folder_id: f.folder_id });
		sets.set(r.hash, set);
	}
	return [...sets.values()].filter((s) => s.files.length > 1).sort((a, b) => b.size_bytes - a.size_bytes);
}

/** For files on screen: where else each one is. */
export function twinsOf(all: Duplicates[], ids: Iterable<string>): Record<string, Twin[]> {
	const shown = new Set(ids);
	return Object.fromEntries(all.flatMap((d) => d.files.filter((f) => shown.has(f.id)).map((f) => [f.id, d.files.filter((x) => x.id !== f.id)])));
}

/** This file and its copies are meant to be. */
export async function keepDuplicates(site: Database, index: Database, fileId: string, now: number): Promise<boolean> {
	const row = await index.prepare('SELECT hash FROM file_hashes WHERE file_id = ?').bind(fileId).first<{ hash: string }>();
	if (row) await site.prepare('INSERT INTO kept_duplicates (hash, kept_at) VALUES (?, ?) ON CONFLICT(hash) DO NOTHING').bind(row.hash, now).run();
	return !!row;
}
