<script lang="ts">
	/** What a permanent can do, next to the permanent itself. */
	import { untrack } from 'svelte';
	import { checkAbilityActivationLegality } from '../engine.ts';
	import ManaText from '../ManaText.svelte';
	import type { TableController } from './tableController.svelte.ts';
	import { plain } from './text.ts';

	let { t }: { t: TableController } = $props();

	const inst = untrack(() => t.abilityMenu!);
	const view = $derived(t.board.permanentsById[inst.instanceId]);
	const s = $derived(view?.actableSummary);

	let box = $state<HTMLElement | null>(null);
	let pos = $state<{ left: number; top: number } | null>(null);
	$effect(() => {
		if (!view) {
			t.abilityMenu = null;
			return;
		}
		if (!box || window.innerWidth <= 700) return;
		const at = document.querySelector(`[data-game-id="${CSS.escape(inst.instanceId)}"]`)?.getBoundingClientRect();
		const me = box.getBoundingClientRect();
		if (!at) return;
		const above = at.top - me.height - 10;
		pos = {
			left: Math.max(10, Math.min(window.innerWidth - me.width - 10, at.left + at.width / 2 - me.width / 2)),
			top: above > 10 ? above : Math.min(window.innerHeight - me.height - 10, at.bottom + 10)
		};
	});
	$effect(() => {
		box?.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true });
	});
</script>

{#if view && s}
	<div class="away" role="presentation" onpointerdown={(e) => e.target === e.currentTarget && t.cancel()}>
		<div class="menu" role="dialog" aria-label={view.displayCard.name} bind:this={box} style:left={pos && `${pos.left}px`} style:top={pos && `${pos.top}px`}>
			<b class="name">{view.displayCard.name}</b>
			{#if s.turnFaceUp}
				{@const up = s.turnFaceUp}
				<button type="button" class="t-choice" disabled={!up.legal} onclick={() => t.turnFaceUp(inst, Boolean(up.choosesX))}>
					<span>Turn face up{#if !up.legal && up.error}<small>{plain(up.error)}</small>{/if}</span><ManaText text={up.costDisplay} size={15} />
				</button>
			{/if}
			{#each s.unlockableFaces as d (d.faceIndex)}
				<button type="button" class="t-choice" disabled={!d.check.ok} onclick={() => t.unlockDoor(inst, d.faceIndex)}>
					<span>Unlock {d.name}{#if !d.check.ok}<small>{plain(d.check.error)}</small>{/if}</span><ManaText text={d.manaCost} size={15} />
				</button>
			{/each}
			{#if s.preparationCopyFaceName}
				<button type="button" class="t-choice" disabled={!s.preparationCopyOption} onclick={() => s.preparationCopyOption && t.castPrepared(inst, s.preparationCopyOption)}>
					<span>Cast {s.preparationCopyFaceName}{#if !s.preparationCopyOption}<small>{plain(s.preparationCopyCheck?.error)}</small>{/if}</span><ManaText text={s.preparationCopyManaCost ?? ''} size={15} />
				</button>
			{/if}
			{#each s.activatedAbilities as ab (ab.id)}
				{@const ok = s.legalActivatedAbilityIds.includes(ab.id)}
				<button
					type="button"
					class="t-choice"
					disabled={!ok}
					onpointerenter={() => t.previewAbility(ab)}
					onpointerleave={() => t.previewAbility(null)}
					onclick={() => t.activate(inst, ab)}
				>
					<span><ManaText text={plain(ab.label)} size={15} />{#if !ok}<small>{plain(checkAbilityActivationLegality(t.gs, t.me.playerId, inst, ab).error)}</small>{/if}</span>
				</button>
			{/each}
			<button
				type="button"
				class="t-btn quiet"
				onclick={() => {
					t.abilityMenu = null;
					t.inspect(view.displayCard.card, view.perm);
				}}>Read card</button
			>
		</div>
	</div>
{/if}

<style>
	.away {
		position: fixed;
		inset: 0;
		z-index: 90;
	}
	.menu {
		position: absolute;
		left: 50%;
		top: 30%;
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
		width: min(21rem, calc(100vw - 20px));
		max-height: 60vh;
		overflow-y: auto;
		padding: 0.7rem;
		border: 1px solid var(--t-violet);
		border-radius: 20px;
		background: var(--t-solid);
		box-shadow: var(--t-shadow);
	}
	.name {
		padding: 0 0.3rem;
		font: 400 1.25rem var(--serif);
	}
	@media (max-width: 700px) {
		.away {
			background: rgba(14, 7, 22, 0.45);
		}
		.menu {
			inset: auto 0 0;
			width: 100%;
			padding-bottom: calc(0.9rem + env(safe-area-inset-bottom));
			border-radius: 24px 24px 0 0;
		}
	}
</style>
