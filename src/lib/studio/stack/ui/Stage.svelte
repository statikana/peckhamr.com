<script lang="ts">
	/**
	 * The picture. It's drawn on one canvas made of the screen's own pixels, so every zoom costs the same
	 * and nothing is larger than the screen. A tool's part goes over it, in a box exactly as big as the picture.
	 */
	import type { Snippet } from 'svelte';
	import Picker from './Picker.svelte';
	import type { Stage } from './stage.svelte.ts';
	import { fingers } from './view.svelte.ts';

	let { stage, over }: { stage: Stage; over?: Snippet } = $props();
	const view = $derived(stage.view);
	let canvas = $state<HTMLCanvasElement>();
	let last = 0;

	const measure = () => void (view.dense = Math.min(3, devicePixelRatio || 1));
	$effect(measure);
	$effect.pre(() => {
		const { shown } = stage.engine;
		if (shown) view.take(shown.w, shown.h);
	});
	$effect(() => {
		const ctx = canvas?.getContext('2d');
		const { shown } = stage.engine;
		const paint = stage.holding || stage.picking ? null : stage.paint;
		const { left, top, wide, high, dense, stageW, stageH } = view;
		if (!ctx || !stageW) return;
		const frame = requestAnimationFrame(() => {
			const [w, h] = [Math.round(stageW * dense), Math.round(stageH * dense)];
			// Setting a canvas's size empties it, also when it's the same.
			if (ctx.canvas.width !== w || ctx.canvas.height !== h) Object.assign(ctx.canvas, { width: w, height: h });
			else ctx.clearRect(0, 0, w, h);
			if (!shown?.picture.width) return;
			const box = [Math.round(left * dense), Math.round(top * dense), Math.max(1, Math.round(wide * dense)), Math.max(1, Math.round(high * dense))] as const;
			const pattern = squares(ctx, dense);
			const draw = (to: CanvasRenderingContext2D) => {
				to.fillStyle = pattern;
				to.fillRect(...box);
				// Close up, one sees the pixels.
				to.imageSmoothingEnabled = box[2] < shown.picture.width * 3 || shown.picture.width < shown.w;
				to.imageSmoothingQuality = 'high';
				to.drawImage(shown.picture, ...box);
			};
			if (paint) paint(ctx, { shown, box, draw, squares: pattern });
			else draw(ctx);
		});
		return () => cancelAnimationFrame(frame);
	});

	/** What see-through looks like. */
	let board: { dense: number; dark: boolean; pattern: CanvasPattern } | undefined;
	function squares(ctx: CanvasRenderingContext2D, dense: number): CanvasPattern {
		const dark = document.documentElement.dataset.theme === 'dark';
		if (board?.dense !== dense || board.dark !== dark) {
			const side = Math.round(8 * dense);
			const tile = Object.assign(document.createElement('canvas'), { width: side * 2, height: side * 2 });
			const t = tile.getContext('2d')!;
			t.fillStyle = dark ? '#6d696e' : '#ffffff';
			t.fillRect(0, 0, side * 2, side * 2);
			t.fillStyle = dark ? '#5b575c' : '#dcd7d4';
			t.fillRect(0, 0, side, side);
			t.fillRect(side, side, side, side);
			board = { dense, dark, pattern: ctx.createPattern(tile, 'repeat')! };
		}
		return board.pattern;
	}

	/** Twice in a row: close up and back. */
	function tap(x: number, y: number) {
		const now = performance.now();
		if (now - last > 320) return void (last = now);
		last = 0;
		if (view.zoom > 1.05) view.all();
		else if (view.percent < 95) view.actual(x, y);
		else view.zoomBy(3, x, y);
	}
</script>

<svelte:window onresize={measure} />

<div
	class="stage"
	bind:clientWidth={view.stageW}
	bind:clientHeight={view.stageH}
	style:cursor={stage.tool?.cursor ?? (view.zoom > 1.01 ? 'grab' : 'default')}
	{@attach fingers(view, () => stage.tool, { tap, hold: (on) => (stage.holding = on) })}
>
	<canvas bind:this={canvas}></canvas>
	{#if over && !stage.holding && !stage.picking}
		<div class="over" style:left="{view.left}px" style:top="{view.top}px" style:width="{view.wide}px" style:height="{view.high}px">{@render over()}</div>
	{/if}
	<Picker {stage} />
</div>

<style>
	.stage { position: relative; overflow: hidden; touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
	canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
	.over { position: absolute; }
</style>
