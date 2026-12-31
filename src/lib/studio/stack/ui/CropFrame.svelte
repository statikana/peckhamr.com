<script lang="ts">
	/** The frame for cropping: dragged by its corners, its sides or as a whole, or moved with the arrow keys. */
	import { dragCropRect, normRatio, type CropHandle, type CropRect } from '../../crop.ts';
	import { RATIOS } from '../actions/crop.ts';
	import type { Part } from './parts.ts';

	let { part }: { part: Part } = $props();
	const rect = $derived(part.step.values.rect as CropRect);
	const HANDLES: CropHandle[] = ['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se'];
	const ratio = $derived.by(() => {
		const r = RATIOS[part.step.values.ratio as string];
		return r ? normRatio(r, part.size.w, part.size.h) : null;
	});

	function drag(e: PointerEvent & { currentTarget: HTMLElement }, handle: CropHandle) {
		if (e.button) return;
		// The stage would move the picture. A second finger still gets there.
		e.stopPropagation();
		e.preventDefault();
		const [el, start, x, y] = [e.currentTarget, rect, e.clientX, e.clientY];
		el.setPointerCapture(e.pointerId);
		el.focus({ preventScroll: true });
		const move = (m: PointerEvent) => {
			const { wide, high } = part.stage.view;
			part.set({ rect: dragCropRect(start, handle, (m.clientX - x) / wide, (m.clientY - y) / high, ratio, 0.01) }, true);
		};
		el.addEventListener('pointermove', move);
		el.addEventListener('lostpointercapture', () => (el.removeEventListener('pointermove', move), part.set({ rect })), { once: true });
	}
	/** By a pixel of the picture, or ten with Shift. */
	function key(e: KeyboardEvent, handle: CropHandle) {
		const [x, y] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key] ?? [0, 0];
		if (!x && !y) return;
		e.preventDefault();
		const by = e.shiftKey ? 10 : 1;
		part.set({ rect: dragCropRect(rect, handle, (x * by) / part.size.w, (y * by) / part.size.h, ratio, 0.01) }, true);
	}
	const NAMES: Record<CropHandle, string> = { move: 'The frame', n: 'Top', s: 'Bottom', e: 'Right side', w: 'Left side', nw: 'Top left', ne: 'Top right', sw: 'Bottom left', se: 'Bottom right' };
</script>

<div class="dim" style:--x="{rect.x * 100}%" style:--y="{rect.y * 100}%" style:--r="{(rect.x + rect.w) * 100}%" style:--b="{(rect.y + rect.h) * 100}%"></div>
<div class="frame" style:left="{rect.x * 100}%" style:top="{rect.y * 100}%" style:width="{rect.w * 100}%" style:height="{rect.h * 100}%">
	<button type="button" class="move" aria-label="{NAMES.move}: arrow keys move it" onpointerdown={(e) => drag(e, 'move')} onkeydown={(e) => key(e, 'move')}></button>
	{#each HANDLES as h (h)}<button type="button" class="h {h}" class:corner={h.length === 2} aria-label="{NAMES[h]}: arrow keys move it" onpointerdown={(e) => drag(e, h)} onkeydown={(e) => key(e, h)}></button>{/each}
</div>

<style>
	.dim { position: absolute; inset: 0; background: rgba(0, 0, 0, 0.55); pointer-events: none; clip-path: polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, var(--x) var(--y), var(--r) var(--y), var(--r) var(--b), var(--x) var(--b), var(--x) var(--y)); }
	.frame { position: absolute; outline: 1.5px solid #fff; box-shadow: 0 0 0 2.5px rgba(0, 0, 0, 0.35); }
	button { position: absolute; padding: 0; border: 0; background: none; touch-action: none; }
	/* In thirds, to place things by. */
	.move { inset: 0; width: 100%; height: 100%; cursor: move; background: linear-gradient(90deg, transparent calc(33.33% - 0.5px), rgba(255, 255, 255, 0.45) 0 calc(33.33% + 0.5px), transparent 0 calc(66.66% - 0.5px), rgba(255, 255, 255, 0.45) 0 calc(66.66% + 0.5px), transparent 0), linear-gradient(transparent calc(33.33% - 0.5px), rgba(255, 255, 255, 0.45) 0 calc(33.33% + 0.5px), transparent 0 calc(66.66% - 0.5px), rgba(255, 255, 255, 0.45) 0 calc(66.66% + 0.5px), transparent 0); }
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
