<script lang="ts">
	/** Everything that's open, by name: a waveform or a first frame wouldn't tell them apart. */
	import Icon from '../../ui/Icon.svelte';
	import type { MediaWork } from '../work.svelte.ts';

	let { work, busy }: { work: MediaWork; busy: boolean } = $props();
	const at = $derived(work.items.indexOf(work.item!));
</script>

<div class="files">
	<div class="row">
		{#each work.items as item, i (item.id)}<button type="button" class="s-chip" aria-pressed={i === at} disabled={busy} title={item.name} onclick={() => work.show(item)}><span>{item.name}</span></button>{/each}
	</div>
	<div class="s-row">
		<span class="s-note">{at + 1} of {work.items.length}, all with the same steps</span>
		<span class="tools">
			<button type="button" class="s-icon" aria-label="Move it earlier" title="Move it earlier" disabled={at < 1 || busy} onclick={() => work.shift(-1)}><Icon name="left" /></button>
			<button type="button" class="s-icon" aria-label="Move it later" title="Move it later" disabled={at >= work.items.length - 1 || busy} onclick={() => work.shift(1)}><Icon name="right" /></button>
			<button type="button" class="s-icon" aria-label="Leave this one out" title="Leave this one out" disabled={busy} onclick={() => work.leaveOut()}><Icon name="close" /></button>
		</span>
	</div>
</div>

<style>
	.files { margin-bottom: 0.5rem; }
	.row { display: flex; gap: 0.3rem; overflow-x: auto; margin: 0 -0.8rem; padding: 3px 0.8rem; }
	.row button { flex: none; max-width: 14rem; }
	.row span { overflow: hidden; text-overflow: ellipsis; }
	.tools { display: flex; margin-left: auto; }
</style>
