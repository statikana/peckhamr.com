<script lang="ts">
	import '../../../lib/blog/blog.css';
	import SiteBar from '../../../lib/bloom/SiteBar.svelte';
	import MarkdownView from '../../../lib/cosmo/MarkdownView.svelte';
	import PostList from '../../../lib/blog/PostList.svelte';
	import { blogLinks } from '../../../lib/blog/post';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const thing = $derived(data.thing);
</script>

<svelte:head>
	<title>{thing.name} · Ryan Peckham</title>
	<meta name="description" content={thing.about} />
</svelte:head>

<SiteBar />

<main class="read-page">
	<h1>{thing.name}</h1>
	{#if thing.when}<p class="when">{thing.when}</p>{/if}
	<p class="about">{thing.about}</p>
	{#if thing.links}<p class="links">{#each thing.links as l (l.href)}<a href={l.href}>{l.label}</a>{/each}</p>{/if}

	{#if data.page?.body.trim()}<div class="text"><MarkdownView source={data.page.body} notes={blogLinks} /></div>{/if}

	{#if data.posts.length}
		<h2 class="sub">Posts about this</h2>
		<PostList posts={data.posts} />
	{/if}

	{#if data.owner}
		<p class="mine">
			<a class="b-btn small" href={data.page ? `/blog/write?id=${data.page.id}` : `/blog/write?page=${thing.id}`}>{data.page ? 'Edit the details' : 'Add details'}</a>
			<a class="b-btn small" href="/blog/write?about={thing.id}">New post about this</a>
			{#if data.page && !data.page.out}<span>The details are a draft. Only you see them.</span>{/if}
		</p>
	{/if}
</main>

<style>
	.about { margin: 1.2rem 0 0; font-size: 1.1rem; line-height: 1.65; color: var(--body); }
</style>
