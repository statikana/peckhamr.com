<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { afterNavigate, beforeNavigate } from '$app/navigation';
	import favicon from '/src/assets/favicon.ico';
	import ToolLauncher from '../lib/ToolLauncher.svelte';
	import AuthNotice from '../lib/bloom/AuthNotice.svelte';
	import { FONT_FACES_HTML, PRELOAD_FONTS } from '../lib/bloom/fonts';
	import { opensElsewhere } from '../lib/doors';
	import '../lib/bloom/bloom.css';

	let { children } = $props();

	/** On a Home Screen, Capture is an app of its own. An iPhone takes the first of each of these it finds, so a page has one. */
	const app = $derived(page.url.pathname.startsWith('/cosmo/capture') ? { name: 'Capture', manifest: '/capture.webmanifest', icon: '/icon-capture-192.png' } : { name: 'peckhamr', manifest: '/manifest.webmanifest', icon: '/icon-192.png' });

	let launcherOpen = $state(false);
	let theme = $state<'light' | 'dark'>('light');

	// Lightweight first-party page-view beacon (see src/lib/server/status/metrics.ts).
	function storedId(storage: Storage, key: string): string {
		try {
			let v = storage.getItem(key);
			if (!v) {
				v = crypto.randomUUID();
				storage.setItem(key, v);
			}
			return v;
		} catch {
			return '';
		}
	}
	beforeNavigate(({ from, to, cancel, willUnload }) => {
		if (willUnload || !to?.url || !opensElsewhere(to.url.pathname) || (from?.url && opensElsewhere(from.url.pathname))) return;
		cancel();
		location.href = to.url.href; // the server sends it on
	});
	let lastTrackedPath = '';
	afterNavigate(({ from, to }) => {
		try {
			if (!to?.url) return;
			const path = to.url.pathname + to.url.search;
			if (path === lastTrackedPath || to.url.pathname.startsWith('/status')) return;
			lastTrackedPath = path;
			const body = JSON.stringify({
				path,
				referrer: from?.url ? from.url.href : document.referrer,
				visitorId: storedId(localStorage, 'peckhamr-vid'),
				sessionId: storedId(sessionStorage, 'peckhamr-sid'),
				screen: `${screen.width}x${screen.height}`,
				language: navigator.language
			});
			const blob = new Blob([body], { type: 'application/json' });
			if (!navigator.sendBeacon?.('/api/metrics/hit', blob)) {
				fetch('/api/metrics/hit', { method: 'POST', body, keepalive: true }).catch(() => {});
			}
		} catch {}
	});

	function applyThemeColorMeta(next: 'light' | 'dark') {
		try {
			const meta = document.getElementById('theme-color-meta');
			if (meta) meta.setAttribute('content', next === 'dark' ? '#221f22' : '#faf4f2');
		} catch {}
	}

	function syncThemeFromDomOrStorage() {
		try {
			const attr = document.documentElement.getAttribute('data-theme');
			const saved = localStorage.getItem('peckhamr-theme');
			const next = attr === 'dark' || saved === 'dark' ? 'dark' : 'light';
			theme = next;
			document.documentElement.setAttribute('data-theme', next);
			applyThemeColorMeta(next);
		} catch {}
	}

	function toggleGlobalTheme() {
		const next: 'light' | 'dark' = theme === 'light' ? 'dark' : 'light';
		theme = next;
		document.documentElement.setAttribute('data-theme', next);
		applyThemeColorMeta(next);
		try {
			localStorage.setItem('peckhamr-theme', next);
		} catch {}
		window.dispatchEvent(new CustomEvent('peckhamr:theme-change', { detail: next }));
	}

	onMount(() => {
		syncThemeFromDomOrStorage();
		if ('serviceWorker' in navigator) {
			navigator.serviceWorker.register('/sw.js').catch(() => {});
		}
		const onOpenLauncher = () => {
			launcherOpen = true;
		};
		const onStorage = (e: StorageEvent) => {
			if (e.key === 'peckhamr-theme' && (e.newValue === 'dark' || e.newValue === 'light')) {
				theme = e.newValue;
				document.documentElement.setAttribute('data-theme', e.newValue);
				applyThemeColorMeta(e.newValue);
				window.dispatchEvent(new CustomEvent('peckhamr:theme-change', { detail: e.newValue }));
			}
		};
		const onThemeEvt = (e: Event) => {
			const next = (e as CustomEvent<string>).detail;
			if (next === 'dark' || next === 'light') {
				theme = next;
				applyThemeColorMeta(next);
			}
		};
		window.addEventListener('peckhamr:open-launcher', onOpenLauncher);
		window.addEventListener('storage', onStorage);
		window.addEventListener('peckhamr:theme-change', onThemeEvt);
		return () => {
			window.removeEventListener('peckhamr:open-launcher', onOpenLauncher);
			window.removeEventListener('storage', onStorage);
			window.removeEventListener('peckhamr:theme-change', onThemeEvt);
		};
	});
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<link rel="manifest" href={app.manifest} />
	<link rel="apple-touch-icon" href={app.icon} />
	<meta name="apple-mobile-web-app-title" content={app.name} />
	<title>Ryan Peckham</title>
	{#each PRELOAD_FONTS as href (href)}
		<link rel="preload" {href} as="font" type="font/woff2" crossorigin="anonymous" />
	{/each}
	{@html FONT_FACES_HTML}
</svelte:head>

<!-- Global design system lives in src/lib/bloom/bloom.css -->

<AuthNotice />
{@render children()}
<ToolLauncher bind:open={launcherOpen} {theme} onToggleTheme={toggleGlobalTheme} />
