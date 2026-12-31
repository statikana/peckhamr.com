<script lang="ts">
	/** Draw a line along what should be level, or upright, and the picture is turned to match. */
	import type { Part } from './parts.ts';
	import type { Place } from './view.svelte.ts';

	let { part }: { part: Part } = $props();
	let line = $state<{ from: Place; to: Place } | null>(null);

	/** How far the line is from level or upright, whichever is closer. */
	function off({ from, to }: { from: Place; to: Place }) {
		const { wide, high } = part.stage.view;
		const angle = (Math.atan2((to.y - from.y) * high, (to.x - from.x) * wide) * 180) / Math.PI;
		return angle - Math.round(angle / 90) * 90;
	}
	$effect(() => {
		if (!part.mine.level) return;
		return part.stage.use({
			cursor: 'crosshair',
			down: (at) => (line = { from: at, to: at }),
			move: (at) => line && (line = { ...line, to: at }),
			cancel: () => (line = null),
			up() {
				const { wide, high } = part.stage.view;
				if (line && Math.hypot((line.to.x - line.from.x) * wide, (line.to.y - line.from.y) * high) > 24) {
					let angle = (part.step.values.angle as number) - off(line);
					angle -= Math.round(angle / 360) * 360;
					// Nobody straightens a photo to get empty corners.
					part.set({ angle: Number(angle.toFixed(1)), ...(part.mine.levelled ? {} : { corners: 'cut' }) });
					part.mine.levelled = true;
					part.mine.level = false;
				}
				line = null;
			}
		});
	});
</script>

{#if part.mine.level}
	{#if line}
		<svg aria-hidden="true">
			<!-- Light on dark, so it shows on every picture. -->
			{#each ['dark', 'light'] as tone (tone)}<line class={tone} x1="{line.from.x * 100}%" y1="{line.from.y * 100}%" x2="{line.to.x * 100}%" y2="{line.to.y * 100}%" />{/each}
		</svg>
		<b style:left="{line.to.x * 100}%" style:top="{line.to.y * 100}%">{off(line).toFixed(1)}°</b>
	{/if}
{/if}

<style>
	svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; }
	line { stroke-linecap: round; }
	.dark { stroke: #000; stroke-width: 4; }
	.light { stroke: #fff; stroke-width: 2; }
	b { position: absolute; translate: -50% -3.2rem; padding: 0.15rem 0.5rem; border-radius: 999px; background: var(--mp-btn-bg); color: var(--mp-btn-fg); font: 600 0.8rem var(--mono-font); pointer-events: none; }
</style>
