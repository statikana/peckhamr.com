/** Cookies, headers and JSON answers. */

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

/**
 * The cookies outlive any sign-in (400 days, the most browsers keep one): whether a sign-in is still
 * good is the server's call (it ends after a month unused, see SESSION_TTL_MS in auth.ts).
 */
export function buildSessionCookies(token: string, request: Request, maxAgeSec = 400 * 24 * 3600): string[] {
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

/** Names a file in a response. Headers only carry Latin letters, so other characters go in the second form. */
export function disposition(kind: 'inline' | 'attachment', name: string): string {
	const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, '_');
	return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`;
}
