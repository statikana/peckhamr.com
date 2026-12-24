export const APPS = ['magic', 'cosmo', 'notes', 'studio', 'convert', 'terminal', 'courses', 'tex'] as const;

/** Pages that moved: first part of the old path -> where it is now. Old links get a permanent redirect. */
export const MOVED: Readonly<Record<string, string>> = { media: 'studio', keys: 'cosmo#shared', 'stats-ff2c94980836': 'status/visitors' };

export type AppName = (typeof APPS)[number];
export type AppTarget = AppName | 'home';

const APP_SET: ReadonlySet<string> = new Set(APPS);

export function isAppName(value: string): value is AppName {
	return APP_SET.has(value);
}

export function stripPort(host: string): string {
	return host.trim().toLowerCase().replace(/:\d+$/, '');
}

export function isApexHost(host: string): boolean {
	const hostname = stripPort(host);
	return hostname === 'peckhamr.com' || hostname === 'www.peckhamr.com';
}

export function isLocalRootHost(host: string): boolean {
	const hostname = stripPort(host);
	return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

export function isLocalDevHost(host: string): boolean {
	const hostname = stripPort(host);
	return isLocalRootHost(hostname) || hostname.endsWith('.localhost');
}

/**
 * Extracts a legacy app subdomain from a Host header / URL.host value.
 * Recognizes `<app>.peckhamr.com` and `<app>.localhost` (with optional port).
 */
export function getAppFromHost(host: string): AppName | null {
	const hostname = stripPort(host);
	if (!hostname) return null;

	let sub: string | null = null;
	if (hostname.endsWith('.peckhamr.com')) {
		sub = hostname.slice(0, -'.peckhamr.com'.length);
	} else if (hostname.endsWith('.localhost')) {
		sub = hostname.slice(0, -'.localhost'.length);
	}

	if (!sub || sub.includes('.')) return null;
	return isAppName(sub) ? sub : null;
}

/**
 * Path-based routing leaves request pathnames untouched (`peckhamr.com/<app>`).
 */
export function rerouteUrl(url: URL): string {
	return url.pathname;
}

function normalizeAppPath(path = '/'): string {
	if (!path) return '/';
	return path.startsWith('/') ? path : `/${path}`;
}

export interface UrlLike {
	readonly host: string;
	readonly port: string;
	readonly protocol: string;
}

/**
 * Returns a path-based URL on the current origin:
 * - `appUrl('home', '/')` -> `'/'`
 * - `appUrl('home', '/resume')` -> `'/resume'`
 * - `appUrl('courses', '/')` -> `'/courses'`
 * - `appUrl('magic', '/api/lobby')` -> `'/magic/api/lobby'`
 * - `appUrl('notes', '/?note=foo')` -> `'/notes/?note=foo'`
 */
export function appUrl(
	app: AppTarget,
	path = '/',
	_currentUrl?: UrlLike | string | null
): string {
	const normalized = normalizeAppPath(path);
	if (app === 'home') {
		return normalized;
	}
	if (normalized === '/') {
		return `/${app}`;
	}
	if (
		normalized === `/${app}` ||
		normalized.startsWith(`/${app}/`) ||
		normalized.startsWith(`/${app}?`)
	) {
		return normalized;
	}
	return `/${app}${normalized}`;
}
