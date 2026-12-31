<script lang="ts">
	import { clock, lineAt, transcriptUrl, type Transcript } from './transcript';

	/**
	 * A video or a sound, with what's said in it when that's known: the line being said is marked and
	 * kept in sight, a click on a line goes there.
	 */
	let {
		src,
		kind,
		at = 0,
		full = false,
		onbroken
	}: {
		src: string;
		kind: 'video' | 'audio';
		/** Start at this second. */
		at?: number;
		full?: boolean;
		/** The browser can't play it. */
		onbroken: () => void;
	} = $props();

	let player = $state<HTMLMediaElement>();
	let list = $state<HTMLElement>();
	let said = $state.raw<Transcript | null>(null);
	let time = $state(0);
	/** Keep the marked line in sight. Off once someone scrolls, until they pick a line or ask for it. */
	let following = $state(true);

	// A copy: FileContent.svelte says why.
	const from = $derived(transcriptUrl(src));
	const now = $derived(said ? lineAt(said.cues, time) : -1);

	$effect(() => {
		const url = from;
		said = null;
		time = 0;
		following = true;
		if (!url) return;
		const stop = new AbortController();
		fetch(url, { signal: stop.signal })
			.then((res) => (res.ok ? res.json() : null))
			.then((t: Transcript | null) => {
				if (!stop.signal.aborted && (t?.cues.length || t?.text)) said = t;
			})
			.catch((err) => {
				if (!stop.signal.aborted) console.warn('[cosmo] no transcript', err);
			});
		return () => stop.abort();
	});

	$effect(() => {
		const line = following && now >= 0 ? list?.querySelector<HTMLElement>(`[data-line="${now}"]`) : null;
		if (!line || !list) return;
		list.scrollTo({ top: line.offsetTop - list.clientHeight / 3, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
	});

	function go(seconds: number) {
		if (!player) return;
		player.currentTime = seconds;
		time = seconds;
		following = true;
		player.play().catch(() => {}); // the browser may want a click on the player itself first
	}
	const letGo = () => (following = false);
</script>

<div class="rec" class:full class:said={!!said}>
	{#if kind === 'video'}
		<!-- svelte-ignore a11y_media_has_caption -->
		<video bind:this={player} src={at ? `${src}#t=${at}` : src} controls playsinline preload="metadata" onerror={onbroken} ontimeupdate={() => (time = player?.currentTime ?? 0)} onseeking={() => (time = player?.currentTime ?? 0)}></video>
	{:else}
		<audio bind:this={player} src={at ? `${src}#t=${at}` : src} controls preload="metadata" onerror={onbroken} ontimeupdate={() => (time = player?.currentTime ?? 0)} onseeking={() => (time = player?.currentTime ?? 0)}></audio>
	{/if}
	{#if said}
		<section aria-label="Transcript">
			<div class="lines" role="group" bind:this={list} onwheel={letGo} ontouchmove={letGo} onpointerdown={letGo}>
				{#if said.cues.length}
					{#each said.cues as [t, words], i}
						<button type="button" data-line={i} class:now={i === now} aria-current={i === now ? 'true' : undefined} onclick={() => go(t)}><span class="t">{clock(t)}</span><span>{words}</span></button>
					{/each}
				{:else}
					<p>{said.text}</p>
				{/if}
			</div>
			{#if !following && now >= 0}<button type="button" class="back" onclick={() => (following = true)}>Back to {clock(said.cues[now][0])}</button>{/if}
		</section>
	{/if}
</div>

<style>
	.rec { width: 100%; height: 100%; min-height: 0; display: grid; place-items: center; }
	video { max-width: 100%; max-height: 100%; border-radius: var(--r-sm); }
	audio { width: 100%; }

	.said { display: flex; flex-direction: column; gap: 0.75rem; }
	.said video { flex: none; max-height: 45%; }
	section { position: relative; flex: 1; width: 100%; min-height: 0; }
	.lines { position: relative; height: 100%; overflow-y: auto; overscroll-behavior: contain; border: 1px solid var(--mp-border); border-radius: var(--r-sm); box-sizing: border-box; padding: 0.3rem; }
	.lines button { display: grid; grid-template-columns: 3.6rem minmax(0, 1fr); width: 100%; padding: 0.4rem 0.5rem; border: 0; border-radius: 8px; background: none; cursor: pointer; text-align: left; font: 0.84rem/1.45 var(--ui-font); color: var(--mp-text-body); }
	.lines button:hover { background: var(--mp-bg-hover); }
	.lines button.now { background: var(--mp-bg-subtle); color: var(--mp-text); }
	.t { color: var(--mp-text-muted); font-variant-numeric: tabular-nums; }
	.now .t { color: var(--mp-accent); }
	p { margin: 0.5rem; font: 0.84rem/1.6 var(--ui-font); color: var(--mp-text-body); white-space: pre-wrap; }
	.back { position: absolute; bottom: 0.8rem; left: 50%; transform: translateX(-50%); padding: 0.45rem 0.95rem; border: 0; border-radius: 999px; background: var(--mp-btn-bg); color: var(--mp-btn-fg); font: 600 0.78rem var(--ui-font); cursor: pointer; }

	.full { height: 100dvh; }
	.full:not(.said) video { max-width: 100vw; max-height: 100dvh; border-radius: 0; object-fit: contain; }
	.full:not(.said) audio { width: min(40rem, calc(100vw - 2rem)); }
	.full.said { box-sizing: border-box; padding: 0.75rem; }
	.full .lines button { font-size: 0.92rem; }
	@media (min-width: 900px) {
		.full.said:has(video) { display: grid; grid-template-columns: minmax(0, 1fr) minmax(20rem, 28rem); grid-template-rows: minmax(0, 1fr); }
		.full.said video { max-height: 100%; }
		.full.said section { height: 100%; }
		.full.said:has(audio) { max-width: 46rem; margin: 0 auto; }
	}
</style>
