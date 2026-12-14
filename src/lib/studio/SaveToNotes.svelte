<script lang="ts">
	import { buildTranscriptNote, noteCourses, titleFromFile } from './transcriptNote';

	interface Props {
		text: string;
		/** Name of the file the text came from. */
		sourceName: string;
		onSaved: (path: string) => void;
		onCancel: () => void;
	}
	let { text, sourceName, onSaved, onCancel }: Props = $props();

	const COURSE_KEY = 'studio-notes-course';
	const courses = noteCourses();

	function lastCourse(): string {
		try {
			const last = localStorage.getItem(COURSE_KEY);
			if (last && courses.some((c) => c.key === last)) return last;
		} catch {}
		return courses[0]?.key || 'classes';
	}

	let course = $state(lastCourse());
	// svelte-ignore state_referenced_locally
	let title = $state(titleFromFile(sourceName));
	function localDate(): string {
		const d = new Date();
		return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
	}
	let date = $state(localDate());
	let busy = $state(false);
	let error = $state('');

	async function save() {
		busy = true;
		error = '';
		try {
			const note = buildTranscriptNote({ course, title, date, source: sourceName, text });
			const res = await fetch('/notes/api', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ action: 'web_save_note', path: note.path, content: note.content, course, title: note.title })
			});
			const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
			if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
			try {
				localStorage.setItem(COURSE_KEY, course);
			} catch {}
			onSaved(note.path);
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		} finally {
			busy = false;
		}
	}
</script>

<div class="stn">
	<label>
		<span>Class</span>
		<select bind:value={course}>
			{#each courses as c (c.key)}
				<option value={c.key}>{c.label}</option>
			{/each}
		</select>
	</label>
	<label class="grow">
		<span>Title</span>
		<input type="text" bind:value={title} maxlength="80" />
	</label>
	<label>
		<span>Date</span>
		<input type="date" bind:value={date} />
	</label>
	<p class="stn-note">Saved under Lecture Recordings. Class notes are public at /notes and sync to your vault.</p>
	{#if error}<p class="stn-err">{error}</p>{/if}
	<div class="stn-foot">
		<button type="button" class="stn-btn" onclick={onCancel}>Cancel</button>
		<button type="button" class="stn-btn primary" onclick={save} disabled={busy || !text.trim()}>{busy ? 'Saving…' : 'Save note'}</button>
	</div>
</div>

<style>
	.stn {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem 0.6rem;
		margin: 0.5rem 0;
		padding: 0.65rem;
		border: 1px solid var(--mp-border);
		border-radius: var(--r-sm);
		background: var(--mp-bg);
		font-size: 0.75rem;
	}
	.stn label {
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
		color: var(--mp-text-muted);
		min-width: 0;
		max-width: 100%;
	}
	.stn label.grow {
		flex: 1 1 12rem;
	}
	.stn select,
	.stn input {
		padding: 0.35rem 0.45rem;
		border-radius: 6px;
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg-elevated);
		color: var(--mp-text);
		font-family: var(--ui-font);
		font-size: 0.8rem;
		min-width: 0;
		max-width: 100%;
		box-sizing: border-box;
	}
	.stn-note,
	.stn-err {
		flex-basis: 100%;
		margin: 0;
		color: var(--mp-text-muted);
	}
	.stn-err {
		color: var(--mp-red);
	}
	.stn-foot {
		flex-basis: 100%;
		display: flex;
		justify-content: flex-end;
		gap: 0.4rem;
	}
	.stn-btn {
		background: var(--mp-bg-elevated);
		color: var(--mp-text);
		border: 1px solid var(--mp-border-strong);
		border-radius: 6px;
		padding: 0.3rem 0.7rem;
		font-family: var(--ui-font);
		font-size: 0.76rem;
		cursor: pointer;
	}
	.stn-btn.primary {
		background: var(--mp-btn-bg);
		color: var(--mp-btn-fg);
		border-color: var(--mp-btn-bg);
		font-weight: 600;
	}
	.stn-btn:disabled {
		opacity: 0.6;
		cursor: default;
	}
</style>
