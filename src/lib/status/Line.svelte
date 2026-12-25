<script lang="ts">
	import type { Point } from '../server/status/history';

	/**
	 * One measure over time. Zero is the bottom, the highest reading (named below) the top; where the line
	 * breaks, nobody was there to write anything down (the rig was off or in Windows).
	 */
	let { points, from, to, step, label, show }: { points: Point[]; from: number; to: number; /** Milliseconds between two points. */ step: number; label: string; show: (v: number) => string } = $props();

	const top = $derived(Math.max(1e-9, ...points.map((p) => p.avg)) * 1.08);
	const x = (at: number) => (100 * (at - from)) / (to - from);
	const y = (v: number) => 100 - (100 * v) / top;
	/** Stretches without a gap. A stretch of one point is a dot, drawn as a very short line. */
	const runs = $derived.by(() => {
		const out: Point[][] = [];
		for (const p of points) {
			const last = out.at(-1)?.at(-1);
			if (last && p.at - last.at <= step * 2.5) out.at(-1)!.push(p);
			else out.push([p]);
		}
		return out;
	});
	const path = (run: Point[]) => run.map((p, i) => `${i ? 'L' : 'M'}${x(p.at).toFixed(2)} ${y(p.avg).toFixed(2)}`).join('') + (run.length === 1 ? 'h0.01' : '');
	const area = (run: Point[]) => `${path(run)}L${x(run.at(-1)!.at).toFixed(2)} 100L${x(run[0].at).toFixed(2)} 100Z`;
	const peak = $derived(points.reduce<Point | null>((m, p) => (!m || p.avg > m.avg ? p : m), null));
	const last = $derived(points.at(-1));

	let at = $state<number | null>(null);
	const on = $derived(at === null ? null : points[Math.min(at, points.length - 1)]);
	function find(e: PointerEvent) {
		const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const t = from + ((e.clientX - box.left) / box.width) * (to - from);
		let best = 0;
		for (let i = 1; i < points.length; i++) if (Math.abs(points[i].at - t) < Math.abs(points[best].at - t)) best = i;
		at = points.length ? best : null;
	}
	function key(e: KeyboardEvent) {
		const by = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
		if (!by || !points.length) return;
		e.preventDefault();
		at = Math.max(0, Math.min(points.length - 1, (at ?? points.length - 1) + by));
	}
	const day = $derived(to - from > 36 * 3600_000);
	const when = (t: number) => new Date(t).toLocaleString('en-US', day ? { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric' } : { hour: 'numeric', minute: '2-digit' });
</script>

{#if points.length}
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<div
		class="plot"
		role="img"
		aria-label="{label}: now {show(last!.avg)}, highest {show(peak!.avg)} at {when(peak!.at)}{on ? `. ${when(on.at)}: ${show(on.avg)}` : ''}"
		tabindex="0"
		onpointermove={find}
		onpointerdown={find}
		onpointerleave={() => (at = null)}
		onkeydown={key}
		onblur={() => (at = null)}
	>
		<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
			{#each runs as run (run[0].at)}
				<path class="wash" d={area(run)} />
				<path class="line" d={path(run)} />
			{/each}
		</svg>
		{#if on}
			<i class="hair" style:left="{x(on.at)}%"></i>
			<i class="dot" style:left="{x(on.at)}%" style:top="{y(on.avg)}%"></i>
			<div class="tip" class:left={x(on.at) > 60} style:left="{x(on.at)}%"><b>{show(on.avg)}</b> {when(on.at)}</div>
		{:else}
			<i class="dot" style:left="{x(last!.at)}%" style:top="{y(last!.avg)}%"></i>
		{/if}
	</div>
	<p class="ends" aria-hidden="true"><span>{day ? `${Math.round((to - from) / 86_400_000)} days ago` : '24 hours ago'}</span><span>highest {show(peak!.avg)}</span><span>now</span></p>
{:else}
	<p class="none">Nothing measured yet.</p>
{/if}

<style>
	.plot { --series: #7048e8; position: relative; height: 3.4rem; border-bottom: 1px solid var(--mp-border); outline-offset: 4px; touch-action: pan-y; cursor: crosshair; }
	:global([data-theme='dark']) .plot { --series: #9478f0; }
	svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
	.line { fill: none; stroke: var(--series); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; vector-effect: non-scaling-stroke; }
	.wash { fill: var(--series); opacity: 0.1; }
	.dot { position: absolute; width: 8px; height: 8px; margin: -6px 0 0 -6px; border: 2px solid var(--card-solid); border-radius: 50%; background: var(--series); pointer-events: none; }
	.hair { position: absolute; top: 0; bottom: 0; width: 1px; background: var(--mp-border-strong); pointer-events: none; }
	.tip { position: absolute; bottom: calc(100% + 0.3rem); padding: 0.2rem 0.5rem; border: 1px solid var(--mp-border); border-radius: 8px; background: var(--card-solid); font-size: 0.72rem; color: var(--mp-text-muted); white-space: nowrap; pointer-events: none; z-index: 2; }
	.tip.left { transform: translateX(-100%); }
	.tip b { color: var(--mp-text); }
	.ends { display: flex; justify-content: space-between; margin: 0.25rem 0 0; font-size: 0.68rem; color: var(--mp-text-faint); }
	.none { margin: 0; font-size: 0.78rem; color: var(--mp-text-muted); }
</style>
