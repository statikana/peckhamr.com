<script lang="ts">
	/** One permanent on the battlefield, or a stack of identical ones. */
	import type { PermanentView } from '../ui/boardViewModel.ts';
	import { permanentStatuses } from './status.ts';
	import type { TableController } from './tableController.svelte.ts';
	import { shortName } from './text.ts';
	import { cardTint } from './tint.ts';

	let { t, views, size }: { t: TableController; views: PermanentView[]; size: number } = $props();

	const SHOWN_KEYWORDS = new Set([
		'flying', 'trample', 'deathtouch', 'lifelink', 'vigilance', 'haste', 'reach', 'menace', 'first strike',
		'double strike', 'hexproof', 'indestructible', 'ward', 'defender', 'shroud', 'protection', 'infect', 'toxic'
	]);

	// In a stack, whichever card can be used stands in for the rest.
	const view = $derived(views.find((v) => t.glow(v.instanceId) !== null) ?? views[0]);
	const id = $derived(view.instanceId);
	const perm = $derived(view.perm);
	const glow = $derived(t.glow(id));
	const statuses = $derived(permanentStatuses(view));
	const loyalty = $derived(
		view.isPlaneswalker ? perm.counters.loyalty : view.isBattle ? perm.counters.defense : null
	);
	const counters = $derived(view.countersList.filter((c) => c.type !== 'loyalty' && c.type !== 'defense'));
	const keywords = $derived(
		view.isCreature
			? view.evaluated.activeKeywords
					.map((k) => k.toLowerCase())
					.filter((k) => SHOWN_KEYWORDS.has(k.replace(/ (\d+|from .*|\{.*)$/, '')))
			: []
	);
	const attack = $derived(t.forecast.active ? t.forecast.attackerSummaries[id] : undefined);
	const block = $derived(t.forecast.active ? t.forecast.blockerSummaries[id] : undefined);
	const walkerHit = $derived(t.forecast.active ? t.forecast.planeswalkerIncoming[id] : undefined);
	const dies = $derived(Boolean(attack?.attackerDies || block?.blockerDies || walkerHit?.willDie));
	const lifted = $derived(t.drag?.inst.instanceId === id);
	const buff = $derived.by(() => {
		const b = view.evaluated.breakdown;
		if (!view.isCreature || b.basePower === null || b.baseToughness === null) return 0;
		return view.power + view.toughness - b.basePower - b.baseToughness;
	});
	let artFailed = $state('');
	const art = $derived(view.displayCard.artCropUrl);
	const label = $derived(
		`${view.displayCard.name}${views.length > 1 ? `, ${views.length} of them` : ''}${view.isCreature ? `, ${view.power}/${view.toughness}` : ''}${perm.tapped ? ', tapped' : ''}${statuses.length ? `, ${statuses.map((s) => s.label).join(', ')}` : ''}`
	);
</script>

<div class="slot" style:--w="{size}px" class:tapped={perm.tapped}>
	{#each view.attachmentDetails.slice(0, 3) as a, i (a.instanceId)}
		{@const av = t.board.permanentsById[a.instanceId]}
		{#if av}
			<button
				type="button"
				class="tab {t.glow(a.instanceId) ?? ''}"
				style:--i={i}
				data-game-id={a.instanceId}
				aria-label="{a.name}, attached to {view.displayCard.name}"
				onclick={() => t.clickPermanent(av)}
				onpointerenter={(e) => e.pointerType === 'mouse' && t.hover(av.displayCard.card, av.perm, e.currentTarget)}
				onpointerleave={() => t.unhover()}
				oncontextmenu={(e) => {
					e.preventDefault();
					t.inspect(av.displayCard.card, av.perm);
				}}
			>
				{shortName(a.name)}
			</button>
		{/if}
	{/each}
	<button
		type="button"
		class="perm {glow ?? ''}"
		class:stacked={views.length > 1}
		class:lifted
		class:phased={perm.phasedOut}
		class:asleep={view.isSummoningSickVisual}
		data-game-id={id}
		aria-label={label}
		onpointerdown={(e) =>
			t.press(e, {
				inst: perm,
				fromZone: 'battlefield',
				card: view.displayCard.card,
				drag: t.permanentDrag(view),
				onClick: () => t.clickPermanent(view)
			})}
		onclick={(e) => {
			// Pointer clicks are handled above; this is Enter or Space on a focused card.
			if (e.detail === 0) t.clickPermanent(view);
		}}
		onpointerenter={(e) => e.pointerType === 'mouse' && t.hover(view.displayCard.card, perm, e.currentTarget)}
		onpointerleave={() => t.unhover()}
		oncontextmenu={(e) => {
			e.preventDefault();
			t.inspect(view.displayCard.card, perm);
		}}
	>
		<span class="art" style:background={cardTint(view.colors, view.types.includes('Land'))}>
			{#if art && art !== artFailed}
				<img src={art} alt="" draggable="false" onerror={() => (artFailed = art)} />
			{/if}
		</span>
		<span class="name">{shortName(view.displayCard.name)}</span>
		{#if size >= 68}
			<span class="marks">
				{#each counters.slice(0, 2) as c}<span class="mark ctr">{c.shortLabel}</span>{/each}
				{#each statuses.slice(0, counters.length ? 1 : 2) as s}<span class="mark {s.tone}">{s.label}</span>{/each}
				{#if keywords.length && size >= 84}<span class="kw">{keywords.join(', ')}</span>{/if}
			</span>
		{:else if counters.length || statuses.length}
			<span class="dot"></span>
		{/if}
		{#if view.isCreature}
			<span class="pt" class:up={buff > 0} class:down={buff < 0 || perm.damageMarked > 0}>
				{view.power}/{view.displayToughness}
			</span>
		{:else if loyalty}
			<span class="pt loyal">{walkerHit ? `${loyalty} → ${walkerHit.projectedLoyalty}` : loyalty}</span>
		{/if}
		{#if perm.isCommander}<span class="crown" title="Commander">★</span>{/if}
		{#if views.length > 1}<span class="count">×{views.length}</span>{/if}
		{#if dies}<span class="fate">Dies</span>{/if}
	</button>
</div>

<style>
	.slot {
		position: relative;
		width: var(--w);
		height: calc(var(--w) * 1.08);
		flex-shrink: 0;
		animation: arrive 0.28s cubic-bezier(0.2, 0.9, 0.3, 1.2);
	}
	@keyframes arrive {
		from {
			opacity: 0;
			transform: translateY(8px) scale(0.92);
		}
	}
	.perm {
		--ring: transparent;
		position: absolute;
		inset: 0;
		padding: 0;
		border: 0;
		border-radius: 10px;
		background: #150e1e;
		color: #fff !important;
		box-shadow: 0 0 0 2px var(--ring), 0 5px 14px -6px rgba(6, 2, 14, 0.8);
		cursor: pointer;
		touch-action: none;
		-webkit-touch-callout: none;
		user-select: none;
		transition: transform 0.18s ease, box-shadow 0.18s ease, opacity 0.18s, filter 0.18s;
	}
	.perm:hover {
		transform: translateY(-3px);
		z-index: 2;
	}
	.tapped .perm {
		transform: rotate(9deg) scale(0.93);
		filter: brightness(0.66) saturate(0.7);
	}
	/* Attackers are tapped, but they're what matters right now. */
	.tapped .perm.danger,
	.tapped .perm.attacking,
	.tapped .perm.target {
		filter: none;
	}
	.stacked::before {
		content: '';
		position: absolute;
		inset: -4px 4px 4px -4px;
		z-index: -1;
		border-radius: 10px;
		background: #3b2d4d;
		border: 1px solid rgba(255, 255, 255, 0.14);
	}
	.art {
		position: absolute;
		inset: 2px;
		overflow: hidden;
		border-radius: 8px;
	}
	.art img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		user-select: none;
	}
	.asleep .art {
		opacity: 0.72;
	}
	.phased {
		opacity: 0.35;
	}
	.lifted {
		opacity: 0.65;
	}
	.name {
		position: absolute;
		inset: 2px 2px auto;
		padding: 2px 6px 8px;
		border-radius: 8px 8px 0 0;
		background: linear-gradient(rgba(16, 9, 24, 0.88), rgba(16, 9, 24, 0));
		font-size: clamp(9px, calc(var(--w) * 0.115), 13px);
		font-weight: 600;
		line-height: 1.2;
		text-align: left;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.marks {
		position: absolute;
		left: 4px;
		right: 4px;
		bottom: 25px;
		display: flex;
		flex-wrap: wrap;
		gap: 2px;
	}
	.mark {
		max-width: 100%;
		padding: 0 5px;
		border-radius: 99px;
		background: rgba(16, 9, 24, 0.86);
		font-size: 10px;
		font-weight: 700;
		line-height: 15px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.mark.ctr,
	.mark.gold {
		color: #ffd48f;
	}
	.mark.bad {
		color: #ff9aa6;
	}
	.mark.good {
		color: #8fe3c0;
	}
	.kw {
		width: 100%;
		padding-left: 3px;
		font-size: 10px;
		font-weight: 600;
		line-height: 1.15;
		text-align: left;
		text-transform: capitalize;
		text-shadow: 0 1px 3px #000, 0 0 6px #000;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.dot {
		position: absolute;
		left: 5px;
		bottom: 5px;
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: #ffd48f;
	}
	.pt {
		position: absolute;
		right: 4px;
		bottom: 4px;
		padding: 0 7px;
		border-radius: 99px;
		background: rgba(16, 9, 24, 0.92);
		font-size: clamp(11px, calc(var(--w) * 0.16), 16px);
		font-weight: 700;
		line-height: 1.35;
		font-variant-numeric: tabular-nums;
	}
	.pt.up {
		color: #8fe3c0;
	}
	.pt.down {
		color: #ff9aa6;
	}
	.pt.loyal {
		color: #d6c6ff;
	}
	.crown {
		position: absolute;
		left: 5px;
		bottom: 3px;
		color: #ffd48f;
		font-size: 13px;
		text-shadow: 0 1px 3px #000;
	}
	.count {
		position: absolute;
		top: -7px;
		right: -5px;
		padding: 0 7px;
		border-radius: 99px;
		background: #fbf3ff;
		color: #2a1c3a;
		font-size: 12px;
		font-weight: 700;
		line-height: 1.5;
	}
	.fate {
		position: absolute;
		top: 42%;
		left: 50%;
		transform: translate(-50%, -50%);
		padding: 1px 9px;
		border-radius: 99px;
		background: #d43850;
		font-size: 11px;
		font-weight: 700;
	}
	.tab {
		position: absolute;
		z-index: 1;
		left: 6px;
		right: 6px;
		top: calc(-13px - var(--i) * 13px);
		height: 18px;
		padding: 0 6px;
		border: 1px solid rgba(255, 255, 255, 0.2);
		border-radius: 7px 7px 0 0;
		background: #46345d;
		color: #fff !important;
		font-size: 9.5px;
		font-weight: 600;
		line-height: 12px;
		text-align: left;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		cursor: pointer;
	}
	.perm.act,
	.tab.act {
		--ring: #b196ff;
		border-color: #b196ff;
	}
	.perm.attack {
		--ring: #ff7faa;
	}
	.perm.attacking {
		--ring: #ff5d92;
		transform: translateY(-9px);
		box-shadow: 0 0 0 3px var(--ring), 0 0 20px rgba(255, 93, 146, 0.65);
	}
	.perm.danger {
		--ring: #ff6f7f;
		box-shadow: 0 0 0 3px var(--ring), 0 0 18px rgba(255, 111, 127, 0.5);
	}
	.perm.block {
		--ring: #8fc3ff;
	}
	.perm.blocking {
		--ring: #5aa7ff;
		box-shadow: 0 0 0 3px var(--ring), 0 0 20px rgba(90, 167, 255, 0.6);
	}
	.perm.tap {
		--ring: #ffd48f;
		transform: rotate(5deg);
		box-shadow: 0 0 0 3px var(--ring), 0 0 14px rgba(255, 212, 143, 0.55);
	}
	.perm.target,
	.tab.target {
		--ring: #ffd48f;
		border-color: #ffd48f;
		animation: beckon 1.3s ease-in-out infinite;
	}
	.perm.chosen,
	.tab.chosen {
		--ring: #ffb347;
		border-color: #ffb347;
		box-shadow: 0 0 0 4px var(--ring), 0 0 22px rgba(255, 179, 71, 0.75);
	}
	@keyframes beckon {
		50% {
			box-shadow: 0 0 0 3px var(--ring), 0 0 20px color-mix(in srgb, var(--ring) 70%, transparent);
		}
	}
</style>
