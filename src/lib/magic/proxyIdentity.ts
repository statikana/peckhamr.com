import type { MagicUser } from './types.ts';

/**
 * Trusted identity hand-off for MAGIC_MODE=homelab.
 *
 * The Cloudflare Worker resolves the caller's session against AUTH_DB, then
 * forwards the resulting user to the home backend in this header. The backend
 * only reads it after X-Magic-Proxy-Secret has been verified, and the Worker
 * always strips any client-supplied copy before proxying.
 */
export const MAGIC_USER_HEADER = 'X-Magic-User';

function toBase64Url(bytes: Uint8Array): string {
	let bin = '';
	for (const b of bytes) bin += String.fromCharCode(b);
	return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value: string): Uint8Array {
	const padded = value.replace(/-/g, '+').replace(/_/g, '/');
	const bin = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

export function encodeProxyUser(user: MagicUser): string {
	return toBase64Url(new TextEncoder().encode(JSON.stringify(user)));
}

/** Returns null for a missing, empty, or malformed header. */
export function decodeProxyUser(value: string | null | undefined): MagicUser | null {
	if (!value) return null;
	try {
		const parsed = JSON.parse(new TextDecoder().decode(fromBase64Url(value))) as MagicUser;
		if (!parsed || typeof parsed.id !== 'string' || !parsed.id) return null;
		return parsed;
	} catch {
		return null;
	}
}
