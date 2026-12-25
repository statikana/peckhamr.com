<script lang="ts">
	import { onMount } from 'svelte';
	import Dialog from '../cosmo/Dialog.svelte';
	import { api } from './client';
	import { guessLecture } from './lecture';

	/**
	 * Lecture notes for every recording in a folder: the course is asked once, each lecture's day
	 * comes from its file name. They wait behind every other job on the rig.
	 */
	let { folder, path, ondone, onclose }: { folder: { id: string; name: string }; /** The folder, as words ("Lectures/EECS 280"). */ path: string; ondone: (message: string) => void; onclose: () => void } = $props();
	let courses = $state.raw<Record<string, string>>({});
	let course = $state('');
	let error = $state('');

	onMount(() => {
		api<{ courses: Record<string, string> }>({ action: 'uploads' }).then(
			(d) => {
				courses = d.courses;
				course ||= guessLecture(path, d.courses).course;
			},
			(err) => (error = err.message)
		);
	});
	async function submit() {
		const d = await api<{ queuing: string[]; skipped: Array<{ name: string; why: string }> }>({}, { action: 'recording_batch', folder: folder.id, op: 'lecture_notes', course });
		const done = d.skipped.filter((s) => ['done already', 'waiting already', 'has notes'].includes(s.why)).length;
		ondone(
			d.queuing.length
				? `${d.queuing.length} recording${d.queuing.length === 1 ? '' : 's'} in line for notes${done ? `, ${done} done or waiting already` : ''}. They go after everything else on the rig.`
				: `Nothing to do in ${folder.name}${done ? `: ${done} done or waiting already` : ': no recordings'}.`
		);
	}
</script>

<Dialog title="Lecture notes for {folder.name}" confirm="Make notes for all" onsubmit={submit} {onclose}>
	{#if error}<p>{error}</p>{/if}
	<label>
		Course
		<select bind:value={course} required>
			<option value="" disabled>Which course?</option>
			{#each Object.entries(courses) as [k, name] (k)}<option value={k}>{name}</option>{/each}
		</select>
	</label>
	<p>Every recording in this folder gets its notes, one after another, behind everything else on the rig. The day of each lecture comes from its name, like “2026-11-09 lecture.mp4”. Recordings with notes done or on the way are left alone.</p>
</Dialog>

<style>
	label { display: grid; gap: 0.3rem; font-weight: 600; }
</style>
