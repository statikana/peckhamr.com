<script lang="ts">
	import { enhance } from '$app/forms';
	import SiteBar from '../../../lib/bloom/SiteBar.svelte';
	import StatusTabs from '../../../lib/StatusTabs.svelte';
	import type { DeadLinks } from '../../../lib/server/notes/vault';
	import '../../../lib/status/status.css';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	/** What's being fixed: a target, or '*' for all the clear ones. */
	let busy = $state('');

	const WHY: Record<DeadLinks['why'], string> = {
		moved: 'It was moved or got a new name.',
		text: 'The old note was merged: its text is in this one now.',
		name: 'The same name, spelled differently.',
		number: 'The same lecture under its new title.',
		section: "The right note, but the heading isn't written the way Obsidian finds it.",
		'': ''
	};
	const nameOf = (path: string) => path.split('/').pop()!.replace(/\.md$/, '');
	const folderOf = (path: string) => path.replace(/^classes\//, '').split('/').slice(0, -1).join(' / ');
	const day = (d: string) => new Date(`${d}T12:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
	const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;
	const report = $derived(data.authorized ? data.report : null);
	const working = (what: string) => {
		busy = what;
		return async ({ update }: { update: () => Promise<void> }) => {
			await update();
			busy = '';
		};
	};
</script>

<svelte:head><title>Links in the notes</title></svelte:head>
<SiteBar title="Status" accent="private" />

<main class="status-page">
	{#if !data.authorized}
		<section class="card"><p>This page is for the site owner.</p></section>
	{:else}
		<StatusTabs />
		<header>
			<h1>Links in the notes</h1>
			{#if report}
				<p class="muted">{report.links ? `${count(report.links, 'link')} in ${count(report.notes, 'note')} lead nowhere.` : 'Every link in the notes leads somewhere.'}{report.private ? ` ${count(report.private, 'more')} in notes outside your classes, which this page can't see.` : ''}</p>
			{/if}
		</header>
		{#if form?.done}<p role="status">{form.done.links ? `Fixed ${count(form.done.links, 'link')} in ${count(form.done.notes, 'note')}.` : 'Those had changed in the meantime. This is how it is now.'}</p>{/if}
		{#if form?.error || data.error}<section class="card warn" role="alert">{form?.error || data.error}</section>{/if}

		{#if report?.clear}
			<section class="card all">
				<p>For {report.clear === report.links ? 'all of them' : report.clear} it's clear what they meant. Fixing one changes the link and nothing else in the note, and the note is backed up first.</p>
				<form method="POST" use:enhance={() => working('*')}><button class="main" disabled={!!busy}>{busy === '*' ? 'Fixing...' : `Fix ${report.clear === 1 ? 'it' : `all ${report.clear}`}`}</button></form>
			</section>
		{/if}
		{#if report?.groups.length}
			<section class="card">
				<ul>
					{#each report.groups as g (`${g.target}>${g.to}`)}
						<li>
							<div>
								<strong>{nameOf(g.to || g.target)}</strong> <span class="muted">{folderOf(g.to || g.target)}</span>
								{#if g.to && g.why !== 'section'}<p class="muted">Written as <span class="old">{g.target.replace(/^classes\//, '')}</span></p>{/if}
								<p class="muted">{g.to ? WHY[g.why] : g.gone ? `Deleted on ${day(g.gone)}, and no other note has its text.` : "There's nothing by that name."}</p>
								<details><summary>{count(g.links, 'link')} in {count(g.in.length, 'note')}</summary><ul>{#each g.in as n (n)}<li>{n.replace(/^classes\//, '').replace(/\.md$/, '')}</li>{/each}</ul></details>
							</div>
							<form method="POST" use:enhance={() => working(g.target)}>
								<input type="hidden" name="target" value={g.target} /><input type="hidden" name="to" value={g.to} />
								<button disabled={!!busy} title={g.to ? undefined : 'Keeps the words, drops the link'}>{busy === g.target ? '...' : g.to ? 'Fix' : 'Unlink'}</button>
							</form>
						</li>
					{/each}
				</ul>
			</section>
		{/if}
	{/if}
</main>

<style>
	ul { list-style: none; margin: 0; padding: 0; }
	section > ul > li { display: grid; grid-template-columns: 1fr auto; gap: 1rem; align-items: start; padding: 0.9rem 0; border-top: 1px solid var(--mp-border); }
	section > ul > li:first-child { padding-top: 0; border-top: 0; }
	section > ul > li:last-child { padding-bottom: 0; }
	li > div { min-width: 0; overflow-wrap: anywhere; }
	strong { font-weight: 600; font-size: 0.92rem; color: var(--mp-text); }
	li p { margin: 0.15rem 0 0; font-size: 0.8rem; }
	.old { text-decoration: line-through; text-decoration-color: var(--mp-text-faint); }
	details { margin-top: 0.25rem; font-size: 0.8rem; }
	summary { width: max-content; cursor: pointer; color: var(--mp-text-muted); }
	details li { padding: 0.2rem 0 0 1rem; color: var(--mp-text-muted); }
	.all { display: flex; flex-wrap: wrap; gap: 0.9rem 1.5rem; align-items: center; justify-content: space-between; }
	.all p { flex: 1 1 18rem; margin: 0; }
	button { padding: 0.45rem 0.9rem; border: 1px solid var(--mp-border-strong); border-radius: 999px; background: none; color: var(--mp-text); font: 600 0.8rem var(--ui-font); cursor: pointer; white-space: nowrap; }
	button:disabled { opacity: 0.6; cursor: default; }
	.main { background: var(--mp-btn-bg); color: var(--mp-btn-fg); border-color: var(--mp-btn-bg); }
</style>
