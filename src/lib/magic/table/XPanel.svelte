<script lang="ts">
	import { untrack } from 'svelte';
	import {
		applyCastCostAids,
		checkSpellCastLegality,
		checkTurnFaceUpLegality,
		formatManaRequirement,
		getCastOptions,
		getSpellOptionCostRequirement
	} from '../engine.ts';
	import ManaText from '../ManaText.svelte';
	import { effectiveCardForObject } from '../scryfall.ts';
	import { computeMaxAffordableX } from '../ui/targetingController.ts';
	import NumberStepper from './NumberStepper.svelte';
	import Panel from './Panel.svelte';
	import type { TableController } from './tableController.svelte.ts';
	import { plain } from './text.ts';

	let { t }: { t: TableController } = $props();

	const c = untrack(() => t.xChoice!);
	const name = effectiveCardForObject(c.inst).name;
	const aided = c.costAidIds ? Object.values(c.costAidIds).flat().length : 0;
	const most = untrack(() =>
		computeMaxAffordableX({
		gameState: t.gs,
		actorId: t.me.playerId,
		inst: c.inst,
		fromZone: c.fromZone,
		actionKind: c.actionKind,
		castOption: c.castOption,
		optionalCostCounts: c.optionalCostCounts,
		costAidIds: c.costAidIds,
		costAidColorChoices: c.costAidColorChoices
	})
	);
	// Spending everything is what people usually want from an X spell.
	let x = $state(Math.max(aided, most ?? 0));

	const option = $derived.by(() => {
		if (c.actionKind === 'turn_face_up') return undefined;
		if (c.castOption) return c.castOption;
		const all = getCastOptions(t.gs, t.me.playerId, c.inst, c.fromZone);
		return all.find((o) => o.id === 'printed') ?? all[0];
	});
	const cost = $derived.by(() => {
		if (!option) return null;
		const req = getSpellOptionCostRequirement(t.gs, t.me.playerId, c.inst, option, x, c.optionalCostCounts);
		if (!req) return null;
		const applied = aided && c.costAidIds ? applyCastCostAids(req, option, c.costAidIds, c.costAidColorChoices) : null;
		return formatManaRequirement(applied?.ok ? applied.remainingReq : req, false);
	});
	const check = $derived(
		c.actionKind === 'turn_face_up'
			? checkTurnFaceUpLegality(t.gs, t.me.playerId, c.inst, x)
			: checkSpellCastLegality(
					t.gs, t.me.playerId, c.inst, c.fromZone, x, option?.id, c.optionalCostCounts, option?.faceIndex,
					option?.fused, c.costAidIds, c.costAidColorChoices, aided > 0
				)
	);
</script>

<Panel title="{name}: choose X" onClose={() => t.cancel()} closeLabel="Cancel" {actions}>
	<NumberStepper bind:value={x} min={0} max={most === null ? null : Math.max(most, aided)} />
	<p class="t-note">
		{#if cost}Costs <ManaText text={cost} size={15} />.{/if}
		{#if most !== null}You can afford up to {most}.{/if}
		{#if !check.ok}<br />{plain(check.error)}{/if}
	</p>
</Panel>

{#snippet actions()}
	<button type="button" class="t-btn main" disabled={!check.ok} onclick={() => t.confirmX(x)}>
		{c.actionKind === 'turn_face_up' ? 'Turn face up' : 'Cast'} with X = {x}
	</button>
{/snippet}
