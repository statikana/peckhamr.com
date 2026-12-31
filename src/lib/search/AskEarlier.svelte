<script lang="ts">
	import { onMount } from 'svelte';
	import Menu from '../cosmo/Menu.svelte';
	import { toHash, when } from '../cosmo/rig/paths';
	import { markWords } from '../notes/client';
	import type { Earlier } from '../server/search/conversations';
	import { aboutName } from './about';
	import { asker } from './asker.svelte';

	/** What was asked before, newest first, and a search in the questions and their answers. */
	let { shown }: { /** False while a conversation is over it. */ shown: boolean } = $props();

	let asks = $state.raw<Earlier[]>([]);
	/** There are older ones than these. */
	let more = $state(false);
	let query = $state('');
	/** What `asks` was looked up for. */
	let found = $state('');
	let loaded = $state(false);
	let failed = $state(false);
	let menu = $state.raw<{ at: { x: number; y: number }; ask: Earlier } | null>(null);
	let looking = new AbortController();

	/** The newest ones, or those that come after the ones here. */
	async function load(older = false) {
		looking.abort();
		const { signal } = (looking = new AbortController());
		const q = query.trim();
		const last = older ? asks.at(-1) : undefined;
		try {
			const res = await fetch(`/cosmo/api?${new URLSearchParams({ action: 'asks', q, ...(last && { at: String(last.at), id: last.id }) })}`, { signal, cache: 'no-store' });
			const d = (await res.json()) as { ok: boolean; asks: Earlier[]; more: boolean };
			if (!d.ok) throw new Error();
			// Only looked up again: the older ones that are here stay.
			const end = d.asks.at(-1);
			const rest = !last && q === found && d.more && end ? asks.filter((a) => a.at < end.at) : [];
			asks = last ? [...asks, ...d.asks] : [...d.asks, ...rest];
			if (!rest.length) more = d.more;
			[found, loaded, failed] = [q, true, false];
		} catch {
			if (!signal.aborted) failed = true;
		}
	}
	let typing: ReturnType<typeof setTimeout>;
	function onSearch() {
		clearTimeout(typing);
		typing = setTimeout(() => void load(), 200);
	}
	$effect(() => {
		if (!shown) return;
		void load();
		const visible = () => document.visibilityState === 'visible';
		// Until what's being answered is done, or the site is back.
		const timer = setInterval(() => visible() && (failed || asks.some((a) => a.live)) && void load(), 4000);
		const back = () => visible() && void load();
		document.addEventListener('visibilitychange', back);
		return () => {
			clearInterval(timer);
			document.removeEventListener('visibilitychange', back);
		};
	});
	onMount(() => () => (clearTimeout(typing), looking.abort()));

	async function remove(ask: Earlier) {
		await asker.remove(ask.id).then(() => (asks = asks.filter((a) => a.id !== ask.id)), () => (asker.problem = 'That didn’t get through, so it’s still there.'));
	}
	const details = (a: Earlier) => [a.live && 'being answered', aboutName(a.about, a.about_name), a.photo && 'with a photo', when(a.at)].filter(Boolean).join(', ');
</script>

{#snippet marked(text: string)}{#each markWords(text, found) as p}{#if p.hit}<mark>{p.t}</mark>{:else}{p.t}{/if}{/each}{/snippet}

{#if asks.length || found || query}
	<div class="head">
		<h2>Earlier</h2>
		<form class="cv-search" role="search" onsubmit={(e) => (e.preventDefault(), load())}>
			<input bind:value={query} oninput={onSearch} type="search" placeholder="Search questions and answers" aria-label="Search earlier questions" autocapitalize="off" autocomplete="off" spellcheck="false" />
		</form>
	</div>
	<ul>
		{#each asks as a (a.id)}
			<li>
				<a href={toHash({ at: 'ask', id: a.id })}>
					<strong>{@render marked(a.title)}</strong>
					{#if a.snippet}<span>{@render marked(a.snippet)}</span>{/if}
					<small>{details(a)}</small>
				</a>
				<button type="button" aria-label="Actions for {a.title}" onclick={(e) => { const b = e.currentTarget.getBoundingClientRect(); menu = { at: { x: b.right - 180, y: b.bottom }, ask: a }; }}>⋯</button>
			</li>
		{/each}
	</ul>
	{#if !asks.length && !failed}<p class="cv-msg">No question or answer says “{found}”.</p>{/if}
	{#if more}<button type="button" class="cv-btn older" onclick={() => load(true)}>Older ones</button>{/if}
{:else if loaded}
	<p class="cv-msg">Ask about anything in your notes and in Cosmo: slides, recordings, homework, exams, PDFs. The rig’s own model finds what answers it, and names each page, slide and minute it used.</p>
{:else if !failed}
	<p class="cv-msg">Loading…</p>
{/if}
{#if failed && !asks.length}<p class="cv-msg">Can’t reach the site. The rig may be off or restarting.</p>{/if}

{#if menu}
	{@const { ask } = menu}
	<Menu at={menu.at} title={ask.title} onclose={() => (menu = null)}>
		<button type="button" role="menuitem" class="danger" onclick={() => remove(ask)}>Delete for good</button>
	</Menu>
{/if}

<style>
	.head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.5rem 1rem; padding: 0.6rem 0 0.4rem; }
	h2 { margin: 0; font: 600 1.05rem var(--ui-font); color: var(--mp-text); }
	ul { list-style: none; margin: 0; padding: 0; }
	li { display: flex; align-items: center; gap: 0.4rem; border-top: 1px solid var(--mp-border-subtle); }
	a { flex: 1; min-width: 0; display: grid; gap: 0.15rem; padding: 0.65rem 0.4rem; border-radius: 8px; color: inherit; text-decoration: none; }
	a:hover { background: var(--mp-bg-hover); }
	strong { font-size: 0.88rem; font-weight: 600; line-height: 1.4; color: var(--mp-text); }
	strong, span { display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
	span { font-size: 0.78rem; line-height: 1.45; color: var(--mp-text-muted); }
	small { font-size: 0.74rem; color: var(--mp-text-muted); overflow-wrap: anywhere; }
	mark { border-radius: 3px; background: color-mix(in srgb, var(--mp-yellow) 32%, transparent); color: inherit; }
	li button { flex: none; width: 2.75rem; height: 2.75rem; border: 0; border-radius: 8px; background: none; color: var(--mp-text-muted); font-size: 1rem; cursor: pointer; }
	li button:hover { background: var(--mp-bg-subtle); }
	.older { display: block; margin: 1rem auto 0; min-height: 2.75rem; padding-inline: 1.2rem; }
	@media (max-width: 860px) {
		.head .cv-search { flex: 1 1 100%; }
		strong { font-size: 0.94rem; }
	}
</style>
