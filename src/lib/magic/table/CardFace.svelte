<script lang="ts">
	/** A whole card. Falls back to a readable text version when there's no picture. */
	import { cardAbilityDisplayText } from '../compiler/support.ts';
	import ManaText from '../ManaText.svelte';
	import type { ScryfallCard } from '../types.ts';
	import { cardTint } from './tint.ts';

	let { card, imageUrl = card.imageUrl, faceIndex = 0 }: { card: ScryfallCard; imageUrl?: string; faceIndex?: number } =
		$props();

	let failedUrl = $state('');
	let loadedUrl = $state('');
	const face = $derived(card.faces && card.faces.length > 1 ? (card.faces[faceIndex] ?? null) : null);
	const src = $derived((faceIndex > 0 && face?.imageUrl) || imageUrl);
	const shown = $derived(faceIndex > 0 && face ? face : card);
	const text = $derived(cardAbilityDisplayText(shown as ScryfallCard));
	const type = $derived(shown.typeLine);
</script>

<div class="face">
	{#if src && src !== failedUrl}
		<img {src} alt={shown.name} draggable="false" onload={() => (loadedUrl = src)} onerror={() => (failedUrl = src)} />
	{/if}
	{#if !src || src !== loadedUrl}
		<div class="plain" style:background={cardTint(shown.colors, type.includes('Land'))}>
			<div class="top">
				<b>{shown.name}</b>
				{#if shown.manaCost}<span class="cost"><ManaText text={shown.manaCost} size={13} /></span>{/if}
			</div>
			<div class="type">{type}</div>
			<div class="text"><ManaText {text} size={11} /></div>
			{#if shown.power !== undefined}<div class="pt">{shown.power}/{shown.toughness}</div>
			{:else if shown.loyalty}<div class="pt">{shown.loyalty}</div>{/if}
		</div>
	{/if}
</div>

<style>
	.face {
		position: relative;
		container-type: inline-size;
		width: 100%;
		aspect-ratio: 5 / 7;
		border-radius: 4.8% / 3.5%;
		overflow: hidden;
		background: #120c1a;
	}
	img {
		position: absolute;
		inset: 0;
		z-index: 1;
		width: 100%;
		height: 100%;
		object-fit: cover;
		user-select: none;
	}
	.plain {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: 3cqw;
		height: 100%;
		padding: 5cqw;
		border: 3.5cqw solid #120c1a;
		border-radius: inherit;
		color: #fff;
		font-size: max(7cqw, 7px);
		line-height: 1.25;
		text-align: left;
	}
	.top {
		display: flex;
		justify-content: space-between;
		gap: 2cqw;
	}
	.top b {
		font: 400 max(9.6cqw, 9px) / 1.05 var(--serif);
	}
	.cost {
		flex-shrink: 0;
		white-space: nowrap;
		zoom: 0.9;
	}
	.type {
		opacity: 0.86;
		font-size: 0.88em;
		font-weight: 600;
	}
	.text {
		flex: 1;
		min-height: 0;
		overflow: hidden;
		padding: 3cqw;
		border-radius: 3cqw;
		background: rgba(18, 12, 26, 0.42);
	}
	.pt {
		position: absolute;
		right: 3cqw;
		bottom: 3cqw;
		padding: 0.5cqw 4cqw;
		border-radius: 99px;
		background: #120c1a;
		font-weight: 700;
		font-size: 1.15em;
	}
</style>
