<script lang="ts">
	import { clock } from '../cosmo/transcript';
	import type { Said } from '../server/notes/examTalk';
	import type { About } from '../server/notes/examWords';
	import { api } from './client';

	/** What was said in class about one exam, by what it's about. Each line opens the recording there. */
	let { course, exam, count, label = 'What was said', open, ontoggle, fileHref }: { course: string; /** Its key (examTalk.ts), '' for those without a date. */ exam: string; count: number; label?: string; open: boolean; ontoggle: (on: boolean) => void; fileHref: (id: string, spot?: number) => string } = $props();

	const GROUPS: Array<[About, string]> = [['on', 'On it'], ['off', 'Not on it'], ['form', 'Form and length'], ['bring', 'What to bring'], ['study', 'How to study'], ['when', 'When and where']];
	let said = $state<Array<Said & { hidden?: boolean }> | null>(null);
	let failed = $state('');

	async function load() {
		failed = '';
		try {
			said = (await api<{ exams: Array<{ key: string; said: Said[] }> }>({ action: 'exam_talk', course })).exams.find((e) => e.key === exam)?.said ?? [];
		} catch (err) {
			failed = (err as Error).message;
		}
	}
	$effect(() => {
		void count; // another recording was read
		if (open) void load();
	});
	const left = $derived(said ? said.filter((s) => !s.hidden).length : count);
	const groups = $derived(
		GROUPS.map(([about, title]) => ({ title, list: (said ?? []).filter((s) => s.about === about) })).filter((g) => g.list.length)
	);

	async function hide(s: Said & { hidden?: boolean }, hidden: boolean) {
		s.hidden = hidden;
		try {
			await api({}, { action: 'hide_mention', file: s.file, at: s.at, said: s.text, hidden });
		} catch (err) {
			s.hidden = !hidden;
			failed = (err as Error).message;
		}
	}
	const when = (s: Said) => `${s.day ? new Date(`${s.day}T12:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : s.recording.replace(/\.\w{2,4}$/, '')}, ${clock(s.at)}`;
</script>

<details {open} ontoggle={(e) => ontoggle(e.currentTarget.open)}>
	<summary>{label} <small>· {left}</small></summary>
	{#if failed}<p>{failed} <button type="button" class="undo" onclick={load}>Try again</button></p>{/if}
	{#if !said && !failed}<p>Loading…</p>{/if}
	{#each groups as g (g.title)}
		{@const days = g.list.map((s) => s.day)}
		<h4>{g.title}</h4>
		<ul>
			{#each g.list as s (s.file + s.at + s.text)}
				<li>
					{#if s.hidden}
						<span class="gone">Hidden</span><button type="button" class="undo" onclick={() => hide(s, false)}>Undo</button>
					{:else}
						<a href={fileHref(s.file, s.at)} title="Hear it">
							<span>{s.text}</span>
							<small>{when(s)}{exam || !s.exam ? '' : `, about the ${s.exam}`}{#if s.day && days[0] < s.day && s.day === days.at(-1)}<b>newest</b>{/if}</small>
						</a>
						<button type="button" class="hide" aria-label="Hide this remark" title="It’s wrong: hide it" onclick={() => hide(s, true)}>×</button>
					{/if}
				</li>
			{/each}
		</ul>
	{/each}
</details>

<style>
	details { flex-basis: 100%; min-width: 0; }
	summary { padding: 0.15rem 0; color: var(--mp-text-muted); cursor: pointer; }
	small { font-size: 0.74rem; color: var(--mp-text-muted); }
	p { margin: 0.3rem 0; color: var(--mp-text-muted); }
	h4 { margin: 0.6rem 0 0.1rem; font: 600 0.74rem var(--ui-font); color: var(--mp-text-muted); }
	ul { list-style: none; margin: 0; padding: 0; }
	li { display: flex; align-items: center; gap: 0.3rem; min-width: 0; }
	li + li { border-top: 1px solid var(--mp-border); }
	a { flex: 1; display: grid; gap: 0.1rem; min-width: 0; padding: 0.35rem 0; color: var(--mp-text); line-height: 1.4; text-decoration: none; overflow-wrap: anywhere; }
	a:hover span { text-decoration: underline; }
	b { margin-left: 0.5rem; font-weight: 600; color: var(--mp-green); }
	button { flex: none; border: 0; background: none; color: var(--mp-text-muted); font: 400 0.8rem var(--ui-font); cursor: pointer; }
	.hide { width: 2rem; min-height: 2rem; padding: 0; font-size: 1.1rem; }
	.hide:hover { color: var(--mp-red); }
	.undo { padding: 0.35rem 0.5rem; color: var(--mp-accent); }
	.gone { padding: 0.35rem 0; color: var(--mp-text-muted); }
	@media (pointer: coarse) {
		summary { padding: 0.8rem 0; }
		a { padding: 0.55rem 0; }
		.hide, .undo { min-width: 44px; min-height: 44px; }
	}
</style>
