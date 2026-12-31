<script lang="ts">
	/** Saving everything that's open at once. */
	import type { How } from '../all.svelte.ts';
	import type { Work } from '../work.svelte.ts';

	let { work }: { work: Work } = $props();
	const { all } = $derived(work);
	const HOW: Array<[How, string]> = [['zip', 'ZIP'], ['pdf', 'One PDF'], ['down', 'One tall picture'], ['side', 'One wide picture']];
</script>

<div class="together">
	{#if all.busy}
		<progress max={all.busy.of} value={all.busy.done} aria-label="Progress"></progress>
		<span class="s-note" role="status">{all.busy.done + 1} of {all.busy.of}</span>
		<button type="button" class="s-chip" onclick={all.stop}>Stop</button>
	{:else}
		<span class="s-label">All {work.items.length}:</span>
		{#each HOW as [how, label] (how)}<button type="button" class="s-chip" onclick={() => all.run(how)}>{label}</button>{/each}
		{#if work.owner}<button type="button" class="s-chip" onclick={() => all.run('cosmo')}>To Cosmo</button>{/if}
	{/if}
</div>
{#if all.said}<p class="s-note said" role="status">{all.said}{#if all.folder}. <a href="/cosmo/#folder={encodeURIComponent(all.folder)}">Show</a>{/if}</p>{/if}

<style>
	.together { display: flex; align-items: center; gap: 0.4rem; padding: 0.5rem 0.8rem; border-top: 1px solid var(--mp-border); overflow-x: auto; scrollbar-width: none; }
	.together > * { flex: none; }
	@media (min-width: 900px) { .together { flex-wrap: wrap; } }
	progress { flex: 1; min-width: 3rem; height: 7px; accent-color: var(--hot); }
	.said { padding: 0 0.9rem 0.6rem; }
</style>
