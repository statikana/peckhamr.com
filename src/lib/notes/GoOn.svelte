<script lang="ts">
	import { driveAction } from '../cosmo/drive/api';
	import HowFar from '../cosmo/HowFar.svelte';
	import type { GoOn } from '../server/notes/overview';

	/** Recordings to go on with, over the notes. Taken off the list, one comes back once it's played again. */
	let { recordings, codeOf, fileHref }: { recordings: GoOn[]; codeOf: (course: string) => string; fileHref: (id: string) => string } = $props();

	/**
	 * Taken off here, by when it was last played: after that it's on the list again. It stays in its row
	 * until the list is read again, so that a second tap doesn't hit the next one.
	 */
	let off = $state<Record<string, number>>({});
	let failed = $state('');

	async function take({ id, place }: GoOn, away: boolean) {
		off[id] = away ? place.at : 0;
		failed = '';
		try {
			await driveAction({ action: 'place_off', id, off: away });
		} catch (err) {
			off[id] = away ? 0 : place.at;
			failed = err instanceof TypeError ? 'Can’t reach Cosmo. The rig may be off or restarting.' : (err as Error).message;
		}
	}
</script>

{#if recordings.length}
	<section aria-labelledby="go-on">
		<h2 id="go-on">Go on watching</h2>
		<ul>
			{#each recordings as r (r.id)}
				<li>
					{#if off[r.id] === r.place.at}
						<p>Off the list until you play it again</p>
						<button type="button" class="undo" onclick={() => take(r, false)}>Undo</button>
					{:else}
						<a href={fileHref(r.id)}><span>{r.name}</span><small>{codeOf(r.course)}<HowFar place={r.place} /></small></a>
						<button type="button" onclick={() => take(r, true)} aria-label="Take {r.name} off this list" title="Take it off this list">✕</button>
					{/if}
				</li>
			{/each}
		</ul>
		{#if failed}<p class="failed">{failed}</p>{/if}
	</section>
{/if}

<style>
	section { margin: 0 0.4rem 0.6rem; padding: 0.55rem 0.3rem 0.3rem 0.7rem; border-radius: 10px; background: var(--mp-bg-subtle); }
	h2 { margin: 0 0 0.15rem; font: 600 0.72rem var(--ui-font); color: var(--mp-text-muted); }
	ul { list-style: none; margin: 0; padding: 0; }
	li { display: flex; align-items: center; min-height: 3.2rem; }
	a { flex: 1; min-width: 0; display: grid; gap: 0.1rem; padding: 0.4rem 0; color: var(--mp-text); font-size: 0.84rem; line-height: 1.35; text-decoration: none; overflow-wrap: anywhere; }
	a:hover span { text-decoration: underline; }
	small { display: flex; align-items: center; gap: 0.7rem; font-size: 0.72rem; color: var(--mp-text-muted); }
	p { flex: 1; margin: 0; font-size: 0.8rem; color: var(--mp-text-muted); }
	button { flex: none; min-width: 2.25rem; height: 2.25rem; border: 0; border-radius: 8px; background: none; color: var(--mp-text-faint); font-size: 0.85rem; cursor: pointer; }
	button:hover { background: var(--mp-bg-hover); color: var(--mp-text); }
	.undo { padding: 0 0.6rem; color: var(--mp-accent); font-weight: 600; font-size: 0.8rem; }
	.failed { padding: 0.2rem 0 0.3rem; color: var(--mp-red); }
	@media (max-width: 860px) {
		a { font-size: 0.92rem; padding: 0.5rem 0; }
		button { min-width: 44px; height: 44px; }
	}
</style>
