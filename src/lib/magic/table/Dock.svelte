<script lang="ts">
	/** The one place that says what happens next. */
	import ManaText from '../ManaText.svelte';
	import { canConfirmCurrentSlot, describeCurrentTargetSlot } from '../ui/targetingController.ts';
	import NumberStepper from './NumberStepper.svelte';
	import type { TableController } from './tableController.svelte.ts';
	import { plain, shortName } from './text.ts';

	let { t }: { t: TableController } = $props();

	const a = $derived(t.turnActions);
	const s = $derived(t.targeting);
	const canConfirm = $derived(canConfirmCurrentSlot(s));
	const choice = $derived(t.promptChoice);
	const pick = $derived(t.pickIds && choice?.kind === 'chooseObjects' ? choice : null);
	const dock = $derived(t.dockPrompt);

	let number = $state(0);
	$effect(() => {
		void t.prompt?.id;
		if (choice?.kind === 'chooseNumber') number = choice.defaultNumber ?? choice.min;
	});

	let now = $state(Date.now());
	$effect(() => {
		const tick = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(tick);
	});
	const secondsLeft = $derived.by(() => {
		const limit = t.gs.rules.turnTimerSeconds;
		if (!limit || t.gs.status !== 'active' || !t.hasPriority) return null;
		return Math.max(0, Math.ceil(limit - (now - t.gs.priorityUpdatedAt) / 1000));
	});

	function targetText(): string {
		if (!s) return '';
		return plain(describeCurrentTargetSlot(s)).replace(/^Select 1 /, 'Choose a ').replace(/^Select /, 'Choose ').replace(' (any target)', '');
	}
	function pickText(min: number, max: number): string {
		if (max === 1) return min === 0 ? 'Choose one, or none' : 'Choose one';
		return min === max ? `Choose ${max}` : `Choose ${min} to ${max}`;
	}
	const yes = $derived(
		dock?.yesLabel || (t.promptPurpose === 'commander_zone_choice' ? 'To the command zone' : t.promptPurpose === 'end_turn' ? 'End the turn' : 'Yes')
	);
	const no = $derived(dock?.noLabel || (t.promptPurpose === 'commander_zone_choice' ? `Leave in ${dock?.destinationZone}` : 'No'));
</script>

<div class="dock" class:asking={Boolean(s || pick || dock)} aria-live="polite">
	{#if s && !s.awaitingDivision}
		<p class="hint"><b>{shortName(s.card.name)}</b>{targetText()}</p>
		{#if canConfirm}
			<button type="button" class="go" onclick={() => t.confirmTargets()}>
				{s.selectedTargets.length ? `Confirm ${s.selectedTargets.length}` : 'No target'}
			</button>
		{/if}
		<div class="t-row">
			{#if s.currentRequirement.zone === 'graveyard' || s.currentRequirement.zone === 'exile'}
				<button type="button" class="t-btn" onclick={() => t.reopenZone(s.currentRequirement.zone as 'graveyard' | 'exile')}>Show cards</button>
			{/if}
			{#if s.slotIndex > 0}<button type="button" class="t-btn" onclick={() => t.backTarget()}>Back</button>{/if}
			<button type="button" class="t-btn" onclick={() => t.cancel()}>Cancel</button>
		</div>
	{:else if pick && t.prompt}
		<p class="hint">
			<b>{plain(t.prompt.title)}</b>
			{#if t.prompt.description}{plain(t.prompt.description)}{:else}{pickText(pick.min, pick.max)}{/if}
		</p>
		{#if !(pick.min === 1 && pick.max === 1 && !pick.minWeightSum)}
			<button type="button" class="go" disabled={!t.pickProgress?.isReady} onclick={() => t.confirmPick()}>
				{#if t.pickProgress?.requiredWeightSum}
					{t.pickProgress.selectedWeightSum} of {t.pickProgress.requiredWeightSum} {t.pickProgress.weightLabel}
				{:else if t.picked.length === 0 && pick.min === 0}Choose none
				{:else}Confirm {t.picked.length} of {pick.max}{/if}
			</button>
		{/if}
		{#if t.promptCancellable}<button type="button" class="t-btn" onclick={() => t.cancelPrompt()}>Cancel</button>{/if}
	{:else if dock && choice}
		<p class="hint"><b>{plain(dock.title)}</b><span class="desc"><ManaText text={plain(dock.description)} size={14} /></span></p>
		{#if choice.kind === 'yesNo'}
			<div class="pair">
				<button type="button" class="t-btn main" onclick={() => t.answer({ kind: 'yesNo', yes: true })}>{plain(yes)}</button>
				<button type="button" class="t-btn" onclick={() => t.answer({ kind: 'yesNo', yes: false })}>{plain(no)}</button>
			</div>
		{:else if choice.kind === 'chooseMode'}
			<div class="options">
				{#each choice.modes as m, i (i)}
					<button type="button" class="t-choice" disabled={choice.disabledIndices?.includes(i)} onclick={() => t.answer({ kind: 'chooseMode', indices: [i] })}>
						<ManaText text={plain(m)} size={14} />
					</button>
				{/each}
			</div>
		{:else if choice.kind === 'chooseReplacement'}
			<div class="options">
				{#each choice.options as o (o.id)}
					<button type="button" class="t-choice" onclick={() => t.answer({ kind: 'chooseReplacement', id: o.id })}>{plain(o.label)}</button>
				{/each}
			</div>
		{:else if choice.kind === 'chooseNumber'}
			<NumberStepper bind:value={number} min={choice.min} max={choice.max} />
			<button type="button" class="go" onclick={() => t.answer({ kind: 'chooseNumber', n: number })}>Choose {number}</button>
		{/if}
		{#if t.promptCancellable}<button type="button" class="t-btn" onclick={() => t.cancelPrompt()}>Cancel</button>{/if}
	{:else if t.raised}
		{@const up = t.raised}
		{@const can = t.canPlay(up.inst, up.zone)}
		<p class="hint">{can ? shortName(up.inst.card.name) : t.whyNot(up.inst, up.zone)}</p>
		<button type="button" class="go" disabled={!can || t.busy} onclick={() => t.play(up.inst, up.zone)}>{t.isLand(up.inst) ? 'Play' : 'Cast'}</button>
		<div class="t-row">
			{#if up.zone === 'hand' && t.holdable.has(up.inst.instanceId)}
				<button type="button" class="t-btn" class:held={t.isHeld(up.inst)} aria-pressed={t.isHeld(up.inst)} aria-label="Hold for this card" onclick={() => t.toggleHold(up.inst)}>
					{t.isHeld(up.inst) ? 'Holding' : 'Hold'}
				</button>
			{/if}
			<button type="button" class="t-btn back" onclick={() => t.lower()}>Put back</button>
		</div>
	{:else if t.panelPrompt || t.isMulligan}
		<p class="hint">{plain(t.prompt?.title)}</p>
	{:else}
		{#if t.asking.length}
			<p class="hint"><b>Cast {t.asking.length === 1 ? shortName(t.asking[0].card.name) : 'a held card'}?</b>{t.gs.stack.length ? `Before ${plain(t.gs.stack[t.gs.stack.length - 1].title)}` : plain(a.primary.hint)}</p>
			<div class="t-row casts">
				{#each t.asking.slice(0, 3) as c (c.instanceId)}
					<button type="button" class="t-btn yes" disabled={t.busy} onclick={() => t.play(c, 'hand')}>Cast {shortName(c.card.name)}</button>
				{/each}
			</div>
		{:else}
			<p class="hint">{plain(a.primary.hint)}</p>
		{/if}
		<button type="button" class="go {a.primary.kind}" disabled={!a.primary.enabled || t.busy} onclick={() => t.primary()}>
			{t.asking.length && a.primary.enabled ? 'Not now' : a.primary.label}
			{#if secondsLeft !== null && secondsLeft <= 20 && a.primary.enabled}<small>{secondsLeft}s</small>{/if}
		</button>
		<div class="t-row">
			{#if t.canAttackWithAll}<button type="button" class="t-btn" onclick={() => t.attackWithAll()}>Attack with all</button>{/if}
			{#if Object.keys(t.combat.draftAttackers).length || Object.keys(t.combat.draftBlockers).length}
				<button type="button" class="t-btn" onclick={() => t.clearCombat()}>Clear</button>
			{/if}
			{#if a.yielding}
				<button type="button" class="t-btn" onclick={() => t.setYield(null)}>Stop skipping</button>
			{:else if a.canEndTurn}
				<button type="button" class="t-btn" title="Shift + Enter" onclick={() => t.endTurn()}>End turn</button>
			{:else if a.canYield}
				<button type="button" class="t-btn" title="Pass until your turn. You'll still be asked to block." onclick={() => t.setYield('my_turn')}>Skip to my turn</button>
			{/if}
		</div>
	{/if}
	{#if t.me.fullControl}<button type="button" class="full" onclick={() => t.toggleFullControl()}>Full control is on</button>{/if}
</div>

<style>
	.dock {
		display: flex;
		flex-direction: column;
		align-items: stretch;
		justify-content: flex-end;
		gap: 0.45rem;
		width: 15.5rem;
		flex-shrink: 0;
		padding: 0.5rem 0.6rem;
		border-radius: 20px;
	}
	.asking {
		align-self: flex-end;
		z-index: 40;
		border: 1px solid var(--t-violet);
		background: var(--t-solid);
		box-shadow: var(--t-shadow);
	}
	.hint {
		margin: 0;
		color: var(--t-body);
		font-size: 0.82rem;
		line-height: 1.35;
		text-align: center;
		text-wrap: balance;
	}
	.hint b {
		display: block;
		color: var(--t-ink);
		font: 400 1.18rem/1.15 var(--serif);
	}
	.desc {
		display: block;
		max-height: 7rem;
		overflow-y: auto;
	}
	.go {
		position: relative;
		min-height: 3.5rem;
		padding: 0.4rem 1rem;
		border: 0;
		border-radius: 20px;
		background: var(--t-grad);
		box-shadow: 0 8px 26px -10px var(--t-hot);
		color: #fff !important;
		font: 400 1.5rem/1.05 var(--serif) !important;
		cursor: pointer;
		transition: transform 0.1s, filter 0.15s, opacity 0.2s;
	}
	.held {
		border-color: var(--t-gold) !important;
		color: var(--t-gold) !important;
	}
	.yes {
		border-color: var(--t-violet) !important;
	}
	.back {
		min-width: 7rem;
		background: var(--t-raise);
	}
	.go:hover:not(:disabled) {
		filter: brightness(1.1);
	}
	.go:active:not(:disabled) {
		transform: scale(0.97);
	}
	.go:disabled {
		background: var(--t-card);
		box-shadow: none;
		color: var(--t-soft) !important;
		cursor: default;
	}
	.go small {
		position: absolute;
		top: 0.3rem;
		right: 0.8rem;
		font: 700 0.76rem var(--sans);
	}
	.t-row {
		justify-content: center;
		min-height: 2.3rem;
	}
	.pair {
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
	}
	.pair .t-btn {
		border-radius: 14px;
		min-height: 2.7rem;
	}
	.options {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		max-height: 45vh;
		overflow-y: auto;
	}
	.full {
		padding: 0.15rem;
		border: 0;
		background: none;
		color: var(--t-gold);
		font-size: 0.74rem;
		font-weight: 600;
		cursor: pointer;
	}
	@media (max-width: 700px) {
		.dock {
			width: 100%;
			gap: 0.3rem;
			padding: 0.3rem 0.5rem;
		}
		.dock:not(.asking) {
			flex-direction: row;
			flex-wrap: wrap;
			align-items: center;
		}
		.dock:not(.asking) .hint b {
			display: inline;
			margin-right: 0.4rem;
		}
		.casts {
			order: 1;
		}
		.dock:not(.asking) .hint {
			flex: 1 1 100%;
			overflow: hidden;
			font-size: 0.76rem;
			text-overflow: ellipsis;
			white-space: nowrap;
		}
		.go {
			flex: 1;
			min-height: 2.9rem;
			font-size: 1.3rem !important;
		}
		.t-row {
			flex-wrap: nowrap;
		}
		.t-row .t-btn {
			min-height: 2.75rem;
			padding: 0.3rem 0.8rem;
			white-space: nowrap;
		}
	}
	@media (max-height: 520px) and (min-width: 701px) {
		.dock {
			width: 12.5rem;
			gap: 0.25rem;
			padding: 0.25rem 0.4rem;
		}
		.go {
			min-height: 2.7rem;
			font-size: 1.2rem !important;
		}
		.t-row,
		.t-row .t-btn {
			min-height: 2rem;
		}
		.dock:not(.asking) .hint {
			display: none;
		}
	}
</style>
