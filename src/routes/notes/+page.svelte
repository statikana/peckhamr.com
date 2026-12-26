<script lang="ts">
	import { page } from '$app/state';
	import SiteBar from '../../lib/bloom/SiteBar.svelte';
	import NotesView from '../../lib/notes/NotesView.svelte';
	import { publicHref } from '../../lib/notes/client';
	import '../../lib/cosmo/view.css';
	import type { PageData } from './$types';

	/** The class notes that are published, for anyone to read; all of them for Ryan, whose own tools for them (asking, photos) are in Cosmo. */
	let { data }: { data: PageData } = $props();
	const heading = $derived.by(() => {
		try {
			return decodeURIComponent(page.url.hash.slice(1));
		} catch {
			return '';
		}
	});
</script>

<svelte:head>
	<title>{data.title || 'Class notes'}</title>
	<meta name="description" content={data.title ? `${data.title}, from Ryan Peckham's class notes` : "Ryan Peckham's class notes from the University of Michigan"} />
</svelte:head>

<div class="app">
	<SiteBar title="Class" accent="notes" flush />
	<div class="work"><NotesView path={data.path} {heading} href={publicHref} home="/notes/" /></div>
</div>

<style>
	.app { height: 100dvh; display: flex; flex-direction: column; overflow: hidden; background: var(--mp-bg); color: var(--mp-text-body); }
	.work { flex: 1; min-height: 0; display: flex; border-top: 1px solid var(--mp-border); }
</style>
