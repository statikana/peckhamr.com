import type { Handle } from '@sveltejs/kit/hooks';
import { RENAMED_APPS, getAppFromHost, stripPort } from './lib/apps.ts';
import {
	getAuthenticatedUser,
	getEnvVar,
	jsonResponse,
	upsertUserAndCreateSession
} from './lib/magic/db.ts';
import { encodeProxyUser, MAGIC_USER_HEADER } from './lib/magic/proxyIdentity.ts';
import type { MagicUser } from './lib/magic/types.ts';
import { buildSessionCookies } from './lib/server/cf.ts';

const HOP_BY_HOP_HEADERS = new Set([
	'connection',
	'keep-alive',
	'proxy-authenticate',
	'proxy-authorization',
	'te',
	'trailer',
	'transfer-encoding',
	'upgrade',
	'host'
]);

/**
 * Redirects any legacy `<app>.peckhamr.com/...` or `<app>.localhost/...` request
 * to path-based `peckhamr.com/<app>...` / `localhost/<app>...`, while allowing
 * path-based routes on the apex/localhost to resolve natively.
 */
/**
 * Permanent redirect for apps that moved paths (e.g. `/media/...` -> `/studio/...`),
 * keeping the rest of the path and the query string.
 */
export function buildRenamedAppRedirect(url: URL, method: string): Response | null {
	const [, first = '', ...rest] = url.pathname.split('/');
	const target = Object.hasOwn(RENAMED_APPS, first) ? RENAMED_APPS[first] : null;
	if (!target) return null;
	const tail = rest.length ? `/${rest.join('/')}` : '';
	const upper = method.toUpperCase();
	return new Response(null, {
		status: upper === 'GET' || upper === 'HEAD' ? 301 : 308,
		headers: { Location: `/${target}${tail}${url.search}` }
	});
}

export function buildAppSubdomainRedirect(url: URL, method: string): Response | null {
	const app = getAppFromHost(url.host);
	if (!app) {
		return null;
	}

	const hostname = stripPort(url.host);
	const isLocal = hostname.endsWith('.localhost');
	const targetOrigin = isLocal
		? `${url.protocol || 'http:'}//localhost${url.port ? `:${url.port}` : ''}`
		: 'https://peckhamr.com';

	const pathname = url.pathname || '/';
	let targetPath: string;
	if (pathname === `/${app}` || pathname.startsWith(`/${app}/`)) {
		targetPath = pathname;
	} else if (pathname === '/') {
		targetPath = url.search ? `/${app}/` : `/${app}`;
	} else {
		targetPath = `/${app}${pathname.startsWith('/') ? pathname : `/${pathname}`}`;
	}

	const location = `${targetOrigin}${targetPath}${url.search}`;
	const upper = method.toUpperCase();
	const status = upper === 'GET' || upper === 'HEAD' ? 301 : 308;
	return new Response(null, {
		status,
		headers: { Location: location }
	});
}

/**
 * Magic routes that run on the homelab backend when MAGIC_MODE=homelab.
 * `/magic/api/auth` deliberately stays on the Worker: sessions live in
 * Cloudflare AUTH_DB, and login/OAuth is cheap. The Worker resolves identity
 * and forwards it to the backend via X-Magic-User.
 */
export const HOMELAB_MAGIC_ROUTES = new Set([
	'/magic/api/lobby',
	'/magic/api/decks',
	'/magic/api/healthz'
]);

function buildProxyRequestHeaders(
	incoming: Headers,
	url: URL,
	proxySecret: string,
	user: MagicUser | null
): Headers {
	const extraConnectionTokens = new Set<string>();
	const connectionVal = incoming.get('connection');
	if (connectionVal) {
		for (const token of connectionVal.split(',')) {
			const trimmed = token.trim().toLowerCase();
			if (trimmed) extraConnectionTokens.add(trimmed);
		}
	}

	const out = new Headers();
	incoming.forEach((value, key) => {
		const lower = key.toLowerCase();
		if (HOP_BY_HOP_HEADERS.has(lower) || extraConnectionTokens.has(lower)) {
			return;
		}
		out.set(key, value);
	});

	// Never let a client forge its identity: only the Worker may set this header.
	out.delete(MAGIC_USER_HEADER);
	if (user) {
		out.set(MAGIC_USER_HEADER, encodeProxyUser(user));
	}
	out.set('X-Magic-Proxy-Secret', proxySecret);
	out.set('X-Forwarded-Host', url.host);
	out.set('X-Forwarded-Proto', url.protocol.replace(/:$/, ''));

	const clientIp = incoming.get('cf-connecting-ip') || incoming.get('x-forwarded-for');
	if (clientIp) {
		out.set('X-Forwarded-For', clientIp);
	}

	return out;
}

function buildProxyResponse(upstream: Response): Response {
	const outHeaders = new Headers();
	upstream.headers.forEach((value, key) => {
		const lower = key.toLowerCase();
		if (lower === 'set-cookie' || HOP_BY_HOP_HEADERS.has(lower)) {
			return;
		}
		outHeaders.set(key, value);
	});

	for (const cookie of upstream.headers.getSetCookie()) {
		outHeaders.append('Set-Cookie', cookie);
	}

	return new Response(upstream.body, {
		status: upstream.status,
		statusText: upstream.statusText,
		headers: outHeaders
	});
}

/**
 * A 5xx that isn't JSON came from Cloudflare's edge, not the backend (which
 * always answers JSON): tunnel down, PC off (530/1033), bad gateway. Players
 * get the offline message instead of Cloudflare's HTML error page.
 */
export function isEdgeError(upstream: Response): boolean {
	if (upstream.status < 500) return false;
	const type = (upstream.headers.get('content-type') || '').toLowerCase();
	return !type.includes('application/json');
}

export const PROXY_TIMEOUT_MS = 10_000;
export const OFFLINE_ERROR_MESSAGE = 'The game server is offline. Try again in a minute.';

/** Per-request identity context the Worker resolved before proxying. */
export interface ProxyIdentity {
	user: MagicUser | null;
	/** Request body already consumed while resolving identity. */
	bufferedBody?: string;
	/** Guest session created on the Worker for this request (lobby guest join). */
	newSessionToken?: string;
}

export interface ProxyOptions {
	fetchImpl?: typeof globalThis.fetch;
	timeoutMs?: number;
	errorLogger?: (msg: string, err: unknown) => void;
}

export async function proxyMagicApiRequest(
	event: Parameters<Handle>[0]['event'],
	backendUrl: string,
	proxySecret: string,
	options: ProxyOptions = {},
	identity: ProxyIdentity = { user: null }
): Promise<Response> {
	const fetchFn = options.fetchImpl ?? globalThis.fetch;
	const timeoutMs = options.timeoutMs ?? PROXY_TIMEOUT_MS;
	const logError =
		options.errorLogger ?? ((msg: string, err: unknown) => console.error(msg, err));
	const routePath = event.route.id || event.url.pathname;
	const targetUrl = `${backendUrl.replace(/\/+$/, '')}${routePath}${event.url.search}`;
	const method = event.request.method.toUpperCase();
	const hasBody = method !== 'GET' && method !== 'HEAD';
	const body = hasBody ? (identity.bufferedBody ?? event.request.body) : undefined;
	const headers = buildProxyRequestHeaders(
		event.request.headers,
		event.url,
		proxySecret,
		identity.user
	);

	const init: RequestInit & { duplex?: 'half' } = {
		method,
		headers,
		body,
		redirect: 'manual',
		signal: AbortSignal.timeout(timeoutMs)
	};
	if (body && typeof body !== 'string') {
		init.duplex = 'half';
	}

	try {
		const upstream = await fetchFn(targetUrl, init);
		if (isEdgeError(upstream)) {
			await upstream.body?.cancel();
			logError(
				`[magic-proxy] Tunnel or edge error ${upstream.status} (${method} ${routePath}):`,
				upstream.headers.get('content-type') || 'no content-type'
			);
			return jsonResponse({ ok: false, error: OFFLINE_ERROR_MESSAGE }, 503);
		}
		if (identity.newSessionToken) {
			return await attachNewGuestSession(upstream, identity.newSessionToken, event.request);
		}
		return buildProxyResponse(upstream);
	} catch (err) {
		logError(`[magic-proxy] Backend unreachable or timed out (${method} ${routePath}):`, err);
		return jsonResponse({ ok: false, error: OFFLINE_ERROR_MESSAGE }, 503);
	}
}

/**
 * The lobby route returns `token` for newly created guests so the client can
 * send it as X-Magic-Session. In homelab mode the Worker created that session,
 * so it adds the token and session cookies to the backend's response.
 */
async function attachNewGuestSession(
	upstream: Response,
	token: string,
	request: Request
): Promise<Response> {
	const proxied = buildProxyResponse(upstream);
	const headers = new Headers(proxied.headers);
	for (const cookie of buildSessionCookies(token, request)) {
		headers.append('Set-Cookie', cookie);
	}
	const text = await proxied.text();
	let body = text;
	try {
		const parsed = JSON.parse(text) as Record<string, unknown>;
		if (parsed && typeof parsed === 'object' && !parsed.token) {
			parsed.token = token;
			body = JSON.stringify(parsed);
		}
	} catch {
		// Non-JSON upstream body: pass through unchanged.
	}
	headers.delete('content-length');
	return new Response(body, { status: proxied.status, statusText: proxied.statusText, headers });
}

/**
 * Resolves the caller against Cloudflare AUTH_DB. For an anonymous lobby
 * `join` with a guest name, creates the guest session here, because the
 * homelab backend has no access to AUTH_DB.
 */
export async function resolveProxyIdentity(
	event: Parameters<Handle>[0]['event']
): Promise<ProxyIdentity> {
	const user = await getAuthenticatedUser(event.request, event.platform);
	if (user) return { user };

	const isLobbyPost =
		event.route.id === '/magic/api/lobby' && event.request.method.toUpperCase() === 'POST';
	if (!isLobbyPost) return { user: null };

	const bufferedBody = await event.request.text();
	let parsed: Record<string, unknown> | null = null;
	try {
		parsed = JSON.parse(bufferedBody) as Record<string, unknown>;
	} catch {
		// Let the backend report the malformed body.
	}
	const guestName = String(parsed?.guestName ?? '').trim().slice(0, 32);
	if (parsed?.action !== 'join' || !guestName) {
		return { user: null, bufferedBody };
	}

	const now = Date.now();
	const created = await upsertUserAndCreateSession(
		event.platform,
		{
			provider: 'guest',
			providerId: `${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
			email: '',
			username: guestName,
			avatarUrl: ''
		},
		event.request.headers.get('user-agent') || ''
	);
	return { user: created.user, bufferedBody, newSessionToken: created.token };
}

function isProductionHost(hostname: string): boolean {
	return hostname === 'peckhamr.com' || hostname.endsWith('.peckhamr.com');
}

/**
 * Plain http://peckhamr.com was served as-is (no redirect, no HSTS), so a phone
 * that typed the bare domain stayed on an insecure page and OAuth built an
 * http:// redirect_uri. Send production hosts to https with a 308 (keeps method).
 */
export function buildHttpsRedirect(url: URL, request: Request): Response | null {
	if (url.protocol !== 'http:' || !isProductionHost(url.hostname)) return null;
	if ((request.headers.get('x-forwarded-proto') || '').toLowerCase() === 'https') return null;
	const target = new URL(url.href);
	target.protocol = 'https:';
	target.port = '';
	return new Response(null, { status: 308, headers: { Location: target.toString() } });
}

/** Tell browsers to always use https for peckhamr.com (1 year). */
function withHsts(response: Response, url: URL): Response {
	if (url.protocol !== 'https:' || !isProductionHost(url.hostname)) return response;
	try {
		response.headers.set('Strict-Transport-Security', 'max-age=31536000');
		return response;
	} catch {
		// Immutable headers (e.g. a proxied fetch response): copy them.
		const headers = new Headers(response.headers);
		headers.set('Strict-Transport-Security', 'max-age=31536000');
		return new Response(response.body, {
			status: response.status,
			statusText: response.statusText,
			headers
		});
	}
}

export function createHandle(proxyOptions: ProxyOptions = {}): Handle {
	const logError =
		proxyOptions.errorLogger ?? ((msg: string, err: unknown) => console.error(msg, err));

	return async (input) => withHsts(await handleInner(input), input.event.url);

	async function handleInner({ event, resolve }: Parameters<Handle>[0]): Promise<Response> {
		// Self-hosted under Node (server/site/main.ts): adapter-node's platform is just { req };
		// add the bindings the Worker would get (SQLite D1s, the on-disk bucket, env vars).
		const nodePlatform = (globalThis as { __peckhamrPlatform?: Partial<App.Platform> })
			.__peckhamrPlatform;
		if (nodePlatform && event.platform && !event.platform.env) {
			Object.assign(event.platform, nodePlatform);
			// The edge Worker forwards request.cf (country, city, ...) for metrics; the Node
			// server drops this header unless the request really came from the edge.
			const cf = event.request.headers.get('x-peckhamr-cf');
			if (cf) {
				try {
					(event.platform as { cf?: unknown }).cf = JSON.parse(cf);
				} catch {
					// ignore malformed
				}
			}
		}

		const httpsRedirect = buildHttpsRedirect(event.url, event.request);
		if (httpsRedirect) {
			return httpsRedirect;
		}

		const redirectResponse = buildAppSubdomainRedirect(event.url, event.request.method);
		if (redirectResponse) {
			return redirectResponse;
		}

		const renamedRedirect = buildRenamedAppRedirect(event.url, event.request.method);
		if (renamedRedirect) {
			return renamedRedirect;
		}

		if (event.route.id && HOMELAB_MAGIC_ROUTES.has(event.route.id)) {
			const rawMode = getEnvVar(event.platform, 'MAGIC_MODE').trim().toLowerCase();
			if (rawMode === 'homelab') {
				const backendUrl = getEnvVar(event.platform, 'MAGIC_BACKEND_URL').trim();
				if (!backendUrl) {
					logError(
						'[magic-proxy] Configuration error: MAGIC_MODE=homelab requires MAGIC_BACKEND_URL.',
						''
					);
					return jsonResponse(
						{
							ok: false,
							error: 'Configuration error: MAGIC_BACKEND_URL is not set for MAGIC_MODE=homelab.'
						},
						503
					);
				}

				const proxySecret = getEnvVar(event.platform, 'MAGIC_PROXY_SECRET');
				if (!proxySecret) {
					logError(
						'[magic-proxy] Configuration error: MAGIC_MODE=homelab requires MAGIC_PROXY_SECRET.',
						''
					);
					return jsonResponse(
						{
							ok: false,
							error: 'Configuration error: MAGIC_PROXY_SECRET is not set for MAGIC_MODE=homelab.'
						},
						503
					);
				}

				let identity: ProxyIdentity;
				try {
					identity = await resolveProxyIdentity(event);
				} catch (err) {
					logError('[magic-proxy] Failed to resolve caller identity:', err);
					return jsonResponse({ ok: false, error: 'Could not verify your session.' }, 500);
				}
				return proxyMagicApiRequest(event, backendUrl, proxySecret, proxyOptions, identity);
			}
			// Unset, 'cloudflare', or unknown MAGIC_MODE resolves to local SvelteKit Worker routes.
		}

		return resolve(event);
	}
}

export const handle: Handle = createHandle();
