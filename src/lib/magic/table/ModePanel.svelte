<script lang="ts">
	import { untrack } from 'svelte';
	import { activeFaceIndexForObject, effectiveCardForObject } from '../scryfall.ts';
	import ManaText from '../ManaText.svelte';
	import { extractModalModeCostView } from '../ui/boardViewModel.ts';
	import ModeList from './ModeList.svelte';
	import Panel from './Panel.svelte';
	import type { TableController } from './tableController.svelte.ts';

	let { t }: { t: TableController } = $props();

	const c = untrack(() => t.modeChoice!);
	const card = effectiveCardForObject(c.inst);
	const max = c.allowAllModes ? Math.max(c.modal.max, c.modeLabels.length) : c.modal.max;
	const min = c.allowAllModes ? Math.min(c.modal.min, c.modeLabels.length - c.disabledIndices.length) : c.modal.min;
	const single = min === 1 && max === 1;
	const faceIndex = c.option?.faceIndex ?? c.ability?.faceIndex ?? activeFaceIndexForObject(c.inst);

	let picked = $state<number[]>([]);
	const cost = $derived(extractModalModeCostView(c.modal, { card, faceIndex, selectedModes: picked }));
	const ready = $derived(picked.length >= min && picked.length <= max);
</script>

<Panel title={card.name} onClose={() => t.cancel()} closeLabel="Cancel" actions={single ? undefined : confirm}>
	<p class="t-note">
		{single ? 'Choose one.' : min === max ? `Choose ${max}.` : `Choose ${min} to ${max}.`}
		{#if c.modal.allowRepeat}You can choose the same one more than once.{/if}
		{#if cost.escalateBadge}Each extra choice costs <ManaText text={cost.escalateBadge} size={14} />.{/if}
	</p>
	<ModeList
		labels={c.modeLabels}
		disabled={c.disabledIndices}
		repeat={c.modal.allowRepeat}
		{max}
		bind:picked
		badge={(i) => cost.perModeBadges[i] ?? null}
		onSingle={single ? (i) => t.confirmModes([i]) : undefined}
	/>
</Panel>

{#snippet confirm()}
	<button type="button" class="t-btn main" disabled={!ready} onclick={() => t.confirmModes([...picked])}>
		Confirm {picked.length} of {max}
		{#if cost.selectedTotalCostBadge}<ManaText text={cost.selectedTotalCostBadge} size={14} />{/if}
	</button>
{/snippet}
