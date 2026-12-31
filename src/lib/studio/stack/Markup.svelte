<script lang="ts">
	/**
	 * Only marking up: the picture, the tools and where it goes. It's Studio's own stack with one step open,
	 * so "All of Studio" goes on with the same thing.
	 */
	import { onDestroy, untrack } from 'svelte';
	import { byId } from './actions/index.ts';
	import type { CropRect } from '../crop.ts';
	import CropControls from './ui/CropControls.svelte';
	import Dim from './ui/Dim.svelte';
	import Icon from './ui/Icon.svelte';
	import MarkControls from './ui/MarkControls.svelte';
	import { Output, shares } from './ui/output.svelte.ts';
	import { PARTS } from './ui/parts.ts';
	import Stage from './ui/Stage.svelte';
	import { stem } from './ui/words.ts';
	import './ui/ui.css';
	import type { Work } from './work.svelte.ts';

	let { work, onother, onall }: { work: Work; onother: () => void; onall: () => void } = $props();
	const { editor, engine, stage } = $derived(work);
	const out = $derived(new Output(work, () => `${stem(work.source!.name)}, marked`));
	const back = $derived(work.owner && !!work.cosmo);
	const Over = $derived(work.step && PARTS[work.step.do]?.over);

	const at = $derived(editor.steps.findLastIndex((s) => s.do === 'markup'));
	const crop = $derived(editor.steps.find((s, i) => i > at && s.do === 'crop'));
	const cropping = $derived(work.step?.do === 'crop');
	/** What's cut off right after this, darker here. */
	const cut = $derived(!cropping && crop?.on && crop === editor.steps[at + 1] ? (crop.values.rect as CropRect) : null);
	// One of the two is always open.
	$effect(() => {
		if (work.step?.do !== 'markup' && !cropping && at >= 0) editor.open = editor.steps[at].id;
	});
	function cutIt() {
		// All of it, to see where the frame can go.
		stage.view.all();
		if (cropping) editor.open = editor.steps[at].id;
		else if (crop) editor.open = crop.id;
		else void work.add(byId.get('crop')!, at + 1);
	}

	$effect(() => {
		const view = work.look();
		if (view) untrack(() => engine.show(view));
	});
	onDestroy(() => engine.close());

	/** The part of the screen the keyboard leaves free. */
	let free = $state<{ top: number; high: number } | null>(null);
	$effect(() => {
		const screen = window.visualViewport;
		if (!screen) return;
		const fit = () => (free = innerHeight - screen.height > 100 && screen.scale < 1.05 ? { top: screen.offsetTop, high: screen.height } : null);
		screen.addEventListener('resize', fit);
		screen.addEventListener('scroll', fit);
		return () => {
			screen.removeEventListener('resize', fit);
			screen.removeEventListener('scroll', fit);
		};
	});

	function key(e: KeyboardEvent) {
		if (e.defaultPrevented || e.altKey || !(e.ctrlKey || e.metaKey) || (e.target as HTMLElement).closest?.('input, textarea')) return;
		const k = e.key.toLowerCase();
		if (k === 'y' || (k === 'z' && e.shiftKey)) editor.redo();
		else if (k === 'z') editor.undo();
		else if (k === 'c' && !getSelection()?.toString()) void out.copy();
		else if (k === 's') void (!back ? out.save() : nothing || out.cosmo());
		else return;
		e.preventDefault();
	}
	const sent = $derived(out.sent && out.sent.key === work.keys.at(-1) ? out.sent : null);
	const home = $derived(work.cosmo ? `/cosmo/#file=${encodeURIComponent(work.cosmo.id)}` : '');
	/** A second one just like the original is no use to anyone. */
	const nothing = $derived(!crop && !editor.steps.some((s) => s.do !== 'markup' || (s.values.shapes as unknown[]).length));
	const busy = $derived(!engine.info || !!out.waiting);
</script>

<svelte:window onkeydown={key} />

<div class="stack markup" class:typing={free} style:--top="{free?.top ?? 0}px" style:--high={free ? `${free.high}px` : null}>
	<header>
		{#if home}<a class="s-icon" href={home} aria-label="Back to Cosmo" title="Back to Cosmo"><Icon name="left" /></a>
		{:else}<button type="button" class="s-icon" aria-label="Another picture" title="Another picture" onclick={onother}><Icon name="file" /></button>{/if}
		<b>{work.source?.name}</b>
		<button type="button" class="s-icon" aria-label="Undo" title="Undo (Ctrl Z)" disabled={!editor.canUndo} onclick={() => editor.undo()}><Icon name="undo" /></button>
		<button type="button" class="s-icon" aria-label="Redo" title="Redo (Ctrl Shift Z)" disabled={!editor.canRedo} onclick={() => editor.redo()}><Icon name="redo" /></button>
	</header>

	<section class="picture" aria-label="The picture">
		<Stage {stage}>
			{#snippet over()}
				{#if cut}<Dim rect={cut} />{/if}
				{#if Over && work.part}{#key work.part.step.id}<Over part={work.part} />{/key}{/if}
			{/snippet}
		</Stage>
		{#if engine.problem}<p class="s-problem problem" role="alert">{engine.problem}</p>{/if}
	</section>

	<section class="side" aria-label="Tools">
		{#if work.part}
			{#key work.part.step.id}
				{#if cropping}<CropControls part={work.part} />{:else if work.step?.do === 'markup'}<MarkControls part={work.part} />{/if}
			{/key}
		{/if}
		<div class="more">
			<button type="button" class="s-chip" aria-pressed={cropping} onclick={cutIt}><Icon path={byId.get('crop')!.icon} size={18} />{cropping ? 'Done cropping' : 'Crop'}</button>
			{#if crop}<button type="button" class="s-chip" onclick={() => editor.remove(crop.id)}>Don’t crop</button>{/if}
			<button type="button" class="s-chip all" onclick={onall}>All of Studio</button>
		</div>
		<div class="out">
			<button type="button" class="s-icon" aria-label="Copy" title="Copy (Ctrl C)" disabled={busy} onclick={out.copy}><Icon name="copy" /></button>
			{#if shares}<button type="button" class="s-icon" aria-label="Share" disabled={busy} onclick={out.share}><Icon name="share" /></button>{/if}
			{#if back}
				<button type="button" class="s-icon" aria-label="Download" title="Download" disabled={busy} onclick={out.save}><Icon name="save" /></button>
				<button type="button" class="b-btn solid save" disabled={busy || !!sent || nothing} onclick={out.cosmo}><Icon name={sent ? 'check' : 'cosmo'} size={18} />{out.waiting === 'cosmo' ? 'Saving…' : sent ? 'Saved' : 'Save to Cosmo'}</button>
			{:else}<button type="button" class="b-btn solid save" disabled={busy} onclick={out.save}><Icon name="save" size={18} />Download</button>{/if}
		</div>
		{#if sent}<p class="s-note" role="status">Saved next to the original. <a href="/cosmo/#file={encodeURIComponent(sent.id)}">Show it</a></p>
		{:else if out.said || engine.failed}<p class="s-note" role="status">{out.said || engine.failed}</p>{/if}
	</section>
</div>

<style>
	.markup { position: fixed; z-index: 30; inset: var(--top) 0 auto; box-sizing: border-box; display: flex; flex-direction: column; height: var(--high, 100dvh); padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left); background: var(--mp-bg); }
	header { display: flex; align-items: center; flex: none; padding: 0 0.3rem; }
	header b { flex: 1; min-width: 0; overflow: hidden; font-weight: 600; font-size: 0.92rem; text-overflow: ellipsis; white-space: nowrap; }
	.picture { position: relative; display: flex; flex: 1; min-height: 0; background: var(--mp-bg-subtle); }
	.picture :global(> .stage) { flex: 1; min-width: 0; }
	.problem { position: absolute; inset: 40% 1rem auto; text-align: center; }
	.side { display: grid; flex: none; max-height: 58%; box-sizing: border-box; overflow-y: auto; align-content: start; gap: 0.5rem; padding: 0.5rem 0.8rem 0.6rem; }
	.more, .out { display: flex; align-items: center; gap: 0.4rem; }
	.all { margin-left: auto; }
	.save { flex: 1; justify-content: center; min-height: 48px; margin-left: 0.3rem; padding: 0.5rem 1.1rem; }
	.save:disabled { opacity: 0.6; cursor: default; }
	/* Next to the keyboard only the picture counts. */
	.typing { padding-bottom: 0; }
	.typing :is(header, .more, .out, .side > p), .typing :global(:is(.tools, .marks > p)) { display: none; }

	@media (min-width: 900px) {
		.side { max-height: none; }
		.markup { display: grid; grid-template: auto minmax(0, 1fr) / minmax(0, 1fr) 23rem; }
		header { grid-column: 1 / -1; padding: 0.2rem 0.6rem; border-bottom: 1px solid var(--mp-border); }
		.side { padding: 1rem; overflow-y: auto; }
	}
</style>
