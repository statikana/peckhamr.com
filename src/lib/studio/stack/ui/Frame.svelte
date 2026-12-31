<script lang="ts">
	/** A box on the picture with its handles: for cropping, and for the part a step is limited to. */
	import type { CropRect } from '../../crop.ts';
	import type { Snippet } from 'svelte';
	import { arrow, dragged, follow, HANDLES, NAMES } from './frame.ts';
	import type { Stage } from './stage.svelte.ts';

	interface Props {
		rect: CropRect;
		/** Its shape, in parts of the picture; null for any. */
		ratio?: number | null;
		size: { w: number; h: number };
		stage: Stage;
		set(rect: CropRect, more: boolean): void;
		children?: Snippet;
	}
	let { rect, ratio = null, size, stage, set, children }: Props = $props();

	const grab = (e: PointerEvent & { currentTarget: HTMLElement }, handle: (typeof HANDLES)[number]) => {
		const start = rect;
		follow(e, stage.view, (x, y) => set(dragged(start, handle, x, y, ratio), true), () => set(rect, false));
	};
	function key(e: KeyboardEvent, handle: (typeof HANDLES)[number]) {
		const by = arrow(e, size);
		if (by) set(dragged(rect, handle, by.x, by.y, ratio), true);
	}
</script>

<div class="frame" style:left="{rect.x * 100}%" style:top="{rect.y * 100}%" style:width="{rect.w * 100}%" style:height="{rect.h * 100}%">
	{@render children?.()}
	<button type="button" class="move" aria-label="{NAMES.move}: arrow keys move it" onpointerdown={(e) => grab(e, 'move')} onkeydown={(e) => key(e, 'move')}></button>
	{#each HANDLES as h (h)}<button type="button" class="h {h}" class:corner={h.length === 2} aria-label="{NAMES[h]}: arrow keys move it" onpointerdown={(e) => grab(e, h)} onkeydown={(e) => key(e, h)}></button>{/each}
</div>

<style>
	.frame { position: absolute; outline: 1.5px solid #fff; box-shadow: 0 0 0 2.5px rgba(0, 0, 0, 0.35); }
	button { position: absolute; padding: 0; border: 0; background: none; touch-action: none; }
	.move { inset: 0; width: 100%; height: 100%; cursor: move; }
	/* 44 to touch, much less to see. */
	.h { width: 44px; height: 44px; translate: -50% -50%; }
	.h::after { content: ''; position: absolute; inset: 0; margin: auto; width: 14px; height: 14px; border-radius: 50%; background: #fff; box-shadow: 0 0 0 1.5px rgba(0, 0, 0, 0.45); }
	.h:not(.corner)::after { width: 26px; height: 6px; border-radius: 3px; }
	.e::after, .w::after { rotate: 90deg; }
	.n, .s { left: 50%; cursor: ns-resize; }
	.e, .w { top: 50%; cursor: ew-resize; }
	.n, .nw, .ne { top: 0; }
	.s, .sw, .se { top: 100%; }
	.w, .nw, .sw { left: 0; }
	.e, .ne, .se { left: 100%; }
	.nw, .se { cursor: nwse-resize; }
	.ne, .sw { cursor: nesw-resize; }
</style>
