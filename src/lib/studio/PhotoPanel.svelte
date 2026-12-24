<script lang="ts">
	import { CROP_ASPECTS } from './adjustPhoto';
	import Check from './Check.svelte';
	import { PDF_HELP, PHOTO_HELP } from './controlHelp';
	import { fitToRatio, initialCropRect, normRatio } from './crop';
	import { estimateEncodedSize, findQualityForSize, formatEstimate, type SizeEstimate } from './estimateSize';
	import Field from './Field.svelte';
	import RotateFlip from './RotateFlip.svelte';
	import Slider from './Slider.svelte';
	import type { Studio } from './studio.svelte';

	let { s }: { s: Studio } = $props();
	const p = $derived(s.photo);
	const lossy = $derived(['jpg', 'webp', 'avif', 'pdf'].includes(p.format));

	// ---- How big it will be, measured again a moment after a setting changes ----
	let estimate = $state.raw<SizeEstimate | null>(null);
	let estimating = $state(false);
	$effect(() => {
		const { file, photoKey } = s;
		const { format, quality } = p;
		if (!file || s.isPdf || !lossy) {
			estimate = null;
			estimating = false;
			return;
		}
		let current = true;
		estimating = true;
		const timer = setTimeout(async () => {
			const c = await s.adjusted(file, photoKey).catch(() => null);
			const found = c && current ? await estimateEncodedSize(c, c.width, c.height, c.width, c.height, format, quality).catch(() => null) : null;
			if (!current) return;
			estimate = found;
			estimating = false;
		}, 300);
		return () => {
			current = false;
			clearTimeout(timer);
		};
	});

	let matching = $state(false);
	/** The highest quality that comes out no bigger than the original. */
	async function matchSize() {
		const { file } = s;
		if (!file || matching) return;
		matching = true;
		try {
			const c = await s.adjusted(file, s.photoKey);
			if (!c) throw new Error('could not decode this image');
			const m = await findQualityForSize(async (q) => (await estimateEncodedSize(c, c.width, c.height, c.width, c.height, p.format, q))?.bytes ?? null, file.size, 5, 100);
			if (!m) throw new Error(`no size estimate for ${p.format} in this browser`);
			p.quality = m.quality;
			s.message = !m.fits
				? 'still bigger than the original at 5%; downscale to shrink it further'
				: m.quality === 100
					? 'already no bigger than the original at 100%'
					: `quality ${m.quality}% keeps it at or under the original size`;
		} catch (e) {
			s.message = (e as Error).message;
		} finally {
			matching = false;
		}
	}

	// ---- Size and crop ----
	function setSize(side: 'width' | 'height', value: number) {
		p[side] = value;
		const { w, h } = s.media;
		if (!p.lockAspect || !w || !h || !(value > 0)) return;
		if (side === 'width') p.height = Math.round((value * h) / w);
		else p.width = Math.round((value * w) / h);
	}
	function toggleCrop() {
		if (!s.cropping) p.cropRect ??= initialCropRect(s.media.w, s.media.h, CROP_ASPECTS[p.cropAspect] ?? null);
		s.cropping = !s.cropping;
	}
	/** A box already drawn takes the new shape. */
	function reshapeCrop() {
		const ratio = CROP_ASPECTS[p.cropAspect];
		if (p.cropRect && ratio && s.media.w) p.cropRect = fitToRatio($state.snapshot(p.cropRect), normRatio(ratio, s.media.w, s.media.h));
	}
</script>

{#snippet size()}
	{#if estimate}
		<b class="q-est" class:dim={estimating} title={estimate.exact ? 'Exact output size' : 'Estimated from a downscaled sample'}>{formatEstimate(estimate, s.file?.size ?? 0)}</b>
	{:else if estimating}<b class="q-est dim">estimating…</b>{/if}
{/snippet}
{#snippet match()}
	{#if estimate || estimating}
		<button type="button" class="btn-xs" disabled={matching || !s.file} onclick={(e) => (e.preventDefault(), matchSize())} title="Set quality to the highest value that keeps the output no bigger than the original">{matching ? '…' : '±0%'}</button>
	{/if}
{/snippet}

<div class="panel-head">
	<span>{s.isPdf ? 'pdf → image / document parameters' : 'photo / pdf parameters'}</span>
	<button type="button" class="btn-link" onclick={() => s.reset()}>reset</button>
</div>

<div class="ctrl-grid">
	<Field label="output format" help={PHOTO_HELP.format}>
		<select bind:value={p.format}>
			<option value="png">png (lossless image)</option>
			<option value="jpg">jpg (photo)</option>
			<option value="webp">webp</option>
			<option value="avif">avif</option>
			<option value="pdf">pdf (document)</option>
			<option value="ico">ico (favicon)</option>
			<option value="bmp">bmp</option>
			<option value="tiff">tiff</option>
		</select>
	</Field>
	<Slider name="quality" unit="%" help={PHOTO_HELP.quality} bind:value={p.quality} min={5} max={100} base={88} note={size} beside={match} />

	{#if s.isPdf}
		<Field label="pdf pages to convert" about="pdf pages" help={PDF_HELP.pages}>
			<select bind:value={s.pdf.pages}>
				<option value="all">all pages ({s.pages.count || 'all'} images)</option>
				<option value="current">current page only (p.{s.pages.at})</option>
				<option value="stitch">stitch vertically (1 tall image)</option>
				<option value="stitch-h">stitch side by side (1 wide image)</option>
				<option value="range">custom range (e.g. 1-3, 5)</option>
			</select>
		</Field>
		<Field label="pdf render dpi" help={PDF_HELP.dpi}>
			<select bind:value={s.pdf.dpi} onchange={() => s.showPage(s.pages.at)}>
				<option value={120}>120 dpi (compact)</option>
				<option value={150}>150 dpi (standard)</option>
				<option value={200}>200 dpi (sharp)</option>
				<option value={300}>300 dpi (print / ocr)</option>
			</select>
		</Field>
		{#if s.pdf.pages === 'range'}
			<Field label="page range (1..{s.pages.count || 'N'})" about="page range" help={PDF_HELP.range} wide>
				<input type="text" placeholder="e.g. 1-3, 5" bind:value={s.pdf.range} />
			</Field>
		{/if}
	{/if}

	{#if p.format === 'pdf'}
		<Field label="pdf page size" help={PDF_HELP.pageSize}>
			<select bind:value={s.pdf.layout}>
				<option value="fit">fit to image (exact px)</option>
				<option value="letter">us letter (8.5 × 11 in)</option>
				<option value="a4">a4 (210 × 297 mm)</option>
			</select>
		</Field>
		{#if s.files.length > 1}
			<div class="field merge"><Check label="merge all {s.files.length} files into 1 pdf" help={PDF_HELP.merge} bind:checked={s.pdf.merge} /></div>
		{/if}
	{/if}

	<Field label="downscale %" about="downscale" help={PHOTO_HELP.scale}>
		<select bind:value={p.scalePct}>
			<option value={100}>100% (original)</option>
			{#each [75, 50, 33, 25, 10] as pct (pct)}<option value={pct}>{pct}%</option>{/each}
		</select>
	</Field>
	<Field label="max edge px" about="max edge" help={PHOTO_HELP.maxEdge}>
		<select bind:value={p.maxDim}>
			<option value={0}>none</option>
			<option value={3840}>3840px (4k)</option>
			<option value={2560}>2560px (2k)</option>
			<option value={1920}>1920px (1080p)</option>
			<option value={1280}>1280px (720p)</option>
			<option value={800}>800px</option>
			<option value={512}>512px</option>
			<option value={256}>256px</option>
		</select>
	</Field>
	<Field label="width (px)" about="width" help={PHOTO_HELP.width}>
		<input type="number" min="0" value={p.width} oninput={(e) => setSize('width', e.currentTarget.valueAsNumber || 0)} />
	</Field>
	<Field label="height (px)" about="height" help={PHOTO_HELP.height}>
		<input type="number" min="0" value={p.height} oninput={(e) => setSize('height', e.currentTarget.valueAsNumber || 0)} />
	</Field>

	<Field label="aspect crop" help={PHOTO_HELP.crop} group>
		<div class="row crop-row">
			<select bind:value={p.cropAspect} onchange={reshapeCrop} aria-label="aspect crop">
				<option value="free">free (no crop)</option>
				<option value="1:1">1:1 square</option>
				<option value="16:9">16:9 widescreen</option>
				<option value="9:16">9:16 vertical</option>
				<option value="4:3">4:3 standard</option>
				<option value="3:2">3:2 photo</option>
				<option value="a4">a4 / letter</option>
			</select>
			<button type="button" class="btn-xs" class:on={s.cropping || !!p.cropRect} disabled={!s.file || s.isPdf || !s.media.w} onclick={toggleCrop} title={PHOTO_HELP.cropBox}>
				{s.cropping ? 'done' : p.cropRect ? '✂ edit' : '✂ draw'}
			</button>
		</div>
	</Field>
	<RotateFlip help={PHOTO_HELP.rotate} of={p} />

	<Slider name="fine angle" unit="°" help={PHOTO_HELP.fineAngle} bind:value={p.fineAngle} min={-45} max={45} step={0.5} base={0} />
	<Slider name="brightness" help={PHOTO_HELP.brightness} bind:value={p.brightness} min={0.2} max={2} step={0.05} base={1} />
	<Slider name="contrast" help={PHOTO_HELP.contrast} bind:value={p.contrast} min={0.2} max={2.5} step={0.05} base={1} />
	<Slider name="saturation" help={PHOTO_HELP.saturation} bind:value={p.saturation} min={0} max={2.5} step={0.05} base={1} />
	<Slider name="sharpness" help={PHOTO_HELP.sharpness} bind:value={p.sharpness} min={0} max={3} step={0.1} base={1} />
	<Slider name="blur" unit="px" help={PHOTO_HELP.blur} bind:value={p.blurPx} min={0} max={20} step={0.5} base={0} />
</div>

<div class="toggles-row">
	<Check label="lock aspect" help={PHOTO_HELP.lockAspect} bind:checked={p.lockAspect} />
	<Check label="lock size" help={PHOTO_HELP.lockSize} bind:checked={p.lockSize} />
	<Check label="strip exif" help={PHOTO_HELP.stripExif} bind:checked={p.stripExif} />
	<Check label="grayscale" help={PHOTO_HELP.grayscale} bind:checked={p.grayscale} />
	<Check label="invert" help={PHOTO_HELP.invert} bind:checked={p.invert} />
	<Check label="sepia" help={PHOTO_HELP.sepia} bind:checked={p.sepia} />
	<Check label="auto-level" help={PHOTO_HELP.autoLevel} bind:checked={p.autocontrast} />
	<Check label="doc scan" help={PHOTO_HELP.docScan} bind:checked={p.docScan} />
	<Check label="ocr ({s.onRig ? 'on the rig, with LaTeX' : 'browser tesseract'})" help={PHOTO_HELP.ocr} bind:checked={p.ocr} />
</div>
{#if p.ocr && s.onRig}<input type="text" placeholder="what it's about, to help with reading (optional)" bind:value={p.ocrHint} />{/if}

<style>
	.q-est { font-weight: 600; color: var(--mp-text); white-space: nowrap; transition: opacity 0.15s; }
	.q-est.dim { opacity: 0.5; }
	.crop-row select { flex: 1; min-width: 0; }
	.merge { justify-content: flex-end; padding-bottom: 0.3rem; }
</style>
