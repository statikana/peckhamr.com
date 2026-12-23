<script lang="ts">
	/** A card in a panel grid. */
	import type { Snippet } from 'svelte';
	import type { CardInstance, ScryfallCard } from '../types.ts';
	import CardFace from './CardFace.svelte';
	import type { TableController } from './tableController.svelte.ts';

	let {
		t,
		card,
		inst = null,
		imageUrl,
		note = '',
		selected = false,
		playable = false,
		disabled = false,
		onpick,
		children
	}: {
		t: TableController;
		card: ScryfallCard;
		inst?: CardInstance | null;
		imageUrl?: string;
		note?: string;
		selected?: boolean;
		playable?: boolean;
		disabled?: boolean;
		onpick?: () => void;
		children?: Snippet;
	} = $props();
</script>

<div class="tile">
	<button
		type="button"
		class:selected
		class:playable
		aria-pressed={selected}
		aria-label="{card.name}{note ? `, ${note}` : ''}"
		{disabled}
		data-game-id={inst?.instanceId}
		onclick={onpick}
		onpointerenter={(e) => e.pointerType === 'mouse' && t.hover(card, inst, e.currentTarget)}
		onpointerleave={() => t.unhover()}
		oncontextmenu={(e) => {
			e.preventDefault();
			t.inspect(card, inst);
		}}
	>
		<CardFace {card} {imageUrl} />
	</button>
	{#if note}<span class="note">{note}</span>{/if}
	{@render children?.()}
</div>

<style>
	.tile {
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
		min-width: 0;
	}
	button {
		width: 100%;
		padding: 0;
		border: 0;
		border-radius: 8px;
		background: none;
		cursor: pointer;
		transition: transform 0.12s, box-shadow 0.12s;
	}
	button:hover:not(:disabled) {
		transform: translateY(-3px);
	}
	button:disabled {
		opacity: 0.4;
		cursor: default;
	}
	.playable {
		box-shadow: 0 0 0 2px var(--t-violet), 0 0 16px rgba(177, 150, 255, 0.5);
	}
	.selected {
		box-shadow: 0 0 0 4px var(--t-gold);
	}
	.note {
		color: var(--t-body);
		font-size: 0.74rem;
		line-height: 1.25;
		text-align: center;
	}
</style>
