// Opens Capture (/cosmo/capture/) without a connection. It keeps that one page, and the scripts, styles
// and fonts it starts with, and nothing else: no other page, no answer of the site's, no file. The page
// says itself that it may be kept (<meta name="capture">), which only Ryan's own does, and it holds
// nothing private: its list is asked for afterwards.
const CACHE = 'capture';
const PAGE = '/cosmo/capture/';
const PATIENCE = 1500;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
	// The page that brought this worker was loaded before it, so it's fetched again to be kept.
	event.waitUntil(self.clients.claim().then(() => fetch(PAGE, { redirect: 'manual' })).then(keep).catch(() => {}));
});

/** The new page once everything it needs is there, and then what only the old one needed goes. */
async function keep(res) {
	if (res.status !== 200 || res.redirected) return;
	const html = await res.clone().text();
	const parts = [...new Set(html.match(/\/_app\/immutable\/[\w./-]+\.(?:js|css|woff2)/g))];
	if (!html.includes('<meta name="capture" content="keep"') || !parts.length) return;
	// SvelteKit also loads its error page as it starts, which only its own list of pages names.
	const list = await fetch(parts.find((p) => p.includes('/entry/app.'))).then((r) => r.text());
	parts.push(`/_app/immutable/${list.match(/nodes\/1\.[\w-]+\.js/)[0]}`);
	const cache = await caches.open(CACHE);
	const have = new Set((await cache.keys()).map((r) => new URL(r.url).pathname));
	await cache.addAll(parts.filter((p) => !have.has(p)));
	await cache.put(PAGE, res);
	for (const old of have) if (old !== PAGE && !parts.includes(old)) await cache.delete(old);
}

let keeping = Promise.resolve();

async function open(event) {
	const kept = await caches.match(PAGE, { cacheName: CACHE });
	const fresh = fetch(event.request);
	event.waitUntil(
		fresh.then((res) => {
			const copy = res.clone();
			return (keeping = keeping.then(() => keep(copy)).catch(() => {})); // one after another
		}, () => {})
	);
	if (!kept) return fresh;
	const late = new Promise((done) => setTimeout(done, PATIENCE));
	const res = await Promise.race([fresh.catch(() => null), late]);
	// Down, or asking to sign in: the page still takes things, and says what's wrong itself.
	return res && res.ok ? res : kept;
}

self.addEventListener('fetch', (event) => {
	const { request } = event;
	const url = new URL(request.url);
	if (request.method !== 'GET' || url.origin !== self.location.origin) return;
	// With a question behind it, it's the way back from signing in, which the page has to see.
	if (request.mode === 'navigate') {
		if (url.pathname === PAGE && !url.search) event.respondWith(open(event));
	} else if (url.pathname.startsWith('/_app/immutable/')) {
		event.respondWith(caches.match(url.pathname, { cacheName: CACHE }).then((kept) => kept || fetch(request)));
	}
});
