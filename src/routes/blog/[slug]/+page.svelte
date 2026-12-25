<script lang="ts">
	import '../../../lib/blog/blog.css';
	import SiteBar from '../../../lib/bloom/SiteBar.svelte';
	import MarkdownView from '../../../lib/cosmo/MarkdownView.svelte';
	import { blogLinks, showDay } from '../../../lib/blog/post';
	import { thing } from '../../../lib/home/content';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const post = $derived(data.post);
	const about = $derived(post.about.flatMap((id) => thing(id) ?? []));
</script>

<svelte:head><title>{post.title} · Ryan Peckham</title></svelte:head>

<SiteBar />

<main class="read-page">
	<h1>{post.title}</h1>
	<p class="when">
		{post.published ? showDay(post.published) : 'Draft'}{#if about.length}, about {#each about as t, i (t.id)}{i ? (i === about.length - 1 ? ' and ' : ', ') : ''}<a href="/work/{t.id}">{t.name}</a>{/each}{/if}
	</p>
	<div class="text"><MarkdownView source={post.body} notes={blogLinks} /></div>
	<p class="links"><a href="/blog">All posts</a></p>
	{#if data.owner}
		<p class="mine">
			<a class="b-btn small" href="/blog/write?id={post.id}">Edit</a>
			{#if !post.out}<span>Only you can see this.</span>{/if}
		</p>
	{/if}
</main>
