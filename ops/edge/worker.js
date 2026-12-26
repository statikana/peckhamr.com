// peckhamr-edge: forwards every request to the site on the rig (through the Cloudflare Tunnel
// at ORIGIN_HOST) and shows an offline page when the rig can't be reached.
//
// The rig only serves requests through Cloudflare that carry X-Origin-Auth = ORIGIN_SECRET
// (server/site/main.ts), so this Worker is the only way in. It also passes on what the site
// would have seen on Cloudflare: the visitor's host, IP and request.cf (for metrics).

// Cloudflare's own answers when the tunnel or rig is down (the site marks its own responses
// with x-peckhamr-origin, so its real 5xx errors pass through untouched).
const ORIGIN_DOWN = new Set([502, 503, 504, 520, 521, 522, 523, 524, 530]);

const CF_FIELDS = ['country', 'region', 'regionCode', 'city', 'postalCode', 'timezone', 'asOrganization', 'asn', 'colo', 'latitude', 'longitude', 'continent'];

export default {
	async fetch(request, env) {
		const url = new URL(request.url);
		// Put together as text: with new URL(path, base), an address like //other.example would lead
		// there, and take the secret and the visitor's cookies along.
		const target = new URL(`https://${env.ORIGIN_HOST}${url.pathname}${url.search}`);

		const headers = new Headers(request.headers);
		headers.set('x-origin-auth', env.ORIGIN_SECRET || '');
		headers.set('x-peckhamr-host', url.host);
		headers.set('x-peckhamr-client-ip', request.headers.get('cf-connecting-ip') || '');
		headers.set('x-forwarded-proto', url.protocol.replace(':', ''));
		const cf = {};
		for (const k of CF_FIELDS) if (request.cf?.[k] !== undefined) cf[k] = request.cf[k];
		headers.set('x-peckhamr-cf', JSON.stringify(cf));

		const idempotent = request.method === 'GET' || request.method === 'HEAD';
		const send = () =>
			fetch(target, {
				method: request.method,
				headers,
				body: idempotent ? undefined : request.body,
				redirect: 'manual'
			}).catch(() => null);
		const down = (res) => !res || (ORIGIN_DOWN.has(res.status) && !res.headers.has('x-peckhamr-origin'));

		let res = await send();
		// A deploy restarts the site for a few seconds: retry GET/HEAD before showing the offline
		// page. (Other methods can't be replayed; their body has been sent.)
		for (const wait of idempotent ? RETRY_MS : []) {
			if (!down(res)) break;
			await res?.body?.cancel();
			await new Promise((r) => setTimeout(r, wait));
			res = await send();
		}
		return down(res) ? offline(request) : res;
	}
};

const RETRY_MS = [1000, 2000];

function offline(request) {
	const accept = request.headers.get('accept') || '';
	const headers = { 'Retry-After': '120', 'Cache-Control': 'no-store' };
	if (!accept.includes('text/html')) {
		return Response.json(
			{ ok: false, error: 'peckhamr.com is offline for a bit. Try again in a few minutes.' },
			{ status: 503, headers }
		);
	}
	return new Response(OFFLINE_HTML, {
		status: 503,
		headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' }
	});
}

const OFFLINE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="60">
<title>peckhamr.com is offline</title>
<style>
	:root { color-scheme: light dark; --bg: #f7f5f2; --fg: #1d1b19; --muted: #6b655e; }
	@media (prefers-color-scheme: dark) { :root { --bg: #151413; --fg: #ece8e3; --muted: #9a938b; } }
	html, body { height: 100%; margin: 0; }
	body { display: grid; place-items: center; background: var(--bg); color: var(--fg);
		font: 17px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; padding: 0 16px; }
	main { max-width: 30rem; }
	h1 { font-size: 1.6rem; margin: 0 0 .5rem; font-weight: 600; }
	p { margin: 0 0 .75rem; color: var(--muted); }
</style>
</head>
<body>
<main>
	<h1>Back soon.</h1>
	<p>peckhamr.com runs on a computer at home, and it's offline right now, probably for a restart.</p>
	<p>This page checks again every minute and reloads once the site is back.</p>
</main>
</body>
</html>`;
