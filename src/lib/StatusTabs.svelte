<script lang="ts">
	import { page } from '$app/state';
	const TABS = [
		['/status/', 'The rig'],
		['/status/runs/', 'Runs'],
		['/status/storage/', 'Storage'],
		['/status/map/', 'Map'],
		['/status/log/', 'Log'],
		['/status/visitors/', 'Visitors']
	];
</script>

<nav aria-label="Status">
	{#each TABS as [href, label] (href)}<a {href} aria-current={page.url.pathname === href ? 'page' : undefined}>{label}</a>{/each}
</nav>

<style>
	nav { display: flex; gap: 0.15rem; width: max-content; max-width: 100%; overflow-x: auto; scrollbar-width: none; padding: 0.22rem; border-radius: 999px; background: var(--card); }
	a { flex: none; white-space: nowrap; padding: 0.38rem 0.9rem; border-radius: 999px; font: 600 0.82rem var(--ui-font); color: var(--body); text-decoration: none; }
	a[aria-current] { background: var(--mp-btn-bg); color: var(--mp-btn-fg); }
</style>
