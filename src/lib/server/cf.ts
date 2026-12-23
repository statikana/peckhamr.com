import type { CosmoTree } from './node/cosmoTree.ts';
import { getBucket, getDb, getTree } from './platform.ts';

/**
 * Bindings and settings. Tests pass their own `platform.env` (in-memory databases, fake keys);
 * otherwise these are the real resources from platform.ts and the process environment.
 */
function testEnv(platform: App.Platform | undefined): Record<string, unknown> | undefined {
	return platform?.env as Record<string, unknown> | undefined;
}

export function getAuthDb(platform: App.Platform | undefined): D1Database | undefined {
	const env = testEnv(platform);
	return env ? (env.AUTH_DB as D1Database | undefined) : getDb('auth');
}

export function getDriveDb(platform: App.Platform | undefined): D1Database | undefined {
	const env = testEnv(platform);
	return env ? (env.DRIVE_DB as D1Database | undefined) : getDb('drive');
}

export function getNotesDb(platform: App.Platform | undefined): D1Database | undefined {
	const env = testEnv(platform);
	return env ? (env.NOTES_DB as D1Database | undefined) : getDb('notes');
}

export function getMagicDb(platform: App.Platform | undefined): D1Database | undefined {
	const env = testEnv(platform);
	return env ? (env.MAGIC_DB as D1Database | undefined) : getDb('magic');
}

export function getDriveBucket(platform: App.Platform | undefined): R2Bucket | undefined {
	const env = testEnv(platform);
	return env ? (env.DRIVE_BUCKET as R2Bucket | undefined) : getBucket();
}

/** Cosmo's folder. Tests that bring their own storage have none, unless they pass one. */
export function getCosmoTree(platform: App.Platform | undefined): CosmoTree | undefined {
	const env = testEnv(platform);
	return env ? (env.COSMO_TREE as CosmoTree | undefined) : getTree();
}

export function getEnvVar(platform: App.Platform | undefined, key: string): string {
	const value = testEnv(platform)?.[key];
	if (typeof value === 'string' && value) return value;
	return process.env[key] || '';
}

export function timingSafeEqualStr(a: string, b: string): boolean {
	if (!a || !b || a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) {
		diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
	}
	return diff === 0;
}

export async function sha256Hex(input: string | ArrayBuffer | Uint8Array): Promise<string> {
	const bytes =
		typeof input === 'string'
			? new TextEncoder().encode(input)
			: input instanceof Uint8Array
				? input
				: new Uint8Array(input);
	const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
	return Array.from(new Uint8Array(digest))
		.map((b) => b.toString(16).padStart(2, '0'))
		.join('');
}

export function randomHex(byteCount = 24): string {
	const buf = new Uint8Array(byteCount);
	crypto.getRandomValues(buf);
	return Array.from(buf)
		.map((b) => b.toString(16).padStart(2, '0'))
		.join('');
}

const PAIR_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

export function randomPairCode(len = 6): string {
	const buf = new Uint8Array(len);
	crypto.getRandomValues(buf);
	let out = '';
	for (let i = 0; i < len; i++) {
		out += PAIR_ALPHABET[buf[i] % PAIR_ALPHABET.length];
	}
	return out;
}

export function parseCookies(request: Request): Record<string, string> {
	const cookie = request.headers.get('cookie') || '';
	const out: Record<string, string> = {};
	for (const part of cookie.split(';')) {
		const idx = part.indexOf('=');
		if (idx <= 0) continue;
		const k = part.slice(0, idx).trim();
		const v = part.slice(idx + 1).trim();
		if (k) {
			try {
				out[k] = decodeURIComponent(v);
			} catch {
				out[k] = v;
			}
		}
	}
	return out;
}

export function isHttpsRequest(request: Request): boolean {
	try {
		const url = new URL(request.url);
		if (url.protocol === 'https:') return true;
	} catch {
		// ignore
	}
	return (request.headers.get('x-forwarded-proto') || '').toLowerCase() === 'https';
}

export function buildSessionCookies(token: string, request: Request, maxAgeSec = 90 * 24 * 3600): string[] {
	const secure = isHttpsRequest(request) ? '; Secure' : '';
	const enc = encodeURIComponent(token);
	return [
		`peckhamr_session=${enc}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure}`,
		`magic_session=${enc}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure}`
	];
}

export function clearSessionCookies(request: Request): string[] {
	const secure = isHttpsRequest(request) ? '; Secure' : '';
	return [
		`peckhamr_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`,
		`magic_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`
	];
}

export function sanitizeNextPath(raw: string | null | undefined, fallback = '/cosmo'): string {
	const val = (raw || '').trim();
	if (!val || !val.startsWith('/') || val.startsWith('//') || val.includes('\\')) {
		return fallback;
	}
	return val;
}

export function inferDeviceLabel(userAgent: string): string {
	const ua = userAgent || '';
	let os = 'Browser';
	if (/iPhone/i.test(ua)) os = 'iPhone';
	else if (/iPad/i.test(ua)) os = 'iPad';
	else if (/Android/i.test(ua)) os = 'Android';
	else if (/Macintosh|Mac OS X/i.test(ua)) os = 'macOS';
	else if (/Windows/i.test(ua)) os = 'Windows';
	else if (/NixOS|Linux/i.test(ua)) os = 'Linux';

	let browser = '';
	if (/Edg\//i.test(ua)) browser = 'Edge';
	else if (/Firefox\//i.test(ua)) browser = 'Firefox';
	else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) browser = 'Chrome';
	else if (/Safari\//i.test(ua)) browser = 'Safari';

	return browser ? `${os} · ${browser}` : os;
}

export const API_CORS_HEADERS: Record<string, string> = {
	'Access-Control-Allow-Origin': '*',
	'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
	'Access-Control-Allow-Headers':
		'Content-Type, Authorization, X-Auth-Key, X-Notes-Sync-Key, X-Magic-Session, X-Filename, X-Folder-Id, X-Course, X-Category, X-Auto-Route, X-Note-Text'
};

export function jsonResponse(
	data: unknown,
	status = 200,
	extraHeaders: Record<string, string> = {},
	setCookies: string[] = []
): Response {
	const headers = new Headers({
		'Content-Type': 'application/json',
		'Cache-Control': 'no-store',
		...API_CORS_HEADERS,
		...extraHeaders
	});
	for (const c of setCookies) {
		headers.append('Set-Cookie', c);
	}
	return new Response(JSON.stringify(data), { status, headers });
}
