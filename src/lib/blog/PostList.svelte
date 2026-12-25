<script lang="ts">
	import type { PostLink } from '../server/blog/posts';
	import { showDay } from './post';

	/** Posts, one per line. Drafts are only ever sent to Ryan. */
	let { posts }: { posts: PostLink[] } = $props();
</script>

<ul>
	{#each posts as p (p.slug)}
		<li>
			<a href="/blog/{p.slug}">{p.title}</a>
			<span>{p.out ? showDay(p.published) : p.published ? `From ${showDay(p.published)}` : 'Draft'}</span>
		</li>
	{/each}
</ul>

<style>
	ul { list-style: none; margin: 0; padding: 0; }
	li { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0.1rem 1.25rem; padding: 0.7rem 0; border-bottom: 1px solid var(--line); }
	a { min-width: 0; overflow-wrap: anywhere; font-weight: 500; color: var(--ink); text-decoration: underline; text-decoration-color: var(--hot); text-decoration-thickness: 1.5px; text-underline-offset: 4px; }
	a:hover { color: var(--hot); }
	span { color: var(--soft); font-size: 0.95rem; }
</style>
