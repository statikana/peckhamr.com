<script lang="ts">
	import type { JsonNode } from './jsonTree';
	import JsonView from './JsonView.svelte';

	/** One value of a JSON file, with what's in it once it's open. */
	let { node, open = false }: { node: JsonNode; open?: boolean } = $props();

	const STEP = 200;
	// svelte-ignore state_referenced_locally
	let isOpen = $state(open);
	let shown = $state(STEP);

	const holds = $derived(node.children.length > 0);
	const ends = $derived(node.kind === 'object' ? '{}' : '[]');
	const count = $derived(`${node.children.length.toLocaleString()} ${node.kind === 'object' ? (node.children.length === 1 ? 'key' : 'keys') : node.children.length === 1 ? 'item' : 'items'}`);
</script>

{#snippet label()}{#if node.key !== undefined}<span class="key">{node.key}</span>:{' '}{/if}{/snippet}

{#if holds}
	<button type="button" aria-expanded={isOpen} onclick={() => (isOpen = !isOpen)}><span class="arrow" aria-hidden="true">{isOpen ? '▾' : '▸'}</span>{@render label()}<span class="dim">{ends[0]}{#if !isOpen}…{ends[1]}{/if} {count}</span></button>
	{#if isOpen}
		<ul>
			{#each node.children.slice(0, shown) as child}
				<!-- Small things inside the first level are open too, so a short file needs no clicks. -->
				<li><JsonView node={child} open={open && node.children.length <= 20 && child.children.length <= 20 && !child.children.some((c) => c.children.length)} /></li>
			{/each}
			{#if node.children.length > shown}<li><button type="button" class="more" onclick={() => (shown += STEP)}>Show more ({(node.children.length - shown).toLocaleString()} left)</button></li>{/if}
		</ul>
	{/if}
{:else}
	<div class="leaf">{@render label()}<span class={node.kind}>{node.raw || ends}</span></div>
{/if}

<style>
	button { display: block; width: 100%; padding: 0; border: 0; background: none; font: inherit; color: inherit; text-align: left; cursor: pointer; overflow-wrap: anywhere; }
	button:hover { background: var(--mp-bg-hover); }
	.arrow { display: inline-block; width: 1.2em; color: var(--mp-text-muted); }
	.leaf { padding-left: 1.2em; }
	ul { list-style: none; margin: 0 0 0 0.4em; padding: 0 0 0 0.8em; border-left: 1px solid var(--mp-border); }
	.key { color: var(--mp-cyan); }
	.dim, .object, .array { color: var(--mp-text-muted); }
	.string { color: var(--mp-yellow); white-space: pre-wrap; }
	.number, .word { color: var(--mp-purple); }
	.more { color: var(--mp-accent); padding-left: 1.2em; }
</style>
