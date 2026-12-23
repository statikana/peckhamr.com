<script lang="ts">
	/** One player's side of the table, sized so everything fits without scrolling. */
	import type { PlayerGameState } from '../types.ts';
	import type { PermanentView } from '../ui/boardViewModel.ts';
	import { arrangeBoard, fitCards, type PermanentGroup } from './layout.ts';
	import Permanent from './Permanent.svelte';
	import Rail from './Rail.svelte';
	import type { TableController } from './tableController.svelte.ts';
	import { personName } from './text.ts';

	let { t, player, views, mine = false }: { t: TableController; player: PlayerGameState; views: PermanentView[]; mine?: boolean } =
		$props();

	let w = $state(0);
	let h = $state(0);
	const GAP = 9;

	/** Permanents doing something of their own can't be folded into a stack. */
	const apart = $derived.by(() => {
		const ids = new Set<string>([...Object.keys(t.combat.draftAttackers), ...Object.keys(t.combat.draftBlockers), ...t.picked]);
		for (const a of t.gs.combat.attackers) for (const id of [a.attackerInstanceId, ...a.blockerInstanceIds]) ids.add(id);
		for (const r of t.targeting?.selectedTargets ?? []) ids.add(r.id);
		for (const id of t.tapPreview?.tappedPermanentIds ?? []) ids.add(id);
		if (t.combat.selectedBlockerId) ids.add(t.combat.selectedBlockerId);
		return ids;
	});
	const rows = $derived(arrangeBoard(views, apart));
	const back = $derived([...rows.lands, ...rows.support]);
	const small = $derived(w < 620);
	// Creatures get the room; lands stay out of the way unless they're all there is.
	const share = $derived(rows.front.length === 0 ? 0.42 : back.length === 0 ? 0.74 : small ? 0.5 : 0.6);
	const max = $derived(small ? 84 : 132);
	/** A phone on its side has no height for two rows, so creatures and lands sit next to each other. */
	const beside = $derived(h > 0 && h < 150 && w > 420);
	const frontW = $derived(!beside ? w : rows.front.length === 0 ? 0 : back.length === 0 ? w : w * 0.54);
	const front = $derived(
		fitCards({ count: rows.front.length, width: frontW - 16, height: beside ? h - 14 : h * share - 24, gap: GAP, max, min: small ? 44 : 54, maxRows: small ? 2 : 1 })
	);
	const rest = $derived(
		fitCards({ count: back.length, width: (beside ? w - frontW : w) - 28, height: beside ? h - 24 : h * (1 - share) - 14, gap: GAP, max: max * 0.78, min: small ? 34 : 42, maxRows: small ? 2 : 1 })
	);
</script>

{#snippet row(groups: PermanentGroup[], fit: { size: number; overlap: number }, landCount: number)}
	{#each groups as g, i (g.key)}
		<div class="cell" class:split={landCount > 0 && i === landCount} style:margin-left="{i === 0 ? 0 : -fit.overlap}px">
			<Permanent {t} views={g.views} size={fit.size} />
		</div>
	{/each}
{/snippet}

<section class="side" class:mine class:out={player.lost} data-board-of={player.playerId} aria-label={mine ? 'Your board' : `${personName(player.username)}'s board`}>
	<Rail {t} {player} />
	<div class="field" class:beside bind:clientWidth={w} bind:clientHeight={h}>
		<div class="row front" style:flex-basis={beside ? `${frontW}px` : `${share * 100}%`}>{@render row(rows.front, front, 0)}</div>
		<div class="row back" style:flex-basis={beside ? `${w - frontW}px` : `${(1 - share) * 100}%`}>{@render row(back, rest, rows.lands.length)}</div>
		{#if views.length === 0}
			<p class="empty">{player.lost ? (mine ? "You're out. The game goes on." : `${personName(player.username)} is out`) : mine ? 'Your side of the table' : `${personName(player.username)} has nothing in play`}</p>
		{/if}
	</div>
</section>

<style>
	.side {
		display: flex;
		gap: 0.8rem;
		flex: 1 1 0;
		min-height: 0;
		padding: 0.35rem 0.9rem;
	}
	.side.out {
		opacity: 0.45;
	}
	.field {
		position: relative;
		display: flex;
		flex: 1;
		flex-direction: column-reverse;
		min-width: 0;
		min-height: 0;
	}
	.mine .field {
		flex-direction: column;
	}
	.field.beside,
	.mine .field.beside {
		flex-direction: row-reverse;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		align-content: center;
		justify-content: center;
		gap: 9px;
		flex-grow: 0;
		flex-shrink: 0;
		min-height: 0;
	}
	.cell.split {
		padding-left: 14px;
	}
	.empty {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		margin: 0;
		color: var(--t-soft);
		font: 400 1.35rem var(--serif);
		opacity: 0.75;
		pointer-events: none;
	}
	@media (max-width: 700px) {
		.side {
			flex-direction: column;
			gap: 0.3rem;
			padding: 0.25rem 0.5rem;
		}
		.mine {
			flex-direction: column-reverse;
		}
		.row {
			gap: 6px;
		}
	}
</style>
