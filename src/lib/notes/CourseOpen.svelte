<script lang="ts">
	import HowFar from '../cosmo/HowFar.svelte';
	import type { Place } from '../cosmo/playback';
	import type { CourseOverview } from '../server/notes/overview';
	import { whenIs } from './soon';

	/** What's open in one course: exams, recordings without notes, photos of pages that wait. */
	let { open, places, fileHref, pagesHref, onmake }: { open: CourseOverview; /** How far each recording was played. */ places: Record<string, Place>; fileHref: (id: string) => string; pagesHref: string; onmake: (folder: string) => void } = $props();
	const todo = $derived(open.without.filter((r) => !r.waiting));
	const waiting = $derived(open.without.length - todo.length);
	const recordings = $derived(open.recordings === 1 ? '1 recording' : `${open.recordings} recordings`);
</script>

{#if open.next.length || open.recordings || open.photos}
	<ul>
		{#each open.next.slice(0, 4) as d (d.day + d.title)}
			<li><a href={fileHref(d.file)} title="From this file in Cosmo">{d.title}</a> <small>{whenIs(d)}</small></li>
		{/each}
		{#if todo.length}
			<li>
				<details>
					<summary>{todo.length === open.recordings ? `${recordings} without notes` : `${todo.length} of ${recordings} without notes`}</summary>
					<ul>{#each todo as r (r.id)}<li><a href={fileHref(r.id)}>{r.name}</a><HowFar place={places[r.id]} /></li>{/each}</ul>
				</details>
				<button type="button" class="cv-btn" onclick={() => onmake(open.folder)}>Make notes</button>
			</li>
		{:else if open.recordings && !waiting}
			<li><small>{open.recordings === 1 ? 'Its recording has notes' : `All ${recordings} have notes`}</small></li>
		{/if}
		{#if waiting}<li><small>{waiting === 1 ? '1 recording is' : `${waiting} recordings are`} in line for notes</small></li>{/if}
		{#if open.photos}<li><a href={pagesHref}>{open.photos === 1 ? '1 photo of a page is' : `${open.photos} photos of pages are`} waiting for you</a></li>{/if}
	</ul>
{/if}

<style>
	ul { list-style: none; margin: 0 0.5rem 0.4rem; padding: 0.55rem 0.7rem; border-radius: 10px; background: var(--mp-bg-subtle); display: grid; gap: 0.4rem; font-size: 0.8rem; color: var(--mp-text-body); }
	li { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 0.1rem 0.8rem; min-width: 0; overflow-wrap: anywhere; }
	a { color: var(--mp-text); }
	small { font-size: 0.74rem; color: var(--mp-text-muted); }
	summary { padding: 0; cursor: pointer; }
	details { flex: 1; min-width: 0; }
	details ul { margin: 0.3rem 0 0; padding: 0 0 0 0.9rem; background: none; gap: 0.25rem; }
</style>
