<script lang="ts">
	/** The photo as it will be saved: the real result of every setting, made small enough to show. */
	import { onDestroy } from 'svelte';
	import { CROP_ASPECTS } from './adjustPhoto';
	import { normRatio } from './crop';
	import CropOverlay from './CropOverlay.svelte';
	import { flattensAlpha, newCanvas, toBlob } from './encodeImage';
	import type { Studio } from './studio.svelte';

	let { s }: { s: Studio } = $props();
	const LONGEST = 1600;

	let shown = $state.raw<{ url: string; w: number; h: number } | null>(null);
	let working = $state(false);
	function show(next: typeof shown) {
		if (shown) URL.revokeObjectURL(shown.url);
		shown = next;
	}
	onDestroy(() => show(null));

	$effect(() => {
		const { file, photoKey } = s;
		if (!file || s.isPdf) {
			show(null);
			return;
		}
		let current = true;
		working = true;
		const timer = setTimeout(async () => {
			try {
				const out = await s.adjusted(file, photoKey);
				if (!current) return;
				if (!out) return show(null);
				const k = Math.min(1, LONGEST / Math.max(out.width, out.height));
				const { canvas, ctx } = newCanvas(Math.max(1, Math.round(out.width * k)), Math.max(1, Math.round(out.height * k)));
				ctx.imageSmoothingQuality = 'high';
				ctx.drawImage(out, 0, 0, canvas.width, canvas.height);
				const blob = await toBlob(canvas, 'image/png');
				if (current && blob) show({ url: URL.createObjectURL(blob), w: out.width, h: out.height });
			} catch {
				if (current) show(null);
			} finally {
				if (current) working = false;
			}
		}, 250);
		return () => {
			current = false;
			clearTimeout(timer);
		};
	});

	const ratio = $derived(CROP_ASPECTS[s.photo.cropAspect] && s.media.w ? normRatio(CROP_ASPECTS[s.photo.cropAspect], s.media.w, s.media.h) : null);
</script>

{#if s.pages.loading && !s.preview}
	<span class="muted">rendering pdf preview...</span>
{:else if s.cropping && s.photo.cropRect && s.preview}
	<CropOverlay src={s.preview} srcW={s.media.w} srcH={s.media.h} rect={s.photo.cropRect} {ratio} onChange={(r) => (s.photo.cropRect = r)} />
	<div class="stage-bar">
		<span class="muted">drag the corners, edges or the box; arrow keys nudge</span>
		<button type="button" class="btn-xs" onclick={() => ((s.photo.cropRect = null), (s.cropping = false))}>clear crop</button>
		<button type="button" class="btn-xs on" onclick={() => (s.cropping = false)}>done</button>
	</div>
{:else if s.preview}
	<img src={shown?.url ?? s.preview} alt="What you'll get" class="stage-media checker" class:dim={working && !s.isPdf} />
	{#if shown}
		<div class="stage-bar">
			<span class="muted">export {shown.w}×{shown.h} · {flattensAlpha(s.photo.format) ? `${s.photo.format} has no transparency, so empty areas export white` : 'checkerboard = transparent in the export'}</span>
		</div>
	{/if}
{/if}
{#if s.isPdf && s.pages.count}
	<div class="stage-bar">
		<span class="muted">pdf page {s.pages.at} / {s.pages.count} ({s.pdf.dpi} dpi)</span>
		{#if s.pages.count > 1}
			<button type="button" class="btn-xs" disabled={s.pages.at <= 1 || s.pages.loading} onclick={() => s.showPage(s.pages.at - 1)}>◀ prev</button>
			<button type="button" class="btn-xs" disabled={s.pages.at >= s.pages.count || s.pages.loading} onclick={() => s.showPage(s.pages.at + 1)}>next ▶</button>
		{/if}
	</div>
{/if}

<style>
	.dim { opacity: 0.6; }
	/* Grey and white squares, so what stays see-through is visible. */
	.checker { background: repeating-conic-gradient(#d4d4d4 0 25%, #fff 0 50%) 0 0 / 16px 16px; box-shadow: 0 0 0 1px var(--mp-border-strong); }
</style>
