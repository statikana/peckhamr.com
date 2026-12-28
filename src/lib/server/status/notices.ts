/**
 * What other programs on the rig want to tell the owner's phone. Each leaves a file in a folder that only
 * they can write to (~/nixos/modules/rig/status/notices.nix), so none of them needs a key for the site:
 *
 *     {"title": "...", "body": "...", "url": "/status" or "https://...", "tag": "...", "urgent": true}
 *
 * Written under another name first and then renamed to *.json, so a half-written one is never read.
 * server/site/main.ts looks every minute. One that reached no device is tried again for a day.
 */
import { lstat, readdir, readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { env } from '../platform/services.ts';
import { notifyOwner, type PushMessage } from '../platform/webPush.ts';

const DAY = 24 * 60 * 60_000;
/** A push message holds about 4 kB. */
const MAX_BYTES = 10_000;
const AT_ONCE = 10;

const noticeDir = () => env('RIG_NOTICES') || '/run/rig-notices';

/** The message in a file, or null if there's none to be made of it. */
export function readNotice(text: string): PushMessage | null {
	let said: Record<string, unknown>;
	try {
		said = Object(JSON.parse(text));
	} catch {
		return null;
	}
	if (typeof said.title !== 'string' || !said.title.trim()) return null;
	const url = String(said.url ?? '');
	return {
		title: said.title.slice(0, 150),
		body: String(said.body ?? '').slice(0, 1000),
		url: /^(https:\/\/|\/(?!\/))/.test(url) ? url : '/status',
		...(said.tag ? { tag: String(said.tag).slice(0, 60) } : {}),
		urgent: said.urgent === true
	};
}

/** Sends what's there, oldest first. How many were sent. */
export async function passOnNotices(db: Database, ownerId: string, now: number, tell: typeof notifyOwner = notifyOwner): Promise<number> {
	const dir = noticeDir();
	const names = (await readdir(dir).catch(() => [])).filter((n) => /^[^.].*\.json$/.test(n)).sort();
	let sent = 0;
	for (const name of names.slice(0, AT_ONCE)) {
		const path = join(dir, name);
		const at = await lstat(path).catch(() => null);
		if (!at) continue;
		const msg = at.isFile() && at.size <= MAX_BYTES ? readNotice(await readFile(path, 'utf8')) : null;
		if (!msg) console.warn('[notices] not a notice:', name);
		const reached = msg ? (await tell(db, ownerId, msg)).sent : 0;
		if (reached) sent++;
		if (!msg || reached || now - at.mtimeMs > DAY) await unlink(path);
	}
	return sent;
}
