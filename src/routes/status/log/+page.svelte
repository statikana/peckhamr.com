<script lang="ts">
	import SiteBar from '../../../lib/bloom/SiteBar.svelte';
	import StatusTabs from '../../../lib/StatusTabs.svelte';
	import WeekCard from '../../../lib/status/WeekCard.svelte';
	import { sentence } from '../../../lib/status/activity';
	import type { Entry } from '../../../lib/server/platform/activity';
	import '../../../lib/status/status.css';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	const SHOW = [
		['', 'Everything'],
		['people', 'People'],
		['links', 'Links and tokens'],
		['rig', "The rig's disks"],
		['problems', 'Problems']
	] as const;

	const day = (t: number) => new Date(t).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
	const clock = (t: number) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
	const days = $derived.by(() => {
		const out: Array<{ day: string; entries: Entry[] }> = [];
		for (const e of data.authorized ? data.entries : []) {
			if (out.at(-1)?.day !== day(e.last)) out.push({ day: day(e.last), entries: [] });
			out.at(-1)!.entries.push(e);
		}
		return out;
	});
	/** Red for what went wrong, green for what's over; the rest needs no colour. */
	const mark = (e: Entry) => (e.what === 'problem' || e.what === 'signin_failed' || e.what === 'rig_refused' ? 'bad' : e.what === 'fixed' ? 'ok' : '');
</script>

<svelte:head>
	<title>Log | Status</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<SiteBar title="Status" accent="private" />

<main class="status-page">
	{#if !data.authorized}
		<section class="card"><p>This page is for the site owner.</p></section>
	{:else}
		<StatusTabs />
		<header>
			<h1>Log</h1>
			<p class="muted">Who did what, and what broke. The same thing within an hour is one line.</p>
		</header>
		<nav aria-label="Show">
			{#each SHOW as [key, label] (key)}
				<a href="/status/log/{key ? `?show=${key}` : ''}" class:on={(data.kind ?? '') === key} aria-current={(data.kind ?? '') === key ? 'page' : undefined}>{label}</a>
			{/each}
		</nav>
		{#if data.week}<WeekCard week={data.week} now={data.now} />{/if}
		{#each days as d (d.day)}
			<section class="card">
				<h2>{d.day}</h2>
				<ul>
					{#each d.entries as e (`${e.what} ${e.subject} ${e.device} ${e.at}`)}
						{@const s = sentence(e)}
						<li>
							<time datetime={new Date(e.last).toISOString()}>{clock(e.last)}</time>
							<div>
								{#if mark(e)}<i class="dot {mark(e)}"></i>{/if}{#if s.who}<b>{s.who}</b>{' '}{/if}{s.did}
								{#if e.device || e.place}<small>{[e.device, e.place].filter(Boolean).join(', ')}</small>{/if}
							</div>
						</li>
					{/each}
				</ul>
			</section>
		{:else}
			<section class="card"><p class="muted">Nothing yet. The log began on December 25, 2026.</p></section>
		{/each}
		{#if data.older}<p><a class="older" href="/status/log/?{data.kind ? `show=${data.kind}&` : ''}before={data.older}">Older</a></p>{/if}
	{/if}
</main>

<style>
	nav { display: flex; gap: 0.4rem; overflow-x: auto; scrollbar-width: none; }
	nav a, .older { flex: none; padding: 0.4rem 0.85rem; border-radius: 999px; background: var(--card); color: var(--mp-text); font-size: 0.8rem; font-weight: 600; text-decoration: none; }
	nav a.on { background: var(--mp-btn-bg); color: var(--mp-btn-fg); }
	ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.6rem; }
	li { display: grid; grid-template-columns: 4.6rem 1fr; gap: 0.6rem; }
	li div { min-width: 0; overflow-wrap: anywhere; }
	time { color: var(--mp-text-muted); font-size: 0.8rem; font-variant-numeric: tabular-nums; line-height: 1.6; }
	b { font-weight: 600; color: var(--mp-text); }
	small { display: block; margin-top: 0.1rem; font-size: 0.75rem; color: var(--mp-text-muted); }
</style>
