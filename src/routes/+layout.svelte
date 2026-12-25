<script lang="ts">
	import { onMount } from 'svelte';
	import { afterNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import favicon from '/src/assets/favicon.ico';
	import ToolLauncher from '../lib/ToolLauncher.svelte';
	import BloomBackground from '../lib/bloom/BloomBackground.svelte';
	import AuthNotice from '../lib/bloom/AuthNotice.svelte';
	import { FONT_FACES_HTML, PRELOAD_FONTS } from '../lib/bloom/fonts';
	import '../lib/bloom/bloom.css';

	let { children } = $props();

	// Working apps get a still background; content pages get the animated one.
	const CALM_PREFIXES = ['/notes', '/cosmo', '/studio', '/convert', '/courses', '/magic', '/stats-'];
	const calm = $derived(CALM_PREFIXES.some((p) => page.url.pathname.startsWith(p)));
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
	let lastTrackedPath = '';
	afterNavigate(({ from, to }) => {
		try {
			if (!to?.url) return;
			const path = to.url.pathname + to.url.search;
			if (path === lastTrackedPath || to.url.pathname.startsWith('/stats-')) return;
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
			if (meta) meta.setAttribute('content', next === 'dark' ? '#15111a' : '#fff8f3');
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
	<title>Ryan Peckham</title>
	<link rel="preconnect" href="https://fonts.googleapis.com" />
	<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="anonymous" />
	<link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:ital,wght@0,400;0,500;0,600;0,700;1,400&display=swap" rel="stylesheet" />
	{#each PRELOAD_FONTS as href (href)}
		<link rel="preload" {href} as="font" type="font/woff2" crossorigin="anonymous" />
	{/each}
	{@html FONT_FACES_HTML}
</svelte:head>

<!-- Global design system lives in src/lib/bloom/bloom.css -->

<BloomBackground {calm} />
<AuthNotice />
{@render children()}
<ToolLauncher bind:open={launcherOpen} {theme} onToggleTheme={toggleGlobalTheme} />
