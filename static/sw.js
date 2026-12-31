// The site's service worker: only for notifications. It keeps no pages: they can be private, and the
// browser already keeps scripts, styles and fonts by itself. (An older version did keep pages;
// `activate` throws those copies away.) The one page that opens without a connection is Capture, which
// holds nothing private when it's loaded. It has a worker of its own for that, capture-sw.js, and the
// copies called "capture" are that one's.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
	event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== 'capture').map((k) => caches.delete(k)))).then(() => self.clients.claim()));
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
	const appOf = (url) => (new URL(url).pathname.startsWith('/cosmo/capture') ? 'capture' : new URL(url).pathname.split('/')[1]);
	const target = new URL((event.notification.data && event.notification.data.url) || '/cosmo', self.location.origin).href;
	event.waitUntil(
		self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
			for (const w of wins) {
				// Reuse a tab of the same app, never one where something else is being worked on, or recorded.
				if (appOf(w.url) === appOf(target) && 'navigate' in w) {
					return w.focus().then(() => w.navigate(target));
				}
			}
			return self.clients.openWindow(target);
		})
	);
});
