<script lang="ts">
	import { onMount } from 'svelte';
	import Dialog from '../cosmo/Dialog.svelte';
	import { api } from './client';
	import { guessLecture } from './lecture';

	/** Which course and day a recording is from, before the rig writes notes from it. */
	let { file, folder, onqueued, onclose }: { file: { id: string; name: string; updated_at: number }; /** The folders it's in, as words. */ folder: string; onqueued: (jobId: string) => void; onclose: () => void } = $props();
	let courses = $state.raw<Record<string, string>>({});
	let course = $state('');
	let date = $state('');
	let error = $state('');

	onMount(() => {
		api<{ courses: Record<string, string> }>({ action: 'uploads' }).then(
			(d) => {
				courses = d.courses;
				const g = guessLecture(`${folder}/${file.name}`, d.courses);
				course ||= g.course;
				date ||= g.date;
			},
			(err) => (error = err.message)
		);
	});
	async function submit() {
		const d = await api<{ id: string }>({}, { action: 'lecture', file: file.id, course, date });
		onqueued(d.id);
	}
</script>

<Dialog title="Lecture notes from {file.name}" confirm="Make notes" onsubmit={submit} {onclose}>
	{#if error}<p>{error}</p>{/if}
	<label>Course
		<select bind:value={course} required>
			<option value="" disabled>Which course?</option>
			{#each Object.entries(courses) as [k, name] (k)}<option value={k}>{name}</option>{/each}
		</select>
	</label>
	<label>Day of the lecture <input type="date" bind:value={date} required /></label>
	<p>The rig transcribes it, reads the slides and writes the notes into your vault. A full lecture can take an hour or more. You can close this page.</p>
</Dialog>

<style>
	label { display: grid; gap: 0.3rem; font-weight: 600; }
</style>
