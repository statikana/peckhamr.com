<script lang="ts">
	import HowFar from '../cosmo/HowFar.svelte';
	import type { Place } from '../cosmo/playback';
	import type { CourseOverview } from '../server/notes/overview';
	import ExamTalk from './ExamTalk.svelte';
	import { whenIs } from './soon';

	/** What's open in one course: exams and what was said about them, recordings without notes, photos of pages that wait. */
	let { course, open, places, isOpen, ontoggle, fileHref, pagesHref, onmake }: { course: string; open: CourseOverview; /** How far each recording was played. */ places: Record<string, Place>; /** Which parts are folded open. */ isOpen: (key: string) => boolean; ontoggle: (key: string, on: boolean) => void; fileHref: (id: string, spot?: number) => string; pagesHref: string; onmake: (folder: string) => void } = $props();
	const todo = $derived(open.without.filter((r) => !r.waiting));
	const waiting = $derived(open.without.length - todo.length);
	/** The next few, and later ones that something was said about already. */
	const next = $derived(open.next.filter((d, i) => i < 4 || d.said));
	const recordings = $derived(open.recordings === 1 ? '1 recording' : `${open.recordings} recordings`);
</script>

{#snippet talk(exam: string, count: number, label?: string)}
	{@const key = `${course} ${exam}`}
	<ExamTalk {course} {exam} {count} {label} {fileHref} open={isOpen(key)} ontoggle={(on) => ontoggle(key, on)} />
{/snippet}

{#if open.next.length || open.over.length || open.about || open.recordings || open.photos}
	<ul>
		{#each next as d (d.day + d.title)}
			<li><a href={fileHref(d.file)} title="From this file in Cosmo">{d.title}</a> <small>{whenIs(d)}</small>{#if d.said}{@render talk(`${d.day} ${d.title}`, d.said)}{/if}</li>
		{/each}
		{#if open.about}<li>{@render talk('', open.about, 'About exams')}</li>{/if}
		{#if open.over.length}
			<li>
				<details>
					<summary>{open.over.length === 1 ? '1 exam that’s over' : `${open.over.length} exams that are over`}</summary>
					<ul>{#each open.over as d (d.day + d.title)}<li><span>{d.title}</span> <small>{new Date(`${d.day}T12:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</small>{@render talk(`${d.day} ${d.title}`, d.said!)}</li>{/each}</ul>
				</details>
			</li>
		{/if}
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
	@media (pointer: coarse) { summary { padding: 0.7rem 0; } }
	details ul { margin: 0.3rem 0 0; padding: 0 0 0 0.9rem; background: none; gap: 0.25rem; }
</style>
