/**
 * The vault service on the rig (~/statikana/rig-runner/vault): the one program that writes notes.
 * The site may hand it a finished page or lecture, and have it fix links that lead nowhere. Which
 * note a link meant is the service's own answer; the site can only say "yes, that one".
 */
import { request as httpRequest } from 'node:http';

interface Ask {
	path: string;
	body?: Uint8Array | string;
	headers?: Record<string, string>;
	timeout?: number;
}

/** Asks the vault service. Throws what it says when it won't. */
function askVault<T>({ path, body, headers = {}, timeout = 60_000 }: Ask): Promise<T> {
	return new Promise((resolve, reject) => {
		const socketPath = process.env.VAULT_SOCKET;
		if (!socketPath) return reject(new Error('The vault isn’t set up here'));
		const r = httpRequest(
			{ socketPath, path, method: body === undefined ? 'GET' : 'POST', headers: body === undefined ? headers : { ...headers, 'Content-Length': Buffer.byteLength(body) }, timeout, agent: false },
			async (res) => {
				try {
					let text = '';
					for await (const c of res) text += c;
					const d = JSON.parse(text || '{}') as T & { ok?: boolean; error?: string };
					if (d.ok) resolve(d);
					else reject(new Error(d.error || `The vault answered ${res.statusCode}`));
				} catch {
					reject(new Error('The vault gave an answer that makes no sense'));
				}
			}
		);
		r.on('timeout', () => r.destroy(new Error('The vault didn’t answer')));
		r.on('error', (err) => reject((err as NodeJS.ErrnoException).code ? new Error('The vault isn’t answering. On the rig: journalctl -u vault-service -e') : err));
		r.end(body);
	});
}

// ------------------------------------------------------------------ filing

export type Place = (req: Record<string, string>, body: Uint8Array) => Promise<{ path: string }>;

/** Has a finished page or lecture filed. */
export const placeInVault: Place = async (req, body) => {
	const { path } = await askVault<{ path?: string }>({ path: '/place', body, headers: { 'X-Note': encodeURIComponent(JSON.stringify(req)), 'Content-Type': 'application/octet-stream' } });
	if (!path) throw new Error('The vault didn’t say where it went');
	return { path };
};

// ------------------------------------------------------------------ links that lead nowhere

/** Links to one missing thing, and what they meant if that's clear. */
export interface DeadLinks {
	/** As the notes write it. */
	target: string;
	/** The note or file it meant, or '' when nobody can tell. */
	to: string;
	/** How that's known: git saw it move, its text is there now, the name or lecture number matches, or only the heading is off. */
	why: 'moved' | 'text' | 'name' | 'number' | 'section' | '';
	/** The day it was deleted, if git saw that. */
	gone: string;
	links: number;
	in: string[];
}
export interface DeadLinkReport {
	links: number;
	/** Links of those with a clear answer. */
	clear: number;
	notes: number;
	/** Links in notes the site may not know about. */
	private: number;
	groups: DeadLinks[];
}

export const deadLinks = () => askVault<DeadLinkReport>({ path: '/links' });

let counted: { at: number; value: Pick<DeadLinkReport, 'links' | 'clear' | 'notes'> | null } | null = null;

/** How many there are, at most ten minutes old: the status page asks every 30 seconds. */
export async function countDeadLinks(now = Date.now()) {
	if (!counted || now - counted.at > 600_000) {
		const r = await deadLinks().catch(() => null);
		counted = { at: now, value: r && { links: r.links, clear: r.clear, notes: r.notes } };
	}
	return counted.value;
}

/** Points links at the notes they meant; where there's none (`to` is ''), only their words stay. */
export async function fixDeadLinks(fix: Array<Pick<DeadLinks, 'target' | 'to'>>): Promise<{ links: number; notes: number }> {
	counted = null;
	const { links, notes } = await askVault<{ links: number; notes: number }>({ path: '/links', body: JSON.stringify({ fix: fix.map(({ target, to }) => ({ target, to })) }), headers: { 'Content-Type': 'application/json' } });
	return { links, notes };
}
