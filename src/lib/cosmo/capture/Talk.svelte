<script lang="ts">
	import ToolIcon from '../../bloom/ToolIcon.svelte';
	import { clock } from '../transcript';
	import type { Recorder } from './recorder.svelte';

	/** The button that starts and stops a recording, always in the same place, and what's to see meanwhile. */
	let { recorder, awake }: { recorder: Recorder; awake: boolean } = $props();
	let sure = $state(false);
	const on = $derived(recorder.state === 'on' || recorder.state === 'paused');
	$effect(() => {
		if (!on) sure = false;
	});
	const trouble = $derived(
		recorder.muted
			? 'This device has taken the microphone away, for a call perhaps. What was said until then is kept. If this line stays, stop and start again.'
			: recorder.deaf
				? 'It hears nothing right now. Something else may be using the microphone. What was said until then is kept.'
				: !recorder.stored
					? 'This device can’t store it. Keep the page open until it’s sent.'
					: ''
	);
</script>

<div class="talk" class:on>
	<button type="button" class="main" class:stop={on} disabled={!awake || recorder.state === 'ending'} onclick={() => recorder.tap()} onkeydown={(e) => e.repeat && e.preventDefault()}>
		{#if on}
			<span class="square" aria-hidden="true"></span>Stop
		{:else if recorder.state === 'starting'}
			<ToolIcon name="capture" size={40} />Starting…
		{:else if recorder.state === 'ending'}
			<ToolIcon name="capture" size={40} />Putting it away…
		{:else}
			<ToolIcon name="capture" size={40} />Talk
		{/if}
	</button>
	{#if on}
		<div class="live">
			<span class="time" role="timer" aria-label="Recorded">{clock(recorder.seconds)}</span>
			<span class="meter" class:still={recorder.state === 'paused'} aria-hidden="true"><i style:width="{Math.round(recorder.level * 100)}%"></i></span>
		</div>
		{#if trouble}<p class="trouble" role="alert">{trouble}</p>{/if}
		<div class="acts">
			{#if sure}
				<button type="button" class="b-btn danger" onclick={recorder.discard}>Discard {clock(recorder.seconds)}</button>
				<button type="button" class="b-btn" onclick={() => (sure = false)}>Keep it</button>
			{:else}
				<button type="button" class="b-btn" onclick={recorder.state === 'paused' ? recorder.resume : recorder.pause}>{recorder.state === 'paused' ? 'Go on' : 'Pause'}</button>
				<button type="button" class="b-btn" onclick={() => (sure = true)}>Discard…</button>
			{/if}
		</div>
	{/if}
	{#if recorder.problem}<p class="trouble" role="alert">{recorder.problem}</p>{/if}
</div>

<style>
	.talk { display: grid; gap: 0.75rem; }
	.main { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 0.6rem; width: 100%; min-height: 10rem; border: 0; border-radius: var(--r-lg); background: var(--hot); color: var(--on-hot); font: 600 1.25rem var(--sans); cursor: pointer; touch-action: manipulation; user-select: none; -webkit-user-select: none; }
	.main:disabled { opacity: 0.7; cursor: default; }
	.main.stop { background: var(--card); color: var(--ink); box-shadow: inset 0 0 0 3px var(--hot); }
	.square { width: 2.1rem; height: 2.1rem; margin: 0.1rem; border-radius: 7px; background: var(--hot); }
	.live { display: flex; align-items: center; gap: 1rem; }
	.time { min-width: 4.6rem; font: 600 1.9rem/1 var(--sans); font-variant-numeric: tabular-nums; }
	.meter { flex: 1; height: 0.7rem; border-radius: 999px; background: var(--mp-bg-subtle); overflow: hidden; }
	.meter i { display: block; height: 100%; border-radius: inherit; background: var(--mp-green); }
	.still i { background: var(--soft); }
	.acts { display: grid; grid-template-columns: 1fr 1fr; gap: 0.75rem; }
	.acts .b-btn { justify-content: center; min-height: 2.9rem; }
	.acts .danger { background: var(--mp-red); color: var(--on-hot); }
	.trouble { margin: 0; padding: 0.75rem 0.9rem; border-radius: var(--r-sm); background: var(--t5); color: var(--ink); font-size: 0.9rem; line-height: 1.45; }
</style>
