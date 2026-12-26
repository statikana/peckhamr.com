<script lang="ts">
	import { onMount } from 'svelte';
	import FileContent from '../../../lib/cosmo/rig/FileContent.svelte';
	import { kindOf } from '../../../lib/cosmo/rig/fileTypes';
	import { readFullView, type FullView } from '../../../lib/cosmo/fullView';

	/** One file filling the window, opened from a preview's ⤢. Nothing else on the page. */
	let view = $state<FullView | null>(null);
	let ready = $state(false);

	onMount(() => {
		const read = () => {
			view = readFullView(location.hash, location.origin);
			ready = true;
		};
		read();
		addEventListener('hashchange', read);
		return () => removeEventListener('hashchange', read);
	});

	const kind = $derived(view ? kindOf(view.name) : 'other');
	const fills = $derived(kind === 'image' || kind === 'video' || kind === 'audio' || kind === 'pdf');
</script>

<svelte:head><title>{view?.name ?? 'Cosmo'}</title></svelte:head>

<main class:fills class:reads={!fills} class:md={kind === 'markdown'}>
	{#if view}
		<FileContent name={view.name} src={view.src} size={view.size} at={view.at} full />
	{:else if ready}
		<p class="note">Nothing to show. Open a file from Cosmo and use ⤢.</p>
	{/if}
</main>

<style>
	:global(html), :global(body) { background: var(--mp-bg); }
	main { min-height: 100dvh; box-sizing: border-box; }
	main.fills { display: grid; place-items: center; overflow: auto; height: 100dvh; }
	main.reads { max-width: 72rem; margin: 0 auto; padding: 1.5rem 16px 3rem; }
	main.md { max-width: calc(46rem + 32px); }
	.note { margin: 30vh auto 0; text-align: center; font: 0.9rem var(--ui-font); color: var(--mp-text-muted); }
</style>
