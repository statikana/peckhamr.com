<script lang="ts">
	/** Video and sound: the file, its settings, and what came out. */
	import AudioPanel from './AudioPanel.svelte';
	import Player from './Player.svelte';
	import Results from './Results.svelte';
	import { bytes, clock, type Studio } from './studio.svelte';
	import VideoPanel from './VideoPanel.svelte';
	import './studio.css';

	let { s, onother }: { s: Studio; onother: () => void } = $props();
	const why = $derived(s.rig ? 'Ready for jobs' : 'Off, in Windows, or its GPU is taken');
</script>

<div class="studio">
	{#if s.owner}
		<div class="mode-bar">
			<div class="pills" role="group" aria-label="Where to run">
				<button type="button" class:active={s.engine === 'local'} onclick={() => s.setEngine('local')} title="Everything in your browser (WebAudio, ffmpeg.wasm, Whisper)">This browser</button>
				<button type="button" class:active={s.engine === 'gpu'} onclick={() => s.setEngine('gpu')} title={s.rig ? 'Run on the rig at home' : "The rig isn't taking jobs right now, so they'll run in this browser"}>Rig</button>
			</div>
			<button type="button" class="status" onclick={() => s.checkRig()} title="{why}. Click to check again.">
				<i class="dot" class:on={s.rig}></i>Rig: {s.rig ? 'Available' : 'Not available'}<span class:spin={s.checking} aria-hidden="true">↻</span>
			</button>
		</div>
	{/if}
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
			{#each ['video', 'audio'] as const as id (id)}<button type="button" class:active={s.tab === id} onclick={() => (s.tab = id)}>{id}</button>{/each}
		</div>
		<div class="quick">
			<button type="button" class="btn" onclick={onother}>Open something else</button>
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
					<span class="muted">{[s.file.name, bytes(s.file.size), s.media.w && `${s.media.w}×${s.media.h}`, s.media.duration && clock(s.media.duration)].filter(Boolean).join(' · ')}</span>
				{/if}
			</div>

			{#if s.file && s.preview}
				<div class="stage">
					{#key s.preview}<Player {s} />{/key}
				</div>
			{/if}
			{#if s.files.length > 1}
				<div class="queue">
					{#each s.files as f, i (i)}<button type="button" class="btn-xs" class:on={i === s.at} onclick={() => s.pick(i)}>{f.name}</button>{/each}
				</div>
			{/if}
		</section>

		<section class="panel">
			{#if s.tab === 'video'}<VideoPanel {s} />{:else}<AudioPanel {s} />{/if}
		</section>
	</div>

	<Results {s} />
</div>

<style>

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
	.queue { display: flex; gap: 0.35rem; padding-bottom: 0.2rem; overflow-x: auto; }
	@media (max-width: 820px) { .work { grid-template-columns: minmax(0, 1fr); } }
</style>
