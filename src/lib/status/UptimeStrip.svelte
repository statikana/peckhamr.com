<script lang="ts">
	/** How much of each day a service was up: a full bar is all day, a shorter one is less, a flat line is no readings. */
	let { name, days, share, now }: { name: string; days: Array<number | null>; share: number; now: number } = $props();

	const DAY = 86_400_000;
	const dateOf = (i: number) => new Date(now - (days.length - 1 - i) * DAY).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
	/** Rounded down, so 100% means all of it. */
	const percent = (v: number) => `${v >= 1 ? 100 : v >= 0.99 ? (Math.floor(v * 1000) / 10).toFixed(1) : Math.floor(v * 100)}%`;
	const down = (v: number) => {
		const min = Math.round((1 - v) * 1440);
		return min < 1 ? 'up all day' : min < 90 ? `down ${min} min` : `down ${(min / 60).toFixed(1)} h`;
	};
	const grade = (v: number) => (v >= 0.995 ? 'good' : v >= 0.95 ? 'warn' : 'bad');
	const worst = $derived(days.reduce<number>((w, d, i) => (d !== null && (days[w] === null || d < days[w]!) ? i : w), 0));

	let on = $state<number | null>(null);
	function find(e: PointerEvent) {
		const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
		on = Math.max(0, Math.min(days.length - 1, Math.floor(((e.clientX - box.left) / box.width) * days.length)));
	}
	function key(e: KeyboardEvent) {
		const by = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
		if (!by) return;
		e.preventDefault();
		on = Math.max(0, Math.min(days.length - 1, (on ?? days.length - 1) + by));
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
	class="strip"
	role="img"
	aria-label="{name}: up {percent(share)} of the last {days.length} days{days[worst] !== null && days[worst]! < 0.995 ? `, worst on ${dateOf(worst)} (${percent(days[worst]!)})` : ''}{on !== null ? `. ${dateOf(on)}: ${days[on] === null ? 'no readings' : percent(days[on]!)}` : ''}"
	tabindex="0"
	onpointermove={find}
	onpointerdown={find}
	onpointerleave={() => (on = null)}
	onkeydown={key}
	onblur={() => (on = null)}
>
	{#each days as d, i (i)}<i class={d === null ? 'none' : grade(d)} class:on={on === i} style:height={d === null ? undefined : `${Math.max(18, d * 100)}%`}></i>{/each}
	{#if on !== null}
		<div class="tip" class:left={on > days.length * 0.6} style:left="{(100 * (on + 0.5)) / days.length}%"><b>{days[on] === null ? 'No readings' : percent(days[on]!)}</b> {dateOf(on)}{days[on] === null ? '' : `, ${down(days[on]!)}`}</div>
	{/if}
</div>

<style>
	.strip { --good: #19875a; --warn: #b07800; --bad: #d6336c; position: relative; display: flex; align-items: flex-end; gap: 2px; width: 100%; max-width: 24rem; height: 1.15rem; outline-offset: 3px; touch-action: pan-y; }
	:global([data-theme='dark']) .strip { --good: #2fa06c; --warn: #c08a1e; --bad: #e0557f; }
	i { flex: 1; min-width: 0; border-radius: 2px 2px 0 0; }
	.good { background: var(--good); }
	.warn { background: var(--warn); }
	.bad { background: var(--bad); }
	.none { height: 1px; background: var(--mp-border-strong); border-radius: 0; }
	.on { filter: brightness(1.2); }
	.tip { position: absolute; bottom: calc(100% + 0.3rem); padding: 0.2rem 0.5rem; border: 1px solid var(--mp-border); border-radius: 8px; background: var(--card-solid); font-size: 0.72rem; color: var(--mp-text-muted); white-space: nowrap; pointer-events: none; z-index: 2; }
	.tip.left { transform: translateX(-100%); }
	.tip b { color: var(--mp-text); }
</style>
