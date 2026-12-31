<script lang="ts">
	/** How far something is that takes a while, how long it still takes, and a way to stop it. */
	import type { Going } from '../make.ts';
	import { long } from './long.ts';

	let { going, stop }: { going: Going; stop: () => void } = $props();
</script>

<div class="doing">
	<progress max="1" value={going.done || undefined} aria-label="Progress"></progress>
	<button type="button" class="s-chip" onclick={stop}>Stop</button>
	<span class="s-note" role="status">{going.what}{going.done > 0 ? `, ${Math.round(going.done * 100)}%` : ''}{going.left ? `, ${long(going.left)} left` : ''}</span>
</div>

<style>
	.doing { display: grid; grid-template-columns: 1fr auto; align-items: center; gap: 0.1rem 0.7rem; }
	progress { width: 100%; height: 7px; accent-color: var(--hot); }
	.s-note { grid-column: 1; grid-row: 2; font-variant-numeric: tabular-nums; }
	.s-chip { grid-row: 1 / 3; grid-column: 2; }
</style>
