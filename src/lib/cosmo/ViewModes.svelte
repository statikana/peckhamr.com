<script lang="ts" generics="T extends string">
	/** The switch above a file that can be shown in more than one way. */
	let { mode = $bindable(), options }: { mode: T; options: T[] } = $props();
</script>

<div class="modes" role="group" aria-label="View">
	{#each options as o (o)}
		<button type="button" class:active={mode === o} aria-pressed={mode === o} onclick={() => (mode = o)}>{o[0].toUpperCase() + o.slice(1)}</button>
	{/each}
</div>

<style>
	.modes { display: flex; width: fit-content; gap: 0.15rem; padding: 0.2rem; margin: 0 0 0.9rem auto; border-radius: 999px; background: var(--mp-bg-subtle); }
	button { border: 0; background: none; cursor: pointer; font: 600 0.76rem var(--ui-font); color: var(--mp-text-muted); padding: 0.35rem 0.8rem; border-radius: 999px; }
	button.active { background: var(--mp-bg-elevated); color: var(--mp-text); }
</style>
