// Lightweight PWA Service Worker for peckhamr.com
// Strategy:
//   - /_app/immutable/*, /icon-*.png, /courses-data/* : Cache-first (hashed / static assets)
//   - Same-origin HTML navigations & GET /notes/api*  : Network-first with offline cache fallback
//   - All non-GET requests & /cosmo/api*              : Network-only (never cached)

const CACHE_NAME = 'peckhamr-pwa-v1';
const PRECACHE_URLS = [
	'/manifest.webmanifest',
	'/icon-192.png',
	'/icon-512.png'
];

self.addEventListener('install', (event) => {
	event.waitUntil(
		caches
			.open(CACHE_NAME)
			.then((cache) => cache.addAll(PRECACHE_URLS))
			.catch(() => {})
			.then(() => self.skipWaiting())
	);
});

self.addEventListener('activate', (event) => {
	event.waitUntil(
		caches
			.keys()
			.then((keys) =>
				Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
			)
			.then(() => self.clients.claim())
	);
});

self.addEventListener('fetch', (event) => {
	const req = event.request;
	if (req.method !== 'GET') return;

	const url = new URL(req.url);
	if (url.origin !== self.location.origin) return;

	// Never cache live Cosmo API or volatile auth/upload endpoints
	if (
		url.pathname.startsWith('/cosmo/api') ||
		url.pathname.startsWith('/api/') ||
		url.pathname.startsWith('/stats-') // private metrics dashboard: never cache
	) {
		return;
	}

	// Immutable SvelteKit chunks, icons, and static course JSON: cache-first
	const isImmutable =
		url.pathname.startsWith('/_app/immutable/') ||
		url.pathname.startsWith('/courses-data/') ||
		url.pathname.startsWith('/icon-') ||
		url.pathname === '/manifest.webmanifest';

	if (isImmutable) {
		event.respondWith(
			caches.match(req).then((cached) => {
				if (cached) return cached;
				return fetch(req).then((res) => {
					if (res && res.status === 200) {
						const copy = res.clone();
						caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
					}
					return res;
				});
			})
		);
		return;
	}

	// Navigations & GET /notes/api reads: network-first with cache fallback
	const isNav = req.mode === 'navigate';
	const isNotesRead = url.pathname.startsWith('/notes/api') || url.pathname.startsWith('/notes/asset');
	if (isNav || isNotesRead) {
		event.respondWith(
			fetch(req)
				.then((res) => {
					if (res && res.status === 200) {
						const copy = res.clone();
						caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
					}
					return res;
				})
				.catch(() => caches.match(req))
		);
	}
});

// Web Push from Cosmo (files arriving through upload links). Payload: { title, body, url, tag }.
self.addEventListener('push', (event) => {
	let msg = {};
	try {
		msg = event.data ? event.data.json() : {};
	} catch {
		msg = { body: event.data ? event.data.text() : '' };
	}
	event.waitUntil(
		self.registration.showNotification(msg.title || 'Cosmo', {
			body: msg.body || '',
			tag: msg.tag || undefined,
			renotify: !!msg.tag,
			icon: '/icon-192.png',
			badge: '/icon-192.png',
			data: { url: msg.url || '/cosmo' }
		})
	);
});

self.addEventListener('notificationclick', (event) => {
	event.notification.close();
	const target = new URL((event.notification.data && event.notification.data.url) || '/cosmo', self.location.origin).href;
	event.waitUntil(
		self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
			for (const w of wins) {
				// Reuse a tab of the same app, never one where something else is being worked on.
				if (new URL(w.url).pathname.split('/')[1] === new URL(target).pathname.split('/')[1] && 'navigate' in w) {
					return w.focus().then(() => w.navigate(target));
				}
			}
			return self.clients.openWindow(target);
		})
	);
});
