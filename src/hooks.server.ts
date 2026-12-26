import type { Handle } from '@sveltejs/kit/hooks';
import { currentRequest } from './lib/server/platform/current.ts';

/** Pages that moved: first part of the old path -> where it is now. Old links get a permanent redirect. */
const MOVED: Readonly<Record<string, string>> = { convert: 'studio', media: 'studio', keys: 'cosmo#shared', 'stats-ff2c94980836': 'status/visitors' };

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

		const renamedRedirect = buildRenamedAppRedirect(event.url, event.request.method);
		if (renamedRedirect) {
			return renamedRedirect;
		}

		const page = await resolve(event);
		// The course planner still loads Mermaid from a CDN; it's on its way to a repo of its own.
		const csp = event.url.pathname.startsWith('/courses') && page.headers.get('content-security-policy');
		if (csp) page.headers.set('content-security-policy', csp.replace("script-src 'self'", "script-src 'self' https://cdn.jsdelivr.net"));
		return page;
	}
}

export const handle: Handle = createHandle();
