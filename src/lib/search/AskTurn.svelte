<script lang="ts">
	import MarkdownView from '../cosmo/MarkdownView.svelte';
	import { toHash } from '../cosmo/rig/paths';
	import { linksFor } from '../notes/client';
	import type { NoteSummaryItem } from '../notes/organization';
	import { plain } from '../notes/sections';
	import type { AskSource } from '../server/search/ask';
	import { aboutName, aboutOf } from './about';
	import { citedOf } from './cited';
	import { isLive, type Shown } from './turns';

	/** One question, what comes of it, and where that came from. */
	let {
		turn: t,
		id,
		notes,
		sameAbout,
		offline,
		onagain
	}: {
		turn: Shown;
		/** Its conversation. */
		id: string;
		notes: NoteSummaryItem[];
		/** It's about what the question before it was about. */
		sameAbout: boolean;
		offline: boolean;
		/** Ask it again; not while another is being answered. */
		onagain?: () => void;
	} = $props();

	const KINDS: Record<AskSource['kind'], string> = { note: 'note', pdf: 'PDF', slides: 'slides', doc: 'document', text: 'text', transcript: 'recording', ocr: 'picture' };
	/** "6. Homodyne Detection *(50:16)*" without the asterisks. */
	const placeOf = (s: AskSource) => (s.kind === 'note' || s.kind === 'text' ? plain(s.place) : s.place);
	const open = (s: AskSource) => toHash(s.kind === 'note' ? { at: 'notes', note: s.id, heading: s.place } : { at: 'file', id: s.id, spot: s.at });

	const links = $derived({
		...linksFor(notes, '', (note, heading) => toHash({ at: 'notes', note, heading })),
		cite: (n: number) => {
			const s = t.sources.find((x) => x.n === n);
			return s ? open(s) : null;
		}
	});
	const named = $derived(t.state === 'unkept' ? t.sources : isLive(t) ? [] : citedOf(t.sources, t.answer));

	const about = $derived(aboutName(t.about, t.about_name));
	const aboutHref = $derived.by(() => {
		const { kind, id } = aboutOf(t.about);
		return kind === 'file' ? toHash({ at: 'file', id }) : kind === 'folder' ? toHash({ at: 'drive', folder: id }) : kind === 'note' ? toHash({ at: 'notes', note: id }) : '';
	});
	const picture = $derived(t.own?.url ?? (t.photo && `/cosmo/api?action=ask_photo&id=${id}&n=${t.n}`));
	let big = $state(false);

	const doing = $derived.by(() => {
		if (t.sending) return offline ? 'Can’t reach the site. It’s sent as soon as that works again.' : 'Sending…';
		if (offline) return 'Can’t reach the site. The answer shows up here when that works again.';
		if (t.state === 'writing') return t.answer ? '' : t.read === 'whole' ? `Reading all of ${about}…` : `Writing from the best ${t.sources.length}…`;
		if (t.waiting) return `${t.waiting} The answer comes by itself once it has.`;
		if (t.reading) return `Reading ${t.reading} passages…`;
		if (t.photo && !t.whole) return 'Looking at the photo…';
		return about ? `Looking in ${about}…` : 'Searching everything…';
	});
</script>

<section aria-label="Question {t.n}">
	<h2 class:big>
		{#if picture}
			<button type="button" class="photo" aria-label={big ? 'Make the photo small' : 'Look at the photo'} aria-expanded={big} onclick={() => (big = !big)}><img src={picture} alt="What you asked about" /></button>
		{/if}
		<span>{t.question || 'Where did we cover this?'}</span>
	</h2>
	{#if !sameAbout}<p class="about">About {#if aboutHref}<a href={aboutHref}>{about}</a>{:else}{about || 'everything'}{/if}</p>{/if}

	{#if t.answer}<MarkdownView source={t.answer} notes={links} />{/if}
	{#if isLive(t)}
		{#if doing}<p class="state" role="status">{doing}</p>{/if}
	{:else}
		{#if t.state === 'unkept'}<p class="state">Answers weren’t kept yet when you asked this{t.sources.length ? ', only where they came from' : ''}.</p>
		{:else if t.state === 'stopped'}<p class="state">Stopped.</p>
		{:else if t.state === 'failed'}<p class="state err">{t.error}</p>
		{:else if t.read === 'parts'}<p class="state">It has only read the parts of {about} that match. All of it is too long to read at once.</p>{/if}
		{#if t.state !== 'done' && onagain}<button type="button" class="cv-btn again" onclick={onagain}>Ask again</button>{/if}
	{/if}
	{#if named.length}
		<ol class="sources" aria-label="Sources">
			{#each named as s (s.n)}
				<li value={s.n}>
					<a href={open(s)}>{s.title}</a>{s.place && s.place !== s.title ? `, ${placeOf(s)}` : ''} <span class="kind">{KINDS[s.kind]}</span>
					{#if s.text}
						<details>
							<summary>What it says</summary>
							{#if s.kind === 'note' || s.kind === 'text'}
								<div class="said"><MarkdownView source={s.text} notes={links} /></div>
							{:else}
								<p class="said">{s.text}{s.text.length >= 700 ? '…' : ''}</p>
							{/if}
						</details>
					{/if}
				</li>
			{/each}
		</ol>
	{/if}
</section>

<style>
	section { min-width: 0; }
	h2 { display: flex; align-items: flex-start; gap: 0.8rem; margin: 0 0 0.8rem; padding: 0.7rem 0.9rem; border-radius: var(--r-sm); background: var(--mp-bg-subtle); font: 600 0.95rem/1.45 var(--ui-font); color: var(--mp-text); }
	h2 span { min-width: 0; overflow-wrap: anywhere; white-space: pre-wrap; }
	h2.big { flex-direction: column; }
	.photo { flex: none; padding: 0; border: 0; background: none; cursor: zoom-in; }
	.photo img { display: block; width: 4.5rem; height: 4.5rem; object-fit: cover; border-radius: 8px; background: var(--mp-bg); }
	.big .photo { max-width: 100%; cursor: zoom-out; }
	.big .photo img { width: auto; height: auto; max-width: 100%; max-height: 75vh; object-fit: contain; }
	.about { margin: -0.3rem 0 0.8rem; font-size: 0.8rem; color: var(--mp-text-muted); overflow-wrap: anywhere; }
	.about a, .sources a { color: var(--mp-accent); }
	.state { margin: 0.6rem 0; font-size: 0.86rem; line-height: 1.5; color: var(--mp-text-muted); }
	.err { color: var(--mp-red); }
	.sources { margin: 0.8rem 0 0; padding: 0.7rem 0 0 1.8rem; border-top: 1px solid var(--mp-border); font-size: 0.8rem; line-height: 1.6; color: var(--mp-text-muted); }
	.sources li { overflow-wrap: anywhere; }
	.kind { padding: 0.05rem 0.4rem; border: 1px solid var(--mp-border); border-radius: 6px; font-size: 0.7rem; }
	details { margin: 0.1rem 0 0.3rem; }
	summary { cursor: pointer; color: var(--mp-text-faint); }
	.said { margin: 0.3rem 0; max-height: 14rem; overflow: auto; overflow-wrap: anywhere; }
	p.said { white-space: pre-wrap; }
	@media (max-width: 860px) {
		.again { min-height: 2.75rem; padding-inline: 1.1rem; font-size: 0.86rem; }
		summary { padding: 0.35rem 0; }
	}
</style>
