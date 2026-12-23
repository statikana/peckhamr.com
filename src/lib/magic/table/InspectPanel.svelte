<script lang="ts">
	/** Everything about one card. */
	import { untrack } from 'svelte';
	import { cardAbilityDisplayText, cardSupportReport, displayAbilityText, unsupportedKindLabel } from '../compiler/support.ts';
	import { inspectCardContinuousBreakdown } from '../engine.ts';
	import ManaText from '../ManaText.svelte';
	import type { ScryfallCard } from '../types.ts';
	import { extractCounterBadges } from '../ui/boardViewModel.ts';
	import CardFace from './CardFace.svelte';
	import Panel from './Panel.svelte';
	import { permanentStatuses } from './status.ts';
	import type { TableController } from './tableController.svelte.ts';
	import { plain } from './text.ts';

	let { t }: { t: TableController } = $props();

	const opened = untrack(() => t.inspected!);
	const { card, inst } = opened;
	let face = $state(opened.faceIndex);

	const faces = card.faces && card.faces.length > 1 ? card.faces : null;
	const shown = $derived((faces?.[face] ?? card) as ScryfallCard);
	const view = $derived(inst ? t.board.permanentsById[inst.instanceId] : undefined);
	const live = $derived(face === 0 ? inspectCardContinuousBreakdown(inst ?? card, t.gs) : null);
	const statuses = $derived(view ? permanentStatuses(view) : []);
	const counters = $derived(view ? view.countersList : extractCounterBadges(inst?.counters));
	const unsupported = cardSupportReport(card).unsupported;
	const byHand = $derived(
		Boolean(inst && t.hasPriority && !t.prompt && (inst.zone === 'battlefield' ? inst.controllerId : inst.ownerId) === t.me.playerId)
	);
	const granted = $derived((live?.items ?? []).filter((i) => i.removed || i.sources.some((s) => s !== 'innate')));
</script>

<Panel title={shown.name} wide onClose={() => (t.inspected = null)}>
	<div class="two">
		<div class="pic">
			<CardFace {card} faceIndex={face} />
			{#if faces}<button type="button" class="t-btn" onclick={() => (face = (face + 1) % faces.length)}>Other side</button>{/if}
		</div>
		<div class="facts">
			<p class="t-note type">
				{plain(live?.effectiveTypeLine ?? shown.typeLine)}
				{#if shown.manaCost}<ManaText text={shown.manaCost} size={16} />{/if}
			</p>
			{#if live?.effectivePower !== null && live?.effectivePower !== undefined && shown.power !== undefined}
				<p class="t-note"><b>{live.effectivePower}/{live.effectiveToughness}</b>
					{#if live.effectivePower !== live.basePower || live.effectiveToughness !== live.baseToughness}(printed {live.basePower}/{live.baseToughness}){/if}
				</p>
			{/if}
			<p class="text"><ManaText text={cardAbilityDisplayText(shown)} size={16} /></p>
			{#if inst && t.holdable.has(inst.instanceId)}
				<label class="hold">
					<input type="checkbox" checked={t.isHeld(inst)} onchange={() => t.toggleHold(inst)} />
					<span>Hold for this card <small>Stops the game whenever you could cast it. When off, the game never waits for it.</small></span>
				</label>
			{/if}
			{#if counters.length || statuses.length || granted.length}
				<dl>
					{#each counters as c}<dt>{plain(c.label)}</dt><dd>{plain(c.description)}</dd>{/each}
					{#each statuses as s}<dt>{s.label}</dt><dd>{s.detail}</dd>{/each}
					{#each granted as g}
						<dt>{plain(g.name)}</dt>
						<dd>{g.removed ? `Lost${g.removedBy.length ? ` to ${g.removedBy.join(', ')}` : ''}` : `From ${g.sources.filter((s) => s !== 'innate').join(', ')}`}</dd>
					{/each}
				</dl>
			{/if}
			{#if unsupported.length}
				<h3>Not automatic</h3>
				{#each unsupported as u, i (i)}
					<p class="t-note">
						<ManaText text={plain(displayAbilityText(u.text, u.face, card)) || plain(unsupportedKindLabel(u.kind))} size={14} />
						{#if byHand && u.kind !== 'mana' && u.kind !== 'multiface'}
							<button
								type="button"
								class="t-btn"
								onclick={() => {
									const id = inst!.instanceId;
									t.inspected = null;
									void t.send({ type: 'resolve_manually', instanceId: id, abilityIndex: i });
								}}>Do it by hand</button
							>
						{/if}
					</p>
				{/each}
			{/if}
		</div>
	</div>
</Panel>

<style>
	.two {
		display: grid;
		grid-template-columns: minmax(0, 20rem) minmax(0, 1fr);
		gap: 1.5rem;
	}
	.pic {
		display: grid;
		gap: 0.6rem;
		align-content: start;
	}
	.facts {
		display: grid;
		gap: 0.7rem;
		align-content: start;
	}
	.hold {
		display: flex;
		gap: 0.6rem;
		align-items: flex-start;
		font-size: 0.95rem;
		font-weight: 600;
		cursor: pointer;
	}
	.hold small {
		display: block;
		color: var(--t-body);
		font-size: 0.82rem;
		font-weight: 400;
	}
	.type {
		font-weight: 600;
	}
	.text {
		margin: 0;
		font-size: 1rem;
		line-height: 1.55;
	}
	dl {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: 0.35rem 0.9rem;
		margin: 0;
		padding-top: 0.7rem;
		border-top: 1px solid var(--t-line);
		font-size: 0.86rem;
	}
	dt {
		font-weight: 600;
	}
	dd {
		margin: 0;
		color: var(--t-body);
	}
	h3 {
		margin: 0.3rem 0 0;
		font: 400 1.2rem var(--serif);
	}
	@media (max-width: 700px) {
		.two {
			grid-template-columns: 1fr;
		}
		.pic {
			width: min(15rem, 70%);
			margin: 0 auto;
		}
	}
</style>
