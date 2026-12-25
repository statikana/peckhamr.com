<script lang="ts">
	import SiteBar from '../lib/bloom/SiteBar.svelte';
	import PostList from '../lib/blog/PostList.svelte';
	import { past, profile, projects } from '../lib/home/content';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><meta name="description" content={profile.intro} /></svelte:head>

<SiteBar />

<main>
	<h1>{profile.name}</h1>
	<p class="intro">{profile.intro}</p>
	<p class="links">
		{#each profile.links as l (l.href)}<a href={l.href}>{l.label}</a>{/each}
		{#if data.posts.length}<a href="/blog">Blog</a>{/if}
	</p>

	<ul class="tiles">
		{#each projects as p, i (p.id)}
			<li><a class="t{(i % 5) + 1}" href="/work/{p.id}"><h2>{p.name}</h2><p>{p.line}</p></a></li>
		{/each}
	</ul>

	{#if data.posts.length}
		<h2 class="head">Latest posts</h2>
		<PostList posts={data.posts.slice(0, 3)} />
	{/if}

	<h2 class="head">Also</h2>
	<ul class="past">
		{#each past as p (p.id)}
			<li><span>{p.when}</span><a href="/work/{p.id}">{p.name}</a></li>
		{/each}
	</ul>
</main>

<style>
	main { max-width: 62rem; margin: 0 auto; padding: clamp(1.5rem, 5vw, 3.5rem) var(--gutter) 5rem; box-sizing: border-box; }
	h1 { margin: 0; font: 400 clamp(2.7rem, 7vw, 3.6rem)/1.05 var(--serif); }
	.intro { margin: 0.75rem 0 0; max-width: 38rem; font-size: 1.1rem; line-height: 1.6; color: var(--body); }
	.links { display: flex; flex-wrap: wrap; gap: 0.4rem 1.25rem; margin: 1.1rem 0 0; }
	.links a, .past a { color: var(--ink); text-decoration: underline; text-decoration-color: var(--hot); text-decoration-thickness: 1.5px; text-underline-offset: 4px; }
	.links a:hover, .past a:hover { color: var(--hot); }
	ul { list-style: none; margin: 0; padding: 0; }
	.tiles { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.9rem; margin-top: 2.5rem; }
	.tiles a { display: block; height: 100%; box-sizing: border-box; padding: 1.2rem 1.35rem 1.35rem; border-radius: var(--r-md); color: var(--ink); }
	.tiles h2 { margin: 0; font: 600 1.08rem/1.3 var(--sans); }
	:global([data-theme='dark']) .t1 h2 { color: var(--mp-orange); }
	:global([data-theme='dark']) .t2 h2 { color: var(--mp-purple); }
	:global([data-theme='dark']) .t3 h2 { color: var(--mp-green); }
	:global([data-theme='dark']) .t4 h2 { color: var(--mp-cyan); }
	:global([data-theme='dark']) .t5 h2 { color: var(--mp-yellow); }
	.tiles a:hover h2 { text-decoration: underline; text-decoration-thickness: 1.5px; text-underline-offset: 4px; }
	.tiles p { margin: 0.35rem 0 0; font-size: 0.98rem; line-height: 1.5; color: var(--body); }
	.head { margin: 3.2rem 0 0.9rem; font: 400 1.9rem/1.1 var(--serif); }
	.past { display: grid; gap: 0.6rem; }
	.past li { display: grid; grid-template-columns: 7rem minmax(0, 1fr); gap: 0.75rem; }
	.past span { color: var(--soft); font-variant-numeric: tabular-nums; }
	.past a { justify-self: start; text-decoration-color: var(--mp-border-strong); }
	@media (max-width: 860px) { .tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
	@media (max-width: 560px) {
		.tiles { grid-template-columns: 1fr; gap: 0.65rem; }
		.past { gap: 0.85rem; }
		.past li { grid-template-columns: 1fr; gap: 0; }
	}
</style>
