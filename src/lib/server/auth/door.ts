/**
 * The two doors: peckhamr.com, open to everyone, and the rig's own address on Tailscale, where only
 * Ryan's devices get and nobody has to sign in. server/site/main.ts says which door a request came
 * through; this says whether Tailscale vouches for who is behind it, and sends the devices that asked
 * for it from the first door to the second.
 */
import { readFileSync } from 'node:fs';

export type Via = 'tailnet' | 'edge' | 'local';

/**
 * Which way a request came in. server/site/main.ts sets the header itself and drops any the
 * visitor sent. RIG_ACCESS_LOCAL=1 is for working on the rig's page with `npm run dev`.
 */
export function viaOf(request: Request): Via {
	const via = request.headers.get('x-peckhamr-via');
	if (via === 'tailnet' || via === 'edge') return via;
	return process.env.RIG_ACCESS_LOCAL === '1' ? 'tailnet' : 'local';
}

/** Whose Tailscale account the rig is on. The rig writes it to TAILNET_OWNER_FILE, because this code is public. */
let owner = '';
function tailnetOwner(): string {
	if (!owner && process.env.TAILNET_OWNER_FILE) {
		try {
			owner = readFileSync(process.env.TAILNET_OWNER_FILE, 'utf8').trim().toLowerCase();
		} catch {
			// not written yet: nobody is the owner until it is
		}
	}
	return owner;
}

/**
 * Is this Ryan, by Tailscale's word? `tailscale serve` names the account in a header, throwing out
 * any the visitor sent, and names nobody for tagged or shared-in machines of others.
 *
 * With no sign-in, any website open on his phone could have the browser ask for things here in his
 * name. So a request another site started doesn't count, except for following a link to a page.
 */
export function isOwnerByTailscale(request: Request): boolean {
	const h = request.headers;
	if (h.get('x-peckhamr-via') !== 'tailnet') return false; // not viaOf: working locally is no proof
	const who = (h.get('tailscale-user-login') ?? '').trim().toLowerCase();
	if (!who || who !== tailnetOwner()) return false;

	const here = process.env.RIG_TAILNET_URL ? new URL(process.env.RIG_TAILNET_URL) : null;
	if (!here || h.get('x-peckhamr-host') !== here.host) return false; // another name that leads here
	const origin = h.get('origin');
	if (origin && origin !== here.origin) return false;
	const from = h.get('sec-fetch-site');
	// Browsers always say where a change comes from. What doesn't say only gets to look.
	if (!from) return !!origin || request.method === 'GET' || request.method === 'HEAD';
	if (from === 'same-origin' || from === 'none') return true;
	return request.method === 'GET' && h.get('sec-fetch-mode') === 'navigate' && h.get('sec-fetch-dest') === 'document';
}

/** On a device where Ryan chose so. It opens nothing: it only says which address to use. */
export const DOOR_COOKIE = 'cosmo_door';
/** Capture stays: it has to open without Tailscale, and what waits on a device is kept per address. */
const PRIVATE = /^\/(cosmo(?!\/(k|api|capture)(\/|$))|status)(\/|$)/;

/** Where a page of Ryan's opened at peckhamr.com goes on a device that uses the other door, or null. */
export function toTailnet(request: Request, url: URL): string | null {
	const base = process.env.RIG_TAILNET_URL;
	if (!base || request.method !== 'GET' || viaOf(request) !== 'edge' || !PRIVATE.test(url.pathname)) return null;
	const wants = new RegExp(`(?:^|;\\s*)${DOOR_COOKIE}=tailnet(?:;|$)`).test(request.headers.get('cookie') ?? '');
	// Pages only: whatever an open page still asks for, it gets from where it is.
	return wants && request.headers.get('sec-fetch-dest') === 'document' ? base + url.pathname + url.search : null;
}
