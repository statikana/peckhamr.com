<script lang="ts">
	/** Recipes: the kept ones, and any page's ingredients and steps without the page. */
	import { goto } from '$app/navigation';
	import SiteBar from '../../../lib/bloom/SiteBar.svelte';
	import '../../../lib/cosmo/view.css';
	import ShortcutSteps from '../../../lib/cosmo/ShortcutSteps.svelte';
	import { publicOrigin } from '../../../lib/doors';
	import { rememberPasted } from '../../../lib/recipes/device';
	import { plainAddress } from '../../../lib/recipes/recipe';
	import KeptRecipe from '../../../lib/recipes/KeptRecipe.svelte';
	import NewRecipe from '../../../lib/recipes/NewRecipe.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	let asked = $state('');
	let search = $state('');

	const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
	const words = $derived(plain(search).split(/\s+/).filter(Boolean));
	const list = $derived((data.authorized && data.list) || []);
	const found = $derived(list.filter((r) => words.every((w) => plain(`${r.title} ${r.has}`).includes(w))));
	const title = $derived(data.authorized && data.kept ? data.kept.recipe.title : 'Recipes');
	const home = $derived(!data.authorized || !!data.list);

	function get(e?: Event) {
		e?.preventDefault();
		const text = asked.trim();
		if (!text) return;
		const link = /\s/.test(text) ? null : plainAddress(text);
		void goto(link ? `/cosmo/recipes/?from=${encodeURIComponent(link)}` : `/cosmo/recipes/?text=${rememberPasted({ text, source: '' })}`);
	}
</script>

<svelte:head><title>{title}</title></svelte:head>

<div class="bar"><SiteBar title="Recipes">{#if !home}<a class="cv-btn" href="/cosmo/recipes/">All recipes</a>{/if}</SiteBar></div>

<main>
	{#if !data.authorized}
		<p class="quiet">Only Ryan’s recipes are here.</p>
	{:else if data.kept}
		{#key data.kept.id}<KeptRecipe kept={data.kept} units={data.units} from={data.from} />{/key}
	{:else if data.list}
		{#if data.gone}<p class="quiet">That recipe isn’t in Cosmo’s Recipes folder any more. If you deleted it, it’s in Cosmo’s trash.</p>{/if}
		<form onsubmit={get}>
			<label for="asked">A link to a recipe, or its text</label>
			<div class="ask">
				<textarea id="asked" rows={asked.includes('\n') ? 8 : 1} bind:value={asked} placeholder="https://…" autocapitalize="off" spellcheck="false" onkeydown={(e) => e.key === 'Enter' && !e.shiftKey && !asked.includes('\n') && get(e)}></textarea>
				<button class="cv-btn main" disabled={!asked.trim()}>Get it</button>
			</div>
		</form>

		{#if list.length > 5}<input class="search" type="search" bind:value={search} placeholder="Search by name or ingredient" aria-label="Search recipes" />{/if}
		<ul>
			{#each found as r (r.id)}
				<li><a href="/cosmo/recipes/?id={r.id}"><span>{r.title}</span>{#if r.total}<small>{r.total}</small>{/if}</a></li>
			{:else}
				<li class="quiet">{list.length ? 'None with that in it.' : 'Nothing kept yet. What you keep is a Markdown file in Cosmo’s Recipes folder, and one you put there shows up here.'}</li>
			{/each}
		</ul>

		<ShortcutSteps name="Recipe" address={`${publicOrigin()}/cosmo/recipes/?from=`}>
			{#snippet steps(address)}
				<li>Add <b>URL Encode</b> (of the <b>Shortcut Input</b>).</li>
				<li>Add <b>Open URLs</b> with this address, and right after it the <b>URL Encoded Text</b>:{@render address()}</li>
			{/snippet}
			Then Share, Recipe opens the page you’re on as a recipe here.
		</ShortcutSteps>
	{:else}
		{#key `${data.from} ${data.text} ${data.again}`}<NewRecipe from={data.from} text={data.text} again={data.again} units={data.units} />{/key}
	{/if}
</main>

<style>
	main { max-width: 68rem; margin: 0 auto; padding: 0.6rem var(--gutter) calc(3rem + env(safe-area-inset-bottom)); color: var(--mp-text-body); font-family: var(--ui-font); }
	.quiet { padding: 0.8rem 0; color: var(--mp-text-muted); font-size: 0.95rem; }
	form { margin: 0.6rem 0 1.4rem; }
	form label { display: block; margin-bottom: 0.4rem; font-size: 0.88rem; color: var(--mp-text-muted); }
	.ask { display: flex; align-items: flex-start; gap: 0.5rem; }
	textarea, .search { box-sizing: border-box; min-height: 2.75rem; padding: 0.6rem 0.75rem; border: 1px solid var(--mp-border-strong); border-radius: var(--r-sm); background: var(--mp-bg-elevated); color: var(--mp-text); font: 1rem/1.4 var(--ui-font); }
	textarea { flex: 1; min-width: 0; resize: none; }
	.ask button { min-height: 2.75rem; }
	.search { width: 100%; margin-bottom: 0.4rem; }
	ul { margin: 0 0 1.6rem; padding: 0; list-style: none; }
	li a { display: flex; align-items: baseline; justify-content: space-between; gap: 1rem; padding: 0.8rem 0; border-bottom: 1px solid var(--mp-border-subtle); color: var(--mp-text); font-size: 1.05rem; text-decoration: none; }
	li a:hover span { color: var(--mp-accent); }
	li span { min-width: 0; overflow-wrap: anywhere; }
	li small { flex: none; color: var(--mp-text-muted); }

	main :global(.recipe) { page: recipe; }
	@page recipe { margin: 14mm; }
	@media print {
		.bar { display: none; }
		main { max-width: none; padding: 0; }
	}
</style>
