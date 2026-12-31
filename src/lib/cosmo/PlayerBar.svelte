<script lang="ts">
	import { onDestroy, untrack, type Snippet } from 'svelte';

	/**
	 * What a player's own controls don't have: 15 seconds back and on, and the speed. The same from the
	 * keyboard and the lock screen.
	 */
	let { player, title, talk, children }: { player: HTMLMediaElement | undefined; title: string; /** Somebody speaks in it: it plays at the speed that's remembered. A song never does. */ talk: boolean; children?: Snippet } = $props();

	const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];
	const KEY = 'cosmo-speed';
	let rate = $state(1);
	/** Chosen for this one, before it was known whether somebody speaks in it. */
	let chosen = false;

	function setSpeed(to: number) {
		if (!player || !(to > 0)) return;
		chosen = true;
		player.defaultPlaybackRate = player.playbackRate = to;
	}
	const faster = (by: 1 | -1) => setSpeed((by > 0 ? SPEEDS.find((s) => s > rate) : SPEEDS.findLast((s) => s < rate)) ?? rate);

	$effect(() => {
		if (player && talk) untrack(() => (chosen ? remember(rate) : setSpeed(remembered())));
	});
	function remembered(): number {
		try {
			return Number(localStorage.getItem(KEY));
		} catch {
			return 0; // a private window
		}
	}
	function remember(speed: number) {
		try {
			localStorage.setItem(KEY, String(speed));
		} catch {
			// a private window
		}
	}

	function skip(by: number) {
		if (player) player.currentTime = Math.max(0, Math.min(player.duration || Infinity, player.currentTime + by));
	}
	const toggle = () => void (player?.paused ? player.play().catch(() => {}) : player?.pause());

	const KEYS: Record<string, () => void> = {
		' ': toggle,
		ArrowLeft: () => skip(-5),
		ArrowRight: () => skip(5),
		j: () => skip(-15),
		l: () => skip(15),
		'<': () => faster(-1),
		'>': () => faster(1)
	};
	/** Before the page's own keys, which then leave these alone (FileList.svelte). */
	function onKey(e: KeyboardEvent) {
		const act = KEYS[e.key.length === 1 ? e.key.toLowerCase() : e.key];
		const at = e.target as Element;
		if (!act || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
		if (at.closest?.('input:not([type=checkbox]), select, textarea, [contenteditable]') || document.querySelector('dialog[open], [role=dialog], [role=menu]')) return;
		// A button with the focus gets its space, but not the row in the list that opened this.
		if (e.key === ' ' && at.closest?.('button, a, summary, input') && !at.closest('.row')) return;
		e.preventDefault();
		act();
	}

	// ---------------------------------------------------------------- the lock screen
	const session = typeof navigator === 'undefined' ? undefined : navigator.mediaSession;
	const HANDLERS: Partial<Record<MediaSessionAction, MediaSessionActionHandler>> = {
		play: () => void player?.play().catch(() => {}),
		pause: () => player?.pause(),
		seekbackward: (d) => skip(-(d.seekOffset || 15)),
		seekforward: (d) => skip(d.seekOffset || 15),
		seekto: (d) => player && d.seekTime !== undefined && (player.currentTime = d.seekTime)
	};
	let shown = false;
	function handle(on: boolean) {
		for (const [action, act] of Object.entries(HANDLERS)) {
			try {
				session?.setActionHandler(action as MediaSessionAction, on ? act : null);
			} catch {
				// this browser doesn't have that button
			}
		}
	}
	function onLockScreen() {
		if (!session || !player) return;
		if (!shown) {
			session.metadata = new MediaMetadata({ title });
			handle(true);
			shown = true;
		}
		// Not while the length is unknown.
		if (Number.isFinite(player.duration) && player.duration > 0) session.setPositionState?.({ duration: player.duration, position: Math.min(player.currentTime, player.duration), playbackRate: player.playbackRate || 1 });
	}
	onDestroy(() => {
		if (!shown || !session) return;
		session.metadata = null;
		handle(false);
	});

	$effect(() => {
		const p = player;
		if (!p) return;
		// Also from the player's own menu.
		const onRate = () => {
			rate = p.playbackRate;
			if (talk) remember(rate);
			if (shown) onLockScreen();
		};
		const moved = () => shown && onLockScreen();
		p.addEventListener('ratechange', onRate);
		p.addEventListener('play', onLockScreen);
		for (const e of ['seeked', 'durationchange']) p.addEventListener(e, moved);
		return () => {
			p.removeEventListener('ratechange', onRate);
			p.removeEventListener('play', onLockScreen);
			for (const e of ['seeked', 'durationchange']) p.removeEventListener(e, moved);
		};
	});

	/** The focus stays where it was, so space still pauses. */
	const stay = (e: MouseEvent) => e.preventDefault();
</script>

<svelte:window onkeydowncapture={onKey} />

<div class="bar">
	<div class="ways">
		<button type="button" onmousedown={stay} onclick={() => skip(-15)} aria-label="Back 15 seconds" title="Back 15 seconds (J)">−15 s</button>
		<button type="button" onmousedown={stay} onclick={() => skip(15)} aria-label="Forward 15 seconds" title="Forward 15 seconds (L)">+15 s</button>
		<select value={rate} onchange={(e) => { setSpeed(Number(e.currentTarget.value)); e.currentTarget.blur(); }} aria-label="Speed" title="Speed (&lt; and &gt;)">
			{#each SPEEDS.includes(rate) ? SPEEDS : [...SPEEDS, rate].sort((a, b) => a - b) as s (s)}<option value={s}>{s}×</option>{/each}
		</select>
	</div>
	{@render children?.()}
</div>

<style>
	.bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 0.3rem 1rem; width: 100%; }
	.ways { display: flex; align-items: center; gap: 0.5rem; }
	button, select { min-height: 2.25rem; box-sizing: border-box; padding: 0 0.8rem; border: 1px solid var(--mp-border-strong); border-radius: var(--r-sm); background: none; color: var(--mp-text); font: 600 0.78rem var(--ui-font); font-variant-numeric: tabular-nums; cursor: pointer; }
	/* Its own look: Safari's is white in the dark theme. */
	select { appearance: none; padding: 0 1.6rem 0 0.7rem; background: linear-gradient(45deg, transparent 50%, currentColor 50%) right 0.9rem center / 0.3rem 0.3rem no-repeat, linear-gradient(-45deg, transparent 50%, currentColor 50%) right 0.6rem center / 0.3rem 0.3rem no-repeat, var(--mp-bg-elevated); }
	:is(button, select):hover { border-color: var(--mp-accent); }
	@media (max-width: 860px) {
		button, select { min-width: 4rem; min-height: 44px; }
		select { font-size: 1rem; }
	}
</style>
