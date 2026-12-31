<script lang="ts">
	/**
	 * The tool launcher, on every page (src/routes/+layout.svelte): the apps as tiles, and one search
	 * over everything: apps, what Cosmo's files say, notes, courses, and Ask (launcherSearch.ts). A sheet from the bottom on phones, a dialog elsewhere.
	 * On touch screens the keyboard stays away until the search field is tapped.
	 */
	import { page } from '$app/state';
	import ToolIcon, { type ToolIconName } from './bloom/ToolIcon.svelte';
	import { toHash } from './cosmo/rig/paths';
	import { isQuestion, PLACES, searchEverything, type Named, type Result } from './launcherSearch';
	import { markWords } from './notes/client';
	import { asker } from './search/asker.svelte';

	interface Tool {
		id: ToolIconName;
		label: string;
		hint: string;
		keywords: string;
		href: string;
		tint: string;
	}

	let {
		open = $bindable(false),
		theme = 'light',
		onToggleTheme
	}: {
		open: boolean;
		theme?: string;
		onToggleTheme?: () => void;
	} = $props();

	/** Only for Ryan: the class notes are private, apart from what's published. */
	const NOTES: Tool = { id: 'notes', label: 'Notes', hint: 'Class notes to read and search', keywords: 'markdown latex study lectures obsidian vault', href: '/cosmo/#notes', tint: 't5' };
	const RECIPES: Tool = { id: 'recipes', label: 'Recipes', hint: 'Any page’s recipe without the page, and the ones you keep', keywords: 'cook cooking food kitchen bake ingredients', href: '/cosmo/recipes/', tint: 't1' };
	const CAPTURE: Tool = { id: 'capture', label: 'Capture', hint: 'Talk, a photo or a file, kept at once', keywords: 'record voice memo microphone dictate picture inbox quick', href: '/cosmo/capture/', tint: 't1' };
	const ALL: Tool[] = [
		{ id: 'cosmo', label: 'Cosmo', hint: 'Files, share links, clipboard', keywords: 'drive cloud folders storage upload sync', href: '/cosmo', tint: 't2' },
		{ id: 'studio', label: 'Studio', hint: 'Pictures, PDFs, video, sound', keywords: 'media ffmpeg pdf audio video ocr transcribe photo image crop resize convert', href: '/studio', tint: 't1' },
		{ id: 'courses', label: 'Courses', hint: 'UMich degree planner', keywords: 'degree audit flowchart roadmap minors eecs schedule', href: '/courses', tint: 't4' },
		{ id: 'tex', label: 'TeX', hint: 'LaTeX editor and PDFs', keywords: 'compile katex math paper overleaf', href: '/tex', tint: 't3' },
		{ id: 'magic', label: 'Magic', hint: 'Commander with friends', keywords: 'mtg edh arena deck game multiplayer', href: '/magic', tint: 't1' },
		{ id: 'blog', label: 'Blog', hint: 'What Ryan writes', keywords: 'posts writing projects', href: '/blog', tint: 't3' },
		{ id: 'terminal', label: 'Terminal', hint: 'The site as a shell', keywords: 'cli bash command', href: '/terminal', tint: 't4' },
		{ id: 'keys', label: 'Links and keys', hint: 'What you share, and API keys', keywords: 'token access permissions', href: '/cosmo/#shared', tint: 't5' },
		{ id: 'home', label: 'Home', hint: 'About Ryan', keywords: 'main index projects peckham about', href: '/', tint: 't2' }
	];
	const MARKUP: Tool = { id: 'markup', label: 'Mark up', hint: 'A screenshot or a photo: arrows, text, cover a name', keywords: 'annotate draw highlight redact censor paste picture', href: '/studio/?do=markup', tint: 't1' };
	const RESUME: Tool = { id: 'resume', label: 'Résumé', hint: 'View or download the PDF', keywords: 'resume cv', href: '/resume', tint: 't3' };
	const STATUS: Tool = { id: 'status', label: 'Status', hint: "The rig's health and alerts", keywords: 'gpu disk services temperature notifications', href: '/status', tint: 't3' };

	let query = $state('');
	/** Keyboard position: in the tiles (-1 = none yet), or in the results. */
	let selectedIdx = $state(-1);
	/** Picked with the arrow keys, so results that come in leave it alone. */
	let moved = $state(false);
	/** Phones: once searching starts the sheet stays full height, so nothing moves under a finger. */
	let tall = $state(false);
	let isOwner = $state(false);
	let askedOwner = false;

	let dialogEl = $state<HTMLDialogElement | null>(null);
	let sheetEl = $state<HTMLElement | null>(null);
	let bodyEl = $state<HTMLElement | null>(null);
	let inputEl = $state<HTMLInputElement | null>(null);

	const TOOLS = $derived(isOwner ? [ALL[0], CAPTURE, NOTES, RECIPES, ...ALL.slice(1)] : ALL);
	const extras = $derived(isOwner ? [MARKUP, RESUME, STATUS] : [MARKUP, RESUME]);
	const under = (path: string, href: string) => path === href || path.startsWith(href.endsWith('/') ? href : `${href}/`);
	/** These are in Cosmo's folder, but apps of their own. */
	const OWN = [CAPTURE.href, RECIPES.href];
	const isHere = (href: string) => (href === '/' ? page.url.pathname === '/' : under(page.url.pathname, href) && (OWN.includes(href) || !OWN.some((o) => under(page.url.pathname, o))));

	const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
	/** Lower is better: name starts with it, name contains it, described by it; -1 = no match. */
	function rank(t: Named, q: string): number {
		if (plain(t.label).startsWith(q)) return 0;
		if (plain(t.label).includes(q) || t.id.includes(q)) return 1;
		const all = `${plain(t.label)} ${t.keywords} ${plain(t.hint)}`;
		return q.split(/\s+/).every((w) => all.includes(w)) ? 2 : -1;
	}

	const toolMatches = $derived.by<Result[]>(() => {
		const q = plain(query.trim());
		if (!q) return [];
		const themeRow = {
			id: 'theme',
			label: theme === 'dark' ? 'Light theme' : 'Dark theme',
			hint: 'Change how the site looks',
			keywords: 'theme mode color dark light',
			icon: (theme === 'dark' ? 'sun' : 'moon') as ToolIconName,
			action: () => onToggleTheme?.()
		};
		return [...[...TOOLS, ...extras].map((t): Named => ({ ...t, icon: t.id })), ...(isOwner ? PLACES : []), themeRow as Named]
			.map((t) => ({ t, r: rank(t, q) }))
			.filter((x) => x.r >= 0)
			.sort((a, b) => a.r - b.r)
			.map((x) => x.t);
	});

	// ---- Everything else, after the tool matches ----
	let remote = $state.raw<Result[]>([]);
	let searching = $state(false);

	/** A conversation of its own, which Cosmo then shows. */
	function askIt(): string {
		asker.begin('');
		asker.ask(query);
		return `/cosmo/${toHash({ at: 'ask', id: asker.id })}`;
	}
	const askRow = $derived<Result[]>(
		isOwner && query.trim().length > 2
			? [{ id: 'ask-this', label: `Ask "${query.trim()}"`, hint: 'An answer from your notes and files, with its sources', icon: 'search', href: '/cosmo/#ask', action: askIt }]
			: []
	);
	/** Ask comes first: it stays under the search field while the rest scrolls. */
	const results = $derived<Result[]>([...askRow, ...toolMatches, ...remote]);
	const hasQuery = $derived(query.trim().length > 0);
	/** The words worth marking in a result: not "the". */
	const telling = $derived(query.split(/\s+/).filter((w) => w.length > 3).join(' ') || query);

	$effect(() => {
		const q = query.trim();
		const owner = isOwner;
		if (!open || q.length < 2) {
			remote = [];
			searching = false;
			return;
		}
		searching = true;
		const stop = new AbortController();
		const timer = setTimeout(async () => {
			const found = await searchEverything(q, owner, stop.signal);
			if (stop.signal.aborted) return;
			remote = found;
			searching = false;
		}, 200);
		return () => {
			clearTimeout(timer);
			stop.abort();
		};
	});

	$effect(() => {
		void query;
		moved = false;
		bodyEl?.scrollTo(0, 0);
	});
	// Enter asks a question, and opens the best result of anything else.
	$effect(() => {
		if (moved) return;
		const best = askRow.length && !isQuestion(query) ? 1 : 0;
		selectedIdx = !hasQuery ? -1 : best < results.length ? best : searching ? -1 : 0;
	});
	$effect(() => {
		if (hasQuery && selectedIdx >= results.length) selectedIdx = Math.max(0, results.length - 1);
	});

	// ---- Opening and closing ----
	const isTouch = () => matchMedia('(pointer: coarse)').matches;

	$effect(() => {
		const dialog = dialogEl;
		if (!dialog) return;
		if (!open) {
			if (dialog.open) dialog.close();
			return;
		}
		query = '';
		remote = [];
		tall = false;

		// Stay inside what the on-screen keyboard leaves visible. Set before it shows, or it moves after.
		const vv = window.visualViewport;
		const fit = () => {
			dialog.style.setProperty('--top', `${vv?.offsetTop ?? 0}px`);
			dialog.style.setProperty('--height', `${vv?.height ?? innerHeight}px`);
		};
		fit();
		vv?.addEventListener('resize', fit);
		vv?.addEventListener('scroll', fit);

		// The sheet is still below the screen when it gets the focus. Without preventScroll (and
		// overflow: clip) the browser scrolls it into view, against its own way up.
		const first = isTouch() ? sheetEl : inputEl;
		for (const el of [sheetEl, inputEl]) if (el) el.autofocus = el === first;
		dialog.showModal(); // keeps focus inside, and gives it back afterwards
		first?.focus({ preventScroll: true });
		if (!askedOwner) {
			askedOwner = true;
			fetch('/api/auth?action=me', { cache: 'no-store' })
				.then((r) => r.json() as Promise<{ isOwner?: boolean }>)
				.then((me) => (isOwner = !!me.isOwner))
				.catch(() => {});
		}

		return () => {
			vv?.removeEventListener('resize', fit);
			vv?.removeEventListener('scroll', fit);
		};
	});

	function close() {
		open = false;
	}

	function pick(e: MouseEvent, item?: Result) {
		// A click that opens a new tab leaves this one as it is.
		if (e.ctrlKey || e.metaKey || e.shiftKey) return;
		const to = item?.action?.();
		// Before SvelteKit looks at the link to follow it.
		if (to) (e.currentTarget as HTMLAnchorElement).href = to;
		close();
	}

	// ---- Keyboard ----
	function targets(): HTMLElement[] {
		return [...(sheetEl?.querySelectorAll<HTMLElement>('[data-item]') ?? [])];
	}

	function move(to: number, wrap: boolean) {
		const all = targets();
		if (!all.length) return;
		moved = true;
		selectedIdx = wrap ? (to + all.length) % all.length : Math.max(0, Math.min(all.length - 1, to));
		all[selectedIdx].scrollIntoView({ block: 'nearest' });
	}

	function onGlobalKeydown(e: KeyboardEvent) {
		if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
			e.preventDefault();
			open = !open;
		}
	}

	function onDialogKeydown(e: KeyboardEvent) {
		onGlobalKeydown(e);
		e.stopPropagation(); // the page underneath has shortcuts of its own
		const inField = e.target === inputEl;
		const inTiles = !hasQuery;
		const from = Math.max(selectedIdx, -1);
		if (e.key === 'Escape') {
			e.preventDefault(); // a search field would only clear itself
			close();
		} else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			const down = e.key === 'ArrowDown';
			if (!inTiles) move(from + (down ? 1 : -1), true);
			else if (from < 0) move(0, false);
			else {
				const cols = getComputedStyle(bodyEl!.querySelector('.tiles')!).gridTemplateColumns.split(' ').length;
				const to = from + (down ? cols : -cols);
				if (to >= 0 && to < TOOLS.length) move(to, false);
			}
		} else if (inTiles && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
			e.preventDefault();
			move(from < 0 ? 0 : from + (e.key === 'ArrowRight' ? 1 : -1), false);
		} else if (e.key === 'Enter' && (inField || e.target === sheetEl) && selectedIdx >= 0) {
			e.preventDefault();
			targets()[selectedIdx]?.click();
		}
	}

	// ---- Pull the sheet down to close it (phones) ----
	function pullToClose(sheet: HTMLElement) {
		let startX = 0;
		let startY = 0;
		let dy = 0;
		let state: 'idle' | 'maybe' | 'pulling' = 'idle';
		const start = (e: TouchEvent) => {
			const phone = matchMedia('(max-width: 640px)').matches;
			const scrolled = !!bodyEl?.contains(e.target as Node) && bodyEl.scrollTop > 0;
			state = phone && !scrolled && e.touches.length === 1 && e.target !== inputEl ? 'maybe' : 'idle';
			startX = e.touches[0].clientX;
			startY = e.touches[0].clientY;
			dy = 0;
		};
		const moveTo = (e: TouchEvent) => {
			if (state === 'idle') return;
			dy = e.touches[0].clientY - startY;
			if (state === 'maybe') {
				if (Math.hypot(dy, e.touches[0].clientX - startX) < 8) return;
				state = dy > Math.abs(e.touches[0].clientX - startX) ? 'pulling' : 'idle';
				if (state === 'idle') return;
				sheet.style.transition = 'none';
			}
			e.preventDefault();
			sheet.style.transform = `translateY(${Math.max(0, dy)}px)`;
		};
		const end = () => {
			if (state === 'pulling') {
				sheet.style.transition = '';
				sheet.style.transform = '';
				if (dy > 90) close();
			}
			state = 'idle';
		};
		sheet.addEventListener('touchstart', start, { passive: true });
		sheet.addEventListener('touchmove', moveTo, { passive: false });
		sheet.addEventListener('touchend', end);
		sheet.addEventListener('touchcancel', end);
	}
</script>

<svelte:window onkeydown={onGlobalKeydown} />

{#snippet pill(t: Tool)}
	<a href={t.href} class="pill" aria-current={isHere(t.href) ? 'page' : undefined} onclick={pick}><ToolIcon name={t.id} size={18} />{t.label}</a>
{/snippet}

{#snippet row(item: Result)}
	<span class="row-icon"><ToolIcon name={item.icon} size={20} /></span>
	<span class="row-main">
		<span class="row-label">{item.label}</span>
		<span class="row-hint">{#each markWords(item.hint, item.group ? telling : '') as p}{#if p.hit}<mark>{p.t}</mark>{:else}{p.t}{/if}{/each}</span>
	</span>
	{#if item.meta}<span class="row-meta">{item.meta}</span>{/if}
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions (a click beside the sheet closes it; Esc does too) -->
<dialog
	bind:this={dialogEl}
	class="launcher"
	aria-label="Tools and search"
	onclose={close}
	onkeydown={onDialogKeydown}
	onclick={(e) => e.target === dialogEl && close()}
>
	<div class="sheet" class:tall bind:this={sheetEl} tabindex="-1" {@attach pullToClose}>
		<div class="grip" aria-hidden="true"></div>
		<div class="head">
			<label class="field">
				<ToolIcon name="search" size={19} />
				<input
					bind:this={inputEl}
					bind:value={query}
					type="search"
					placeholder={isOwner ? 'Search everything, or ask' : 'Search everything'}
					aria-label="Search everything"
					role="combobox"
					aria-expanded={hasQuery}
					aria-controls="launcher-results"
					aria-activedescendant={selectedIdx >= 0 ? `launcher-${selectedIdx}` : undefined}
					autocomplete="off"
					autocapitalize="off"
					spellcheck="false"
					enterkeyhint="go"
					onfocus={() => (tall = true)}
				/>
			</label>
			<button type="button" class="close" onclick={close} aria-label="Close"><ToolIcon name="close" size={20} /></button>
		</div>

		{#each askRow as item (item.id)}
			<div class="ask"><a href={item.href} id="launcher-0" data-item class="row" class:selected={selectedIdx === 0} onclick={(e) => pick(e, item)}>{@render row(item)}</a></div>
		{/each}

		<div class="body" bind:this={bodyEl}>
			{#if !hasQuery}
				<nav class="tiles" aria-label="Tools">
					{#each TOOLS as t, idx (t.id)}
						<a
							href={t.href}
							id="launcher-{idx}"
							data-item
							class="tile"
							class:selected={idx === selectedIdx}
							aria-current={isHere(t.href) ? 'page' : undefined}
							onclick={pick}
						>
							<span class="tile-icon {t.tint}"><ToolIcon name={t.id} size={26} /></span>
							<span class="tile-text">
								<span class="tile-label">{t.label}</span>
								<span class="tile-hint">{t.hint}</span>
							</span>
						</a>
					{/each}
				</nav>
			{:else}
				<div class="results" id="launcher-results" role="listbox" aria-label="Results">
					{#each results.slice(askRow.length) as item, i (item.id)}
						{@const idx = i + askRow.length}
						{#if item.group && results[idx - 1]?.group !== item.group}
							<div class="group" role="presentation">{item.group}</div>
						{/if}
						{#if item.href}
							<a href={item.href} id="launcher-{idx}" data-item class="row" class:selected={idx === selectedIdx} role="option" aria-selected={idx === selectedIdx} onclick={(e) => pick(e, item)}>
								{@render row(item)}
							</a>
						{:else}
							<button type="button" id="launcher-{idx}" data-item class="row" class:selected={idx === selectedIdx} role="option" aria-selected={idx === selectedIdx} onclick={(e) => pick(e, item)}>
								{@render row(item)}
							</button>
						{/if}
					{/each}
				</div>
				<p class="note" role="status">
					{#if searching}Searching everything…{:else if results.length === askRow.length}Nothing matches "{query.trim()}".{/if}
				</p>
			{/if}
		</div>

		<div class="foot">
			{#each extras as t (t.id)}{@render pill(t)}{/each}
			<button type="button" class="pill" onclick={() => onToggleTheme?.()}>
				<ToolIcon name={theme === 'dark' ? 'sun' : 'moon'} size={18} />{theme === 'dark' ? 'Light' : 'Dark'}
			</button>
			<span class="hints" aria-hidden="true"><kbd>↑</kbd><kbd>↓</kbd> move <kbd>↵</kbd> open <kbd>Esc</kbd> close</span>
		</div>
	</div>
</dialog>

<style>
	/* The dialog is the whole visible screen (see `fit`); the sheet is what you see. */
	.launcher {
		position: fixed;
		inset: var(--top, 0) 0 auto 0;
		box-sizing: border-box;
		width: 100%;
		height: var(--height, 100dvh);
		max-width: none;
		max-height: none;
		margin: 0;
		padding: min(12vh, 6.5rem) 1rem 1rem;
		border: none;
		background: transparent;
		color: var(--ink);
		font-family: var(--sans);
		overflow: clip; /* hidden can still be scrolled by the browser */
	}
	.launcher[open] {
		display: flex;
		align-items: flex-start;
		justify-content: center;
	}
	.launcher::backdrop {
		background: color-mix(in srgb, var(--b-bg) 55%, transparent);
		backdrop-filter: blur(6px);
		-webkit-backdrop-filter: blur(6px);
	}

	.sheet {
		display: flex;
		flex-direction: column;
		box-sizing: border-box;
		width: min(40rem, 100%);
		max-height: 100%;
		border-radius: 28px;
		background: var(--card-solid);
		box-shadow: 0 40px 90px -40px rgba(45, 42, 46, 0.6);
		overflow: hidden;
		outline: none;
		transition: transform 0.22s ease, opacity 0.16s ease;
	}
	@starting-style {
		.launcher[open] .sheet {
			opacity: 0;
			transform: translateY(-8px);
		}
	}
	.grip {
		display: none;
	}

	.head {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.9rem 0.9rem 0.5rem;
	}
	.field {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 0.6rem;
		padding: 0 1rem;
		border-radius: 999px;
		background: var(--mp-bg-subtle);
		color: var(--soft);
		cursor: text;
	}
	.field:focus-within {
		box-shadow: inset 0 0 0 2px var(--hot-2);
	}
	.field input {
		flex: 1;
		min-width: 0;
		height: 2.9rem;
		padding: 0;
		border: none;
		outline: none;
		background: transparent;
		color: var(--ink);
		/* 16px or more, or iPhones zoom the page in. */
		font: 400 1.02rem var(--sans);
	}
	.field input::placeholder {
		color: var(--mp-text-muted);
		opacity: 1;
	}
	.field input::-webkit-search-cancel-button {
		display: none;
	}
	.close {
		display: grid;
		place-items: center;
		width: 2.9rem;
		height: 2.9rem;
		padding: 0;
		border: none;
		border-radius: 50%;
		background: transparent;
		color: var(--mp-text-muted);
		cursor: pointer;
	}

	.ask {
		flex: none;
		padding: 0 0.9rem 0.3rem;
	}
	.ask .row:not(.selected) {
		background: var(--mp-bg-subtle);
	}
	.ask .row-icon {
		color: var(--mp-accent);
	}
	.body {
		flex: 0 1 auto;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: 0.4rem 0.9rem;
	}

	.tiles {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 0.35rem;
	}
	.tile {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		min-width: 0;
		padding: 0.7rem;
		border-radius: 18px;
		color: var(--ink);
		-webkit-tap-highlight-color: transparent;
	}
	.tile-icon {
		flex: none;
		display: grid;
		place-items: center;
		width: 3rem;
		height: 3rem;
		border-radius: 16px;
	}
	.tile-text {
		display: flex;
		flex-direction: column;
		gap: 0.1rem;
		min-width: 0;
	}
	.tile-label {
		font-size: 0.95rem;
		font-weight: 600;
	}
	.tile-hint {
		font-size: 0.76rem;
		line-height: 1.25;
		color: var(--mp-text-muted);
	}
	.tile[aria-current] .tile-label,
	.pill[aria-current] {
		color: var(--mp-accent);
	}

	.results {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.group {
		padding: 0.8rem 0.65rem 0.25rem;
		font-size: 0.78rem;
		font-weight: 600;
		color: var(--mp-text-muted);
	}
	.row {
		box-sizing: border-box;
		width: 100%;
		display: flex;
		align-items: center;
		gap: 0.8rem;
		min-height: 3.2rem;
		padding: 0.5rem 0.65rem;
		border: none;
		border-radius: 16px;
		background: transparent;
		color: var(--ink);
		font-family: inherit;
		text-align: left;
		cursor: pointer;
		-webkit-tap-highlight-color: transparent;
	}
	.row-icon {
		color: var(--mp-text-muted);
	}
	.row-main {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 0.1rem;
	}
	.row-label,
	.row-hint {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.row-label {
		font-size: 0.93rem;
		font-weight: 600;
	}
	.row-hint,
	.row-meta {
		font-size: 0.78rem;
		color: var(--mp-text-muted);
	}
	.row-meta {
		flex: none;
	}
	mark {
		border-radius: 3px;
		background: color-mix(in srgb, var(--mp-yellow) 32%, transparent);
		color: inherit;
	}
	.note {
		margin: 0;
		padding: 0.8rem 0.65rem;
		font-size: 0.86rem;
		color: var(--mp-text-muted);
	}
	.note:empty {
		display: none;
	}

	.tile.selected,
	.row.selected,
	.tile:active,
	.row:active,
	.close:active {
		background: var(--t2);
	}
	@media (hover: hover) {
		.tile:hover,
		.row:hover,
		.close:hover {
			background: var(--t2);
		}
		.pill:hover {
			background: var(--t2);
		}
	}
	.tile:focus-visible,
	.row:focus-visible,
	.pill:focus-visible,
	.close:focus-visible {
		outline: 2px solid var(--hot-2);
		outline-offset: -2px;
	}

	.foot {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		padding: 0.5rem 0.9rem 0.9rem;
	}
	.pill {
		box-sizing: border-box;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.45rem;
		padding: 0.5rem 0.85rem;
		border: none;
		border-radius: 999px;
		background: var(--mp-bg-subtle);
		color: var(--ink);
		font: 500 0.84rem var(--sans);
		cursor: pointer;
		-webkit-tap-highlight-color: transparent;
	}
	.hints {
		margin-left: auto;
		font-size: 0.76rem;
		color: var(--mp-text-muted);
		white-space: nowrap;
	}
	.hints kbd {
		display: inline-block;
		min-width: 1.1rem;
		padding: 0.05rem 0.25rem;
		margin: 0 0.1rem 0 0.35rem;
		border-radius: 6px;
		background: var(--mp-bg-subtle);
		font: inherit;
		text-align: center;
	}
	.hints kbd + kbd {
		margin-left: 0;
	}
	@media (pointer: coarse) {
		.hints {
			display: none;
		}
	}

	@media (max-height: 500px) {
		.launcher {
			padding-top: 0.5rem;
		}
		.tile {
			padding-block: 0.4rem;
		}
	}

	/* ---------------- Phones: a sheet within thumb reach ---------------- */
	@media (max-width: 640px) {
		:global(html:has(dialog.launcher[open])) {
			overflow: hidden;
		}
		.launcher {
			padding: 0.75rem 0 0;
		}
		.launcher[open] {
			align-items: flex-end;
		}
		.sheet {
			width: 100%;
			border-radius: 28px 28px 0 0;
			padding-bottom: env(safe-area-inset-bottom);
		}
		/* While searching it keeps one size, so the field doesn't jump as results come and go. */
		.sheet.tall {
			height: 100%;
		}
		.sheet.tall .body {
			flex: 1;
		}
		@starting-style {
			.launcher[open] .sheet {
				opacity: 1;
				transform: translateY(100%);
			}
		}
		.grip {
			display: block;
			flex: none;
			width: 2.4rem;
			height: 0.28rem;
			margin: 0.6rem auto 0;
			border-radius: 999px;
			background: var(--mp-border-strong);
		}
		.head {
			padding-top: 0.6rem;
		}
		.tiles {
			gap: 0.25rem;
		}
		.tile {
			flex-direction: column;
			gap: 0.4rem;
			padding: 0.75rem 0.25rem 0.6rem;
			text-align: center;
		}
		.tile-icon {
			width: 3.6rem;
			height: 3.6rem;
			border-radius: 20px;
		}
		.tile-hint,
		.hints {
			display: none;
		}
		.foot .pill {
			flex: 1;
			min-height: 2.75rem;
			padding-inline: 0.4rem;
		}
		.tall .foot {
			display: none;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.sheet {
			transition: none;
		}
	}
</style>
