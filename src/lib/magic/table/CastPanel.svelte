<script lang="ts">
	/** Shown only when there's more than one way to play a card, or extra costs to decide. */
	import { untrack } from 'svelte';
	import {
		applyCastCostAids,
		checkSpellCastLegality,
		formatManaRequirement,
		getSpellOptionCostRequirement
	} from '../engine.ts';
	import ManaText from '../ManaText.svelte';
	import { effectiveCardForObject } from '../scryfall.ts';
	import type { CastCostAid, CastOption, ManaColor } from '../types.ts';
	import { formatCommanderTaxDisplay } from '../ui/boardViewModel.ts';
	import { optionChoosesX } from '../ui/targetingController.ts';
	import NumberStepper from './NumberStepper.svelte';
	import Panel from './Panel.svelte';
	import type { TableController } from './tableController.svelte.ts';
	import { plain, personName } from './text.ts';

	let { t }: { t: TableController } = $props();

	const c = untrack(() => t.castChoice!);
	const card = effectiveCardForObject(c.inst);
	const unique = <T extends { id: string }>(xs: T[]) => [...new Map(xs.map((x) => [x.id, x])).values()];
	const extras = unique(c.options.flatMap((o) => o.optionalAdditionalCosts ?? []));
	const aids = unique(c.options.flatMap((o) => o.paymentAids ?? []));

	let counts = $state<Record<string, number>>(Object.fromEntries(extras.map((e) => [e.id, 0])));
	let aidIds = $state.raw<Record<string, string[]>>({});
	let aidColors = $state.raw<Record<string, ManaColor | 'generic'>>({});

	function aidName(kind: CastCostAid['kind'], id: string): string {
		const pool = kind === 'tapPermanent' ? t.me.battlefield : kind === 'spliceCard' ? t.me.hand : t.me.graveyard;
		const found = pool.find((x) => x.instanceId === id);
		return found ? effectiveCardForObject(found).name : (personName(t.gs.players.find((p) => p.playerId === id)?.username ?? id));
	}
	function toggleAid(aidId: string, id: string): void {
		const now = aidIds[aidId] ?? [];
		aidIds = { ...aidIds, [aidId]: now.includes(id) ? now.filter((x) => x !== id) : [...now, id] };
	}

	/** What one option would cost with the current extras, and whether it's allowed. */
	function quote(o: CastOption) {
		const oc = Object.fromEntries(
			Object.entries(counts).filter(([id, n]) => n > 0 && o.optionalAdditionalCosts?.some((x) => x.id === id))
		);
		const ids = Object.fromEntries(
			Object.entries(aidIds).filter(([id, list]) => list.length > 0 && o.paymentAids?.some((a) => a.id === id))
		);
		const used = new Set(Object.values(ids).flat());
		const colors = Object.fromEntries(Object.entries(aidColors).filter(([id]) => used.has(id)));
		const x = optionChoosesX(o, oc);
		const strict = (o.paymentAids?.length ?? 0) > 0;
		const me = t.me.playerId;
		const legal = (xValue: number) =>
			checkSpellCastLegality(t.gs, me, c.inst, c.fromZone, xValue, o.id, oc, o.faceIndex, o.fused, ids, colors, strict);
		let check = legal(x ? used.size : 0);
		if (!check.ok && x && used.size === 0) {
			const atOne = legal(1);
			if (atOne.ok) check = atOne;
		}
		const req = getSpellOptionCostRequirement(t.gs, me, c.inst, o, x ? used.size : 0, oc);
		const applied = req && strict ? applyCastCostAids(req, o, ids, colors) : null;
		const swapsMana = Object.keys(oc).some((id) => id.startsWith('defiler:'));
		const base = applied?.ok
			? formatManaRequirement(applied.remainingReq, x)
			: swapsMana && req
				? formatManaRequirement(req, x)
				: o.costDisplay;
		const tax =
			c.fromZone === 'command' && c.inst.isCommander
				? formatCommanderTaxDisplay(t.gs, t.me, c.inst, t.status(me)?.commanderTaxAsLifePerCast ?? null, o.faceIndex ?? 0, Boolean(o.fused))
				: null;
		const cost = [
			base,
			...(tax?.isLifeTax && tax.totalLife > 0 ? [`${tax.totalLife} life`] : []),
			...(o.optionalAdditionalCosts ?? []).filter((e) => oc[e.id]).map((e) => (oc[e.id] > 1 ? `${oc[e.id]} × ${e.costDisplay}` : e.costDisplay))
		].join(' + ');
		return {
			ok: check.ok,
			why: applied && !applied.ok ? applied.error : check.error,
			cost,
			extras: {
				...(Object.keys(oc).length ? { optionalCostCounts: oc } : {}),
				...(Object.keys(ids).length ? { costAidIds: ids } : {}),
				...(Object.keys(colors).length ? { costAidColorChoices: colors } : {})
			}
		};
	}
</script>

<Panel title={card.name} onClose={() => t.cancel()} closeLabel="Cancel">
	{#each extras as e (e.id)}
		{#if e.maxCount === 1}
			<label class="t-choice">
				<span><ManaText text={plain(e.label)} size={15} />
					{#if e.enablesTarget}<small>Adds a target</small>{/if}
					{#if e.chooseAllModes}<small>Gives you every mode</small>{/if}
				</span>
				<span class="right"><ManaText text={e.costDisplay} size={15} />
					<input type="checkbox" checked={counts[e.id] > 0} onchange={(ev) => (counts[e.id] = ev.currentTarget.checked ? 1 : 0)} />
				</span>
			</label>
		{:else}
			<div class="t-choice still">
				<span><ManaText text={plain(e.label)} size={15} /><small><ManaText text={e.costDisplay} size={13} /> each</small></span>
				<NumberStepper bind:value={counts[e.id]} min={0} max={e.maxCount} />
			</div>
		{/if}
	{/each}

	{#each aids as a (a.id)}
		<div class="aid">
			<b>{plain(a.label)}</b>
			<div class="t-row">
				{#each a.candidateIds as id (id)}
					{@const on = (aidIds[a.id] ?? []).includes(id)}
					{@const elsewhere = Object.entries(aidIds).some(([other, list]) => other !== a.id && list.includes(id))}
					<button type="button" class="t-btn" class:main={on} aria-pressed={on} disabled={!on && elsewhere} onclick={() => toggleAid(a.id, id)}>{aidName(a.kind, id)}</button>
					{#if on && a.kind === 'tapPermanent' && a.colorsByCandidate?.[id]?.length}
						<select
							aria-label="What {aidName(a.kind, id)} pays for"
							value={aidColors[id] ?? ''}
							onchange={(e) => {
								const v = e.currentTarget.value as ManaColor | 'generic' | '';
								const next = { ...aidColors };
								if (v) next[id] = v;
								else delete next[id];
								aidColors = next;
							}}
						>
							<option value="">Any mana</option>
							{#each a.colorsByCandidate[id] as col (col)}<option value={col}>{col} mana</option>{/each}
							<option value="generic">Generic</option>
						</select>
					{/if}
				{/each}
			</div>
		</div>
	{/each}

	{#each c.landOptions as l (l.faceIndex)}
		<button type="button" class="t-choice" onclick={() => t.playLand(c.inst, c.fromZone, l.faceIndex)}>
			<span>Play {plain(l.label)}<small>As a land</small></span>
		</button>
	{/each}
	{#each c.options as o (o.id)}
		{@const q = quote(o)}
		<button
			type="button"
			class="t-choice"
			disabled={!q.ok}
			onpointerenter={() => t.previewCastOption({ option: o, ...q.extras })}
			onpointerleave={() => (t.tapPreview = null)}
			onclick={() => t.castWith({ inst: c.inst, fromZone: c.fromZone, option: o, ...q.extras })}
		>
			<span><ManaText text={plain(o.label)} size={15} />{#if !q.ok && q.why}<small>{plain(q.why)}</small>{/if}</span>
			<span class="right"><ManaText text={q.cost} size={16} /></span>
		</button>
	{/each}
	{#each c.zoneAbilities as ab (ab.id)}
		<button type="button" class="t-choice" onclick={() => t.activate(c.inst, ab)}><span><ManaText text={plain(ab.label)} size={15} /></span></button>
	{/each}
	{#if c.canSuspend}
		<button type="button" class="t-choice" onclick={() => t.suspend(c.inst)}><span>Suspend<small>Exile it now, cast it free later</small></span></button>
	{/if}
	{#each c.specials as sa (sa.id)}
		<button type="button" class="t-choice" onclick={() => t.specialAction(c.inst, sa)}><span><ManaText text={plain(sa.label)} size={15} /></span></button>
	{/each}
</Panel>

<style>
	.right {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		flex-shrink: 0;
	}
	.still {
		cursor: default !important;
	}
	.aid {
		display: grid;
		gap: 0.4rem;
	}
	.aid b {
		font-size: 0.86rem;
	}
</style>
