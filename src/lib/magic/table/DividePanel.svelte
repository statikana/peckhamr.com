<script lang="ts">
	import { untrack } from 'svelte';
	import { adjustAllocation, createAllocationState, isValidAllocation, remainingAllocation } from '../ui/promptViewModel.ts';
	import Panel from './Panel.svelte';
	import type { TableController } from './tableController.svelte.ts';

	let { t }: { t: TableController } = $props();

	const s = untrack(() => t.targeting!);
	const unit = s.currentDivideUnitLabel ?? 'damage';
	let split = $state.raw(
		s.draftAllocation ?? createAllocationState({ targetIds: s.selectedTargets.map((x) => x.id), amountToDistribute: s.currentDivideAmount ?? 0 })
	);
	const left = $derived(remainingAllocation(split));

	function about(id: string): string {
		const v = t.board.permanentsById[id];
		if (v?.isCreature) return `${v.power}/${v.displayToughness}`;
		if (v?.isPlaneswalker) return `${v.perm.counters.loyalty} loyalty`;
		const p = t.gs.players.find((x) => x.playerId === id);
		return p ? `${p.life} life` : '';
	}
</script>

<Panel title="Split {split.amountToDistribute} {unit}" onClose={() => t.cancel()} closeLabel="Cancel" {actions}>
	<p class="t-note">{left > 0 ? `${left} left to give.` : 'All given out.'}</p>
	{#each s.selectedTargets as target (target.id)}
		<div class="t-choice">
			<span>{target.label}<small>{about(target.id)}</small></span>
			<span class="n">
				<button type="button" class="t-btn" aria-label="Less for {target.label}" disabled={!split.allocations[target.id]} onclick={() => (split = adjustAllocation(split, target.id, -1))}>−</button>
				<b>{split.allocations[target.id] ?? 0}</b>
				<button type="button" class="t-btn" aria-label="More for {target.label}" disabled={left <= 0} onclick={() => (split = adjustAllocation(split, target.id, 1))}>+</button>
			</span>
		</div>
	{/each}
</Panel>

{#snippet actions()}
	<button type="button" class="t-btn" onclick={() => t.backTarget()}>Change targets</button>
	<button type="button" class="t-btn main" disabled={!isValidAllocation(split)} onclick={() => t.confirmDivision({ ...split.allocations })}>Confirm</button>
{/snippet}

<style>
	.t-choice {
		cursor: default;
	}
	.n {
		display: flex;
		align-items: center;
		gap: 0.7rem;
	}
	.n b {
		min-width: 1.4rem;
		font-size: 1.1rem;
		text-align: center;
	}
</style>
