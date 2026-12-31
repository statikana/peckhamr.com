<script lang="ts">
	/**
	 * Working on a picture. On a laptop it's on the left and its stack on the right. On a phone the picture
	 * stays on top, the stack goes by under it, and the result stays at the bottom.
	 */
	import { onDestroy, untrack } from 'svelte';
	import { byId, PICTURE_ACTIONS } from './actions/index.ts';
	import Adder from './ui/Adder.svelte';
	import AreaControls from './ui/AreaControls.svelte';
	import AreaFrame from './ui/AreaFrame.svelte';
	import Cards from './ui/Cards.svelte';
	import Controls from './ui/Controls.svelte';
	import FileCard from './ui/FileCard.svelte';
	import Icon from './ui/Icon.svelte';
	import Kept from './ui/Kept.svelte';
	import { PARTS } from './ui/parts.ts';
	import Result from './ui/Result.svelte';
	import Stage from './ui/Stage.svelte';
	import Strip from './ui/Strip.svelte';
	import './ui/ui.css';
	import type { Work } from './work.svelte.ts';

	let { work, onother }: { work: Work; onother: () => void } = $props();
	const { editor, engine, stage } = $derived(work);
	/** The ones used most. */
	const USUAL = ['crop', 'markup', 'resize', 'rotate', 'convert'].map((id) => byId.get(id)!);
	/** Asking what to add, and in front of which step. */
	let adding = $state<number | null>(null);
	let stacks = $state(false);
	/** The last color taken with the dropper in the bar. */
	let taken = $state('');
	let list = $state<HTMLElement>();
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

	// The card that opens comes into view, under the picture.
	$effect(() => {
		const { open } = editor;
		if (open === 'file' || open === 'result') return;
		const frame = requestAnimationFrame(() => list?.querySelector(`[data-step="${open}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
		return () => cancelAnimationFrame(frame);
	});

	function key(e: KeyboardEvent) {
		const typing = (e.target as HTMLElement).closest?.('input, textarea, select, dialog');
		if ((e.ctrlKey || e.metaKey) && !e.altKey && !typing) {
			const redo = e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z');
			if (redo) editor.redo();
			else if (e.key.toLowerCase() === 'z') editor.undo();
			else return;
			e.preventDefault();
		} else if (e.key === 'Escape' && !typing && !e.defaultPrevented) editor.open = 'result';
	}
</script>

<svelte:window onkeydown={key} />

<div class="stack work">
	<section class="picture" aria-label="The picture">
		<Stage {stage}>
			{#snippet over()}
				{#if Over && work.part}{#key work.part.step.id}<Over part={work.part} />{/key}{/if}
				{#if work.step?.area && work.part && !stage.picking}<AreaFrame area={work.step.area} size={work.part.size} {stage} set={(area, more) => editor.limit(work.step!.id, area, more)} />{/if}
			{/snippet}
		</Stage>
		<div class="bar">
			<button type="button" class="s-icon" aria-label="Undo" title="Undo (Ctrl Z)" disabled={!editor.canUndo} onclick={() => editor.undo()}><Icon name="undo" /></button>
			<button type="button" class="s-icon" aria-label="Redo" title="Redo (Ctrl Shift Z)" disabled={!editor.canRedo} onclick={() => editor.redo()}><Icon name="redo" /></button>
			<span class="zoom">
				<button type="button" class="s-icon close" aria-label="Zoom out" onclick={() => stage.view.zoomBy(1 / 1.5)}><Icon name="minus" /></button>
				<button type="button" class="percent" title={stage.view.zoom > 1.01 ? 'Show all of it' : 'Show it at 100%'} onclick={() => (stage.view.zoom > 1.01 || stage.view.percent >= 100 ? stage.view.all() : stage.view.actual())}>{stage.view.percent}%</button>
				<button type="button" class="s-icon close" aria-label="Zoom in" onclick={() => stage.view.zoomBy(1.5)}><Icon name="plus" /></button>
			</span>
			{#if dropper && taken}<span class="taken" role="status"><i style:background={taken}></i>{taken}<span class="copied"> copied</span></span>{/if}
			<button type="button" class="s-icon" aria-label="What color is that?" title="What color is that?" aria-pressed={dropper} onclick={drop}><Icon name="drop" /></button>
			<button
				type="button"
				class="s-chip hold"
				aria-pressed={stage.holding}
				title="Hold it down"
				onpointerdown={(e) => (e.currentTarget.setPointerCapture(e.pointerId), (stage.holding = true))}
				onlostpointercapture={() => (stage.holding = false)}
				oncontextmenu={(e) => e.preventDefault()}
				onkeydown={(e) => e.key === ' ' && (e.preventDefault(), (stage.holding = true))}
				onkeyup={(e) => e.key === ' ' && (stage.holding = false)}>Original</button>
		</div>
	</section>

	<section class="side" aria-label="What’s done to it" bind:this={list}>
		<div class="usual">
			{#each USUAL as a (a.id)}<button type="button" class="s-chip" onclick={() => work.add(a)}><Icon path={a.icon} size={18} />{a.name}</button>{/each}
			<button type="button" class="s-chip" onclick={() => (adding = editor.steps.length)}><Icon name="plus" size={18} />All actions</button>
			<button type="button" class="s-chip" onclick={() => (stacks = true)}><Icon name="stack" size={18} />Stacks</button>
		</div>
		{#if work.items.length > 1}<Strip {work} />{/if}
		<FileCard {work} {onother} />
		<Cards {editor} actions={byId} look={work.card} onadd={(at) => (adding = at)}>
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
		<div class="end"><Result {work} /></div>
	</section>
</div>

{#if adding !== null}
	<Adder actions={PICTURE_ACTIONS} onpick={(a) => work.add(byId.get(a.id)!, adding!)} onclose={() => (adding = null)} />
{/if}

{#if stacks}<Kept {work} onclose={() => (stacks = false)} />{/if}

<style>
	.taken { display: flex; align-items: center; gap: 0.35rem; font: 0.82rem var(--mono, monospace); }
	.taken i { width: 18px; height: 18px; border: 1px solid var(--mp-border-strong); border-radius: 5px; }
	@media (max-width: 480px) { .copied { display: none; } }
	.work { --bar: 48px; }
	.picture { display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--mp-bg-subtle); }
	.picture :global(> .stage) { flex: 1; min-height: 0; }
	.bar { display: flex; align-items: center; flex: none; height: var(--bar); padding: 0 0.4rem; }
	.zoom { display: flex; align-items: center; margin: 0 auto; }
	.percent { min-width: 4rem; height: 44px; border: 0; border-radius: 12px; background: none; color: var(--mp-text-muted); font-size: 0.86rem; font-variant-numeric: tabular-nums; cursor: pointer; }
	.percent:hover { background: var(--mp-bg-hover); }
	.hold { touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
	.usual { display: flex; gap: 0.4rem; overflow-x: auto; scrollbar-width: none; margin: 0 -0.8rem 0.7rem; padding: 1px 0.8rem; }
	.usual .s-chip { flex: none; }

	/* On a phone the page itself scrolls. */
	.picture { position: sticky; z-index: 5; top: 0; height: calc(44svh + env(safe-area-inset-top)); padding-top: env(safe-area-inset-top); box-sizing: border-box; }
	.side { display: flex; flex-direction: column; min-height: calc(56svh - 4rem); padding: 0.7rem 0.8rem 0; }
	.side :global([data-step]) { scroll-margin: calc(44svh + env(safe-area-inset-top) + 0.6rem) 0 calc(6rem + env(safe-area-inset-bottom)); }
	.end { position: sticky; z-index: 4; bottom: 0; margin: auto -0.8rem 0; padding: 1.4rem 0.4rem calc(0.5rem + env(safe-area-inset-bottom)); background: linear-gradient(transparent, var(--mp-bg) 1.4rem); pointer-events: none; }
	.end > :global(*) { pointer-events: auto; }
	@media (pointer: coarse) { .close { display: none; } }

	@media (min-width: 900px) {
		.work { display: grid; grid-template-columns: minmax(0, 1fr) 25.5rem; height: calc(100dvh - 4.4rem); border-top: 1px solid var(--mp-border); }
		.picture { position: relative; height: auto; padding: 0; }
		.side { min-height: 0; padding: 0.9rem 1rem 0; overflow-y: auto; }
		.side :global([data-step]) { scroll-margin: 1rem 0 6rem; }
		.usual { flex-wrap: wrap; margin-inline: 0; padding-inline: 0; }
		.end { margin-inline: -1rem; padding-inline: 1rem; padding-bottom: 0.9rem; }
	}
</style>
