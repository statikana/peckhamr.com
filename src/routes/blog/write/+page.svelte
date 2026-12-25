<script lang="ts">
	/** Writing a post, or the details of a project or experience. It's saved as a Markdown file in Cosmo's Blog folder. */
	import { untrack } from 'svelte';
	import { beforeNavigate, invalidateAll, replaceState } from '$app/navigation';
	import '../../../lib/blog/blog.css';
	import SiteBar from '../../../lib/bloom/SiteBar.svelte';
	import MarkdownView from '../../../lib/cosmo/MarkdownView.svelte';
	import { sendPicture } from '../../../lib/blog/pictures';
	import { blogLinks, dayOf, formatPost, showDay } from '../../../lib/blog/post';
	import { past, projects, thing } from '../../../lib/home/content';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const first = untrack(() => data.piece);
	const page = thing(first.page);
	const STARTER = '## What I did\n\n\n\n## What I learned\n\n';

	let id = $state(first.id);
	let title = $state(first.title);
	let about = $state([...first.about]);
	let body = $state(first.body || (page && !first.id ? STARTER : ''));
	let published = $state(first.published);

	let sha = first.sha;
	let preview = $state(false);
	let error = $state('');
	/** The last save failed: drafts stop saving themselves until one works. */
	let stuck = $state(false);
	let working = $state('');
	let area = $state<HTMLTextAreaElement | null>(null);

	const text = $derived(formatPost({ title: title.trim() || 'Untitled', published, about, page: first.page, extra: first.extra, body }));
	/** What the file holds, or what an untouched new one would. */
	let saved = $state(untrack(() => text));
	const changed = $derived(text !== saved);
	const see = $derived(page ? `/work/${page.id}` : id && data.piece.slug ? `/blog/${data.piece.slug}` : '');

	const hashOf = async (b: BufferSource) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map((x) => x.toString(16).padStart(2, '0')).join('');

	let last: Promise<unknown> = Promise.resolve();
	/** One save at a time, each against what the one before it wrote. */
	function save(): Promise<boolean> {
		const run = last.then(async () => {
			const now = text;
			if (id && now === saved) return true;
			const bytes = new TextEncoder().encode(now);
			const headers: Record<string, string> = { 'Content-Type': 'text/markdown', 'X-Source-Device': 'blog' };
			if (id) Object.assign(headers, { 'X-Replace-Id': id, 'X-If-Sha256': sha });
			else Object.assign(headers, { 'X-Folder-Name': 'Blog', 'X-Filename': encodeURIComponent(fileName()) });
			const d = await fetch('/cosmo/api', { method: 'POST', headers, body: bytes }).then((r) => r.json(), () => null);
			if (!d?.ok) {
				error = d?.error?.startsWith('It changed') ? 'This file changed in Cosmo since you opened it, so nothing was saved. Copy your text, then reload.' : d?.error || 'Not saved: the site isn’t answering. Your text is still here.';
				stuck = true;
				return false;
			}
			error = '';
			stuck = false;
			sha = await hashOf(bytes);
			saved = now;
			if (!id) {
				id = d.id;
				replaceState(`/blog/write?id=${id}`, {});
			}
			return true;
		});
		last = run.catch(() => {});
		return run;
	}
	const fileName = () => `${(page ? page.name : title.trim()) || 'Untitled'}.md`;

	async function work(what: string, fn: () => Promise<unknown>) {
		working = what;
		try {
			await fn();
		} catch (err) {
			error = err instanceof Error ? err.message : 'That didn’t work';
		}
		working = '';
	}

	/** Publishing a post also names its file after the title, which is its address from then on. */
	const publish = () =>
		work('Publishing...', async () => {
			if (!page && !title.trim()) return void (error = 'Give it a title first.');
			const before = published;
			published = dayOf();
			if (!(await save())) return void (published = before);
			if (!page) await fetch('/cosmo/api', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'rename', id, name: fileName() }) });
			await invalidateAll();
		});
	const unpublish = () =>
		work('Taking it down...', async () => {
			const before = published;
			published = '';
			if (!(await save())) published = before;
		});
	const saveNow = () => work('Saving...', async () => (await save()) && (await invalidateAll()));

	// Drafts save themselves. What's public changes only when Save is pressed.
	$effect(() => {
		if (published || !changed || stuck) return;
		void text;
		const timer = setTimeout(save, 2500);
		return () => clearTimeout(timer);
	});

	beforeNavigate(({ cancel, willUnload }) => {
		if (!changed) return;
		if (!published && !willUnload && !stuck) return void save();
		if (willUnload || !confirm('Leave without saving your changes?')) cancel();
	});

	function put(words: string) {
		const at = area?.selectionStart ?? body.length;
		body = `${body.slice(0, at)}${words}${body.slice(area?.selectionEnd ?? at)}`;
	}
	const addPictures = (files: Iterable<File>) =>
		work('Adding the picture...', async () => {
			for (const f of files) put(`\n![](${await sendPicture(f)})\n`);
		});
	function onpaste(e: ClipboardEvent) {
		const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
		if (!files.length) return;
		e.preventDefault();
		void addPictures(files);
	}
	const toggle = (t: string) => (about = about.includes(t) ? about.filter((x) => x !== t) : [...about, t]);
</script>

<svelte:head><title>Writing · Ryan Peckham</title></svelte:head>
<svelte:window onkeydown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); void saveNow(); } }} />

<SiteBar />

<main class="read-page">
	{#if page}
		<h1>{page.name}</h1>
		<p class="when">The details on <a href="/work/{page.id}">its page</a>, under the short description.</p>
	{:else}
		<input class="title" aria-label="Title" placeholder="Title" bind:value={title} />
		<fieldset>
			<legend>About</legend>
			{#each [...projects, ...past] as t (t.id)}
				<label class:on={about.includes(t.id)}><input type="checkbox" checked={about.includes(t.id)} onchange={() => toggle(t.id)} />{t.name}</label>
			{/each}
		</fieldset>
	{/if}

	<div class="tools">
		<label class="b-btn small">Add picture<input type="file" accept="image/*" multiple onchange={(e) => { const el = e.currentTarget; void addPictures([...(el.files ?? [])]).then(() => (el.value = '')); }} /></label>
		<button type="button" class="b-btn small" aria-pressed={preview} onclick={() => (preview = !preview)}>{preview ? 'Keep writing' : 'Preview'}</button>
	</div>

	{#if preview}
		<div class="text"><MarkdownView source={body} notes={blogLinks} /></div>
	{:else}
		<textarea bind:this={area} bind:value={body} {onpaste} aria-label="Text" placeholder="Write here. Markdown works." spellcheck="true"></textarea>
	{/if}

	{#if error}<p class="error" role="alert">{error}{#if stuck}{' '}<button type="button" class="again" onclick={saveNow}>Try again</button>{/if}</p>{/if}
	<div class="mine">
		{#if published}
			<button type="button" class="b-btn small solid" disabled={!!working || !changed} onclick={saveNow}>Save</button>
			<button type="button" class="b-btn small" disabled={!!working} onclick={unpublish}>Make it a draft</button>
		{:else}
			<button type="button" class="b-btn small solid" disabled={!!working} onclick={publish}>Publish</button>
		{/if}
		{#if see}<a class="b-btn small" href={see}>See it</a>{/if}
		{#if id}<a class="b-btn small" href="/cosmo/#file={id}">In Cosmo</a>{/if}
		<span role="status">
			{#if working}{working}
			{:else if published}{changed ? 'Not saved yet.' : `Public since ${showDay(published)}.`}
			{:else}{changed ? 'Draft, not saved yet.' : id ? 'Draft, saved. Only you see it.' : 'A draft until you publish it.'}{/if}
		</span>
	</div>
</main>

<style>
	.title { width: 100%; box-sizing: border-box; padding: 0; border: 0; border-radius: 0; outline: 0; background: none; color: var(--ink); font: 400 clamp(2.2rem, 6vw, 3rem)/1.2 var(--serif); }
	.title::placeholder { color: var(--mp-text-faint); }
	fieldset { display: flex; flex-wrap: wrap; gap: 0.4rem; margin: 1rem 0 0; padding: 0; border: 0; min-width: 0; }
	legend { padding: 0; margin-bottom: 0.4rem; color: var(--soft); font-size: 0.95rem; }
	fieldset label { padding: 0.4rem 0.8rem; border-radius: 999px; background: var(--mp-bg-subtle); color: var(--body); font-size: 0.9rem; cursor: pointer; }
	fieldset label.on { background: var(--hot); color: var(--on-hot); }
	fieldset label:focus-within, .tools label:focus-within { outline: 2px solid var(--mp-accent); outline-offset: 2px; }
	fieldset input, .tools input { position: absolute; opacity: 0; width: 1px; height: 1px; pointer-events: none; }
	.tools { display: flex; flex-wrap: wrap; gap: 0.5rem; margin: 1.5rem 0 0.75rem; }
	.tools label { position: relative; }
	textarea { display: block; width: 100%; min-height: max(20rem, 50vh); box-sizing: border-box; field-sizing: content; resize: vertical; padding: 1rem 1.1rem; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--mp-bg-elevated); color: var(--ink); font: 1.05rem/1.65 var(--sans); }
	textarea:focus-visible { outline: 2px solid var(--mp-accent); outline-offset: 1px; }
	.error { margin: 1rem 0 0; color: var(--mp-red); }
	.again { padding: 0; border: 0; background: none; color: inherit; font: inherit; text-decoration: underline; cursor: pointer; }
	button:disabled { opacity: 0.55; cursor: default; }
</style>
