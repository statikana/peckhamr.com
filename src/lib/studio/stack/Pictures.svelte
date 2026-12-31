<script lang="ts">
	/** Working on a picture. How it's laid out: ui/Layout.svelte. */
	import { onDestroy, untrack } from 'svelte';
	import { byId } from './actions/index.ts';
	import AreaControls from './ui/AreaControls.svelte';
	import AreaFrame from './ui/AreaFrame.svelte';
	import Cards from './ui/Cards.svelte';
	import Controls from './ui/Controls.svelte';
	import FileCard from './ui/FileCard.svelte';
	import Icon from './ui/Icon.svelte';
	import Layout from './ui/Layout.svelte';
	import { PARTS } from './ui/parts.ts';
	import Result from './ui/Result.svelte';
	import Stage from './ui/Stage.svelte';
	import Strip from './ui/Strip.svelte';
	import type { Work } from './work.svelte.ts';

	let { work, onother }: { work: Work; onother: () => void } = $props();
	const { editor, engine, stage } = $derived(work);
	/** The last color taken with the dropper in the bar. */
	let taken = $state('');
	const Over = $derived(work.step && PARTS[work.step.do]?.over);

	const dropper = $derived(stage.picking?.what === 'Its color');
	const drop = () =>
		(stage.picking = dropper ? null : {
			what: 'Its color',
			done(hex) {
				taken = hex;
				void navigator.clipboard?.writeText(hex).catch(() => {});
			}
		});

	$effect(() => {
		const view = work.look();
		if (view) untrack(() => engine.show(view));
	});
	onDestroy(() => engine.close());
</script>

<Layout {editor} {stage} actions={byId} usual={['crop', 'markup', 'resize', 'rotate', 'convert']} add={(id, at) => work.add(byId.get(id)!, at)}>
	{#snippet picture()}
		<Stage {stage}>
			{#snippet over()}
				{#if Over && work.part}{#key work.part.step.id}<Over part={work.part} />{/key}{/if}
				{#if work.step?.area && work.part && !stage.picking}<AreaFrame area={work.step.area} size={work.part.size} {stage} set={(area, more) => editor.limit(work.step!.id, area, more)} />{/if}
			{/snippet}
		</Stage>
	{/snippet}
	{#snippet tools()}
		<span class="zoom">
			<button type="button" class="s-icon close" aria-label="Zoom out" onclick={() => stage.view.zoomBy(1 / 1.5)}><Icon name="minus" /></button>
			<button type="button" class="percent" title={stage.view.zoom > 1.01 ? 'Show all of it' : 'Show it at 100%'} onclick={() => (stage.view.zoom > 1.01 || stage.view.percent >= 100 ? stage.view.all() : stage.view.actual())}>{stage.view.percent}%</button>
			<button type="button" class="s-icon close" aria-label="Zoom in" onclick={() => stage.view.zoomBy(1.5)}><Icon name="plus" /></button>
		</span>
		{#if dropper && taken}<span class="taken" role="status"><i style:background={taken}></i>{taken}<span class="copied"> copied</span></span>{/if}
		<button type="button" class="s-icon" aria-label="What color is that?" title="What color is that?" aria-pressed={dropper} onclick={drop}><Icon name="drop" /></button>
	{/snippet}
	{#snippet cards(ask)}
		{#if work.items.length > 1}<Strip {work} />{/if}
		<FileCard {work} {onother} />
		<Cards {editor} actions={byId} look={work.card} onadd={ask}>
			{#snippet controls(step)}
				{@const action = byId.get(step.do)!}
				{@const Own = PARTS[step.do]?.controls}
				{#if work.part?.step.id === step.id}
					{#if PARTS[step.do]?.hint}<p class="s-note">{PARTS[step.do].hint}</p>{/if}
					{#if Own}<Own part={work.part} />{/if}
					<Controls {action} values={step.values} set={work.part.set} {stage} />
					{#if action.area}<AreaControls area={step.area} set={(area, more) => editor.limit(step.id, area, more)} />{/if}
				{/if}
			{/snippet}
		</Cards>
	{/snippet}
	{#snippet result()}<Result {work} />{/snippet}
</Layout>

<style>
	.taken { display: flex; align-items: center; gap: 0.35rem; font: 0.82rem var(--mono, monospace); }
	.taken i { width: 18px; height: 18px; border: 1px solid var(--mp-border-strong); border-radius: 5px; }
	@media (max-width: 480px) { .copied { display: none; } }
	.zoom { display: flex; align-items: center; margin: 0 auto; }
	.percent { min-width: 4rem; height: 44px; border: 0; border-radius: 12px; background: none; color: var(--mp-text-muted); font-size: 0.86rem; font-variant-numeric: tabular-nums; cursor: pointer; }
	.percent:hover { background: var(--mp-bg-hover); }
	@media (pointer: coarse) { .close { display: none; } }
</style>
