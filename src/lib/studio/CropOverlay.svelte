<script lang="ts">
	import { cropRectToPixels, dragCropRect, type CropHandle, type CropRect } from './crop';

	interface Props {
		/** Source image to crop (unrotated, unadjusted). */
		src: string;
		/** Source pixel size, for the size readout and ratio math. */
		srcW: number;
		srcH: number;
		/** Normalized crop rect (0..1), updated while dragging. */
		rect: CropRect;
		/** Normalized width/height ratio to keep, or null for free-form. */
		ratio: number | null;
		onChange: (rect: CropRect) => void;
	}

	let { src, srcW, srcH, rect, ratio, onChange }: Props = $props();

	let frame = $state<HTMLDivElement | undefined>();
	let drag: { handle: CropHandle; x: number; y: number; start: CropRect; id: number } | null = null;

	const HANDLES: CropHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
	const px = $derived(cropRectToPixels(rect, srcW, srcH));

	function down(e: PointerEvent, handle: CropHandle) {
		if (!frame || e.button > 0) return;
		e.preventDefault();
		e.stopPropagation();
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		drag = { handle, x: e.clientX, y: e.clientY, start: { ...rect }, id: e.pointerId };
	}

	function move(e: PointerEvent) {
		if (!drag || !frame || e.pointerId !== drag.id) return;
		const box = frame.getBoundingClientRect();
		const dx = (e.clientX - drag.x) / box.width;
		const dy = (e.clientY - drag.y) / box.height;
		onChange(dragCropRect(drag.start, drag.handle, dx, dy, ratio, Math.max(16 / srcW, 16 / srcH, 0.01)));
	}

	function up(e: PointerEvent) {
		if (drag && e.pointerId === drag.id) drag = null;
	}

	/** Arrow keys nudge the box (Shift = bigger steps). */
	function key(e: KeyboardEvent) {
		const step = e.shiftKey ? 0.05 : 0.005;
		const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
		if (!d) return;
		e.preventDefault();
		onChange(dragCropRect(rect, 'move', d[0], d[1], ratio));
	}
</script>

<div class="crop-frame" bind:this={frame}>
	<img {src} alt="crop source" draggable="false" />
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div
		class="crop-box"
		role="slider"
		aria-label="Crop area: drag to move, arrow keys to nudge"
		aria-valuetext="{px.w} by {px.h} pixels at {px.x}, {px.y}"
		aria-valuenow={px.x}
		tabindex="0"
		style:left="{rect.x * 100}%"
		style:top="{rect.y * 100}%"
		style:width="{rect.w * 100}%"
		style:height="{rect.h * 100}%"
		onpointerdown={(e) => down(e, 'move')}
		onpointermove={move}
		onpointerup={up}
		onpointercancel={up}
		onkeydown={key}
	>
		<span class="thirds v1"></span><span class="thirds v2"></span>
		<span class="thirds h1"></span><span class="thirds h2"></span>
		<span class="crop-size">{px.w} × {px.h}</span>
		{#each HANDLES as h}
			<span
				class="handle {h}"
				role="presentation"
				onpointerdown={(e) => down(e, h)}
				onpointermove={move}
				onpointerup={up}
				onpointercancel={up}
			></span>
		{/each}
	</div>
</div>

<style>
	.crop-frame {
		position: relative;
		display: inline-block;
		max-width: 100%;
		line-height: 0;
		overflow: hidden;
		touch-action: none;
		user-select: none;
	}
	.crop-frame img {
		display: block;
		max-width: 100%;
		max-height: min(75vh, 900px);
		pointer-events: none;
	}
	.crop-box {
		position: absolute;
		box-sizing: border-box;
		border: 1.5px solid #fff;
		/* Dim everything outside the crop. */
		box-shadow:
			0 0 0 1px rgba(0, 0, 0, 0.45),
			0 0 0 9999px rgba(0, 0, 0, 0.5);
		cursor: move;
		outline: none;
	}
	.crop-box:focus-visible {
		border-color: var(--mp-accent, #e64);
	}
	.thirds {
		position: absolute;
		background: rgba(255, 255, 255, 0.45);
		pointer-events: none;
	}
	.thirds.v1,
	.thirds.v2 {
		top: 0;
		bottom: 0;
		width: 1px;
	}
	.thirds.v1 {
		left: 33.333%;
	}
	.thirds.v2 {
		left: 66.666%;
	}
	.thirds.h1,
	.thirds.h2 {
		left: 0;
		right: 0;
		height: 1px;
	}
	.thirds.h1 {
		top: 33.333%;
	}
	.thirds.h2 {
		top: 66.666%;
	}
	.crop-size {
		position: absolute;
		left: 50%;
		top: 50%;
		transform: translate(-50%, -50%);
		padding: 0.15rem 0.4rem;
		border-radius: 4px;
		background: rgba(0, 0, 0, 0.55);
		color: #fff;
		font: 600 0.7rem/1.2 var(--ui-font, system-ui, sans-serif);
		white-space: nowrap;
		pointer-events: none;
	}
	.handle {
		position: absolute;
		width: 14px;
		height: 14px;
		margin: -7px 0 0 -7px;
		box-sizing: border-box;
		border: 2px solid #fff;
		border-radius: 3px;
		background: rgba(0, 0, 0, 0.35);
		touch-action: none;
	}
	/* Bigger invisible hit area for fingers. */
	.handle::after {
		content: '';
		position: absolute;
		inset: -10px;
	}
	.handle.nw { left: 0; top: 0; cursor: nwse-resize; }
	.handle.n { left: 50%; top: 0; cursor: ns-resize; }
	.handle.ne { left: 100%; top: 0; cursor: nesw-resize; }
	.handle.e { left: 100%; top: 50%; cursor: ew-resize; }
	.handle.se { left: 100%; top: 100%; cursor: nwse-resize; }
	.handle.s { left: 50%; top: 100%; cursor: ns-resize; }
	.handle.sw { left: 0; top: 100%; cursor: nesw-resize; }
	.handle.w { left: 0; top: 50%; cursor: ew-resize; }
</style>
