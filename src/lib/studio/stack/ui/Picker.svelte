<script lang="ts">
	/** Takes a color from the picture: a lens over the finger shows the pixels under it. */
	import Icon from './Icon.svelte';
	import type { Stage } from './stage.svelte.ts';
	import type { Place } from './view.svelte.ts';

	let { stage }: { stage: Stage } = $props();
	/** Pixels in the lens, to each side. */
	const SEEN = 11;
	const LENS = 116;
	let canvas = $state<HTMLCanvasElement>();
	let at = $state<Place | null>(null);
	const hex = $derived(at ? stage.colorAt(at) : null);
	const spot = $derived(at ? stage.view.out(at) : null);
	/** Above the finger, and below it when there's no room. */
	const high = $derived(spot && spot.y < LENS + 60 ? spot.y + 48 : (spot?.y ?? 0) - LENS - 48);

	$effect(() => {
		const ctx = canvas?.getContext('2d');
		if (!ctx || !at) return;
		const seen = stage.around(at, SEEN);
		if (seen) ctx.putImageData(seen, 0, 0);
	});
	$effect(() => {
		if (!stage.picking) return;
		at = null;
		return stage.use({
			cursor: 'crosshair',
			down: (p) => (at = p),
			move: (p) => (at = p),
			hover: (p) => (at = p),
			cancel: () => (at = null),
			up(p, e) {
				const found = stage.colorAt(p);
				if (e.pointerType !== 'mouse') at = null;
				if (found) stage.picking?.done(found, p);
			}
		});
	});
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && stage.picking && (e.preventDefault(), (stage.picking = null))} />

{#if stage.picking}
	<p class="what" role="status">
		{stage.picking.what}
		<button type="button" aria-label="Never mind" onclick={() => (stage.picking = null)}><Icon name="close" size={18} /></button>
	</p>
	{#if spot && at}
		<div class="lens" style:left="{spot.x - LENS / 2}px" style:top="{high}px" style:width="{LENS}px">
			<div class="glass" style:height="{LENS}px" style:border-color={hex ?? 'var(--mp-border-strong)'}>
				<canvas bind:this={canvas} width={SEEN} height={SEEN}></canvas>
				<i style:width="{100 / SEEN}%" style:height="{100 / SEEN}%"></i>
			</div>
			<b>{hex ?? 'nothing there'}</b>
		</div>
	{/if}
{/if}

<style>
	.what { position: absolute; z-index: 3; left: 50%; top: 0.5rem; translate: -50%; display: flex; align-items: center; gap: 0.2rem; width: max-content; max-width: calc(100% - 1rem); box-sizing: border-box; margin: 0; padding: 0 0 0 0.9rem; border-radius: 999px; background: var(--mp-btn-bg); color: var(--mp-btn-fg); font: 0.86rem var(--ui-font); }
	.what button { display: grid; place-items: center; width: 44px; height: 40px; padding: 0; border: 0; background: none; color: inherit; cursor: pointer; }
	.lens { position: absolute; z-index: 2; pointer-events: none; text-align: center; }
	.glass { position: relative; overflow: hidden; border: 5px solid; border-radius: 50%; box-sizing: border-box; background: var(--card); box-shadow: 0 4px 18px rgba(0, 0, 0, 0.35); }
	canvas { display: block; width: 100%; height: 100%; image-rendering: pixelated; }
	i { position: absolute; left: 50%; top: 50%; translate: -50% -50%; box-sizing: border-box; outline: 1.5px solid #fff; box-shadow: 0 0 0 2.5px rgba(0, 0, 0, 0.6); }
	b { display: inline-block; margin-top: 0.3rem; padding: 0.15rem 0.5rem; border-radius: 999px; background: var(--mp-btn-bg); color: var(--mp-btn-fg); font: 600 0.78rem var(--mono-font); }
</style>
