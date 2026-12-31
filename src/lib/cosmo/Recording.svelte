<script lang="ts">
	import { onMount } from 'svelte';
	import { keepPlace, placeFor } from './places.svelte';
	import { Follower, SETTLED, STARTED, stateOf, type Place } from './playback';
	import PlayerBar from './PlayerBar.svelte';
	import { clock, lineAt, transcriptUrl, type Transcript } from './transcript';

	/**
	 * A video or a sound. It goes on where it was left (playback.ts), and what's said in it is beside it when
	 * that's known: the line being said is marked and kept in sight, a click on a line goes there.
	 *
	 * One of these is for one file at one spot: for another, FileContent.svelte makes a new one.
	 */
	let {
		src,
		kind,
		name,
		at = 0,
		full = false,
		onbroken
	}: {
		src: string;
		kind: 'video' | 'audio';
		name: string;
		/** Start at this second, whatever was kept. */
		at?: number;
		full?: boolean;
		/** The browser can't play it. */
		onbroken: () => void;
	} = $props();

	// Copies: a prop is a getter, and while this one is being taken away it already gives the next file's.
	// svelte-ignore state_referenced_locally
	const [file, spot] = [src, at];

	let player = $state<HTMLMediaElement>();
	let list = $state<HTMLElement>();
	let said = $state.raw<Transcript | null>(null);
	let time = $state(0);
	/** Keep the marked line in sight. Off once someone scrolls, until they pick a line or ask for it. */
	let following = $state(true);
	const now = $derived(said ? lineAt(said.cues, time) : -1);

	// ---------------------------------------------------------------- where it goes on
	/** What the line under the player says, and where one can go from there. */
	let line = $state.raw<{ text: string; ways?: Array<[label: string, go: () => void]> } | null>(null);
	/** The kept place, while it plays somewhere else. */
	let away: Place | null = null;
	/** The position that's kept, as of `knownAt`. When it's another one, another device has played on. */
	let known = 0;
	let knownAt = 0;
	/** Seconds to go to. An iPhone may only do it once it plays. */
	let aim = 0;

	const follower = new Follower((place) => {
		known = place.position;
		knownAt = place.at;
		if (away) line = { text: `You were at ${clock(away.position)}`, ways: [['Back there', back(away.position)]] };
		away = null;
		keepPlace(file, place);
	});

	const back = (to: number) => () => {
		goOn(to);
		play();
	};
	function goOn(to: number, from?: number) {
		away = null;
		follower.owed = 0;
		move(to);
		line = { text: `Went on from ${clock(to)}`, ways: [from === undefined ? ['From the start', () => startOver(to)] : [`Back to ${clock(from)}`, back(from)]] };
	}
	function startOver(from: number) {
		follower.keep();
		follower.owed = STARTED;
		move(0);
		line = { text: 'Started over', ways: [[`Back to ${clock(from)}`, back(from)]] };
		play();
	}

	/** The place is known: go there, or say where it is when it's playing already. */
	function settle(place: Place | null, length: number) {
		// Another recording has this name now.
		if (place?.length && length && Math.abs(place.length - length) > Math.max(5, length * 0.02)) place = null;
		const state = place ? stateOf(place) : 'new';
		known = place?.position ?? 0;
		follower.length ||= place?.length ?? 0;
		follower.owed = spot || state !== 'new' ? SETTLED : STARTED;
		if (!place || state === 'new') return;
		if (state === 'finished') {
			if (!spot) line = { text: 'You finished this one, so it starts over' };
		} else if (spot || player!.currentTime > 3) {
			away = place;
			line = {
				text: `Your place is ${clock(place.position)}`,
				ways: [
					['Go there', back(place.position)],
					['Go on from here', () => {
						away = null;
						follower.here(Date.now());
						line = { text: `Your place is ${clock(player!.currentTime)} now` };
					}]
				]
			};
		} else goOn(place.position);
	}

	/**
	 * After a while on pause, or with the laptop shut: when another device went on meanwhile, so does this
	 * one. Nothing is kept until that's known, or this one's place would go over the other's.
	 */
	async function look() {
		if (Date.now() - knownAt < 30_000 || !knownAt || away) return;
		follower.keep();
		knownAt = Date.now();
		const { owed } = follower;
		follower.owed = Infinity;
		const place = await placeFor(file).catch(() => null);
		if (follower.owed !== Infinity || !player) return; // somebody chose a place meanwhile
		follower.owed = owed;
		if (!place || place.position === known) return;
		known = place.position;
		if (stateOf(place) === 'started') goOn(known, player.currentTime);
		else follower.owed = SETTLED;
	}

	function move(to: number) {
		aim = to;
		time = to;
		if (player) player.currentTime = to;
	}
	const play = () => void player?.play().catch(() => {}); // the browser may want a click on the player itself first

	function onError() {
		if (player?.error?.code !== MediaError.MEDIA_ERR_NETWORK) return onbroken();
		// Nothing's wrong with the file: it goes on from here.
		const from = time;
		follower.keep();
		line = {
			text: 'The connection dropped',
			ways: [['Try again', () => {
				line = null;
				player!.load();
				move(from);
				play();
			}]]
		};
	}

	onMount(() => {
		let gone = false;
		const p = player!;
		if (p.error) onError(); // before this page was awake
		const ready = new Promise<void>((done) => (p.readyState ? done() : p.addEventListener('loadedmetadata', () => done(), { once: true })));
		if (spot) void ready.then(() => move(spot));
		// `undefined`: nobody could say.
		void Promise.all([placeFor(file).catch(() => undefined), ready]).then(([place]) => {
			if (gone) return;
			knownAt = Date.now();
			if (place === undefined) follower.owed = SETTLED;
			else settle(place, Number.isFinite(p.duration) ? p.duration : 0);
		});

		const stop = new AbortController();
		const words = transcriptUrl(file);
		if (words) {
			fetch(words, { signal: stop.signal })
				.then((res) => (res.ok ? res.json() : null))
				.then((t: Transcript | null) => t && (t.cues.length || t.text) && (said = t))
				.catch((err) => stop.signal.aborted || console.warn('[cosmo] no transcript', err));
		}
		return () => {
			gone = true;
			stop.abort();
			follower.keep();
		};
	});

	// These ask for the player first: closed while it plays, it still says that it stopped.
	function played() {
		if (!player || player.seeking) return;
		void look();
		follower.played(player.currentTime, player.duration, Date.now());
	}
	function onTime() {
		if (!player) return;
		time = player.currentTime;
		if (!player.paused) played();
	}
	function onSeeking() {
		if (!player) return;
		time = player.currentTime;
		if (Math.abs(time - aim) > 1) aim = 0;
		follower.moved(time);
	}
	function onPlaying() {
		if (player && player.currentTime < aim - 3) player.currentTime = aim;
		aim = 0;
	}
	function onPause() {
		played();
		follower.keep();
	}
	function onVisible() {
		if (document.visibilityState === 'hidden') follower.keep();
		else if (player?.paused) void look();
	}

	// ---------------------------------------------------------------- what's said
	$effect(() => {
		const row = following && now >= 0 ? list?.querySelector<HTMLElement>(`[data-line="${now}"]`) : null;
		if (!row || !list) return;
		const top = row.offsetTop - list.clientHeight / 3;
		const still = Math.abs(top - list.scrollTop) > list.clientHeight || matchMedia('(prefers-reduced-motion: reduce)').matches;
		list.scrollTo({ top, behavior: still ? 'auto' : 'smooth' });
	});
	function go(seconds: number) {
		move(seconds);
		following = true;
		play();
	}
	const letGo = () => (following = false);
	/** The focus stays where it was, so space still pauses. */
	const stay = (e: MouseEvent) => e.preventDefault();
</script>

<svelte:document onvisibilitychange={onVisible} />
<svelte:window onpagehide={() => follower.keep()} />

<div class="rec" class:full class:said={!!said}>
	<div class="play">
		<!-- svelte-ignore a11y_media_has_caption -->
		<svelte:element
			this={kind}
			bind:this={player}
			{src}
			controls
			playsinline
			preload="metadata"
			onerror={onError}
			ontimeupdate={onTime}
			onseeking={onSeeking}
			onplaying={onPlaying}
			onpause={onPause}
			onended={() => follower.ended()}
		></svelte:element>
		<PlayerBar {player} title={name.replace(/\.\w{2,4}$/, '')} talk={!!said}>
			{#if line}
				<p class="line" role="status">
					{line.text}
					{#each line.ways as [label, act] (label)}<button type="button" onmousedown={stay} onclick={act}>{label}</button>{/each}
				</p>
			{/if}
		</PlayerBar>
	</div>
	{#if said}
		<section aria-label="Transcript">
			<div class="lines" role="group" bind:this={list} onwheel={letGo} ontouchmove={letGo} onpointerdown={letGo}>
				{#if said.cues.length}
					{#each said.cues as [t, words], i}
						<button type="button" data-line={i} class:now={i === now} aria-current={i === now ? 'true' : undefined} onmousedown={stay} onclick={() => go(t)}><span class="t">{clock(t)}</span><span>{words}</span></button>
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
	.play { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 0.6rem; width: 100%; height: 100%; min-height: 0; }
	.play video { min-height: 0; max-width: 100%; border-radius: var(--r-sm); }
	.play audio { width: 100%; }
	.line { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 0 0.8rem; margin: 0; font: 0.8rem/1.4 var(--ui-font); color: var(--mp-text-muted); font-variant-numeric: tabular-nums; }
	.line button { min-height: 2.25rem; padding: 0; border: 0; background: none; color: var(--mp-accent); font: 600 0.8rem var(--ui-font); cursor: pointer; }

	.said { display: flex; flex-direction: column; gap: 0.75rem; }
	.said .play { flex: none; height: auto; max-height: 55%; }
	section { position: relative; flex: 1; width: 100%; min-height: 0; }
	.lines { position: relative; height: 100%; overflow-y: auto; overscroll-behavior: contain; border: 1px solid var(--mp-border); border-radius: var(--r-sm); box-sizing: border-box; padding: 0.3rem; }
	.lines button { display: grid; grid-template-columns: 3.6rem minmax(0, 1fr); width: 100%; padding: 0.4rem 0.5rem; border: 0; border-radius: 8px; background: none; cursor: pointer; text-align: left; font: 0.84rem/1.45 var(--ui-font); color: var(--mp-text-body); }
	.lines button:hover { background: var(--mp-bg-hover); }
	.lines button.now { background: var(--mp-bg-subtle); color: var(--mp-text); }
	.t { color: var(--mp-text-muted); font-variant-numeric: tabular-nums; }
	.now .t { color: var(--mp-accent); }
	.lines p { margin: 0.5rem; font: 0.84rem/1.6 var(--ui-font); color: var(--mp-text-body); white-space: pre-wrap; }
	.back { position: absolute; bottom: 0.8rem; left: 50%; transform: translateX(-50%); padding: 0.45rem 0.95rem; border: 0; border-radius: 999px; background: var(--mp-btn-bg); color: var(--mp-btn-fg); font: 600 0.78rem var(--ui-font); cursor: pointer; }

	.full { height: 100dvh; box-sizing: border-box; padding: 0.75rem max(0.75rem, env(safe-area-inset-right)) max(0.75rem, env(safe-area-inset-bottom)) max(0.75rem, env(safe-area-inset-left)); }
	.full .play audio { max-width: 40rem; }
	.full .lines button { font-size: 0.92rem; }
	@media (max-width: 860px) {
		.line button { min-height: 44px; }
	}
	@media (min-width: 900px), (orientation: landscape) and (max-height: 500px) {
		.full.said:has(video) { display: grid; grid-template-columns: minmax(0, 1fr) minmax(20rem, 28rem); grid-template-rows: minmax(0, 1fr); }
		.full.said:has(video) .play { height: 100%; max-height: none; }
		.full.said:has(video) section { height: 100%; }
		.full.said:has(audio) { max-width: 46rem; margin: 0 auto; }
	}
</style>
