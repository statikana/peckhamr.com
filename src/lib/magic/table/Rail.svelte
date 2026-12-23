<script lang="ts">
	/** Commander, library, graveyard and exile at the side of a player's board. */
	import type { CardInstance, PlayerGameState } from '../types.ts';
	import { DUNGEON_ART_URI, EMBLEM_ART_URI, formatCommanderTaxDisplay } from '../ui/boardViewModel.ts';
	import type { CastableZone } from '../ui/targetingController.ts';
	import type { TableController } from './tableController.svelte.ts';
	import { shortName } from './text.ts';
	import { cardTint } from './tint.ts';

	let { t, player }: { t: TableController; player: PlayerGameState } = $props();

	const mine = $derived(player.playerId === t.me.playerId);
	const status = $derived(t.status(player.playerId));
	const top = $derived(status?.topOfLibraryView?.topCard ?? null);
	const companion = $derived(status?.companionView ?? null);
	const graveTop = $derived(player.graveyard[player.graveyard.length - 1] ?? null);
	const usable = $derived({
		graveyard: mine && t.board.playableGraveyardIds.some((id) => t.canPlay(player.graveyard.find((c) => c.instanceId === id)!, 'graveyard')),
		exile: mine && t.board.playableExileIds.length > 0 && t.hasPriority
	});

	function artOf(c: CardInstance): string {
		return c.card.artCropUrl || (c.isEmblem ? EMBLEM_ART_URI : c.isDungeon ? DUNGEON_ART_URI : '');
	}
	function tax(c: CardInstance): string {
		if (c.isEmblem) return 'Emblem';
		if (c.isDungeon) return 'Dungeon';
		return formatCommanderTaxDisplay(t.gs, player, c, status?.commanderTaxAsLifePerCast ?? null)?.compactText ?? 'Commander';
	}
</script>

{#snippet loose(c: CardInstance, zone: CastableZone, note: string)}
	{@const playable = mine && !c.isEmblem && !c.isDungeon && t.canPlay(c, zone)}
	<button
		type="button"
		class="loose"
		class:playable
		class:gone={t.leavingId === c.instanceId || t.drag?.inst.instanceId === c.instanceId}
		data-game-id={c.instanceId}
		aria-label="{c.card.name}, {note}"
		onpointerdown={(e) => {
			const el = e.currentTarget;
			t.press(e, {
				inst: c,
				fromZone: zone,
				card: c.card,
				drag: playable ? 'card' : null,
				onClick: (type) => {
					if (!mine || c.isEmblem || c.isDungeon) t.inspect(c.card, c);
					else if (type === 'mouse') void t.play(c, zone);
					else t.raise(c, zone, el);
				}
			});
		}}
		onclick={(e) => e.detail === 0 && (mine ? t.play(c, zone) : t.inspect(c.card, c))}
		onpointerenter={(e) => {
			if (e.pointerType !== 'mouse') return;
			t.hover(c.card, c, e.currentTarget);
			if (playable) t.previewCost(c);
		}}
		onpointerleave={(e) => {
			if (e.pointerType !== 'mouse') return;
			t.unhover();
			if (!t.drag) t.tapPreview = null;
		}}
		oncontextmenu={(e) => {
			e.preventDefault();
			t.inspect(c.card, c);
		}}
	>
		<span class="art" style:background={cardTint(c.card.colors)}>
			{#if artOf(c)}<img src={artOf(c)} alt="" draggable="false" onerror={(e) => ((e.currentTarget as HTMLElement).style.display = 'none')} />{/if}
		</span>
		<span class="cap"><b>{shortName(c.card.name)}</b>{note}</span>
	</button>
{/snippet}

<div class="rail">
	{#each player.command as c (c.instanceId)}{@render loose(c, 'command', tax(c))}{/each}
	{#if top}{@render loose(top, 'library', 'Top of library')}{/if}
	{#if companion}
		<button
			type="button"
			class="loose"
			class:playable={mine && companion.canMoveToHand}
			aria-label="Companion: {companion.card.name}"
			onclick={() =>
				mine && companion.canMoveToHand ? t.send({ type: 'companion_to_hand' }) : t.inspect(companion.card)}
			onpointerenter={(e) => e.pointerType === 'mouse' && t.hover(companion.card, null, e.currentTarget)}
			onpointerleave={() => t.unhover()}
		>
			<span class="art" style:background={cardTint(companion.card.colors)}></span>
			<span class="cap"><b>{shortName(companion.card.name)}</b>{#if mine && companion.canMoveToHand}Pay 3 for hand{:else}Companion{/if}</span>
		</button>
	{/if}
	<div class="piles">
		<span class="pile" data-game-id="{player.playerId}:library"><b>{player.libraryCount ?? player.library.length}</b>Library</span>
		<button
			type="button"
			class="pile"
			class:usable={usable.graveyard}
			data-game-id="{player.playerId}:graveyard"
			onclick={() => t.openZone(player, 'graveyard')}
			onpointerenter={(e) => e.pointerType === 'mouse' && graveTop && t.hover(graveTop.card, graveTop, e.currentTarget)}
			onpointerleave={() => t.unhover()}
		>
			<b>{player.graveyard.length}</b>Graveyard
		</button>
		<button
			type="button"
			class="pile"
			class:usable={usable.exile}
			data-game-id="{player.playerId}:exile"
			onclick={() => t.openZone(player, 'exile')}
		>
			<b>{player.exile.length}</b>Exile
		</button>
	</div>
</div>

<style>
	.rail {
		display: flex;
		flex-direction: column;
		justify-content: center;
		gap: 0.4rem;
		width: 7.4rem;
		min-height: 0;
		flex-shrink: 0;
	}
	.loose {
		position: relative;
		width: 100%;
		flex: 0 1 4.6rem;
		min-height: 2.1rem;
		padding: 0;
		border: 0;
		border-radius: 10px;
		overflow: hidden;
		background: #150e1e;
		color: #fff !important;
		text-align: left;
		cursor: pointer;
		touch-action: none;
		user-select: none;
	}
	.loose.playable {
		box-shadow: 0 0 0 2px var(--t-violet), 0 0 16px rgba(177, 150, 255, 0.45);
	}
	.loose.gone {
		opacity: 0.3;
	}
	.art {
		position: absolute;
		inset: 0;
	}
	.art img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.cap {
		position: absolute;
		inset: auto 0 0;
		padding: 0.5rem 0.5rem 0.2rem;
		background: linear-gradient(transparent, rgba(16, 9, 24, 0.92) 45%);
		font-size: 0.66rem;
		line-height: 1.25;
	}
	.cap b {
		display: block;
		overflow: hidden;
		font-size: 0.74rem;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.piles {
		display: flex;
		gap: 0.2rem;
	}
	.pile {
		flex: 1;
		display: flex;
		flex-direction: column;
		align-items: center;
		min-width: 0;
		padding: 0.2rem 0.1rem;
		border: 1px solid transparent;
		border-radius: 8px;
		background: var(--t-card);
		color: var(--t-soft) !important;
		font-size: 0.58rem;
		font-weight: 600;
		line-height: 1.3;
	}
	button.pile {
		cursor: pointer;
	}
	button.pile:hover {
		background: var(--t-raise);
	}
	.pile b {
		color: var(--t-ink);
		font-size: 0.9rem;
		font-variant-numeric: tabular-nums;
	}
	.pile.usable {
		border-color: var(--t-violet);
		box-shadow: 0 0 12px rgba(177, 150, 255, 0.4);
	}
	@media (max-width: 700px) {
		.rail {
			flex-direction: row;
			width: 100%;
			height: 2.4rem;
		}
		.loose {
			flex: 1 1 0;
			max-width: 9rem;
			min-height: 0;
		}
		.piles {
			flex: 1.4 1 0;
			max-width: 13rem;
			margin-left: auto;
		}
		.cap {
			padding: 0.1rem 0.4rem;
			background: rgba(16, 9, 24, 0.66);
			inset: 0;
		}
	}
</style>
