/**
 * The laptop's daily copy of the rig's data: the only backup that isn't on the rig itself, so it's
 * watched. It runs on the laptop (~/nixos/home/laptop/peckhamr-backup.nix) and says how it went
 * through Cosmo's API (laptop_copy). Shown on /status/storage and in the weekly summary; alerts.ts
 * speaks up when it hasn't worked for a while.
 */
const KEY = 'laptop_copy';

export interface LaptopCopy {
	/** The last one that worked; 0 = none yet. */
	at: number;
	/** What the copies hold together, and what was left on the laptop's disk after. */
	bytes: number;
	free: number;
	/** Files over this were left out for lack of room (0 = nothing was), and what they come to. */
	over: number;
	left_out: number;
	/** Why the last try failed, when it did. */
	error: string;
}

export async function readLaptopCopy(db: Database): Promise<LaptopCopy | null> {
	const row = await db.prepare('SELECT value FROM device_state WHERE key = ?').bind(KEY).first<{ value: string }>();
	return row ? (JSON.parse(row.value) as LaptopCopy) : null;
}

/** `said`: {bytes, free, over, left_out} after a copy, or {error}. */
export async function saveLaptopCopy(db: Database, said: Record<string, unknown>, now: number): Promise<LaptopCopy> {
	const before = (await readLaptopCopy(db)) ?? { at: 0, bytes: 0, free: 0, over: 0, left_out: 0, error: '' };
	const n = (k: string) => Math.max(0, Math.round(Number(said[k]) || 0));
	const error = String(said.error || '').slice(0, 300);
	const copy: LaptopCopy = error ? { ...before, error } : { at: now, bytes: n('bytes'), free: n('free'), over: n('over'), left_out: n('left_out'), error: '' };
	await db
		.prepare('INSERT INTO device_state (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
		.bind(KEY, JSON.stringify(copy), now)
		.run();
	return copy;
}
