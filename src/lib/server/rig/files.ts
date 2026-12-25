/**
 * The site's side of the rig file browser (/cosmo/rig): who may use it, and a client for the
 * `rig-files` process (rig/fsServer.ts) on its Unix socket, $RIG_FILES_SOCKET.
 */
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { Readable } from 'node:stream';
import { servedType } from '../../cosmo/rig/fileTypes.ts';
import { ownerSignInTime, resolveAuth } from '../auth/auth.ts';
import { OWNER_NAME } from '../auth/owner.ts';
import { services } from '../platform/services.ts';
import { note, STRANGER } from '../status/activity.ts';

export const OUTSIDE_MS = 12 * 3600 * 1000;

export type Via = 'tailnet' | 'edge' | 'local';

/**
 * Which way a request came in. server/site/main.ts sets the header itself and drops any the
 * visitor sent. RIG_ACCESS_LOCAL=1 is for working on the page with `npm run dev`.
 */
export function viaOf(request: Request): Via {
	const via = request.headers.get('x-peckhamr-via');
	if (via === 'tailnet' || via === 'edge') return via;
	return process.env.RIG_ACCESS_LOCAL === '1' ? 'tailnet' : 'local';
}

export interface RigAccess {
	allowed: boolean;
	via: Via;
	/** What would let this visitor in. */
	needs: '' | 'sign-in' | 'owner' | 'tailscale' | 'fresh-sign-in';
	/** Outside access is on until this time (0 = off). */
	openUntil: number;
	/** The same page over Tailscale. */
	tailnetUrl: string;
}

/**
 * The rig's files are for the owner, over Tailscale. From outside they open only while the owner
 * has the switch on (it can be turned on only over Tailscale and turns itself off after 12 hours),
 * and only for a session that signed in with Google or GitHub in the last 12 hours.
 *
 * API tokens never count, though a full one acts as the owner elsewhere: they lie in files and shortcuts.
 */
export async function rigAccess(request: Request, now = Date.now()): Promise<RigAccess> {
	const via = viaOf(request);
	const db = services().site;
	const auth = await resolveAuth(request);
	const isOwner = !!auth?.isOwner && auth.authMethod !== 'api_token';
	// Only the owner learns whether the switch is on and where the Tailscale address is.
	const out: RigAccess = { allowed: false, via, needs: auth ? 'owner' : 'sign-in', openUntil: 0, tailnetUrl: '' };
	if (!isOwner) return out;
	const row = await db?.prepare('SELECT open_until FROM rig_access WHERE id = 1').first<{ open_until: number }>();
	out.openUntil = Number(row?.open_until ?? 0) > now ? Number(row!.open_until) : 0;
	out.tailnetUrl = process.env.RIG_TAILNET_URL ?? '';
	if (via === 'tailnet') return { ...out, allowed: true, needs: '' };
	if (via !== 'edge' || !out.openUntil) return { ...out, needs: 'tailscale' };
	const signedIn = await ownerSignInTime(db, auth.sessionToken);
	if (!signedIn || now - signedIn > OUTSIDE_MS) return { ...out, needs: 'fresh-sign-in' };
	return { ...out, allowed: true, needs: '' };
}

const REFUSED: Record<RigAccess['needs'], [string, number]> = {
	'': ['', 200],
	'sign-in': ['Sign in first', 401],
	owner: ['The rig’s files are only for the site’s owner', 403],
	tailscale: ['The rig’s files open over Tailscale only', 403],
	'fresh-sign-in': ['Sign in with Google or GitHub again to open the rig from here', 403]
};

/** null when allowed, otherwise the answer to send. */
export async function requireRigAccess(request: Request): Promise<Response | null> {
	const access = await rigAccess(request);
	if (access.allowed) {
		// A folder or a file; a file's later pieces, sizes and searches belong to a look already noted.
		const q = new URL(request.url).searchParams;
		if (/^(|list|file|zip)$/.test(q.get('op') ?? '') && /^(bytes=0-|$)/.test(request.headers.get('range') || '')) note('rig_open', OWNER_NAME, q.get('path') || '/');
		return null;
	}
	note('rig_refused', access.needs === 'sign-in' || access.needs === 'owner' ? STRANGER : OWNER_NAME, REFUSED[access.needs][0]);
	const [error, status] = REFUSED[access.needs];
	return plain({ ok: false, error, needs: access.needs, tailnet_url: access.tailnetUrl }, status);
}

/** Turning outside access on takes a Tailscale device; turning it off works from anywhere the owner is signed in. */
export async function setOutsideAccess(request: Request, on: boolean, now = Date.now()): Promise<Response> {
	const access = await rigAccess(request, now);
	if (access.needs === 'sign-in' || access.needs === 'owner') return plain({ ok: false, error: REFUSED[access.needs][0] }, REFUSED[access.needs][1]);
	if (on && access.via !== 'tailnet') return plain({ ok: false, error: 'Outside access can only be turned on from a Tailscale device' }, 403);
	const db = services().site;
	if (!db) return plain({ ok: false, error: 'Sign-in storage isn’t available' }, 500);
	const until = on ? now + OUTSIDE_MS : 0;
	await db
		.prepare('INSERT INTO rig_access (id, open_until, changed_at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET open_until = excluded.open_until, changed_at = excluded.changed_at')
		.bind(until, now)
		.run();
	note('rig_outside', OWNER_NAME, on ? 'on for 12 hours' : 'off');
	console.log(`[peckhamr] rig access from outside: ${on ? `on until ${new Date(until).toISOString()}` : 'off'}`);
	return plain({ ok: true, openUntil: until });
}

/** JSON without the CORS headers the rest of the API sends: only this site's own pages read these. */
export function plain(data: unknown, status = 200): Response {
	return new Response(JSON.stringify(data), {
		status,
		headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' }
	});
}

export class RigOffline extends Error {}

export function rigGet(path: string, params: Array<[string, string]>, headers: Record<string, string> = {}): Promise<IncomingMessage> {
	const socketPath = process.env.RIG_FILES_SOCKET;
	if (!socketPath) return Promise.reject(new RigOffline('The rig file service isn’t set up here'));
	return new Promise((resolve, reject) => {
		const req = httpRequest({ socketPath, path: `${path}?${new URLSearchParams(params)}`, headers, agent: false }, resolve);
		req.on('error', (err) => {
			const code = (err as NodeJS.ErrnoException).code;
			reject(code === 'ENOENT' || code === 'ECONNREFUSED' || code === 'EACCES' ? new RigOffline('The rig file service isn’t running') : err);
		});
		req.end();
	});
}

export async function rigJson<T>(path: string, params: Array<[string, string]>): Promise<T> {
	const res = await rigGet(path, params);
	const chunks: Buffer[] = [];
	for await (const c of res) chunks.push(c as Buffer);
	const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
	if (!data.ok) throw Object.assign(new Error(data.error), { status: res.statusCode });
	return data as T;
}

/** The answer as a web stream. Cancelling it (the visitor left) stops the work on the rig too. */
export function bodyOf(res: IncomingMessage): ReadableStream {
	return Readable.toWeb(res) as unknown as ReadableStream;
}

export function disposition(kind: 'inline' | 'attachment', name: string): string {
	const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, '_');
	return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`;
}

/**
 * Files from the rig's disks go out on the site's own origin, so nothing in them may run there:
 * pages and scripts are sent as plain text, and the rest is sandboxed. (Chrome's PDF viewer doesn't
 * work in a sandbox; PDFs can't script the page either way.)
 */
export function fileHeaders(res: IncomingMessage, name: string, download: boolean): Headers {
	const type = servedType(name);
	const h = new Headers({
		'Content-Type': type,
		'Content-Disposition': disposition(download ? 'attachment' : 'inline', name),
		'Cache-Control': 'private, no-cache',
		'X-Content-Type-Options': 'nosniff',
		'Cross-Origin-Resource-Policy': 'same-origin'
	});
	if (type !== 'application/pdf') h.set('Content-Security-Policy', "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:");
	for (const k of ['content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']) {
		const v = res.headers[k];
		if (typeof v === 'string') h.set(k, v);
	}
	return h;
}
