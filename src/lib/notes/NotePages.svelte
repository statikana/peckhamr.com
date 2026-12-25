<script lang="ts">
	import { onMount } from 'svelte';
	import MarkdownView from '../cosmo/MarkdownView.svelte';
	import { when } from '../cosmo/rig/paths';
	import type { NoteUpload } from '../server/notes/jobs';
	import { api, type NoteHref } from './client';

	/** Photos of handwritten pages on their way into the notes, and those waiting for an answer. Owner only. */
	let { href, toast }: { href: NoteHref; toast: (text: string, kind?: 'ok' | 'err' | 'info') => void } = $props();
	let pages = $state.raw<NoteUpload[]>([]);
	let courses = $state.raw<Record<string, string>>({});
	let failed = $state('');
	let loaded = $state(false);
	let sending = $state('');
	let picker = $state<HTMLInputElement>();
	/** What was chosen for a waiting page, by its id. */
	let chosen = $state<Record<string, { course: string; date: string }>>({});
	const choice = (p: NoteUpload) => chosen[p.id] ?? { course: p.page?.course ?? '', date: p.page?.date ?? '' };
	const choose = (p: NoteUpload, part: Partial<{ course: string; date: string }>) => (chosen[p.id] = { ...choice(p), ...part });
	const waiting = $derived(pages.filter((p) => p.status === 'waiting'));
	const rest = $derived(pages.filter((p) => p.status !== 'waiting'));

	async function load() {
		try {
			const d = await api<{ uploads: NoteUpload[]; courses: Record<string, string> }>({ action: 'uploads' });
			[pages, courses, failed, loaded] = [d.uploads, d.courses, '', true];
		} catch (err) {
			if (!loaded) failed = (err as Error).message;
		}
	}
	onMount(() => {
		void load();
		const timer = setInterval(() => document.visibilityState === 'visible' && void load(), 4000);
		return () => clearInterval(timer);
	});

	async function send(files: File[]) {
		if (picker) picker.value = '';
		let sent = 0;
		for (const [i, f] of files.entries()) {
			sending = files.length > 1 ? `Sending ${i + 1} of ${files.length}` : 'Sending';
			// Phones often stamp a picked photo with the current time, which says nothing about the page.
			const taken = Date.now() - f.lastModified > 3_600_000 ? new Date(f.lastModified).toLocaleDateString('en-CA') : '';
			try {
				const res = await fetch('/notes/api', { method: 'POST', headers: { 'Content-Type': f.type || 'image/heic', 'X-Filename': encodeURIComponent(f.name), 'X-Taken': taken }, body: f });
				const d = await res.json().catch(() => null);
				if (!d?.ok) throw new Error(d?.error || `The site answered ${res.status}`);
				sent++;
			} catch (err) {
				toast(`${f.name}: ${(err as Error).message}`, 'err');
			}
			await load();
		}
		sending = '';
		if (sent) toast(`${sent === 1 ? 'The photo is' : `${sent} photos are`} with the rig. You can leave this page.`, 'ok');
	}
	async function file(p: NoteUpload) {
		try {
			const { path } = await api<{ path: string }>({}, { action: 'file_upload', id: p.id, ...choice(p) });
			toast(`Filed in ${path.replace(/^classes\//, '')}`, 'ok');
		} catch (err) {
			toast((err as Error).message, 'err');
		}
		await load();
	}
	async function drop(p: NoteUpload) {
		await api({}, { action: 'delete_upload', id: p.id }).catch((err) => toast(err.message, 'err'));
		await load();
	}
	const STATE: Record<string, string> = { queued: 'Being read', filed: 'Filed', personal: 'Not study material, left alone', error: 'Couldn’t be read' };
	const pathOf = (p: NoteUpload) => p.path.replace(/^classes\//, '');
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	class="pages cv-main"
	ondragover={(e) => e.preventDefault()}
	ondrop={(e) => {
		const files = [...(e.dataTransfer?.files ?? [])].filter((f) => f.type.startsWith('image/') || /\.hei[cf]$/i.test(f.name));
		if (!files.length) return;
		e.preventDefault();
		e.stopPropagation();
		void send(files);
	}}
>
	<input bind:this={picker} type="file" accept="image/*,.heic,.heif" multiple hidden onchange={(e) => send([...(e.currentTarget.files ?? [])])} />
	<div class="cv-tools">
		<div class="cv-crumbs"><h1>Photos of pages</h1></div>
		<div class="cv-acts"><button type="button" class="cv-btn main" disabled={!!sending} onclick={() => picker?.click()}>{sending || 'Add photos'}</button></div>
	</div>
	<div class="cv-scroll">
		<div class="col">
			<p class="how">The rig cleans up each photo, writes out what it says and adds both to the note for that day. Pages it isn’t sure about wait here.</p>
			{#if failed}<p class="cv-msg">{failed}</p>{/if}
			{#each waiting as p (p.id)}
				{@const c = choice(p)}
				<section aria-label={p.page?.title || p.name}>
					<a href="/notes/api?action=upload&id={p.id}&part=scan" target="_blank" rel="noopener"><img src="/notes/api?action=upload&id={p.id}&part=scan" alt="The page {p.page?.title || p.name}" loading="lazy" /></a>
					<div class="say">
						<h2>{p.page?.title || p.name}</h2>
						{#if p.error}<p class="err">{p.error}</p>{/if}
						<form onsubmit={(e) => (e.preventDefault(), file(p))}>
							<select aria-label="Course" value={c.course} onchange={(e) => choose(p, { course: e.currentTarget.value })} required>
								<option value="" disabled>Which course?</option>
								{#each Object.entries(courses) as [k, name] (k)}<option value={k}>{name}</option>{/each}
							</select>
							<input type="date" aria-label="Day of the notes" value={c.date} onchange={(e) => choose(p, { date: e.currentTarget.value })} required />
							<button type="submit" class="cv-btn main">File it in</button>
							<button type="button" class="cv-btn danger" onclick={() => drop(p)}>Delete</button>
						</form>
						<details><summary>What it says</summary><MarkdownView source={p.page?.text ?? ''} notes={{ link: () => null, image: () => null }} /></details>
					</div>
				</section>
			{/each}
			{#if rest.length}
				<ul>
					{#each rest as p (p.id)}
						<li>
							<div>
								{#if p.status === 'filed'}<a href={href(pathOf(p))}>{p.page?.title || p.name}</a>{:else}<strong>{p.name}</strong>{/if}
								<small>{p.error || (p.status === 'filed' ? pathOf(p) : STATE[p.status])}, sent {when(p.created_at)}</small>
							</div>
							{#if p.status !== 'queued'}<button type="button" class="cv-ghost" onclick={() => drop(p)}>{p.status === 'filed' ? 'Clear' : 'Delete'}</button>{/if}
						</li>
					{/each}
				</ul>
			{:else if loaded && !waiting.length}<p class="cv-msg">No photos yet.</p>{/if}
		</div>
	</div>
</div>

<style>
	.pages { font-family: var(--ui-font); }
	.col { max-width: 46rem; margin: 0 auto; }
	.how { margin: 0 0 1.2rem; font-size: 0.84rem; line-height: 1.5; color: var(--mp-text-muted); }
	section { display: grid; grid-template-columns: 9rem minmax(0, 1fr); gap: 1rem; padding: 1rem 0; border-top: 1px solid var(--mp-border); }
	img { width: 100%; border-radius: var(--r-sm); border: 1px solid var(--mp-border); }
	h2 { margin: 0 0 0.6rem; font: 600 0.95rem var(--ui-font); color: var(--mp-text); overflow-wrap: anywhere; }
	.err { margin: 0 0 0.6rem; font-size: 0.82rem; color: var(--mp-red); }
	form { display: flex; flex-wrap: wrap; gap: 0.5rem; }
	select, input[type='date'] { min-width: 0; max-width: 100%; box-sizing: border-box; padding: 0.45rem 0.55rem; border: 1px solid var(--mp-border-strong); border-radius: var(--r-sm); background: var(--mp-bg); color: var(--mp-text); font-size: 0.86rem; }
	details { margin-top: 0.8rem; font-size: 0.84rem; color: var(--mp-text-muted); }
	summary { cursor: pointer; margin-bottom: 0.6rem; }
	ul { list-style: none; margin: 1rem 0 0; padding: 0; }
	li { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: 0.65rem 0; border-top: 1px solid var(--mp-border-subtle); font-size: 0.86rem; }
	li div { display: grid; gap: 0.1rem; min-width: 0; overflow-wrap: anywhere; }
	li a { color: var(--mp-accent); }
	li strong { font-weight: 600; color: var(--mp-text); }
	small { font-size: 0.76rem; color: var(--mp-text-muted); }
	@media (max-width: 860px) {
		section { grid-template-columns: 5.5rem minmax(0, 1fr); }
		select, input[type='date'] { font-size: 1rem; width: 100%; }
	}
</style>
