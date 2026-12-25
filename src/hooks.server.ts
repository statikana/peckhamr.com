import type { Handle } from '@sveltejs/kit/hooks';
import { MOVED, getAppFromHost, stripPort } from './lib/apps.ts';
import { currentRequest } from './lib/server/platform/current.ts';

/**
 * Permanent redirect for pages that moved (e.g. `/media/...` -> `/studio/...`),
 * keeping the rest of the path and the query string.
 */
export function buildRenamedAppRedirect(url: URL, method: string): Response | null {
	const [, first = '', ...rest] = url.pathname.split('/');
	if (!Object.hasOwn(MOVED, first)) return null;
	const [target, hash] = MOVED[first].split('#');
	const tail = rest.length ? `/${rest.join('/')}` : '';
	const upper = method.toUpperCase();
	return new Response(null, {
		status: upper === 'GET' || upper === 'HEAD' ? 301 : 308,
		headers: { Location: `/${target}${tail}${url.search}${hash ? `#${hash}` : ''}` }
	});
}

/**
 * Redirects any legacy `<app>.peckhamr.com/...` or `<app>.localhost/...` request
 * to path-based `peckhamr.com/<app>...` / `localhost/<app>...`, while allowing
 * path-based routes on the apex/localhost to resolve natively.
 */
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

export function createHandle(): Handle {
	return (input) => currentRequest.run(input.event.request, async () => withHsts(await handleInner(input), input.event.url));

	async function handleInner({ event, resolve }: Parameters<Handle>[0]): Promise<Response> {
		// The edge Worker forwards Cloudflare's request.cf (country, city, ...) for metrics;
		// server/site/main.ts drops this header unless the request really came from the edge.
		const cf = event.request.headers.get('x-peckhamr-cf');
		if (cf && event.platform) {
			try {
				Object.assign(event.platform, { cf: JSON.parse(cf) });
			} catch {
				// ignore malformed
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

		return resolve(event);
	}
}

export const handle: Handle = createHandle();
