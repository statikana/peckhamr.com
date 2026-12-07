let cfEnv: Record<string, unknown> | undefined;
try {
	const mod = (await import('cloudflare:workers')) as unknown as {
		env?: Record<string, unknown>;
	};
	cfEnv = mod?.env;
} catch {
	cfEnv = undefined;
}

function resolveBinding<T>(platform: App.Platform | undefined, key: string): T | undefined {
	const pEnv = platform?.env as unknown as Record<string, unknown> | undefined;
	if (pEnv && pEnv[key]) return pEnv[key] as T;
	if (cfEnv && cfEnv[key]) return cfEnv[key] as T;
	return undefined;
}

export function getAuthDb(platform: App.Platform | undefined): D1Database | undefined {
	return resolveBinding<D1Database>(platform, 'AUTH_DB');
}

export function getDriveDb(platform: App.Platform | undefined): D1Database | undefined {
	return resolveBinding<D1Database>(platform, 'DRIVE_DB');
}

export function getNotesDb(platform: App.Platform | undefined): D1Database | undefined {
	return resolveBinding<D1Database>(platform, 'NOTES_DB');
}

export function getMagicDb(platform: App.Platform | undefined): D1Database | undefined {
	return resolveBinding<D1Database>(platform, 'MAGIC_DB');
}

export function getDriveBucket(platform: App.Platform | undefined): R2Bucket | undefined {
	return resolveBinding<R2Bucket>(platform, 'DRIVE_BUCKET');
}

export function getEnvVar(platform: App.Platform | undefined, key: string): string {
	try {
		const pEnv = platform?.env as unknown as Record<string, unknown> | undefined;
		if (pEnv && typeof pEnv[key] === 'string' && pEnv[key]) return pEnv[key];
		if (cfEnv && typeof cfEnv[key] === 'string' && cfEnv[key]) return cfEnv[key];
	} catch {
		// ignore
	}
	if (typeof process !== 'undefined' && process.env && process.env[key]) {
		return process.env[key] || '';
	}
	return '';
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
