<script lang="ts">
	/** A deck as its commander's picture. */
	import ManaSymbol from '../ManaSymbol.svelte';
	import { cardTint } from '../table/tint.ts';
	import { shortName } from '../table/text.ts';
	import type { MagicDeck } from '../types.ts';
	import { cssUrl } from './lobbyView.ts';

	let {
		deck,
		selected = false,
		disabled = false,
		note = '',
		onpick
	}: { deck: MagicDeck; selected?: boolean; disabled?: boolean; note?: string; onpick: () => void } = $props();
</script>

<button type="button" class="deck" class:selected {disabled} aria-pressed={selected} onclick={onpick}>
	<span class="art" style:background-image="{cssUrl(deck.commanders[0]?.artCropUrl)}, {cardTint(deck.colorIdentity)}"></span>
	<span class="words">
		<b>{deck.name}</b>
		<span class="sub">
			<span class="cmdr">{deck.commanders.map((c) => shortName(c.name)).join(' and ') || 'No commander yet'}</span>
			<span class="mana">{#each deck.colorIdentity.length ? deck.colorIdentity : ['C'] as c}<ManaSymbol symbol={c} size={15} />{/each}</span>
		</span>
		{#if note}<span class="note">{note}</span>{/if}
	</span>
</button>

<style>
	.deck {
		display: flex;
		flex-direction: column;
		width: 100%;
		min-width: 0;
		padding: 0;
		border: 1px solid var(--t-line);
		border-radius: 18px;
		background: var(--t-solid);
		text-align: left;
		cursor: pointer;
		overflow: hidden;
		transition: transform 0.14s, border-color 0.14s, box-shadow 0.14s;
	}
	.deck:hover:not(:disabled) {
		transform: translateY(-3px);
		border-color: var(--t-violet);
		box-shadow: var(--t-shadow);
	}
	.deck:disabled {
		opacity: 0.55;
		cursor: default;
	}
	.selected {
		border-color: var(--t-hot);
		box-shadow: 0 0 0 1px var(--t-hot);
	}
	.art {
		aspect-ratio: 16 / 9;
		background-position: center 25%;
		background-size: cover;
	}
	.words {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 0.25rem;
		padding: 0.7rem 0.85rem 0.8rem;
	}
	b {
		display: -webkit-box;
		overflow: hidden;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		font: 400 1.18rem/1.15 var(--serif);
	}
	.sub {
		display: flex;
		justify-content: space-between;
		gap: 0.6rem;
		color: var(--t-body);
		font-size: 0.82rem;
	}
	.cmdr {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.mana {
		display: flex;
		flex-shrink: 0;
		gap: 2px;
	}
	.note {
		color: var(--t-gold);
		font-size: 0.8rem;
		line-height: 1.3;
	}
</style>
