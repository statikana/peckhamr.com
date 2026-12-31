<script lang="ts">
	/**
	 * A picture to read from. It fits the width, and comes closer with two fingers, a double tap, Ctrl and
	 * the wheel (that's also what a trackpad says for a pinch) or the buttons. Moving around in it is
	 * scrolling, so a finger, a trackpad and the arrow keys all do what they do elsewhere.
	 */
	import { tick } from 'svelte';

	let { src, alt, onturn }: { src: string; alt: string; onturn: () => void } = $props();
	const MOST = 6;
	const CLOSER = 2.5;
	let box = $state<HTMLDivElement>();
	let zoom = $state(1);

	/** The point under (x, y) stays there. */
	async function to(next: number, x = box!.clientWidth / 2, y = box!.clientHeight / 2) {
		next = Math.min(MOST, Math.max(1, next));
		const by = next / zoom;
		const [left, top] = [(box!.scrollLeft + x) * by - x, (box!.scrollTop + y) * by - y];
		zoom = next;
		await tick();
		box?.scrollTo(left, top);
	}
	const inBox = (x: number, y: number) => {
		const r = box!.getBoundingClientRect();
		return [x - r.left, y - r.top] as const;
	};

	let tapped = { at: 0, x: 0, y: 0 };
	function tap(e: MouseEvent) {
		const near = Math.hypot(e.clientX - tapped.x, e.clientY - tapped.y) < 30;
		if (near && e.timeStamp - tapped.at < 350) {
			tapped.at = 0;
			void to(zoom > 1.05 ? 1 : CLOSER, ...inBox(e.clientX, e.clientY));
		} else tapped = { at: e.timeStamp, x: e.clientX, y: e.clientY };
	}

	// Listeners that may stop the browser from zooming the whole page; Svelte's own can't.
	$effect(() => {
		const el = box!;
		let apart = 0;
		const two = (e: TouchEvent) => {
			if (e.touches.length !== 2) return void (apart = 0);
			e.preventDefault();
			const [a, b] = e.touches;
			const now = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
			if (apart) void to((zoom * now) / apart, ...inBox((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2));
			apart = now;
		};
		const wheel = (e: WheelEvent) => {
			if (!e.ctrlKey && !e.metaKey) return;
			e.preventDefault();
			void to(zoom * Math.exp(-e.deltaY / 200), ...inBox(e.clientX, e.clientY));
		};
		const not = { passive: false };
		el.addEventListener('touchstart', two, not);
		el.addEventListener('touchmove', two, not);
		el.addEventListener('wheel', wheel, not);
		return () => {
			el.removeEventListener('touchstart', two);
			el.removeEventListener('touchmove', two);
			el.removeEventListener('wheel', wheel);
		};
	});
</script>

<div class="zoom">
	<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
	<div class="box" bind:this={box} role="group" aria-label={alt} tabindex="0" onclick={tap}>
		<img {src} {alt} style:width="{zoom * 100}%" draggable="false" />
	</div>
	<div class="tools">
		<button type="button" onclick={() => to(zoom / 1.5)} disabled={zoom <= 1} aria-label="Smaller">−</button>
		<button type="button" onclick={() => to(zoom * 1.5)} disabled={zoom >= MOST} aria-label="Larger">+</button>
		<button type="button" onclick={onturn}>Turn</button>
	</div>
</div>

<style>
	.zoom {
		position: relative;
		display: flex;
		flex: 1;
		min-height: 0;
	}
	.box {
		flex: 1;
		overflow: auto;
		overscroll-behavior: contain;
		touch-action: pan-x pan-y;
		background: var(--mp-bg-subtle);
	}
	img {
		display: block;
		max-width: none;
		/* Its last lines can be scrolled out from under the buttons. */
		margin-bottom: 3.5rem;
		-webkit-user-select: none;
		user-select: none;
	}
	.tools {
		position: absolute;
		right: 0.6rem;
		bottom: 0.6rem;
		display: flex;
		border: 1px solid var(--mp-border-strong);
		border-radius: var(--r-sm);
		background: var(--mp-bg-elevated);
		overflow: hidden;
	}
	.tools button {
		min-width: 2.4rem;
		height: 2.2rem;
		padding: 0 0.7rem;
		border: none;
		background: transparent;
		color: var(--mp-text);
		font: 600 0.9rem var(--ui-font);
		cursor: pointer;
	}
	.tools button + button {
		border-left: 1px solid var(--mp-border);
	}
	.tools button:hover:not(:disabled) {
		background: var(--mp-bg-hover);
	}
	.tools button:disabled {
		color: var(--mp-text-faint);
		cursor: default;
	}
	@media (pointer: coarse) {
		.tools button {
			min-width: 44px;
			height: 44px;
		}
	}
</style>
