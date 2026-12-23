<script lang="ts">
	/** Spells and abilities waiting to happen. Only there when something is. */
	import type { StackItem } from '../types.ts';
	import type { TableController } from './tableController.svelte.ts';
	import CardFace from './CardFace.svelte';
	import { plain } from './text.ts';

	let { t }: { t: TableController } = $props();

	const items = $derived([...t.gs.stack].reverse());
	const KIND: Record<StackItem['kind'], string> = { spell: 'Spell', activated: 'Ability', triggered: 'Trigger' };
</script>

{#if items.length > 0}
	<div class="stack" role="group" aria-label="Waiting to resolve">
		{#each items as item, i (item.id)}
			<button
				type="button"
				class="item {t.glow(item.id) ?? ''}"
				class:next={i === 0}
				style:z-index={items.length - i}
				data-game-id={item.id}
				onclick={() => t.clickStack(item)}
				onpointerenter={(e) => e.pointerType === 'mouse' && !item.isFaceDown && t.hover(item.card, null, e.currentTarget)}
				onpointerleave={() => t.unhover()}
			>
				{#if i === 0}<span class="thumb"><CardFace card={item.card} faceIndex={item.faceIndex ?? 0} /></span>{/if}
				<span class="info">
					<small>{i === 0 ? 'Next' : `Then ${i + 1}`} · {KIND[item.kind]} · {t.playerName(item.controllerId)}</small>
					<b>{plain(item.title)}{item.xValue > 0 ? ` (X is ${item.xValue})` : ''}</b>
					{#if item.targets.length}<small>on {item.targets.map((x) => (x.id === t.me.playerId ? 'you' : x.label)).join(', ')}</small>{/if}
				</span>
			</button>
		{/each}
	</div>
{/if}

<style>
	.stack {
		position: absolute;
		right: 0.9rem;
		top: 50%;
		z-index: 30;
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		width: 15.5rem;
		max-height: 70%;
		overflow-y: auto;
		padding: 4px;
		transform: translateY(-50%);
	}
	.item {
		display: flex;
		gap: 0.6rem;
		align-items: center;
		flex-shrink: 0;
		width: 100%;
		padding: 0.45rem;
		border: 1px solid var(--t-line);
		border-radius: 14px;
		background: var(--t-solid);
		box-shadow: var(--t-shadow);
		text-align: left;
		cursor: pointer;
		animation: slide 0.25s ease-out;
	}
	@keyframes slide {
		from {
			opacity: 0;
			transform: translateX(20px);
		}
	}
	.next {
		border-color: var(--t-violet);
	}
	.target {
		box-shadow: 0 0 0 2px var(--t-gold), 0 0 18px var(--t-gold);
	}
	.chosen {
		box-shadow: 0 0 0 4px var(--t-gold);
	}
	.thumb {
		width: 5rem;
		flex-shrink: 0;
	}
	.info {
		min-width: 0;
	}
	b {
		display: -webkit-box;
		overflow: hidden;
		font: 400 1.06rem/1.15 var(--serif);
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 3;
		line-clamp: 3;
	}
	small {
		display: block;
		color: var(--t-soft);
		font-size: 0.7rem;
	}
	@media (max-width: 700px), (max-height: 520px) {
		.stack {
			right: 0.4rem;
			width: 11rem;
			max-height: 45%;
		}
		.thumb {
			width: 2.6rem;
		}
		b {
			font-size: 0.92rem;
		}
	}
</style>
