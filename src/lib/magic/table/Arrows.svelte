<script lang="ts">
	/** Attack, block and target arrows. They follow cards as they move, so positions are read every frame. */
	import { arrowPath } from './arrows.ts';
	import type { TableController } from './tableController.svelte.ts';

	let { t }: { t: TableController } = $props();

	let pointer = { x: 0, y: 0 };
	/** A finger that isn't dragging isn't pointing at anything. */
	let touch = false;
	let drawn = $state.raw<Array<{ id: string; kind: string; d: string; x: number; y: number; r: number }>>([]);

	function centre(id: string): { x: number; y: number; hw: number; hh: number } | null {
		const visible = (sel: string) => [...document.querySelectorAll(sel)].find((e) => e.getBoundingClientRect().width > 0);
		let el = visible(`[data-game-id="${CSS.escape(id)}"]`);
		if (!el) {
			// Not on screen: point at its controller instead.
			const owner = t.board.permanentsById[id]?.controllerId ?? id;
			el = visible(`[data-plate="${CSS.escape(owner)}"]`);
		}
		if (!el) return null;
		const r = el.getBoundingClientRect();
		return { x: r.left + r.width / 2, y: r.top + r.height / 2, hw: r.width / 2, hh: r.height / 2 };
	}

	function measure(): void {
		const next: typeof drawn = [];
		for (const a of t.arrows) {
			if (!a.to && touch && !t.drag) continue;
			const from = centre(a.from);
			const to = a.to ? centre(a.to) : { ...pointer, hw: 0, hh: 0 };
			if (!from || !to) continue;
			const dx = to.x - from.x;
			const dy = to.y - from.y;
			if (Math.hypot(dx, dy) < 12) continue;
			// Stop near the middle of the target, not dead centre, so its numbers stay readable.
			const pull = a.to ? Math.min(0.4, Math.min(to.hw, to.hh) / Math.hypot(dx, dy)) * 0.5 : 0;
			const x = to.x - dx * pull;
			const y = to.y - dy * pull;
			next.push({ id: a.id, kind: a.kind, d: arrowPath(from.x, from.y, x, y), x, y, r: a.to ? 7 : 5 });
		}
		drawn = next;
	}

	function follow(e: PointerEvent): void {
		pointer = { x: e.clientX, y: e.clientY };
		touch = e.pointerType !== 'mouse';
	}

	const active = $derived(t.arrows.length > 0);
	$effect(() => {
		if (!active) {
			drawn = [];
			return;
		}
		let raf = 0;
		const loop = () => {
			measure();
			raf = requestAnimationFrame(loop);
		};
		loop();
		return () => cancelAnimationFrame(raf);
	});
</script>

<svelte:window
	onpointermove={follow}
	onpointerdown={follow}
/>

<svg aria-hidden="true">
	{#each drawn as a (a.id)}
		<g class={a.kind}>
			<path class="under" d={a.d} />
			<path d={a.d} />
			<circle cx={a.x} cy={a.y} r={a.r} />
		</g>
	{/each}
</svg>

<style>
	svg {
		position: fixed;
		inset: 0;
		z-index: 60;
		width: 100%;
		height: 100%;
		pointer-events: none;
	}
	path {
		fill: none;
		stroke: var(--c);
		stroke-width: 4;
		stroke-linecap: round;
	}
	.under {
		stroke: rgba(16, 9, 24, 0.5);
		stroke-width: 8;
	}
	circle {
		fill: var(--c);
		stroke: rgba(16, 9, 24, 0.5);
		stroke-width: 2;
	}
	.attack {
		--c: #ff5d92;
	}
	.block {
		--c: #5aa7ff;
	}
	.target {
		--c: #ffc46b;
	}
	.link {
		--c: #b196ff;
	}
	.target path:not(.under) {
		stroke-dasharray: 3 9;
	}
</style>
