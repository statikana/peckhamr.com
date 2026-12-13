<script module lang="ts">
	// Only one pinned tip at a time: pinning a new one closes the previous.
	let closePinned: (() => void) | null = null;
</script>

<script lang="ts">
	import { onDestroy } from 'svelte';

	interface Props {
		/** Help text; blank lines split paragraphs. */
		text: string;
		/** What the tip is about, for screen readers. */
		label?: string;
	}

	let { text, label = 'this setting' }: Props = $props();

	let btn = $state<HTMLButtonElement | undefined>();
	let hovering = $state(false);
	let pinned = $state(false);
	let pos = $state<{ left: number; top?: number; bottom?: number; width: number }>({ left: 0, top: 0, width: 280 });
	let hideTimer: ReturnType<typeof setTimeout> | null = null;

	const open = $derived(hovering || pinned);
	const paragraphs = $derived(text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean));
	const id = `tip-${Math.random().toString(36).slice(2, 9)}`;

	/** Moves the popover to <body> so panels with overflow:hidden (and <label>s) don't interfere. */
	function portal(node: HTMLElement) {
		document.body.appendChild(node);
		return { destroy: () => node.remove() };
	}

	function place() {
		if (!btn) return;
		const r = btn.getBoundingClientRect();
		const width = Math.min(300, window.innerWidth - 16);
		const left = Math.max(8, Math.min(window.innerWidth - width - 8, r.left + r.width / 2 - width / 2));
		// Open below unless the icon sits in the bottom 40% of the screen.
		pos =
			r.bottom > window.innerHeight * 0.6
				? { left, bottom: window.innerHeight - r.top + 6, width }
				: { left, top: r.bottom + 6, width };
	}

	function show() {
		if (hideTimer) clearTimeout(hideTimer);
		place();
		hovering = true;
	}

	function hideSoon() {
		if (hideTimer) clearTimeout(hideTimer);
		hideTimer = setTimeout(() => (hovering = false), 120);
	}

	function close() {
		pinned = false;
		hovering = false;
		if (closePinned === close) closePinned = null;
	}

	function togglePin(e: MouseEvent) {
		// Inside a <label>: don't let the click toggle the checkbox or focus the input.
		e.preventDefault();
		e.stopPropagation();
		if (pinned) {
			close();
			return;
		}
		if (closePinned && closePinned !== close) closePinned();
		place();
		pinned = true;
		closePinned = close;
	}

	function onKey(e: KeyboardEvent) {
		if (e.key === 'Escape' && open) close();
	}

	function onViewportChange() {
		if (open) place();
	}

	onDestroy(() => {
		if (hideTimer) clearTimeout(hideTimer);
		if (closePinned === close) closePinned = null;
	});
</script>

<svelte:window onkeydown={onKey} onresize={onViewportChange} onscrollcapture={onViewportChange} />

<button
	bind:this={btn}
	type="button"
	class="info-btn"
	class:active={pinned}
	aria-label="About {label}"
	aria-expanded={pinned}
	aria-describedby={open ? id : undefined}
	onclick={togglePin}
	onmouseenter={show}
	onmouseleave={hideSoon}
	onfocus={show}
	onblur={hideSoon}>i</button
>

{#if open}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		use:portal
		{id}
		class="info-pop"
		class:pinned
		role="tooltip"
		style:left="{pos.left}px"
		style:top={pos.top !== undefined ? `${pos.top}px` : 'auto'}
		style:bottom={pos.bottom !== undefined ? `${pos.bottom}px` : 'auto'}
		style:width="{pos.width}px"
		onmouseenter={show}
		onmouseleave={hideSoon}
	>
		{#if pinned}
			<button type="button" class="info-close" aria-label="Close" onclick={close}>✕</button>
		{/if}
		{#each paragraphs as p}
			<p>{p}</p>
		{/each}
	</div>
{/if}

<style>
	.info-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
		width: 0.95rem;
		height: 0.95rem;
		padding: 0;
		margin-left: 0.15rem;
		border-radius: 999px;
		border: 1px solid var(--mp-border-strong);
		background: transparent;
		color: var(--mp-text-muted);
		font: italic 600 0.62rem/1 Georgia, 'Times New Roman', serif;
		text-transform: none;
		letter-spacing: 0;
		cursor: help;
		vertical-align: middle;
	}
	.info-btn:hover,
	.info-btn:focus-visible,
	.info-btn.active {
		border-color: var(--mp-accent);
		color: var(--mp-accent);
		outline: none;
	}
	/* Portaled to <body>, so these need :global. */
	:global(.info-pop) {
		position: fixed;
		z-index: 400;
		box-sizing: border-box;
		max-height: min(60vh, 22rem);
		overflow-y: auto;
		padding: 0.65rem 0.8rem;
		border-radius: 10px;
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg-elevated, #fff);
		color: var(--mp-text, #222);
		box-shadow: 0 14px 36px -14px rgba(0, 0, 0, 0.4);
		font: 400 0.78rem/1.45 var(--ui-font, system-ui, sans-serif);
		text-transform: none;
		letter-spacing: normal;
	}
	:global(.info-pop.pinned) {
		padding-right: 1.9rem;
	}
	:global(.info-pop p) {
		margin: 0;
	}
	:global(.info-pop p + p) {
		margin-top: 0.45rem;
	}
	:global(.info-pop .info-close) {
		position: absolute;
		top: 0.35rem;
		right: 0.35rem;
		width: 1.3rem;
		height: 1.3rem;
		padding: 0;
		border: none;
		border-radius: 6px;
		background: transparent;
		color: var(--mp-text-muted, #666);
		font-size: 0.8rem;
		line-height: 1;
		cursor: pointer;
	}
	:global(.info-pop .info-close:hover) {
		background: var(--mp-bg, #f3f3f3);
		color: var(--mp-text, #222);
	}
</style>
