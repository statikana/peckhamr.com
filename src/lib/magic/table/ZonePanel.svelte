<script lang="ts">
	/** Cards in a graveyard, exile or a revealed hand: read them, play them or target them. */
	import { matchesScryfallQuery } from '../search.ts';
	import type { CardInstance } from '../types.ts';
	import { resolveCardInstanceDisplay } from '../ui/promptViewModel.ts';
	import { canConfirmCurrentSlot } from '../ui/targetingController.ts';
	import CardTile from './CardTile.svelte';
	import Panel from './Panel.svelte';
	import type { TableController } from './tableController.svelte.ts';

	let { t }: { t: TableController } = $props();

	let query = $state('');
	let arranging = $state(false);
	const z = $derived(t.zonePanel!);
	const all = $derived(z.cards());
	const aiming = $derived(Boolean(z.forTargeting && t.targeting));
	const shown = $derived(
		[...all].reverse().filter((c) => !query || matchesScryfallQuery(resolveCardInstanceDisplay(c, c.zone, t.me.playerId).displayCard, query))
	);

	const usable = (c: CardInstance) => (c.zone === 'graveyard' || c.zone === 'exile') && t.canPlay(c, c.zone);

	function note(c: CardInstance): string {
		const parts: string[] = [];
		if (usable(c)) parts.push('Can be played');
		if (c.isSuspended && c.counters.time > 0) parts.push(`${c.counters.time} time left`);
		const haunting = t.board.exileHauntingTargetNameById[c.instanceId];
		if (haunting) parts.push(`Haunting ${haunting}`);
		return parts.join(', ');
	}
	async function pick(c: CardInstance): Promise<void> {
		if (aiming) {
			await t.pickZoneTarget({
				kind: c.zone === 'exile' ? 'exile_card' : 'graveyard_card',
				id: c.instanceId,
				label: resolveCardInstanceDisplay(c, c.zone, t.me.playerId).displayCard.name
			});
		} else if (usable(c)) {
			t.zonePanel = null;
			await t.play(c, c.zone as 'graveyard' | 'exile');
		} else t.inspect(c.card, c);
	}
	function move(c: CardInstance, by: 1 | -1): void {
		const ids = all.map((x) => x.instanceId);
		const i = ids.indexOf(c.instanceId);
		if (!ids[i + by]) return;
		[ids[i], ids[i + by]] = [ids[i + by], ids[i]];
		void t.send({ type: 'reorder_graveyard', instanceIds: ids });
	}
	function close(): void {
		if (aiming) t.cancel();
		else t.zonePanel = null;
	}
</script>

<Panel title={z.title} wide onClose={close} closeLabel={aiming ? 'Cancel' : 'Close'} {actions}>
	{#if all.length > 12}<input type="search" placeholder="Search by name, or t:creature, mv<=3" aria-label="Search cards" bind:value={query} />{/if}
	{#if shown.length === 0}<p class="t-note">{all.length ? 'No cards match.' : 'Nothing here.'}</p>{/if}
	<div class="grid">
		{#each shown as c (c.instanceId)}
			{@const d = resolveCardInstanceDisplay(c, c.zone, t.me.playerId)}
			<CardTile
				{t}
				card={d.displayCard}
				inst={c}
				imageUrl={d.imageUrl}
				note={note(c)}
				playable={!aiming && usable(c)}
				selected={aiming && Boolean(t.targeting?.selectedTargets.some((x) => x.id === c.instanceId))}
				disabled={aiming && !t.canTargetZoneCard(c)}
				onpick={() => pick(c)}
			>
				{#if arranging}
					<div class="t-row mid">
						<button type="button" class="t-btn" aria-label="Move {c.card.name} up" onclick={() => move(c, 1)}>‹</button>
						<button type="button" class="t-btn" aria-label="Move {c.card.name} down" onclick={() => move(c, -1)}>›</button>
					</div>
				{/if}
			</CardTile>
		{/each}
	</div>
</Panel>

{#snippet actions()}
	{#if aiming && canConfirmCurrentSlot(t.targeting)}
		<button type="button" class="t-btn main" onclick={() => t.confirmTargets()}>
			{t.targeting?.selectedTargets.length ? `Confirm ${t.targeting.selectedTargets.length}` : 'No target'}
		</button>
	{:else if z.canReorder && all.length > 1}
		<button type="button" class="t-btn" onclick={() => (arranging = !arranging)}>{arranging ? 'Done' : 'Change order'}</button>
	{/if}
{/snippet}

<style>
	.grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(8.5rem, 29%), 1fr));
		gap: 0.8rem;
		padding: 4px;
	}
	.mid {
		justify-content: center;
	}
</style>
