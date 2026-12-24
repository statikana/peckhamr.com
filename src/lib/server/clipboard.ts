/** The clipboard shared between the owner's devices: one text, in device_state. */

export interface Clipboard {
	text: string;
	/** 'web' for a browser, 'laptop' for `cosmo clip send`. */
	source: string;
	updated_at: number;
}

const KEY = 'clipboard';
const WAIT_MS = 50_000; // Cloudflare gives up at 100 s
const waiting = new Set<() => void>();

export async function readClipboard(db: D1Database): Promise<Clipboard> {
	const row = await db.prepare('SELECT value, updated_at FROM device_state WHERE key = ?').bind(KEY).first<{ value: string; updated_at: number }>();
	const v = row ? (JSON.parse(row.value) as { text: string; source: string }) : { text: '', source: '' };
	return { text: v.text, source: v.source, updated_at: Number(row?.updated_at || 0) };
}

export async function writeClipboard(db: D1Database, text: string, source: string, now: number): Promise<Clipboard> {
	const clip = { text: text.slice(0, 1_000_000), source };
	await db
		.prepare('INSERT INTO device_state (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
		.bind(KEY, JSON.stringify(clip), now)
		.run();
	for (const wake of waiting) wake();
	return { ...clip, updated_at: now };
}

/** The clipboard as soon as it's newer than `since`, or as it is after a while. */
export async function waitForClipboard(db: D1Database, since: number, signal?: AbortSignal, waitMs = WAIT_MS): Promise<Clipboard> {
	const clip = await readClipboard(db);
	if (clip.updated_at > since || signal?.aborted) return clip;
	await new Promise<void>((resolve) => {
		const done = () => {
			waiting.delete(done);
			clearTimeout(timer);
			signal?.removeEventListener('abort', done);
			resolve();
		};
		const timer = setTimeout(done, waitMs);
		waiting.add(done);
		signal?.addEventListener('abort', done);
	});
	return readClipboard(db);
}
