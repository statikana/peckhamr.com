<script lang="ts">
	/** Time from left to right, with how loud it is: where it's playing, to jump somewhere, and the two ends of a Trim. */
	import Wave from '../../ui/Wave.svelte';
	import { clock } from '../time.ts';
	import type { MediaWork } from '../work.svelte.ts';

	let { work, high }: { work: MediaWork; high: number } = $props();
	const { player, flow, item, step } = $derived(work);
	const all = $derived(player.duration || 1);
	const shape = $derived(work.final ? (work.all.at(-1)?.flow.shape ?? null) : (flow?.shape ?? (work.at === 0 || !work.editor.steps.length ? item?.partly : null)));
	const trim = $derived(step?.do === 'trim' && step.on && !work.stage.holding && work.part ? { from: step.values.from as number, to: (step.values.to as number) || all, cut: step.values.keep === 'cut' } : null);
	let box = $state<HTMLElement>();
	const part = (t: number) => `${(Math.min(1, Math.max(0, t / all)) * 100).toFixed(3)}%`;
	const round = (t: number) => Math.round(t * 100) / 100;

	/** Follows the finger, and says where it is in seconds. */
	function drag(e: PointerEvent, to: (t: number, more: boolean) => void) {
		if (e.button) return;
		e.preventDefault();
		e.stopPropagation();
		const el = e.currentTarget as HTMLElement;
		el.setPointerCapture(e.pointerId);
		el.focus({ preventScroll: true });
		const at = (m: PointerEvent) => {
			const { left, width } = box!.getBoundingClientRect();
			return round(Math.min(1, Math.max(0, (m.clientX - left) / width)) * all);
		};
		to(at(e), true);
		const move = (m: PointerEvent) => to(at(m), true);
		el.addEventListener('pointermove', move);
		el.addEventListener('lostpointercapture', (m) => (el.removeEventListener('pointermove', move), to(at(m as PointerEvent), false)), { once: true });
	}
	const scrub = (e: PointerEvent) => {
		const was = player.playing;
		if (was) player.pause();
		drag(e, (t, more) => (player.seek(t), !more && was && void player.play()));
	};
	function end(which: 'from' | 'to', t: number, more = false) {
		const { from, to } = trim!;
		const v = round(which === 'from' ? Math.min(t, to - 0.05) : Math.max(t, from + 0.05));
		work.part!.set({ [which]: Math.max(0, Math.min(all, v)) }, more);
		// One sees and hears where it is.
		player.seek(v);
	}
	/** Arrows: a second, with Shift ten, with Alt one picture. */
	function keys(e: KeyboardEvent, now: number, to: (t: number) => void) {
		const by = e.altKey ? 1 / (flow?.fps || 25) : e.shiftKey ? 10 : 1;
		const t = { ArrowLeft: now - by, ArrowDown: now - by, ArrowRight: now + by, ArrowUp: now + by, Home: 0, End: all }[e.key];
		if (t === undefined) return;
		e.preventDefault();
		to(Math.min(all, Math.max(0, t)));
	}
</script>

<div class="track" bind:this={box} style:height="{high}px">
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div class="time" role="slider" tabindex="0" aria-label="Moment" aria-valuemin={0} aria-valuemax={Math.round(all)} aria-valuenow={Math.round(player.time)} aria-valuetext={clock(player.time)} onpointerdown={scrub} onkeydown={(e) => keys(e, player.time, (t) => player.seek(t))}>
		{#if shape}<Wave {shape} {high} />{:else}<i class="line"></i>{/if}
		{#if trim}
			{#if trim.cut}<i class="gone" style:left={part(trim.from)} style:right="calc(100% - {part(trim.to)})"></i>
			{:else}<i class="gone" style:left="0" style:right="calc(100% - {part(trim.from)})"></i><i class="gone" style:left={part(trim.to)} style:right="0"></i>{/if}
		{/if}
		<i class="now" style:left={part(player.time)}></i>
	</div>
	{#if trim}
		{#each ['from', 'to'] as const as which (which)}
			<button type="button" class="end {which}" role="slider" aria-label={which === 'from' ? 'From' : 'To'} aria-valuemin={0} aria-valuemax={Math.round(all)} aria-valuenow={Math.round(trim[which])} aria-valuetext={clock(trim[which], 2)} style:left={part(trim[which])} onpointerdown={(e) => drag(e, (t, more) => end(which, t, more))} onkeydown={(e) => keys(e, trim![which], (t) => end(which, t))}><i></i></button>
		{/each}
	{/if}
</div>

<style>
	.track { position: relative; min-width: 0; touch-action: none; user-select: none; -webkit-user-select: none; }
	.time { position: absolute; inset: 0; border-radius: 8px; background: var(--mp-bg-elevated); overflow: hidden; cursor: pointer; }
	.time:focus-visible, .end:focus-visible i { outline: 2px solid var(--mp-cyan); }
	.line { position: absolute; left: 0; right: 0; top: calc(50% - 1px); height: 2px; background: var(--mp-border-strong); }
	.now { position: absolute; top: 0; bottom: 0; width: 2px; margin-left: -1px; background: var(--hot); pointer-events: none; }
	.gone { position: absolute; top: 0; bottom: 0; background: var(--mp-bg-subtle); opacity: 0.82; pointer-events: none; }
	/* As wide as a finger, outside of what's kept. */
	.end { position: absolute; top: -4px; bottom: -4px; width: 44px; padding: 0; border: 0; background: none; cursor: ew-resize; touch-action: none; }
	.end.from { margin-left: -34px; }
	.end.to { margin-left: -10px; }
	.end i { position: absolute; top: 0; bottom: 0; width: 10px; border-radius: 5px; background: var(--mp-text); }
	.end.from i { right: 10px; border-radius: 5px 1px 1px 5px; }
	.end.to i { left: 10px; border-radius: 1px 5px 5px 1px; }
	.end i::after { content: ''; position: absolute; left: 4px; top: 30%; bottom: 30%; width: 2px; border-radius: 1px; background: var(--mp-bg); }
</style>
