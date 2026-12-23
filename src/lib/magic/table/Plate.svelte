<script lang="ts">
	/** A player's name, life and anything unusual about them. Opponents off screen also show their creatures. */
	import type { PlayerGameState } from '../types.ts';
	import { playerStatuses } from './status.ts';
	import type { TableController } from './tableController.svelte.ts';
	import { shortName, personName } from './text.ts';
	import { cardTint } from './tint.ts';

	let { t, player, focused = false }: { t: TableController; player: PlayerGameState; focused?: boolean } = $props();

	const id = $derived(player.playerId);
	const mine = $derived(id === t.me.playerId);
	const chips = $derived(playerStatuses(t.status(id)));
	const isActive = $derived(t.active?.playerId === id);
	const waiting = $derived(!mine && t.board.waitingOnPlayerIds.includes(id));
	const glow = $derived(t.glow(id));
	const targets = $derived(mine || focused ? 0 : t.targetCountFor(id));
	const incoming = $derived(t.forecast.active ? t.forecast.playerIncoming[id] : undefined);
	const hit = $derived(incoming && (incoming.totalLifeLoss > 0 || incoming.totalPoisonGain > 0) ? incoming : null);
	const known = $derived(t.board.revealedOpponentHandsByPlayerId[id]?.length ?? 0);
	const minis = $derived(
		mine || focused ? [] : (t.board.opponentBoardsById[id] ?? []).filter((v) => v.isCreature || v.isPlaneswalker || v.isBattle || t.glow(v.instanceId))
	);

	let lastLife: number | null = null;
	let change = $state<{ key: number; by: number } | null>(null);
	let changeKey = 0;
	$effect(() => {
		const life = player.life;
		if (lastLife !== null && life !== lastLife) change = { key: ++changeKey, by: life - lastLife };
		lastLife = life;
	});
</script>

<div class="plate" class:mine class:focused class:active={isActive} class:out={player.lost} data-plate={id}>
	<button
		type="button"
		class="who {glow ?? ''}"
		data-game-id={id}
		aria-pressed={mine ? undefined : t.pinnedId === id}
		aria-label="{mine ? 'You' : personName(player.username)}, {player.life} life{isActive ? ', taking their turn' : ''}"
		title={mine ? 'Your details' : t.pinnedId === id ? 'Stop keeping this board in view' : `Keep ${personName(player.username)}'s board in view`}
		onclick={() => (mine && !glow ? (t.playerPanelId = id) : t.clickPlayer(id))}
		oncontextmenu={(e) => {
			e.preventDefault();
			t.playerPanelId = id;
		}}
	>
		<span class="life" class:low={player.life <= 10}>
			{player.life}
			{#if change}{#key change.key}<span class="delta" class:up={change.by > 0}>{change.by > 0 ? '+' : ''}{change.by}</span>{/key}{/if}
		</span>
		<span class="id">
			<b>{mine ? 'You' : personName(player.username)}{#if t.pinnedId === id}<i class="pin" title="Kept in view"></i>{/if}</b>
			<small>
				{#if player.lost}Out of the game
				{:else if waiting}<span class="think">Thinking</span>
				{:else}{player.handCount ?? player.hand.length} in hand{/if}
			</small>
		</span>
		{#if targets > 0}<span class="aim" title="Targets on this board">{targets}</span>{/if}
		{#if hit}
			<span class="hit" class:lethal={hit.isLethal}>
				{hit.totalLifeLoss > 0 ? `−${hit.totalLifeLoss}` : `+${hit.totalPoisonGain} poison`}{hit.isLethal ? ' lethal' : ''}
			</span>
		{/if}
	</button>
	{#if minis.length > 0}
		<div class="minis">
			{#each minis.slice(0, 14) as v (v.instanceId)}
				<button
					type="button"
					class="mini {t.glow(v.instanceId) ?? ''}"
					class:tapped={v.perm.tapped}
					style:background={cardTint(v.colors)}
					data-game-id={v.instanceId}
					aria-label="{v.displayCard.name}{v.isCreature ? ` ${v.power}/${v.toughness}` : ''}"
					onclick={() => t.clickPermanent(v)}
					onpointerenter={(e) => e.pointerType === 'mouse' && t.hover(v.displayCard.card, v.perm, e.currentTarget)}
					onpointerleave={() => t.unhover()}
				>
					{#if v.displayCard.artCropUrl}<img src={v.displayCard.artCropUrl} alt="" draggable="false" onerror={(e) => ((e.currentTarget as HTMLElement).style.display = 'none')} />{/if}
					<span>{v.isCreature ? `${v.power}/${v.displayToughness}` : shortName(v.displayCard.name).slice(0, 3)}</span>
				</button>
			{/each}
			{#if minis.length > 14}<span class="more">+{minis.length - 14}</span>{/if}
		</div>
	{/if}
	{#if chips.length > 0 || known > 0}
		<div class="chips">
			{#if known > 0}<button type="button" class="t-chip gold" onclick={() => t.openRevealedHand(player)}>{known} known</button>{/if}
			{#each chips.slice(0, 3) as c}<span class="t-chip {c.tone}" title={c.detail}>{c.label}</span>{/each}
			{#if chips.length > 3}<button type="button" class="t-chip" onclick={() => (t.playerPanelId = id)}>+{chips.length - 3}</button>{/if}
		</div>
	{/if}
</div>

<style>
	.plate {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-width: 0;
		padding: 0.25rem 0.6rem 0.25rem 0.25rem;
		border: 1px solid var(--t-line);
		border-radius: 18px;
		background: var(--t-card);
		transition: background 0.2s, border-color 0.2s;
	}
	.focused {
		background: var(--t-raise);
	}
	.active {
		border-color: var(--t-hot);
		box-shadow: 0 0 0 1px var(--t-hot), 0 6px 22px -10px var(--t-hot);
	}
	.out {
		opacity: 0.45;
	}
	.who {
		position: relative;
		display: flex;
		align-items: center;
		gap: 0.6rem;
		flex-shrink: 0;
		padding: 0.1rem 0.5rem 0.1rem 0.15rem;
		border: 0;
		border-radius: 14px;
		background: none;
		text-align: left;
		cursor: pointer;
	}
	.life {
		position: relative;
		min-width: 2.7rem;
		padding: 0.1rem 0.4rem 0.15rem;
		border-radius: 13px;
		background: var(--t-bg);
		font: 400 1.65rem/1.1 var(--serif);
		text-align: center;
	}
	.life.low {
		color: var(--t-red);
	}
	.delta {
		position: absolute;
		left: 50%;
		top: 0;
		color: var(--t-red);
		font: 700 1.2rem var(--sans);
		opacity: 0;
		pointer-events: none;
		animation: drift 1.6s ease-out;
	}
	.delta.up {
		color: var(--t-mint);
	}
	@keyframes drift {
		0% {
			opacity: 0;
			transform: translate(-50%, 0) scale(0.8);
		}
		15% {
			opacity: 1;
			transform: translate(-50%, 0.4rem) scale(1.25);
		}
		100% {
			opacity: 0;
			transform: translate(-50%, 2.4rem);
		}
	}
	.id b {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		max-width: 9.5rem;
		overflow: hidden;
		font-size: 0.88rem;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.id small {
		display: block;
		color: var(--t-soft);
		font-size: 0.72rem;
	}
	.pin {
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: var(--t-violet);
	}
	.think {
		color: var(--t-hot);
		animation: breathe 1.4s ease-in-out infinite;
	}
	@keyframes breathe {
		50% {
			opacity: 0.45;
		}
	}
	.hit {
		padding: 0.05rem 0.5rem;
		border-radius: 99px;
		background: var(--t-red);
		color: #fff;
		font-size: 0.84rem;
		font-weight: 700;
		white-space: nowrap;
	}
	.hit.lethal {
		animation: breathe 0.8s ease-in-out infinite;
	}
	.who.target {
		box-shadow: 0 0 0 2px var(--t-gold), 0 0 18px var(--t-gold);
	}
	.who.chosen {
		box-shadow: 0 0 0 3px var(--t-gold);
	}
	.minis {
		display: flex;
		flex: 1;
		gap: 3px;
		min-width: 0;
		overflow: hidden;
		padding: 3px;
	}
	.mini {
		position: relative;
		width: 34px;
		height: 34px;
		flex-shrink: 1;
		min-width: 16px;
		padding: 0;
		border: 0;
		border-radius: 7px;
		overflow: hidden;
		cursor: pointer;
	}
	.mini.tapped {
		opacity: 0.55;
	}
	.mini img {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.mini span {
		position: absolute;
		inset: auto 0 0;
		background: rgba(16, 9, 24, 0.8);
		color: #fff;
		font-size: 9.5px;
		font-weight: 700;
		line-height: 13px;
	}
	.mini.target,
	.mini.chosen {
		box-shadow: 0 0 0 2px var(--t-gold);
	}
	.mini.danger,
	.mini.attacking {
		box-shadow: 0 0 0 2px var(--t-hot);
	}
	.more {
		align-self: center;
		color: var(--t-soft);
		font-size: 0.72rem;
	}
	.chips {
		display: flex;
		gap: 0.25rem;
		min-width: 0;
		overflow: hidden;
	}
	button.t-chip {
		cursor: pointer;
	}
	.mine {
		flex-wrap: wrap;
	}
	.mine .chips {
		flex-wrap: wrap;
	}
	.aim {
		display: none;
	}
	@media (max-width: 700px) {
		/* Stands in for the outlined creature thumbnails, which don't fit here. */
		.aim {
			position: absolute;
			right: -3px;
			top: -3px;
			display: block;
			min-width: 1.2rem;
			padding: 0 0.3rem;
			border-radius: 99px;
			background: var(--t-gold);
			color: #2a1a05;
			font-size: 0.7rem;
			font-weight: 700;
			line-height: 1.2rem;
			text-align: center;
		}
		.plate {
			flex-direction: column;
			align-items: stretch;
			gap: 0.1rem;
			padding: 0.15rem;
			border-radius: 14px;
		}
		.who {
			gap: 0.35rem;
			padding: 0;
		}
		.life {
			min-width: 2.1rem;
			padding: 0 0.3rem;
			font-size: 1.3rem;
		}
		.id b {
			max-width: 4.6rem;
			font-size: 0.74rem;
		}
		.id small {
			font-size: 0.64rem;
		}
		.minis {
			display: none;
		}
		.hit {
			position: absolute;
			right: 0;
			top: 0;
			font-size: 0.7rem;
		}
		.chips .t-chip {
			font-size: 0.6rem;
			padding: 0 0.3rem;
		}
	}
</style>
