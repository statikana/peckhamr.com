/**
 * Sends one capture to Cosmo's Inbox. Its id is the file's id, so after whatever went wrong it's asked for
 * again with the same one, and goes on where it was (server/cosmo/ownerUploads.ts). A capture may only go
 * from this device once this has given back the file.
 */
import { isCancelled, putPart, sendParts, type Part, type Source } from '../sendParts.ts';
import { INBOX } from './names.ts';

/** An answer this late isn't coming. Asking again is harmless. */
const PATIENCE = 30_000;

/** Why something waits. Each has another way out, so the page tells them apart. */
export type Reason = 'offline' | 'signed-out' | 'full' | 'site';
export class StillHere extends Error {
	readonly reason: Reason;
	constructor(reason: Reason, message: string) {
		super(message);
		this.reason = reason;
	}
}

export interface Filed {
	id: string;
	name: string;
}

async function post<T>(body: Record<string, unknown>, signal: AbortSignal): Promise<T> {
	const res = await fetch('/cosmo/api', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.any([signal, AbortSignal.timeout(PATIENCE)]) }).catch((err) => {
		throw isCancelled(err) ? err : new StillHere('offline', 'The site can’t be reached');
	});
	const d = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
	if (res.ok && d?.ok) return d as T;
	// The Wi-Fi of a hotel or a train answers everything with a page of its own.
	if (res.ok) throw new StillHere('offline', 'This network answers instead of the site');
	throw new StillHere(res.status === 401 || res.status === 403 ? 'signed-out' : res.status === 507 ? 'full' : 'site', d?.error || `The site answered ${res.status}`);
}

export interface Ways {
	signal: AbortSignal;
	onProgress: (bytes: number) => void;
	/** Between tries for one part. */
	sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
	post?: typeof post;
	put?: typeof putPart;
}

export async function sendCapture(c: { id: string; name: string; mime: string; at: number }, body: Source, { signal, onProgress, sleep, post: ask = post, put = putPart }: Ways): Promise<Filed> {
	const plan = await ask<{ file?: Filed; parts: number; part_bytes: number; have: Part[] }>({ action: 'upload_start', file_id: c.id, name: c.name, mime: c.mime, size: body.size }, signal);
	if (plan.file) return plan.file;
	// One part at a time: a phone has one connection, and what's halfway when it drops has to go again.
	const parts = await sendParts(body, plan, (n, blob, onSent, s) => put(`/cosmo/api?action=upload_part&file_id=${c.id}&part=${n}`, blob, onSent, s), { signal, onProgress, atOnce: 1, sleep }).catch((err) => {
		throw isCancelled(err) ? err : new StillHere('site', (err as Error).message);
	});
	return (await ask<{ file: Filed }>({ action: 'upload_complete', file_id: c.id, folder_name: INBOX, made: c.at, parts }, signal)).file;
}
