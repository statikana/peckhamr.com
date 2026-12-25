<script lang="ts">
	import '../../lib/blog/blog.css';
	import SiteBar from '../../lib/bloom/SiteBar.svelte';
	import PostList from '../../lib/blog/PostList.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>Blog · Ryan Peckham</title></svelte:head>

<SiteBar />

<main class="read-page">
	<h1>Blog</h1>
	{#if data.posts.length}
		<div class="text"><PostList posts={data.posts} /></div>
	{:else}
		<p class="when">Nothing here yet.</p>
	{/if}
	{#if data.owner}<p class="mine"><a class="b-btn small solid" href="/blog/write">New post</a></p>{/if}
</main>
