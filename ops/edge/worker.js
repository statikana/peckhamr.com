// peckhamr-edge: forwards every request to the site on the rig (through the Cloudflare Tunnel
// at ORIGIN_HOST) and shows an offline page when the rig can't be reached.
//
// The rig only serves requests through Cloudflare that carry X-Origin-Auth = ORIGIN_SECRET
// (server/site/main.ts), so this Worker is the only way in. It also passes on what the site
// would have seen on Cloudflare: the visitor's host, IP and request.cf (for metrics).
// While the rig is off, visitors see the last copy of the public pages (last-copy.js).

import { fromCopy, look, stillThere } from './last-copy.js';

// Cloudflare's own answers when the tunnel or rig is down (the site marks its own responses
// with x-peckhamr-origin, so its real 5xx errors pass through untouched).
const ORIGIN_DOWN = new Set([502, 503, 504, 520, 521, 522, 523, 524, 530]);

const CF_FIELDS = ['country', 'region', 'regionCode', 'city', 'postalCode', 'timezone', 'asOrganization', 'asn', 'colo', 'latitude', 'longitude', 'continent'];

const RETRY_MS = [1000, 2000];
/** Once the rig didn't answer after all of that, this part of Cloudflare asks it only once for a while. */
const NO_RETRY_MS = 15_000;
let awayUntil = 0;

export default {
	async fetch(request, env) {
		const url = new URL(request.url);
		const idempotent = request.method === 'GET' || request.method === 'HEAD';

		const headers = new Headers(request.headers);
		headers.set('x-peckhamr-host', url.host);
		headers.set('x-peckhamr-client-ip', request.headers.get('cf-connecting-ip') || '');
		headers.set('x-forwarded-proto', url.protocol.replace(':', ''));
		const cf = {};
		for (const k of CF_FIELDS) if (request.cf?.[k] !== undefined) cf[k] = request.cf[k];
		headers.set('x-peckhamr-cf', JSON.stringify(cf));

		const send = () => askRig(env, url.pathname + url.search, { method: request.method, headers, body: idempotent ? undefined : request.body }).catch(() => null);

		let res = await send();
		// A deploy restarts the site for a few seconds: retry GET/HEAD before showing the offline
		// page. (Other methods can't be replayed; their body has been sent.)
		for (const wait of idempotent && Date.now() > awayUntil ? RETRY_MS : []) {
			if (!down(res)) break;
			await res?.body?.cancel();
			await new Promise((r) => setTimeout(r, wait));
			res = await send();
		}
		if (idempotent) awayUntil = down(res) ? Math.max(awayUntil, Date.now() + NO_RETRY_MS) : 0;

		// For the uptime monitor: does the rig itself answer? Never from the copy.
		if (url.pathname === '/up' && idempotent) {
			const up = !down(res) && res.status < 500;
			await res?.body?.cancel();
			return new Response(request.method === 'HEAD' ? null : up ? 'up\n' : 'down\n', { status: up ? 200 : 503, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
		}
		if (!down(res)) return res;
		await res?.body?.cancel();
		return (await fromCopy(request, env.COPY)) ?? offline(request, env.COPY);
	},

	/** Keeps the last copy up to date (last-copy.js). */
	async scheduled(_event, env) {
		try {
			console.log('last copy:', await look(env.COPY, (path, headers) => askRig(env, path, { headers: { ...headers, ...AS_NOBODY }, cache: 'no-store', cf: { scrapeShield: false } })));
		} catch (err) {
			// The rig is off, most likely. The copy stays as it was.
			console.error('last copy: nothing changed:', err.message);
		}
	}
};

/** What a look says about itself: peckhamr.com, but nobody in particular. No cookie, ever. */
const AS_NOBODY = { 'user-agent': 'peckhamr-edge (last copy, bot)', 'x-peckhamr-host': 'peckhamr.com', 'x-peckhamr-client-ip': '0.0.0.0', 'x-forwarded-proto': 'https' };

function askRig(env, path, { headers, ...init }) {
	const h = new Headers(headers);
	h.set('x-origin-auth', env.ORIGIN_SECRET || '');
	// Put together as text: with new URL(path, base), an address like //other.example would lead
	// there, and take the secret along.
	return fetch(new URL(`https://${env.ORIGIN_HOST}${path}`), { ...init, headers: h, redirect: 'manual' });
}

const down = (res) => !res || (ORIGIN_DOWN.has(res.status) && !res.headers.has('x-peckhamr-origin'));

async function offline(request, kv) {
	const accept = request.headers.get('accept') || '';
	const headers = { 'Retry-After': '120', 'Cache-Control': 'no-store' };
	if (!accept.includes('text/html')) {
		return Response.json(
			{ ok: false, error: 'peckhamr.com is offline for a bit. Try again in a few minutes.' },
			// To SvelteKit in an open tab: load whole pages from now on, so it gets to the copy.
			{ status: 503, headers: { ...headers, 'X-SvelteKit-Version': 'away' } }
		);
	}
	return new Response(offlineHtml(NEEDS_IT[new URL(request.url).pathname.split('/')[1]], await stillThere(kv)), {
		status: 503,
		headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' }
	});
}

/** What can't be a copy, by the first part of its address. */
const NEEDS_IT = { courses: 'The course planner', magic: 'Magic', cosmo: 'Cosmo', status: 'Status' };

const offlineHtml = (what, pages) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="60">
<title>peckhamr.com is offline</title>
<style>
	:root { color-scheme: light dark; --bg: #f7f5f2; --fg: #1d1b19; --muted: #6b655e; --line: #ddd7cf; }
	@media (prefers-color-scheme: dark) { :root { --bg: #2d2a2e; --fg: #fcfcfa; --muted: #a9a7a9; --line: #5b595c; } }
	html, body { height: 100%; margin: 0; }
	body { display: grid; place-items: center; background: var(--bg); color: var(--fg);
		font: 17px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; padding: 0 16px; }
	main { max-width: 30rem; }
	h1 { font-size: 1.6rem; margin: 0 0 .5rem; font-weight: 600; }
	p { margin: 0 0 .75rem; color: var(--muted); }
	nav { display: flex; flex-wrap: wrap; gap: .5rem; margin-top: 1.25rem; }
	a { color: var(--fg); text-decoration: none; border: 1px solid var(--line); border-radius: 6px; padding: .45rem .8rem; }
	a:hover, a:focus-visible { border-color: var(--fg); }
</style>
</head>
<body>
<main>
	<h1>Back soon.</h1>
	<p>${what ?? 'This page'} runs on a computer at home, and it's offline right now, probably for a restart.</p>
	<p>This page checks again every minute and reloads once it's back.</p>${
		pages.length
			? `
	<p>These work without it:</p>
	<nav>${pages.map(([path, name]) => `<a href="${path}">${name}</a>`).join('')}</nav>`
			: ''
	}
</main>
</body>
</html>`;
