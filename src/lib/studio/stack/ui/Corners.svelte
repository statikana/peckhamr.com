<script lang="ts">
	/** The four corners of a page, each dragged to where it is on the picture. A lens shows what's under the finger. */
	import { isPage } from '../actions/straighten.ts';
	import type { Spot } from '../pixels/turn.ts';
	import { arrow, follow } from './frame.ts';
	import type { Part } from './parts.ts';

	let { part }: { part: Part } = $props();
	const corners = $derived(part.step.values.corners as Spot[]);
	const NAMES = ['Top left', 'Top right', 'Bottom right', 'Bottom left'];
	const SEEN = 41;
	let held = $state(-1);
	let lens = $state<HTMLCanvasElement>();

	$effect(() => {
		const ctx = lens?.getContext('2d');
		const seen = held >= 0 && part.stage.around(corners[held], SEEN);
		if (ctx && seen) ctx.putImageData(seen, 0, 0);
	});
	const put = (i: number, to: Spot, more: boolean) => part.set({ corners: corners.with(i, { x: Math.min(1, Math.max(0, to.x)), y: Math.min(1, Math.max(0, to.y)) }) }, more);

	function grab(e: PointerEvent & { currentTarget: HTMLElement }, i: number) {
		const start = corners[i];
		held = i;
		follow(e, part.stage.view, (x, y) => put(i, { x: start.x + x, y: start.y + y }, true), () => ((held = -1), part.set({ corners })));
	}
	function key(e: KeyboardEvent, i: number) {
		const by = arrow(e, part.size);
		if (by) put(i, { x: corners[i].x + by.x, y: corners[i].y + by.y }, true);
	}
</script>

<svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true" class:wrong={!isPage(corners)}>
	{#each ['dark', 'light'] as tone (tone)}<polygon class={tone} points={corners.map((c) => `${c.x},${c.y}`).join(' ')} />{/each}
</svg>
{#each corners as c, i (i)}
	<button type="button" class:held={held === i} style:left="{c.x * 100}%" style:top="{c.y * 100}%" aria-label="{NAMES[i]} corner: arrow keys move it" onpointerdown={(e) => grab(e, i)} onkeydown={(e) => key(e, i)}></button>
{/each}
{#if held >= 0}
	<!-- On the other side from the finger, so it's never under it. -->
	<div class="lens" style:left={corners[held].x < 0.5 ? 'auto' : '0'} style:right={corners[held].x < 0.5 ? '0' : 'auto'}><canvas bind:this={lens} width={SEEN} height={SEEN}></canvas></div>
{/if}

<style>
	svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; }
	polygon { fill: none; vector-effect: non-scaling-stroke; }
	.dark { stroke: rgba(0, 0, 0, 0.6); stroke-width: 4; }
	.light { stroke: #fff; stroke-width: 2; }
	.wrong .light { stroke: #ff6188; }
	button { position: absolute; width: 48px; height: 48px; padding: 0; border: 0; translate: -50% -50%; background: none; cursor: grab; touch-action: none; }
	button::after { content: ''; position: absolute; inset: 0; margin: auto; width: 16px; height: 16px; border: 2.5px solid #fff; border-radius: 50%; box-shadow: 0 0 0 1.5px rgba(0, 0, 0, 0.5), inset 0 0 0 1.5px rgba(0, 0, 0, 0.5); }
	button.held::after { opacity: 0.4; }
	.lens { position: absolute; top: 0; width: 104px; height: 104px; margin: 6px; overflow: hidden; border: 3px solid #fff; border-radius: 50%; box-shadow: 0 2px 14px rgba(0, 0, 0, 0.45); pointer-events: none; }
	canvas { width: 100%; height: 100%; image-rendering: pixelated; }
	.lens::after { content: ''; position: absolute; inset: 0; background: linear-gradient(#ff6188, #ff6188) center / 1.5px 26px no-repeat, linear-gradient(#ff6188, #ff6188) center / 26px 1.5px no-repeat; }
</style>
