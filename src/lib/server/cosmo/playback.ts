/**
 * Where Ryan left each recording in Cosmo, so any device goes on from there (the player:
 * lib/cosmo/Recording.svelte). Kept by the file's id: renamed or moved, the file still has its place, and
 * once it's deleted for good the place is gone too (rows.ts, tree.ts).
 */
import type { Place } from '../../cosmo/playback.ts';

export interface Kept extends Place {
	/** Taken off "Go on watching" (notes/overview.ts), and not played since. */
	off: boolean;
}
interface Row {
	file_id: string;
	position: number;
	length: number;
	played_at: number;
	off_at: number;
}
const toPlace = (r: Row): Kept => ({ position: r.position, length: r.length, at: r.played_at, off: r.off_at > r.played_at });

export async function placeOf(db: Database, id: string): Promise<Kept | null> {
	const row = await db.prepare('SELECT * FROM playback WHERE file_id = ?').bind(id).first<Row>();
	return row && toPlace(row);
}

/** By file: one for each recording that was ever started. */
export async function keptPlaces(db: Database): Promise<Map<string, Kept>> {
	const { results } = await db.prepare('SELECT * FROM playback').all<Row>();
	return new Map(results.map((r) => [r.file_id, toPlace(r)]));
}

/** An older place than the one that's there changes nothing: it's from a phone that was offline for a while. */
export const keepPlace = (db: Database, ownerId: string, id: string, p: Place) =>
	db
		.prepare(
			`INSERT INTO playback (file_id, position, length, played_at) SELECT id, ?, ?, ? FROM drive_files WHERE id = ? AND owner_id = ?
			 ON CONFLICT (file_id) DO UPDATE SET position = excluded.position, length = excluded.length, played_at = excluded.played_at
			 WHERE excluded.played_at >= playback.played_at`
		)
		.bind(p.position, p.length, p.at, id, ownerId)
		.run();

export const takeOff = (db: Database, id: string, now: number) => db.prepare('UPDATE playback SET off_at = ? WHERE file_id = ?').bind(now, id).run();

export const forgetPlace = (db: Database, id: string): Statement => db.prepare('DELETE FROM playback WHERE file_id = ?').bind(id);
