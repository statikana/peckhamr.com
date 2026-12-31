<script lang="ts">
	/** Darker around what stays after a crop. */
	import type { CropRect } from '../../crop.ts';

	let { rect }: { rect: CropRect } = $props();
</script>

<div style:--x="{rect.x * 100}%" style:--y="{rect.y * 100}%" style:--r="{(rect.x + rect.w) * 100}%" style:--b="{(rect.y + rect.h) * 100}%"></div>

<style>
	div { position: absolute; inset: 0; background: rgba(0, 0, 0, 0.55); pointer-events: none; clip-path: polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, var(--x) var(--y), var(--r) var(--y), var(--r) var(--b), var(--x) var(--b), var(--x) var(--y)); }
</style>
