<script lang="ts">

	/**
	 * Fixed, full-viewport Bloom background:
	 * - a large pastel wash that rotates very slowly (compositor-only transform)
	 * - soft color blots that rise (fade + swell) and fall away, each one jumping
	 *   to a new random spot/size/color while invisible between cycles.
	 * Blots are created on mount (random positions would mismatch SSR) and are
	 * static under prefers-reduced-motion.
	 *
	 * `calm` (used on working apps such as notes, drive, courses): a still wash
	 * and three still blots. Same colors, no motion.
	 */
	interface Blot {
		id: number;
		x: number;
		y: number;
		size: number;
		color: number;
		duration: number;
		delay: number;
		drift: number;
	}

	let { count = 8, calm = false }: { count?: number; calm?: boolean } = $props();
	let blots = $state<Blot[]>([]);
	let reduced = $state(false);
	let seq = 0;

	const rand = (min: number, max: number) => min + Math.random() * (max - min);

	function makeBlot(initial: boolean): Blot {
		return {
			id: seq++,
			x: rand(-8, 92),
			y: rand(-8, 92),
			size: rand(28, 58),
			color: Math.floor(rand(0, 5)),
			duration: rand(11, 19),
			delay: initial ? -rand(0, 16) : 0,
			drift: rand(-6, 6)
		};
	}

	function respawn(index: number) {
		blots[index] = makeBlot(false);
	}

	const CALM_BLOTS: Blot[] = [
		{ id: -1, x: 8, y: 12, size: 46, color: 0, duration: 0, delay: 0, drift: 0 },
		{ id: -2, x: 88, y: 20, size: 40, color: 1, duration: 0, delay: 0, drift: 0 },
		{ id: -3, x: 70, y: 92, size: 44, color: 3, duration: 0, delay: 0, drift: 0 }
	];

	// Re-runs when `calm` changes (the layout persists across navigations).
	$effect(() => {
		const isCalm = calm;
		reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		if (isCalm) {
			blots = CALM_BLOTS;
			return;
		}
		const n = window.innerWidth < 640 ? Math.ceil(count * 0.6) : count;
		blots = Array.from({ length: n }, () => makeBlot(true));
	});
</script>

<div class="bloom-bg" class:still={reduced || calm} class:calm aria-hidden="true">
	<div class="wash"></div>
	{#each blots as b, i (b.id)}
		<span
			class="blot c{b.color}"
			style="left:{b.x}vw; top:{b.y}vh; width:{b.size}vmax; height:{b.size}vmax; --dur:{b.duration}s; --delay:{b.delay}s; --drift:{b.drift}vh;"
			onanimationiteration={() => respawn(i)}
		></span>
	{/each}
</div>

<style>
	.bloom-bg {
		position: fixed;
		inset: 0;
		z-index: -1;
		overflow: hidden;
		pointer-events: none;
		background: var(--b-bg);
	}
	/* Slowly shifting base: soft radial fields (no filter, transform-only animation). */
	.wash {
		position: absolute;
		inset: -25%;
		opacity: var(--b-wash-opacity);
		background:
			radial-gradient(closest-side at 25% 30%, var(--b-c0), transparent),
			radial-gradient(closest-side at 75% 25%, var(--b-c1), transparent),
			radial-gradient(closest-side at 60% 75%, var(--b-c3), transparent),
			radial-gradient(closest-side at 20% 80%, var(--b-c2), transparent);
		animation: shift 70s ease-in-out infinite alternate;
	}
	@keyframes shift {
		0% {
			transform: translate(0, 0) rotate(0deg) scale(1);
		}
		50% {
			transform: translate(6%, -4%) rotate(12deg) scale(1.08);
		}
		100% {
			transform: translate(-5%, 5%) rotate(-10deg) scale(1);
		}
	}
	.blot {
		position: absolute;
		border-radius: 50%;
		transform: translate(-50%, -50%) scale(0.55);
		opacity: 0;
		background: radial-gradient(
			circle,
			var(--c) 0%,
			color-mix(in srgb, var(--c) 55%, transparent) 38%,
			transparent 70%
		);
		animation: rise var(--dur) ease-in-out var(--delay) infinite;
		will-change: transform, opacity;
	}
	.c0 {
		--c: var(--b-c0);
	}
	.c1 {
		--c: var(--b-c1);
	}
	.c2 {
		--c: var(--b-c2);
	}
	.c3 {
		--c: var(--b-c3);
	}
	.c4 {
		--c: var(--b-c4);
	}
	@keyframes rise {
		0% {
			opacity: 0;
			transform: translate(-50%, calc(-50% + var(--drift))) scale(0.55);
		}
		45%,
		55% {
			opacity: var(--b-blot-opacity);
			transform: translate(-50%, -50%) scale(1);
		}
		100% {
			opacity: 0;
			transform: translate(-50%, calc(-50% - var(--drift))) scale(1.12);
		}
	}
	.still .wash,
	.still .blot {
		animation: none;
	}
	.still .blot {
		opacity: calc(var(--b-blot-opacity) * 0.7);
		transform: translate(-50%, -50%);
	}
	.calm .wash {
		opacity: calc(var(--b-wash-opacity) * 0.6);
	}
	.calm .blot {
		opacity: calc(var(--b-blot-opacity) * 0.45);
	}
</style>
