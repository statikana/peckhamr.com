<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import HowFar from '../cosmo/HowFar.svelte';
	import MarkdownView from '../cosmo/MarkdownView.svelte';
	import { when } from '../cosmo/rig/paths';
	import { scrollToward } from '../cosmo/scroll';
	import { findNotes, linksFor, loadNote, loadNotes, loadOverview, markWords, publicHref, type Note, type NoteHit, type NoteHref } from './client';
	import CourseOpen from './CourseOpen.svelte';
	import GoOn from './GoOn.svelte';
	import { openLine, whenIs } from './soon';
	import type { Overview } from '../server/notes/overview';
	import { groupNotes, neighbours, type NoteSummaryItem } from './organization';

	/** The class notes, to read: a list by course, search, and the open note. Used by /notes and by Cosmo. */
	let {
		path = '',
		heading = '',
		href,
		home,
		mine,
		more
	}: {
		/** The open note. */
		path?: string;
		heading?: string;
		/** The address of a note in the page around this. */
		href: NoteHref;
		/** The address with no note open. */
		home: string;
		/** Ryan is looking: open a note in Obsidian, and see what's open in each course. */
		mine?: { fileHref: (id: string, spot?: number) => string; /** Ask about a note. */ askHref: (path: string) => string; pagesHref: string; /** Make the notes of a folder's recordings. */ onmake: (folder: string) => void };
		/** Extra controls over the list. */
		more?: Snippet;
	} = $props();

	let notes = $state.raw<NoteSummaryItem[]>([]);
	let failed = $state('');
	let loaded = $state(false);
	const groups = $derived(groupNotes(notes));
	const recent = $derived([...notes].sort((a, b) => b.updated_at - a.updated_at).slice(0, 8));

	async function refresh() {
		// Only extra: without it the notes are still here.
		if (mine) void loadOverview().then((o) => (overview = o), () => {});
		try {
			const next = (await loadNotes()).notes;
			// The same list again: leave the page alone.
			if (next.length !== notes.length || next.some((n, i) => n.sha256 !== notes[i].sha256 || n.path !== notes[i].path)) notes = next;
			failed = '';
			loaded = true;
		} catch (err) {
			if (!loaded) failed = (err as Error).message;
		}
	}
	let overview = $state.raw<Overview>({ courses: {}, photos: 0, goOn: [], places: {} });
	/** Exams in every course, soonest first. */
	const coming = $derived(groups.flatMap((c) => (overview.courses[c.meta.key]?.next ?? []).map((d) => ({ ...d, code: c.meta.code }))).sort((a, b) => (a.day + a.time < b.day + b.time ? -1 : 1)));
	onMount(() => {
		void refresh();
		// Edits in Obsidian show up by themselves.
		const timer = setInterval(() => document.visibilityState === 'visible' && void refresh(), 20_000);
		return () => clearInterval(timer);
	});

	// ---------------------------------------------------------------- the open note
	let note = $state.raw<Note | null>(null);
	let missing = $state('');
	const listed = $derived(notes.find((n) => n.path === path));
	const version = $derived(listed?.sha256 ?? '');
	const links = $derived(note ? linksFor(notes, note.path, href) : undefined);
	const around = $derived(neighbours(groups, path));
	const course = $derived(groups.find((c) => c.groups.some((g) => g.notes.some((n) => n.path === path))));
	let reader = $state<HTMLElement | null>(null);
	let contents = $state.raw<Array<{ id: string; text: string }>>([]);

	$effect(() => {
		const want = path;
		void version; // changed in the vault: read it again
		missing = '';
		if (!want) return void (note = null);
		const stop = new AbortController();
		loadNote(want, stop.signal).then(
			(n) => {
				if (note?.path !== n.path) {
					contents = [];
					if (!heading) reader?.scrollTo(0, 0);
				}
				if (note?.path !== n.path || note.sha256 !== n.sha256) note = n;
			},
			(err) => {
				if (!stop.signal.aborted) [note, missing] = [null, err.message];
			}
		);
		return () => stop.abort();
	});
	const rendered = (root: HTMLElement) => (contents = [...root.querySelectorAll<HTMLElement>('h2')].map((h) => ({ id: h.id, text: h.textContent ?? '' })));

	let copied = $state(false);
	async function copyLink() {
		await navigator.clipboard.writeText(new URL(publicHref(path), 'https://peckhamr.com').href).catch(() => {});
		copied = true;
		setTimeout(() => (copied = false), 1500);
	}

	// ---------------------------------------------------------------- search
	let query = $state('');
	let hits = $state.raw<NoteHit[] | null>(null);
	let searchBox = $state<HTMLInputElement | null>(null);
	$effect(() => {
		const q = query.trim();
		if (q.length < 2) return void (hits = null);
		const stop = new AbortController();
		const timer = setTimeout(() => findNotes(q, stop.signal).then((h) => (hits = h), (err) => !stop.signal.aborted && ((failed = err.message), (hits = []))), 180);
		return () => {
			clearTimeout(timer);
			stop.abort();
		};
	});

	/** Courses folded open, and what was said about an exam; the open note's course always is. */
	let open = $state<Record<string, boolean>>({});
	onMount(() => {
		try {
			open = JSON.parse(localStorage.getItem('notes-open') ?? '{}');
		} catch {
			// private window
		}
	});
	function toggled(key: string, on: boolean) {
		if (!!open[key] === on) return;
		open = { ...open, [key]: on };
		try {
			localStorage.setItem('notes-open', JSON.stringify(open));
		} catch {
			// private window
		}
	}

	function onKey(e: KeyboardEvent) {
		if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).matches?.('input, select, textarea')) return;
		if (e.key !== '/') return;
		e.preventDefault();
		searchBox?.focus();
	}
</script>

<svelte:window onkeydown={onKey} />

{#snippet row(n: NoteSummaryItem)}
	<li><a class="item" class:here={n.path === path} aria-current={n.path === path ? 'page' : undefined} href={href(n.path)}><span>{n.title}<HowFar place={overview.places[n.path]} /></span>{#if n.doc_date}<small>{when(Date.parse(`${n.doc_date}T12:00`))}</small>{/if}</a></li>
{/snippet}

<div class="notes cv" class:reading={!!path}>
	<section class="side" aria-label="Notes">
		<form class="cv-search" role="search" onsubmit={(e) => e.preventDefault()}>
			<input bind:this={searchBox} bind:value={query} type="search" placeholder="Search the notes" aria-label="Search the notes" autocapitalize="off" autocomplete="off" spellcheck="false" />
		</form>
		{@render more?.()}
		<div class="list">
			{#if failed}
				<p class="cv-msg">{failed}</p>
			{:else if hits}
				{#if hits.length}
					<ul>
						{#each hits as h (h.path)}
							<li>
								<a class="item hit" class:here={h.path === path} href={href(h.path, h.heading)}>
									<span>{h.title}</span>
									<small>{h.heading && h.heading !== h.title ? `${h.heading}: ` : ''}{#each markWords(h.snippet, query) as p}{#if p.hit}<mark>{p.t}</mark>{:else}{p.t}{/if}{/each}</small>
								</a>
							</li>
						{/each}
					</ul>
				{:else}<p class="cv-msg">Nothing matches "{query.trim()}".</p>{/if}
			{:else if !loaded}
				<p class="cv-msg">Loading…</p>
			{:else if !notes.length}
				<p class="cv-msg">No notes are published right now.</p>
			{:else}
				{#if mine}<GoOn recordings={overview.goOn} codeOf={(course) => groups.find((c) => c.meta.key === course)?.meta.code ?? ''} fileHref={mine.fileHref} />{/if}
				{#each groups as c (c.meta.key)}
					{@const o = overview.courses[c.meta.key]}
					<details open={open[c.meta.key] || course?.meta.key === c.meta.key} ontoggle={(e) => toggled(c.meta.key, e.currentTarget.open)}>
						<summary><strong>{c.meta.code}</strong> <span>{c.meta.name}</span><small>{c.count}</small>{#if openLine(o)}<em>{openLine(o)}</em>{/if}</summary>
						{#if o && mine}<CourseOpen {...mine} course={c.meta.key} open={o} places={overview.places} isOpen={(key) => !!open[key]} ontoggle={toggled} />{/if}
						{#each c.groups as g (g.label)}
							<h3>{g.label}</h3>
							<ul>{#each g.notes as n (n.path)}{@render row(n)}{/each}</ul>
						{/each}
					</details>
				{/each}
			{/if}
		</div>
	</section>

	<main class="page" class:cv-pane={!!path}>
		{#if path}
			<header>
				<a class="cv-btn back" href={home}>Back</a>
				<span class="where">{course ? `${course.meta.code} ${course.meta.name}` : ''}</span>
				{#if mine}<a class="cv-btn" href={mine.askHref(path)}>Ask</a>{/if}
				{#if mine}<a class="cv-btn" href="obsidian://open?vault=umich&file={encodeURIComponent(`classes/${path}`)}">Edit in Obsidian</a>{/if}
				{#if listed?.public}<button type="button" class="cv-btn" onclick={copyLink}>{copied ? 'Copied' : 'Copy link'}</button>{/if}
			</header>
			<div class="scroll" bind:this={reader}>
				{#if note}
					{#if contents.length > 3}
						<details class="toc">
							<summary>Contents</summary>
							<ol>{#each contents as c (c.id)}<li><button type="button" onclick={() => scrollToward(document.getElementById(c.id)!)}>{c.text}</button></li>{/each}</ol>
						</details>
					{/if}
					<MarkdownView source={note.content} notes={links} {heading} onready={rendered} />
					<nav class="around" aria-label="Notes before and after">
						{#if around.prev}<a href={href(around.prev.path)}><small>Before</small>{around.prev.title}</a>{/if}
						{#if around.next}<a class="next" href={href(around.next.path)}><small>After</small>{around.next.title}</a>{/if}
					</nav>
				{:else}<p class="cv-msg">{missing === 'Note not found' ? 'This note isn’t here. It may have been renamed, or it isn’t public.' : missing || 'Loading…'}</p>{/if}
			</div>
		{:else}
			<div class="scroll">
				{#if coming.length}
					<h2>Coming up</h2>
					<ul class="recent">
						{#each coming.slice(0, 8) as d (`${d.code}${d.day}${d.title}`)}
							<li><a class="item" href={mine!.fileHref(d.file)}><span>{d.title}</span><small>{d.code}, {whenIs(d)}{d.said ? `, ${d.said} said about it` : ''}</small></a></li>
						{/each}
					</ul>
				{/if}
				{#if recent.length}
					<h2>Changed lately</h2>
					<ul class="recent">
						{#each recent as n (n.path)}
							<li><a class="item" href={href(n.path)}><span>{n.title}</span><small>{groups.find((c) => c.meta.key === n.course)?.meta.code ?? ''}, {when(n.updated_at)}</small></a></li>
						{/each}
					</ul>
				{/if}
			</div>
		{/if}
	</main>
</div>

<style>
	.notes { grid-template-columns: minmax(15rem, 21rem) minmax(0, 1fr); font-family: var(--ui-font); }
	.side { display: flex; flex-direction: column; gap: 0.6rem; min-width: 0; min-height: 0; padding-top: 0.7rem; box-sizing: border-box; border-right: 1px solid var(--mp-border); }
	.side .cv-search { flex: none; padding: 0 0.8rem; }
	.list { flex: 1; min-height: 0; overflow: auto; padding: 0 0.4rem 2rem; }
	ul { list-style: none; margin: 0; padding: 0; }
	.list summary { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 0.4rem; padding: 0.55rem 0.5rem; border-radius: 8px; font-size: 0.82rem; color: var(--mp-text-muted); cursor: pointer; }
	.list summary:hover { background: var(--mp-bg-hover); }
	.list summary strong { flex: none; color: var(--mp-text); }
	.list summary span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.list summary em { flex-basis: 100%; padding-top: 0.15rem; font-style: normal; font-size: 0.78rem; color: var(--mp-accent); }
	small { font-size: 0.72rem; color: var(--mp-text-muted); }
	h3 { margin: 0.5rem 0 0.15rem; padding: 0 0.7rem; font: 600 0.72rem var(--ui-font); color: var(--mp-text-muted); }
	.item { display: flex; align-items: baseline; justify-content: space-between; gap: 0.6rem; padding: 0.4rem 0.7rem; border-radius: 8px; color: var(--mp-text); font-size: 0.84rem; line-height: 1.35; text-decoration: none; }
	.item span { min-width: 0; overflow-wrap: anywhere; }
	.item small { flex: none; }
	.item span :global(.far) { display: flex; }
	.item span :global(svg) { margin-left: 0.4rem; vertical-align: -2px; }
	.item:hover { background: var(--mp-bg-hover); }
	.item.here { background: var(--mp-bg-subtle); font-weight: 600; }
	.hit { display: grid; gap: 0.15rem; padding-block: 0.5rem; }
	.hit small { display: -webkit-box; -webkit-line-clamp: 3; line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; line-height: 1.45; font-weight: 400; }
	.hit mark { background: color-mix(in srgb, var(--mp-yellow) 32%, transparent); color: inherit; }

	.page { display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--mp-bg-elevated); border: 0; }
	.page header { display: flex; align-items: center; gap: 0.5rem; padding: 0.55rem 0.9rem; border-bottom: 1px solid var(--mp-border); }
	.where { flex: 1; min-width: 0; font-size: 0.8rem; color: var(--mp-text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.scroll { flex: 1; min-height: 0; overflow: auto; padding: 1.4rem 1.4rem 4rem; }
	.scroll h2 { margin: 0 0 0.6rem; font: 600 1.05rem var(--ui-font); color: var(--mp-text); }
	.recent { max-width: 40rem; margin-bottom: 1.8rem; }
	.toc { max-width: 46rem; margin: 0 auto 1.2rem; font-size: 0.84rem; color: var(--mp-text-muted); }
	.toc summary { cursor: pointer; }
	.toc ol { margin: 0.4rem 0 0; padding-left: 1.6rem; }
	.toc button { padding: 0.2rem 0; border: 0; background: none; color: var(--mp-accent); font-size: 0.84rem; text-align: left; cursor: pointer; }
	.around { display: flex; justify-content: space-between; gap: 1rem; max-width: 46rem; margin: 2.5rem auto 0; padding-top: 1rem; border-top: 1px solid var(--mp-border); font-size: 0.86rem; }
	.around a { display: grid; max-width: 48%; color: var(--mp-accent); text-decoration: none; }
	.around .next { margin-left: auto; text-align: right; }
	@media (max-width: 860px) {
		.notes { grid-template-columns: minmax(0, 1fr); }
		.side { border: 0; }
		.notes:not(.reading) .page { display: none; }
		.scroll { padding: 1rem 1rem calc(3rem + env(safe-area-inset-bottom)); }
		.item { padding-block: 0.65rem; font-size: 0.92rem; }
		.list summary { padding-block: 0.8rem; font-size: 0.9rem; }
	}
	@media (min-width: 861px) { .back { display: none; } }
</style>
