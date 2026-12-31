<script lang="ts">
	/** Everything that's open, to look at one after the other. */
	import type { Work } from '../work.svelte.ts';
	import Icon from './Icon.svelte';
	import Thumb from './Thumb.svelte';

	let { work }: { work: Work } = $props();
	const at = $derived(work.items.findIndex((i) => i.id === work.source?.id));
	let row = $state<HTMLElement>();
	$effect(() => {
		row?.children[at]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	});
</script>

<div class="strip">
	<div class="row" bind:this={row}>
		{#each work.items as item, i (item.id)}
			<button type="button" aria-label="{i + 1}: {item.name}" title={item.name} aria-current={i === at} disabled={!!work.all.busy} onclick={() => work.show(item)}><Thumb picture={work.thumbs.get(item.id) ?? work.engine.small.get(item.id)?.picture} /></button>
		{/each}
	</div>
	<div class="s-row">
		<span class="s-note">{at + 1} of {work.items.length}, all with the same steps</span>
		<span class="tools">
			<button type="button" class="s-icon" aria-label="Move it earlier" title="Move it earlier" disabled={at < 1 || !!work.all.busy} onclick={() => work.shift(-1)}><Icon name="left" /></button>
			<button type="button" class="s-icon" aria-label="Move it later" title="Move it later" disabled={at >= work.items.length - 1 || !!work.all.busy} onclick={() => work.shift(1)}><Icon name="right" /></button>
			<button type="button" class="s-icon" aria-label="Leave this one out" title="Leave this one out" disabled={work.items.length < 2 || !!work.all.busy} onclick={() => work.leaveOut()}><Icon name="close" /></button>
		</span>
	</div>
</div>

<style>
	.strip { margin-bottom: 0.5rem; }
	.row { display: flex; gap: 0.3rem; overflow-x: auto; margin: 0 -0.8rem; padding: 3px 0.8rem; }
	.row button { flex: none; padding: 3px; border: 0; border-radius: 11px; background: none; cursor: pointer; }
	.row button[aria-current='true'] { background: var(--mp-text); }
	.tools { display: flex; margin-left: auto; }
</style>
