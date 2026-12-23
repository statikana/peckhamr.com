<script lang="ts">
	/** Choices about cards that aren't on the table: searching, ordering, long lists. */
	import { untrack } from 'svelte';
	import ManaText from '../ManaText.svelte';
	import { matchesScryfallQuery } from '../search.ts';
	import {
		buildOrderObjectsInitialLists,
		computeWeightProgress,
		moveOrderedObjectSplit,
		resolvePromptCandidates,
		shiftOrderedObjects,
		type ResolvedPromptCandidate
	} from '../ui/promptViewModel.ts';
	import CardTile from './CardTile.svelte';
	import GuidedBuilder from './GuidedBuilder.svelte';
	import ModeList from './ModeList.svelte';
	import Panel from './Panel.svelte';
	import type { TableController } from './tableController.svelte.ts';
	import { plain } from './text.ts';

	// The parent remounts this for each prompt, so everything below starts fresh.
	let { t }: { t: TableController } = $props();

	const prompt = untrack(() => t.panelPrompt!);
	const choice = untrack(() => t.promptChoice!);
	const purpose = untrack(() => t.promptPurpose!);

	let query = $state('');
	let chosen = $state.raw<string[]>(choice.kind === 'chooseObjects' ? [...(choice.defaultObjectIds ?? [])] : []);
	let modes = $state<number[]>(choice.kind === 'chooseMode' ? [...(choice.defaultIndices ?? [])] : []);
	const start = choice.kind === 'orderObjects' ? untrack(() => buildOrderObjectsInitialLists(t.gs, t.me.playerId, choice)) : null;
	let order = $state.raw({ topIds: start?.topIds ?? [], bottomIds: start?.bottomIds ?? [] });
	let operations = $state.raw<import('../types.ts').GuidedOperation[]>([]);

	const objects = $derived.by(() => {
		if (choice.kind !== 'chooseObjects') return null;
		const owner = t.gs.players.find((p) => p.playerId === prompt.targetLibraryOwnerId) ?? t.me;
		const ids = choice.candidates.length || choice.zone !== 'library' ? choice.candidates : owner.library.map((c) => c.instanceId);
		return resolvePromptCandidates(t.gs, t.me.playerId, ids);
	});
	const cards = $derived((objects?.candidates ?? []).filter((c) => !query || matchesScryfallQuery(c.displayCard, query)));
	/** Copies of one card in a search are interchangeable, so they show once with a count. */
	const merge = $derived(choice.kind === 'chooseObjects' && choice.zone === 'library' && choice.max === 1);
	const tiles = $derived.by(() => {
		if (!merge) return cards.map((c) => ({ c, count: 1 }));
		const seen = new Map<string, { c: ResolvedPromptCandidate; count: number }>();
		for (const c of cards) {
			const same = seen.get(c.displayCard.name);
			if (same) same.count++;
			else seen.set(c.displayCard.name, { c, count: 1 });
		}
		return [...seen.values()];
	});
	const progress = $derived(choice.kind === 'chooseObjects' ? computeWeightProgress(chosen, choice) : null);

	function toggle(id: string): void {
		if (choice.kind !== 'chooseObjects') return;
		if (chosen.includes(id)) chosen = chosen.filter((x) => x !== id);
		else if (choice.max === 1) chosen = [id];
		else if (chosen.length < choice.max) chosen = [...chosen, id];
	}
	function whose(c: ResolvedPromptCandidate): string {
		const weight = choice.kind === 'chooseObjects' ? choice.weightsById?.[c.id] : undefined;
		const bits = [c.isYours ? '' : c.controllerName, weight === undefined ? '' : `${weight} ${progress?.weightLabel ?? ''}`];
		return bits.filter(Boolean).join(', ');
	}
	const count = $derived.by(() => {
		if (choice.kind !== 'chooseObjects') return '';
		if (choice.min === choice.max) return choice.max === 1 ? 'Choose one.' : `Choose ${choice.max}.`;
		return choice.min === 0 ? `Choose up to ${choice.max}.` : `Choose ${choice.min} to ${choice.max}.`;
	});

	const canSplit = choice.kind === 'orderObjects' && purpose !== 'trigger_order' && choice.allowSplitBottom !== false;
	const away = choice.kind === 'orderObjects' && choice.splitLabel === 'graveyard' ? 'graveyard' : 'bottom';
	const orderHint =
		purpose === 'trigger_order'
			? 'The first one happens first.'
			: canSplit
				? `Click a card to send it to the ${away === 'graveyard' ? 'graveyard' : 'bottom'}. The first card on top is your next draw.`
				: 'The first one is on top.';

	function sendOrder(shuffle: boolean): void {
		void t.answer({ kind: 'orderObjects', topIds: [...order.topIds], bottomIds: [...order.bottomIds], shuffle });
	}
</script>

{#snippet orderRow(ids: string[], below: boolean)}
	<div class="grid">
		{#each ids as id, i (id)}
			{@const c = start?.candidatesById.get(id)}
			{#if c}
				<CardTile
					{t}
					card={c.displayCard}
					inst={c.inst}
					imageUrl={c.imageUrl}
					note={`${i + 1}. ${plain(c.stackItem?.title ?? c.displayCard.name)}`}
					onpick={() => (canSplit ? (order = moveOrderedObjectSplit(order.topIds, order.bottomIds, id, !below)) : t.inspect(c.displayCard, c.inst))}
				>
					{#if ids.length > 1}
						<div class="t-row mid">
							<button type="button" class="t-btn" aria-label="Earlier" disabled={i === 0} onclick={() => (order = shiftOrderedObjects(order.topIds, order.bottomIds, id, -1))}>‹</button>
							<button type="button" class="t-btn" aria-label="Later" disabled={i === ids.length - 1} onclick={() => (order = shiftOrderedObjects(order.topIds, order.bottomIds, id, 1))}>›</button>
						</div>
					{/if}
				</CardTile>
			{/if}
		{/each}
	</div>
{/snippet}

<Panel
	title={prompt.title}
	wide={choice.kind === 'chooseObjects' || choice.kind === 'orderObjects'}
	onClose={t.promptCancellable ? () => t.cancelPrompt() : undefined}
	closeLabel="Cancel"
	{actions}
>
	{#if prompt.description}<p class="t-note"><ManaText text={plain(prompt.description)} size={15} /></p>{/if}

	{#if choice.kind === 'chooseObjects' && objects}
		<p class="t-note">{count}</p>
		{#if objects.candidates.length > 12}<input type="search" placeholder="Search by name, or t:land, mv<=2" aria-label="Search cards" bind:value={query} />{/if}
		<div class="grid">
			{#each tiles as { c, count } (c.id)}
				<CardTile {t} card={c.displayCard} inst={c.inst} imageUrl={c.imageUrl} note={count > 1 ? `${count} copies` : whose(c)} selected={chosen.includes(c.id)} onpick={() => toggle(c.id)} />
			{/each}
		</div>
		{#each objects.nonCardCandidates as o (o.id)}
			<button type="button" class="t-choice" class:on={chosen.includes(o.id)} aria-pressed={chosen.includes(o.id)} onclick={() => toggle(o.id)}>{plain(o.label)}</button>
		{/each}
		{#if cards.length === 0 && objects.nonCardCandidates.length === 0}<p class="t-note">{query ? 'No cards match.' : 'There is nothing to choose.'}</p>{/if}
	{:else if choice.kind === 'chooseMode'}
		<ModeList
			labels={choice.modes}
			disabled={choice.disabledIndices}
			repeat={choice.allowRepeat}
			max={choice.max}
			bind:picked={modes}
			onSingle={choice.min === 1 && choice.max === 1 ? (i) => t.answer({ kind: 'chooseMode', indices: [i] }) : undefined}
		/>
	{:else if choice.kind === 'chooseReplacement'}
		{#each choice.options as o (o.id)}
			<button type="button" class="t-choice" onclick={() => t.answer({ kind: 'chooseReplacement', id: o.id })}>{plain(o.label)}</button>
		{/each}
	{:else if choice.kind === 'orderObjects'}
		<p class="t-note">{orderHint}</p>
		{#if canSplit}<h3>On top</h3>{/if}
		{@render orderRow(order.topIds, false)}
		{#if canSplit && order.bottomIds.length}
			<h3>{away === 'graveyard' ? 'Into the graveyard' : 'On the bottom'}</h3>
			{@render orderRow(order.bottomIds, true)}
		{/if}
	{:else if purpose === 'guided_resolution'}
		<GuidedBuilder {t} bind:operations />
	{/if}
</Panel>

{#snippet actions()}
	{#if choice.kind === 'chooseObjects' && progress}
		{#if choice.min === 0}
			<button type="button" class="t-btn" onclick={() => t.answer({ kind: 'chooseObjects', objectIds: [] })}>Take nothing</button>
		{/if}
		<button type="button" class="t-btn main" disabled={!progress.isReady || chosen.length === 0} onclick={() => t.answer({ kind: 'chooseObjects', objectIds: [...chosen] })}>
			{#if progress.requiredWeightSum !== null}{progress.selectedWeightSum} of {progress.requiredWeightSum} {progress.weightLabel}
			{:else}Confirm {chosen.length} of {choice.max}{/if}
		</button>
	{:else if choice.kind === 'chooseMode' && !(choice.min === 1 && choice.max === 1)}
		<button type="button" class="t-btn main" disabled={modes.length < choice.min || modes.length > choice.max} onclick={() => t.answer({ kind: 'chooseMode', indices: [...modes] })}>
			Confirm {modes.length} of {choice.max}
		</button>
	{:else if choice.kind === 'orderObjects'}
		{#if choice.allowShuffle}<button type="button" class="t-btn" onclick={() => sendOrder(true)}>Shuffle instead</button>{/if}
		<button type="button" class="t-btn main" onclick={() => sendOrder(false)}>Done</button>
	{:else if purpose === 'guided_resolution'}
		<button
			type="button"
			class="t-btn main"
			onclick={() => t.sendChoice({ type: 'choice', promptId: prompt.id, answer: { kind: 'yesNo', yes: true }, operations: [...operations] })}
		>
			{operations.length ? 'Apply and finish' : 'Finish without changes'}
		</button>
	{/if}
{/snippet}

<style>
	.grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(8.5rem, 29%), 1fr));
		gap: 0.8rem;
		padding: 4px;
	}
	.mid {
		justify-content: center;
	}
	h3 {
		margin: 0.2rem 0 0;
		font: 400 1.2rem var(--serif);
	}
</style>
