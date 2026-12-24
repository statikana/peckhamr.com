<script lang="ts">
	import { onMount, tick } from 'svelte';
	import MarkdownView from '../cosmo/MarkdownView.svelte';
	import { scrollToward } from '../cosmo/scroll';
	import { asker, type Answer } from './asker.svelte';
	import { linksFor, loadNotes, type NoteHref } from './client';
	import { groupNotes, type NoteSummaryItem } from './organization';

	/** Ask the rig's model about the class notes. Owner only. */
	let { href }: { href: NoteHref } = $props();
	let question = $state('');
	let course = $state('');
	let notes = $state.raw<NoteSummaryItem[]>([]);
	let end = $state<HTMLElement | null>(null);
	const courses = $derived(groupNotes(notes).map((c) => c.meta));
	onMount(() => void loadNotes().then((d) => (notes = d.notes), () => {}));

	const linksOf = (t: Answer) => ({
		...linksFor(notes, '', href),
		cite: (n: number) => {
			const s = t.sources.find((x) => x.n === n);
			return s ? href(s.path, s.heading) : null;
		}
	});
	/** The sources the answer names; while it's written, all that were found. */
	function used(t: Answer) {
		const named = new Set([...t.text.matchAll(/\[(\d{1,2}(?:\s*,\s*\d{1,2})*)\]/g)].flatMap((m) => m[1].split(',').map(Number)));
		return t.sources.filter((s) => named.has(s.n));
	}
	async function send() {
		const q = question;
		if (!q.trim() || asker.busy) return;
		question = '';
		const answered = asker.ask(q, course);
		await tick();
		if (end) scrollToward(end, 'bottom', 'smooth');
		await answered;
	}
</script>

<div class="ask cv-main">
	<div class="cv-scroll">
		<div class="turns">
			{#if !asker.turns.length}
				<p class="cv-msg">Ask about anything in your class notes. The rig’s own model answers from them and names the notes it used.</p>
			{/if}
			{#each asker.turns as t, i (i)}
				<section aria-label="Question {i + 1}">
					<h2>{t.question}</h2>
					{#if t.text}<MarkdownView source={t.text} notes={linksOf(t)} />{/if}
					{#if t.state === 'looking'}<p class="state" role="status">Looking through the notes…</p>
					{:else if t.state === 'writing' && !t.text}<p class="state" role="status">Reading {t.sources.length} sections…</p>
					{:else if t.state === 'stopped'}<p class="state">Stopped.</p>
					{:else if t.state === 'failed'}<p class="err">{t.error}</p>{/if}
					{#if t.state === 'done' && used(t).length}
						<ol class="sources" aria-label="Sources">
							{#each used(t) as s (s.n)}<li value={s.n}><a href={href(s.path, s.heading)}>{s.title}</a>{s.heading && s.heading !== s.title ? `, ${s.heading}` : ''}</li>{/each}
						</ol>
					{/if}
				</section>
			{/each}
			<div bind:this={end}></div>
		</div>
	</div>
	<form onsubmit={(e) => (e.preventDefault(), send())}>
		<textarea
			bind:value={question}
			rows="2"
			placeholder="Ask about your notes"
			aria-label="Your question"
			onkeydown={(e) => {
				if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
				e.preventDefault();
				void send();
			}}
		></textarea>
		<div class="row">
			<select bind:value={course} aria-label="Look in">
				<option value="">All courses</option>
				{#each courses as c (c.key)}<option value={c.key}>{c.code}</option>{/each}
			</select>
			{#if asker.turns.length}<button type="button" class="cv-ghost" onclick={() => asker.clear()}>Start over</button>{/if}
			{#if asker.busy}<button type="button" class="cv-btn" onclick={() => asker.stop()}>Stop</button>{:else}<button type="submit" class="cv-btn main" disabled={!question.trim()}>Ask</button>{/if}
		</div>
	</form>
</div>

<style>
	.ask { font-family: var(--ui-font); }
	.turns { max-width: 46rem; margin: 0 auto; display: grid; gap: 2rem; padding-top: 0.8rem; }
	section { min-width: 0; }
	h2 { margin: 0 0 0.8rem; padding: 0.7rem 0.9rem; border-radius: var(--r-sm); background: var(--mp-bg-subtle); font: 600 0.95rem/1.45 var(--ui-font); color: var(--mp-text); overflow-wrap: anywhere; white-space: pre-wrap; }
	.state { font-size: 0.86rem; color: var(--mp-text-muted); }
	.err { font-size: 0.86rem; color: var(--mp-red); }
	.sources { margin: 0.8rem 0 0; padding: 0.7rem 0 0 1.8rem; border-top: 1px solid var(--mp-border); font-size: 0.8rem; line-height: 1.6; color: var(--mp-text-muted); }
	.sources a { color: var(--mp-accent); }
	form { flex: none; width: min(48rem, 100%); box-sizing: border-box; margin: 0 auto; padding: 0.7rem 0.9rem; }
	textarea { width: 100%; box-sizing: border-box; padding: 0.7rem 0.8rem; border: 1px solid var(--mp-border-strong); border-radius: var(--r-sm); background: var(--mp-bg-elevated); color: var(--mp-text); font: 1rem/1.45 var(--ui-font); resize: vertical; }
	.row { display: flex; align-items: center; gap: 0.6rem; margin-top: 0.5rem; }
	select { margin-right: auto; padding: 0.42rem 0.5rem; border: 1px solid var(--mp-border-strong); border-radius: var(--r-sm); background: var(--mp-bg-elevated); color: var(--mp-text); font-size: 0.8rem; }
</style>
