<script lang="ts">
	import { onDestroy } from 'svelte';
	import {
		DEFAULT_IMAGE_QUALITY,
		LOSSY_IMAGE_TARGETS,
		TEXT_TARGETS,
		convertMediaFile,
		convertTargetsFor,
		convertedName,
		mediaKindOf,
		textTargetsFor
	} from '../studio/convertFile';
	import { AUDIO_ONLY_FORMATS } from '../studio/browserEngine';
	import { estimateEncodedSize, findQualityForSize, formatEstimate, type SizeEstimate } from '../studio/estimateSize';

	interface SourceFile {
		id: string;
		name: string;
		mime_type: string;
		size_bytes: number;
		folder_id: string;
	}

	interface Props {
		file: SourceFile;
		/** Names already in the destination folder, to avoid duplicate names. */
		siblingNames: string[];
		onClose: () => void;
		onSaved: (name: string) => void | Promise<void>;
		/** Called after extracted text was stored for search. */
		onIndexed?: (fileId: string) => void;
		/** Set when the rig is taking jobs: video and audio go there, straight from its own disk. */
		onrig?: (format: string, options: Record<string, string>) => void;
	}

	let { file, siblingNames, onClose, onSaved, onIndexed, onrig }: Props = $props();

	const kind = $derived(mediaKindOf(file.mime_type, file.name));
	const targets = $derived(convertTargetsFor(file.mime_type, file.name));
	const textTargets = $derived(textTargetsFor(file.mime_type, file.name));
	const mediaHref = $derived(
		`/studio/?cosmo=${encodeURIComponent(file.id)}${file.folder_id ? `&folder=${encodeURIComponent(file.folder_id)}` : ''}`
	);

	function textLabel(t: string): string {
		if (kind === 'image') return 'Text (OCR)';
		return t === 'txt' ? 'Transcript' : `Subtitles ${t.toUpperCase()}`;
	}

	let target = $state('');
	let quality = $state(DEFAULT_IMAGE_QUALITY);
	let maxEdge = $state(0);
	let resolution = $state('');
	let bitrate = $state('192k');
	let pageLayout = $state<'fit' | 'letter' | 'a4'>('fit');

	let busy = $state(false);
	let saving = $state(false);
	let progressPct = $state(0);
	let progressLabel = $state('');
	let error = $state('');
	let result = $state<{ blob: Blob; name: string; url: string; text?: string } | null>(null);
	let copied = $state(false);

	$effect(() => {
		if (!target && targets.length) target = defaultTarget();
	});

	function defaultTarget(): string {
		const pref = kind === 'image' ? 'jpg' : kind === 'audio' ? 'mp3' : 'mp4';
		return targets.includes(pref) ? pref : targets[0];
	}

	const isText = $derived(TEXT_TARGETS.has(target));
	const isAudioOut = $derived(!isText && (kind === 'audio' || AUDIO_ONLY_FORMATS.has(target)));
	const showQuality = $derived(kind === 'image' && LOSSY_IMAGE_TARGETS.has(target));
	const showMaxEdge = $derived(kind === 'image' && !isText && target !== 'ico');
	const showPageSize = $derived(kind === 'image' && target === 'pdf');
	const showResolution = $derived(kind === 'video' && !isText && !isAudioOut);
	const showBitrate = $derived(isAudioOut && !['wav', 'flac'].includes(target));
	const rig = $derived(kind !== 'image' && onrig);
	const engineNote = $derived(
		rig ? `The rig does this, and the result appears next to the file. ${isText && target !== 'txt' ? 'Keep Cosmo open until it’s done.' : 'You can close the page meanwhile.'}` : isText
			? kind === 'image'
				? 'Reads text with Tesseract OCR in your browser (English).'
				: 'Transcribes with Whisper tiny in your browser (English). The model downloads once; expect roughly real time or slower on phones.'
			: kind !== 'image'
				? 'Runs in your browser with ffmpeg.wasm (about 31 MB, downloaded once). Long videos can take a while, and phones may run out of memory on big files.'
				: ''
	);

	// The source is downloaded once and shared by the size estimate and the conversion.
	let sourcePromise: Promise<File> | null = null;
	function getSource(): Promise<File> {
		sourcePromise ??= (async () => {
			const res = await fetch(`/cosmo/api?action=download&id=${encodeURIComponent(file.id)}`);
			if (!res.ok) throw new Error(`Could not read ${file.name} (${res.status})`);
			return new File([await res.blob()], file.name, { type: file.mime_type });
		})();
		sourcePromise.catch(() => (sourcePromise = null));
		return sourcePromise;
	}

	let bitmapPromise: Promise<ImageBitmap | null> | null = null;
	function getBitmap(): Promise<ImageBitmap | null> {
		bitmapPromise ??= getSource()
			.then((f) => createImageBitmap(f, { imageOrientation: 'from-image' }))
			.catch(() => null);
		return bitmapPromise;
	}

	/** Output dimensions for the current size cap. */
	function outputSize(bmp: ImageBitmap, edge: number): { w: number; h: number } {
		let w = bmp.width;
		let h = bmp.height;
		if (edge > 0 && Math.max(w, h) > edge) {
			const k = edge / Math.max(w, h);
			w = Math.max(1, Math.round(w * k));
			h = Math.max(1, Math.round(h * k));
		}
		return { w, h };
	}

	let matchingSize = $state(false);
	let matchNote = $state('');

	/** Highest quality (slider range) whose output is no bigger than the original file. */
	async function matchOriginalSize() {
		if (matchingSize) return;
		matchingSize = true;
		matchNote = '';
		try {
			const bmp = await getBitmap();
			if (!bmp) throw new Error('Could not decode this image here.');
			const { w, h } = outputSize(bmp, maxEdge);
			const t = target;
			const m = await findQualityForSize(
				async (q) => (await estimateEncodedSize(bmp, bmp.width, bmp.height, w, h, t, q))?.bytes ?? null,
				file.size_bytes,
				40,
				100
			);
			if (!m) throw new Error(`No size estimate for ${t.toUpperCase()} in this browser.`);
			quality = m.quality;
			clearResult();
			if (!m.fits) matchNote = 'Still bigger than the original at 40%. Pick a smaller size to shrink it further.';
			else if (m.quality === 100) matchNote = 'Already no bigger than the original at 100%.';
		} catch (e: any) {
			matchNote = e?.message || 'Could not match the original size.';
		} finally {
			matchingSize = false;
		}
	}

	let estimate = $state<SizeEstimate | null>(null);
	let estimating = $state(false);
	let estimateGen = 0;

	// Re-estimate when the lossy target, quality or size changes (debounced; stale runs dropped).
	$effect(() => {
		const t = target;
		const q = quality;
		const edge = maxEdge;
		if (!showQuality) {
			estimate = null;
			return;
		}
		const gen = ++estimateGen;
		estimating = true;
		const timer = setTimeout(async () => {
			const bmp = await getBitmap();
			if (gen !== estimateGen) return;
			const { w, h } = bmp ? outputSize(bmp, edge) : { w: 0, h: 0 };
			const est = bmp ? await estimateEncodedSize(bmp, bmp.width, bmp.height, w, h, t, q).catch(() => null) : null;
			if (gen !== estimateGen) return;
			estimate = est;
			estimating = false;
		}, 220);
		return () => clearTimeout(timer);
	});

	function fmtBytes(b: number): string {
		if (!b || b <= 0) return '0 B';
		if (b < 1024) return `${b} B`;
		if (b < 1024 ** 2) return `${(b / 1024).toFixed(1)} KB`;
		if (b < 1024 ** 3) return `${(b / 1024 ** 2).toFixed(1)} MB`;
		return `${(b / 1024 ** 3).toFixed(2)} GB`;
	}

	function clearResult() {
		if (result) URL.revokeObjectURL(result.url);
		result = null;
	}

	function pick(t: string) {
		if (busy) return;
		matchNote = '';
		target = t;
		error = '';
		clearResult();
	}

	async function run() {
		if (!target || busy) return;
		if (rig) {
			rig(target, { ...(showResolution && resolution ? { resolution } : {}), ...(showBitrate ? { bitrate } : {}) });
			return onClose();
		}
		busy = true;
		error = '';
		clearResult();
		progressPct = 2;
		progressLabel = 'downloading from Drive...';
		try {
			const src = await getSource();
			const blob = await convertMediaFile(
				src,
				{ target, quality, maxEdge, resolution, bitrate, pageLayout },
				(pct, label) => {
					progressPct = pct;
					progressLabel = label;
				}
			);
			const name = convertedName(file.name, target, siblingNames);
			const text = isText ? await blob.text() : undefined;
			result = { blob, name, url: URL.createObjectURL(blob), text };
			// Plain OCR / transcript text doubles as the file's search index (subtitle formats carry timestamps).
			if (text && target === 'txt') void indexText(text);
		} catch (e: any) {
			error = e?.message || 'Conversion failed';
		} finally {
			busy = false;
		}
	}

	async function saveToDrive() {
		if (!result || saving) return;
		saving = true;
		error = '';
		try {
			const form = new FormData();
			form.append('file', result.blob, result.name);
			if (file.folder_id) form.append('folder_id', file.folder_id);
			form.append('source_device', 'convert');
			form.append('description', isText ? `Text from ${file.name}` : `Converted from ${file.name}`);
			const res = await fetch('/cosmo/api', { method: 'POST', body: form });
			const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
			if (!data.ok) throw new Error(data.error || `Upload failed (${res.status})`);
			const name = result.name;
			close(true);
			await onSaved(name);
		} catch (e: any) {
			error = e?.message || 'Upload failed';
		} finally {
			saving = false;
		}
	}

	async function indexText(text: string) {
		try {
			const res = await fetch('/cosmo/api', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					action: 'set_file_text',
					id: file.id,
					source: kind === 'image' ? 'ocr' : 'transcript',
					text
				})
			});
			const data = (await res.json().catch(() => ({}))) as { ok?: boolean };
			if (data.ok) onIndexed?.(file.id);
		} catch {}
	}

	async function copyText() {
		if (!result?.text) return;
		try {
			await navigator.clipboard.writeText(result.text);
			copied = true;
			setTimeout(() => (copied = false), 1500);
		} catch {
			error = 'Copy failed';
		}
	}

	function close(force = false) {
		if (busy && !force) return;
		clearResult();
		onClose();
	}

	onDestroy(() => {
		clearResult();
		void bitmapPromise?.then((b) => b?.close());
	});
</script>

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="cv-bg" onclick={() => close()}>
	<div class="cv-dialog" onclick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" tabindex="-1">
		<div class="cv-head">
			<h3>Convert</h3>
			<span class="cv-src" title={file.name}>{file.name} · {fmtBytes(file.size_bytes)}</span>
		</div>

		{#if targets.length === 0}
			<p class="cv-desc">Only images, video and audio can be converted.</p>
		{:else}
			<div class="cv-label">Format</div>
			<div class="cv-chips" role="radiogroup" aria-label="Output format">
				{#each targets as t}
					<button
						type="button"
						role="radio"
						aria-checked={target === t}
						class="cv-chip"
						class:on={target === t}
						disabled={busy}
						onclick={() => pick(t)}>{t.toUpperCase()}</button
					>
				{/each}
			</div>

			{#if textTargets.length}
				<div class="cv-label">Extract text</div>
				<div class="cv-chips" role="radiogroup" aria-label="Extract text">
					{#each textTargets as t}
						<button
							type="button"
							role="radio"
							aria-checked={target === t}
							class="cv-chip"
							class:on={target === t}
							disabled={busy}
							onclick={() => pick(t)}>{textLabel(t)}</button
						>
					{/each}
				</div>
			{/if}

			{#if showQuality}
				<label class="cv-row">
					<span>Quality <b>{quality}%</b></span>
					<input type="range" min="40" max="100" step="1" bind:value={quality} disabled={busy} oninput={clearResult} />
				</label>
				<div class="cv-estimate" aria-live="polite">
					{#if estimate}
						Estimated size <b class:dim={estimating}>{formatEstimate(estimate, file.size_bytes)}</b>
					{:else if estimating}
						Estimating size…
					{/if}
					{#if estimate || estimating}
						<button
							type="button"
							class="cv-match"
							onclick={matchOriginalSize}
							disabled={matchingSize || busy}
							title="Set quality to the highest value that keeps the file no bigger than the original"
						>
							{matchingSize ? 'Matching…' : 'Match original size'}
						</button>
					{/if}
				</div>
				{#if matchNote}<p class="cv-desc">{matchNote}</p>{/if}
			{/if}
			{#if showMaxEdge}
				<label class="cv-row">
					<span>Size</span>
					<select bind:value={maxEdge} disabled={busy} onchange={clearResult}>
						<option value={0}>Original</option>
						<option value={4096}>Max 4096 px</option>
						<option value={2048}>Max 2048 px</option>
						<option value={1080}>Max 1080 px</option>
					</select>
				</label>
			{/if}
			{#if showPageSize}
				<label class="cv-row">
					<span>Page</span>
					<select bind:value={pageLayout} disabled={busy} onchange={clearResult}>
						<option value="fit">Fit to image</option>
						<option value="letter">Letter</option>
						<option value="a4">A4</option>
					</select>
				</label>
			{/if}
			{#if showResolution}
				<label class="cv-row">
					<span>Resolution</span>
					<select bind:value={resolution} disabled={busy} onchange={clearResult}>
						<option value="">Original</option>
						<option value="1080p">1080p</option>
						<option value="720p">720p</option>
						<option value="480p">480p</option>
					</select>
				</label>
			{/if}
			{#if showBitrate}
				<label class="cv-row">
					<span>Bitrate</span>
					<select bind:value={bitrate} disabled={busy} onchange={clearResult}>
						<option value="128k">128 kbps</option>
						<option value="192k">192 kbps</option>
						<option value="320k">320 kbps</option>
					</select>
				</label>
			{/if}

			{#if engineNote && !result && !busy}
				<p class="cv-desc">{engineNote}</p>
			{/if}

			{#if busy}
				<div class="cv-progress" aria-live="polite">
					<div class="cv-bar"><div style:width={`${Math.max(2, progressPct)}%`}></div></div>
					<span>{progressLabel}</span>
				</div>
			{/if}

			{#if result}
				<div class="cv-result">
					<strong title={result.name}>{result.name}</strong>
					{#if result.text !== undefined}
						<pre class="cv-text">{result.text.slice(0, 1200)}{result.text.length > 1200 ? '…' : ''}</pre>
					{:else}
					<span>
						{fmtBytes(file.size_bytes)} → {fmtBytes(result.blob.size)}
						{#if file.size_bytes > 0}
							({result.blob.size <= file.size_bytes ? '−' : '+'}{Math.abs(
								Math.round((1 - result.blob.size / file.size_bytes) * 100)
							)}%)
						{/if}
					</span>
					{/if}
				</div>
			{/if}

			{#if error}
				<p class="cv-err">{error}</p>
			{/if}
		{/if}

		<div class="cv-foot">
			{#if kind}
				<a class="cv-more" href={mediaHref}>Trim, filters and more in Studio →</a>
			{/if}
			<button type="button" class="cv-btn" onclick={() => close()} disabled={busy}>
				{result ? 'Done' : 'Cancel'}
			</button>
			{#if result}
				{#if result.text !== undefined}
					<button type="button" class="cv-btn" onclick={copyText}>{copied ? 'Copied' : 'Copy'}</button>
				{/if}
				<a class="cv-btn" href={result.url} download={result.name}>Download</a>
				<button type="button" class="cv-btn primary" onclick={saveToDrive} disabled={saving}>
					{saving ? 'Saving…' : 'Save to Drive'}
				</button>
			{:else if targets.length}
				<button type="button" class="cv-btn primary" onclick={run} disabled={busy || !target}>
					{busy ? 'Working…' : isText ? (kind === 'image' ? 'Extract text' : 'Transcribe') : `Convert to ${target.toUpperCase()}`}
				</button>
			{/if}
		</div>
	</div>
</div>

<style>
	.cv-bg {
		position: fixed;
		inset: 0;
		z-index: 170;
		background: rgba(12, 11, 14, 0.64);
		backdrop-filter: blur(4px);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 1rem;
	}
	.cv-dialog {
		width: min(460px, 100%);
		max-height: calc(100dvh - 2rem);
		overflow-y: auto;
		box-sizing: border-box;
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border-strong);
		border-radius: var(--r-md);
		color: var(--mp-text);
		padding: 1.15rem;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}
	.cv-head {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
		min-width: 0;
	}
	.cv-head h3 {
		margin: 0;
		font-size: 1rem;
	}
	.cv-src {
		font-size: 0.78rem;
		color: var(--mp-text-muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.cv-label {
		font-size: 0.74rem;
		color: var(--mp-text-muted);
		margin-bottom: -0.35rem;
	}
	.cv-chips {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
	}
	.cv-chip {
		min-width: 3.4rem;
		padding: 0.45rem 0.6rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg);
		color: var(--mp-text);
		font-family: var(--ui-font);
		font-size: 0.78rem;
		font-weight: 600;
		cursor: pointer;
	}
	.cv-chip.on {
		background: var(--mp-btn-bg);
		color: var(--mp-btn-fg);
		border-color: var(--mp-btn-bg);
	}
	.cv-chip:disabled {
		cursor: default;
		opacity: 0.6;
	}
	.cv-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		font-size: 0.84rem;
	}
	.cv-row input[type='range'] {
		flex: 1;
		max-width: 60%;
		accent-color: var(--mp-accent);
	}
	.cv-row select {
		padding: 0.42rem 0.6rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg);
		color: var(--mp-text);
		font-family: var(--ui-font);
		font-size: 0.84rem;
	}
	.cv-estimate {
		min-height: 1.1em;
		margin-top: -0.45rem;
		text-align: right;
		font-size: 0.74rem;
		color: var(--mp-text-muted);
	}
	.cv-estimate b {
		color: var(--mp-text);
		font-weight: 600;
		transition: opacity 0.15s;
	}
	.cv-estimate b.dim {
		opacity: 0.5;
	}
	.cv-match {
		margin-left: 0.5rem;
		padding: 0.15rem 0.5rem;
		border-radius: 999px;
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg);
		color: var(--mp-text-muted);
		font: 500 0.72rem var(--ui-font);
		cursor: pointer;
	}
	.cv-match:hover:not(:disabled) {
		border-color: var(--mp-accent);
		color: var(--mp-accent);
	}
	.cv-match:disabled {
		opacity: 0.6;
		cursor: default;
	}
	.cv-desc {
		margin: 0;
		font-size: 0.78rem;
		color: var(--mp-text-muted);
	}
	.cv-progress {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		font-size: 0.76rem;
		color: var(--mp-text-muted);
	}
	.cv-bar {
		height: 6px;
		border-radius: 999px;
		background: var(--mp-border);
		overflow: hidden;
	}
	.cv-bar > div {
		height: 100%;
		background: var(--mp-accent);
		transition: width 0.2s ease;
	}
	.cv-result {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
		padding: 0.6rem 0.7rem;
		border-radius: var(--r-sm);
		background: var(--mp-bg);
		border: 1px solid var(--mp-border);
		font-size: 0.8rem;
		min-width: 0;
	}
	.cv-result strong {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.cv-result span {
		color: var(--mp-text-muted);
	}
	.cv-text {
		margin: 0.35rem 0 0;
		max-height: 11rem;
		overflow: auto;
		white-space: pre-wrap;
		word-break: break-word;
		font: 0.76rem/1.45 var(--mono, ui-monospace, monospace);
		color: var(--mp-text);
	}
	.cv-more {
		margin-right: auto;
		align-self: center;
		font-size: 0.76rem;
		color: var(--mp-text-muted);
		text-decoration: none;
	}
	.cv-more:hover {
		color: var(--mp-accent);
	}
	.cv-err {
		margin: 0;
		font-size: 0.8rem;
		color: var(--mp-red);
	}
	.cv-foot {
		display: flex;
		justify-content: flex-end;
		flex-wrap: wrap;
		gap: 0.45rem;
		margin-top: 0.25rem;
	}
	.cv-btn {
		padding: 0.5rem 0.8rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg);
		color: var(--mp-text);
		font-family: var(--ui-font);
		font-size: 0.8rem;
		cursor: pointer;
		text-decoration: none;
	}
	.cv-btn:hover:not(:disabled) {
		border-color: var(--mp-accent);
		color: var(--mp-accent);
	}
	.cv-btn.primary {
		background: var(--mp-btn-bg);
		color: var(--mp-btn-fg);
		border-color: var(--mp-btn-bg);
		font-weight: 600;
	}
	.cv-btn:disabled {
		opacity: 0.6;
		cursor: default;
	}
</style>
