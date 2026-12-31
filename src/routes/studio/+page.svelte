<script lang="ts">
	/** Convert, trim, OCR and transcribe. The state and what the buttons do are in lib/studio/studio.svelte.ts. */
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import SiteBar from '../../lib/bloom/SiteBar.svelte';
	import ApiHelp from '../../lib/studio/ApiHelp.svelte';
	import AudioPanel from '../../lib/studio/AudioPanel.svelte';
	import MicButton from '../../lib/studio/MicButton.svelte';
	import PhotoPanel from '../../lib/studio/PhotoPanel.svelte';
	import PhotoStage from '../../lib/studio/PhotoStage.svelte';
	import Player from '../../lib/studio/Player.svelte';
	import Results from '../../lib/studio/Results.svelte';
	import VideoPanel from '../../lib/studio/VideoPanel.svelte';
	import { isPdf } from '../../lib/studio/convertHere';
	import { kindOf, Studio, bytes, clock } from '../../lib/studio/studio.svelte';
	import Pictures from '../../lib/studio/stack/Pictures.svelte';
	import { Work } from '../../lib/studio/stack/work.svelte';
	import '../../lib/studio/studio.css';

	/** Video and sound, and for now PDFs and several files. One picture has its stack. */
	const s = new Studio();
	const work = new Work();
	function load(list: Iterable<File> | null | undefined) {
		const files = [...(list ?? [])];
		if (files.length === 1 && kindOf(files[0]) === 'photo' && !isPdf(files[0])) work.open({ id: Math.random().toString(36).slice(2), name: files[0].name, file: files[0] }, []);
		else if (files.length) {
			work.source = null;
			s.load(files);
		}
	}
	let input = $state<HTMLInputElement>();
	let dragging = $state(false);
	const why = $derived(s.rig ? 'Ready for jobs' : 'Off, in Windows, or its GPU is taken');
	const TABS = [
		['photo', 'Photo & PDF'],
		['video', 'Video'],
		['audio', 'Audio']
	] as const;

	onMount(() => {
		void s.start();
		void s.checkRig();
		const timer = setInterval(() => s.checkRig(), 10_000);
		const from = page.url.searchParams.get('cosmo');
		if (from) void s.openFromCosmo(from, page.url.searchParams.get('folder') || '');
		return () => clearInterval(timer);
	});
</script>

<svelte:head><title>studio</title></svelte:head>
<svelte:window onpaste={(e) => load(e.clipboardData?.files)} />

<SiteBar title="Studio" flush={!!work.source}>
	{#if s.message}<span class="msg" role="status">{s.message}</span>{/if}
	{#if s.owner}
		<div class="pills" role="group" aria-label="Where to run">
			<button type="button" class:active={s.engine === 'local'} onclick={() => s.setEngine('local')} title="Everything in your browser (Canvas, WebAudio, ffmpeg.wasm, Whisper, Tesseract)">Local (Browser)</button>
			<button type="button" class:active={s.engine === 'gpu'} onclick={() => s.setEngine('gpu')} title={s.rig ? 'Run on the rig at home' : "The rig isn't taking jobs right now, so they'll run in this browser"}>Rig</button>
		</div>
		<button type="button" class="status" onclick={() => s.checkRig()} title="{why}. Click to check again.">
			<i class="dot" class:on={s.rig}></i>Rig: {s.rig ? 'Available' : 'Not available'}<span class:spin={s.checking} aria-hidden="true">↻</span>
		</button>
	{/if}
</SiteBar>

<input
	type="file"
	multiple
	hidden
	accept="image/*,video/*,audio/*,application/pdf,.pdf,.heic,.heif,.mkv,.flac,.opus,.webm"
	bind:this={input}
	onchange={(e) => {
		load(e.currentTarget.files);
		e.currentTarget.value = ''; // so the same file can be chosen again
	}}
/>

{#if work.source}
	<Pictures {work} onother={() => input?.click()} />
{:else}
<div class="studio">
	<section class="intro">
		<p class="b-kicker">Photos · PDFs · video · audio</p>
		<p class="sub">Convert, trim, OCR and transcribe, {s.owner ? 'in this browser or on the rig at home' : 'right in this browser'}.</p>
		{#if s.owner}<ApiHelp />{/if}
	</section>

	{#if s.engine === 'gpu' && !s.rig}
		<div class="away">
			<i class="dot"></i><strong>The rig isn't available</strong><span class="muted">{why}. Jobs will run in this browser.</span>
		</div>
	{/if}

	{#if s.busy}
		<div class="progress">
			<progress max="100" value={Math.max(4, s.progress.pct)} aria-label="Progress"></progress>
			<span>{s.progress.what || s.message}{s.progress.pct ? ` (${s.progress.pct}%)` : ''}</span>
			{#if s.rigJob}<button type="button" class="btn-xs" onclick={() => s.cancel()}>Cancel</button>{/if}
		</div>
	{/if}

	<div class="mode-bar">
		<div class="pills" role="group" aria-label="What to work on">
			{#each TABS as [id, label] (id)}<button type="button" class:active={s.tab === id} onclick={() => (s.tab = id)}>{label}</button>{/each}
		</div>
		<div class="quick">
			<MicButton onfile={(f, sec) => (load([f]), (s.message = `recorded ${sec}s audio`))} onerror={(m) => (s.message = m)} />
			<button type="button" class="btn" onclick={() => input?.click()}>Select files</button>
			{#if s.before.length}<button type="button" class="btn" disabled={s.busy} onclick={() => s.undo()} title="Go back to the file before the last Apply">Undo apply</button>{/if}
			<button type="button" class="btn" disabled={s.busy || !s.file} onclick={() => s.apply()} title="Export with these settings, then keep editing the exported file">Apply</button>
			<button type="button" class="btn accent" disabled={s.busy || !s.file} onclick={() => s.convert()}>{s.busy ? 'Working…' : `Convert${s.files.length > 1 ? ` (${s.files.length})` : ''}`}</button>
		</div>
	</div>

	<div class="work">
		<section class="panel">
			<div class="panel-head">
				<span>input / preview</span>
				{#if s.file}
					<span class="muted">{[s.file.name, bytes(s.file.size), s.pages.count && `${s.pages.count}p PDF`, s.media.w && `${s.media.w}×${s.media.h}`, s.media.duration && clock(s.media.duration)].filter(Boolean).join(' · ')}</span>
				{/if}
			</div>
			<button
				type="button"
				class="drop"
				class:over={dragging}
				class:compact={!!s.file}
				ondragover={(e) => (e.preventDefault(), (dragging = true))}
				ondragleave={() => (dragging = false)}
				ondrop={(e) => {
					e.preventDefault();
					dragging = false;
					load(e.dataTransfer?.files);
				}}
				onclick={() => input?.click()}
			>
				{s.file ? 'Drop, click, or paste (Ctrl+V) to replace files' : 'Drop a photo, PDF, video, or audio file · click to browse · or paste (Ctrl+V)'}
			</button>

			{#if s.file && (s.preview || s.pages.loading)}
				<div class="stage">
					{#if s.tab === 'photo'}<PhotoStage {s} />{:else}{#key s.preview}<Player {s} />{/key}{/if}
				</div>
			{/if}
			{#if s.files.length > 1}
				<div class="queue">
					{#each s.files as f, i (i)}<button type="button" class="btn-xs" class:on={i === s.at} onclick={() => s.pick(i)}>{f.name}</button>{/each}
				</div>
			{/if}
		</section>

		<section class="panel">
			{#if s.tab === 'photo'}<PhotoPanel {s} />{:else if s.tab === 'video'}<VideoPanel {s} />{:else}<AudioPanel {s} />{/if}
		</section>
	</div>

	<Results {s} />
</div>
{/if}

<style>
	.msg { color: var(--mp-green); font-weight: 500; }
	.intro { padding: 1rem 0 0.25rem; }
	.sub { margin: 0.35rem 0 0; max-width: 44rem; color: var(--body); font-size: 0.95rem; line-height: 1.5; }

	.pills { display: inline-flex; gap: 0.2rem; padding: 0.25rem; border-radius: 999px; background: var(--card); }
	.pills button { padding: 0.4rem 0.9rem; border: 0; border-radius: 999px; background: none; color: var(--body); font: 0.85rem var(--ui-font); cursor: pointer; }
	.pills button:hover { color: var(--mp-text); }
	.pills .active, .pills .active:hover { background: var(--hot); color: #fff; font-weight: 600; }
	:global([data-theme='dark']) .pills .active { color: #19181a; }

	.status { display: inline-flex; align-items: center; gap: 0.35rem; padding: 0.4rem 0.8rem; border: 0; border-radius: 999px; background: var(--card); color: var(--mp-text-muted); font: 0.74rem var(--ui-font); cursor: pointer; }
	.dot { flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--mp-red); }
	.dot.on { background: var(--mp-green); }
	.spin { animation: spin 0.7s linear infinite; }
	@keyframes spin { to { transform: rotate(360deg); } }

	.away { display: flex; flex-wrap: wrap; align-items: center; gap: 0.45rem; padding: 0.6rem 0.9rem; border-radius: 18px; background: var(--card); font-size: 0.8rem; }
	.progress { display: flex; flex-wrap: wrap; align-items: center; gap: 0.65rem; padding: 0.5rem 0.9rem; border-radius: 18px; background: var(--card); color: var(--mp-text-muted); font-size: 0.74rem; }
	progress { flex: 1 1 10rem; height: 7px; accent-color: var(--hot); }

	.mode-bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.5rem; }
	.quick { display: flex; flex-wrap: wrap; gap: 0.45rem; }
	.work { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr); gap: 0.75rem; }
	.drop { padding: 2.4rem 1rem; border: 2px dashed color-mix(in srgb, var(--hot-2) 35%, transparent); border-radius: 18px; background: var(--t2); color: var(--body); font: 0.95rem var(--ui-font); cursor: pointer; }
	.drop.compact { padding: 0.55rem; font-size: 0.76rem; }
	.drop:hover, .drop.over { border-color: var(--hot); background: var(--t1); color: var(--ink); }
	.queue { display: flex; gap: 0.35rem; padding-bottom: 0.2rem; overflow-x: auto; }
	@media (max-width: 820px) { .work { grid-template-columns: minmax(0, 1fr); } }
</style>
