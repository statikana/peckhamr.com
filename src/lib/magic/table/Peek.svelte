<script lang="ts">
	/** Enlarged card beside whatever the mouse is on. */
	import { tick } from 'svelte';
	import { resolveCardInstanceDisplay } from '../ui/promptViewModel.ts';
	import CardFace from './CardFace.svelte';
	import { permanentStatuses } from './status.ts';
	import type { TableController } from './tableController.svelte.ts';

	let { t }: { t: TableController } = $props();

	let ready = $state(false);
	$effect(() => {
		// A short pause, so cards don't flash up while the mouse is just passing over.
		const inPanel = t.hovered?.el?.closest('[role="dialog"]');
		ready = false;
		const timer = setTimeout(() => (ready = true), inPanel ? 550 : 160);
		return () => clearTimeout(timer);
	});

	$effect(() => {
		// A card that leaves the table never sends a "pointer left" event.
		void t.gs;
		void tick().then(() => {
			if (t.hovered?.el && !t.hovered.el.isConnected) t.unhover();
		});
	});

	const W = 272;
	const h = $derived(t.hovered);
	const view = $derived(h?.inst ? t.board.permanentsById[h.inst.instanceId] : undefined);
	const disp = $derived(h?.inst ? resolveCardInstanceDisplay(h.inst, h.inst.zone, t.me.playerId) : null);
	const statuses = $derived(view ? permanentStatuses(view).slice(0, 5) : []);
	const place = $derived.by(() => {
		const r = h?.el?.getBoundingClientRect();
		if (!r) return { left: 16, top: 80 };
		const right = r.right + 14;
		const left = right + W < window.innerWidth - 8 ? right : r.left - W - 14;
		const tall = W * 1.4 + statuses.length * 26 + 16;
		return { left: Math.max(8, left), top: Math.max(8, Math.min(window.innerHeight - tall - (t.raisedId ? 120 : 8), r.top + r.height / 2 - tall / 2)) };
	});
</script>

{#if h && ready && !t.drag}
	<div class="peek" style:left="{place.left}px" style:top="{place.top}px" style:width="{W}px" aria-hidden="true">
		<CardFace card={disp?.displayCard ?? h.card} imageUrl={disp?.imageUrl ?? h.card.imageUrl} />
		{#each statuses as s}<span class="t-chip {s.tone}">{s.label}: {s.detail}</span>{/each}
		{#if view?.perm.damageMarked}<span class="t-chip bad">{view.perm.damageMarked} damage this turn</span>{/if}
	</div>
{/if}

<style>
	.peek {
		position: fixed;
		z-index: 120;
		display: grid;
		gap: 0.3rem;
		pointer-events: none;
		filter: drop-shadow(0 18px 34px rgba(6, 2, 14, 0.7));
		animation: in 0.12s ease-out;
	}
	@keyframes in {
		from {
			opacity: 0;
			transform: scale(0.96);
		}
	}
	.t-chip {
		border-radius: 10px;
		font-size: 0.76rem;
		white-space: normal;
	}
</style>
