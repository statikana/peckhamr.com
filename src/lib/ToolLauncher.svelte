<script lang="ts">
	/**
	 * The tool launcher, on every page (src/routes/+layout.svelte): the apps as tiles, and one search
	 * over apps, Cosmo's files and class notes. A sheet from the bottom on phones, a dialog elsewhere.
	 * On touch screens the keyboard stays away until the search field is tapped.
	 */
	import { tick } from 'svelte';
	import { page } from '$app/state';
	import { appUrl } from './apps';
	import ToolIcon, { type ToolIconName } from './bloom/ToolIcon.svelte';

	interface Tool {
		id: ToolIconName;
		label: string;
		hint: string;
		keywords: string;
		href: string;
		tint: string;
	}

	interface Result {
		id: string;
		label: string;
		hint: string;
		icon: ToolIconName;
		/** Heading above the first result of its kind. */
		group?: string;
		meta?: string;
		href?: string;
		action?: () => void;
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

	const TOOLS: Tool[] = [
		{ id: 'cosmo', label: 'Cosmo', hint: 'Files, share links, clipboard', keywords: 'drive cloud folders storage upload sync', href: appUrl('cosmo'), tint: 't2' },
		{ id: 'notes', label: 'Notes', hint: 'Class notes to read and search', keywords: 'markdown latex study lectures obsidian vault', href: appUrl('notes'), tint: 't5' },
		{ id: 'studio', label: 'Studio', hint: 'Convert, trim, transcribe', keywords: 'media ffmpeg pdf audio video ocr transcribe', href: appUrl('studio'), tint: 't1' },
		{ id: 'courses', label: 'Courses', hint: 'UMich degree planner', keywords: 'degree audit flowchart roadmap minors eecs schedule', href: appUrl('courses'), tint: 't4' },
		{ id: 'tex', label: 'TeX', hint: 'LaTeX editor and PDFs', keywords: 'compile katex math paper overleaf', href: appUrl('tex'), tint: 't3' },
		{ id: 'magic', label: 'Magic', hint: 'Commander with friends', keywords: 'mtg edh arena deck game multiplayer', href: appUrl('magic'), tint: 't1' },
		{ id: 'terminal', label: 'Terminal', hint: 'The site as a shell', keywords: 'cli bash command', href: appUrl('terminal'), tint: 't4' },
		{ id: 'keys', label: 'Links and keys', hint: 'What you share, and API keys', keywords: 'token access permissions', href: '/cosmo/#shared', tint: 't5' },
		{ id: 'home', label: 'Home', hint: 'About Ryan', keywords: 'main index portfolio peckham about', href: appUrl('home'), tint: 't2' }
	];
	const RESUME: Tool = { id: 'resume', label: 'Résumé', hint: 'View or download the PDF', keywords: 'resume cv', href: appUrl('home', '/resume'), tint: 't3' };
	const STATUS: Tool = { id: 'status', label: 'Status', hint: "The rig's health and alerts", keywords: 'gpu disk services temperature notifications', href: '/status', tint: 't3' };

	let query = $state('');
	/** Keyboard position: in the tiles (-1 = none yet), or in the results. */
	let selectedIdx = $state(-1);
	/** Phones: once searching starts the sheet stays full height, so nothing moves under a finger. */
	let tall = $state(false);
	let isOwner = $state(false);
	let askedOwner = false;

	let dialogEl = $state<HTMLDialogElement | null>(null);
	let sheetEl = $state<HTMLElement | null>(null);
	let bodyEl = $state<HTMLElement | null>(null);
	let inputEl = $state<HTMLInputElement | null>(null);

	const extras = $derived(isOwner ? [RESUME, STATUS] : [RESUME]);
	const isHere = (href: string) => (href === '/' ? page.url.pathname === '/' : page.url.pathname === href || page.url.pathname.startsWith(`${href}/`));

	const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
	/** Lower is better: name starts with it, name contains it, described by it; -1 = no match. */
	function rank(t: { label: string; hint: string; keywords: string; id: string }, q: string): number {
		if (plain(t.label).startsWith(q)) return 0;
		if (plain(t.label).includes(q) || t.id.includes(q)) return 1;
		return `${t.keywords} ${plain(t.hint)}`.includes(q) ? 2 : -1;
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
		return [...TOOLS.map((t) => ({ ...t, icon: t.id })), ...extras.map((t) => ({ ...t, icon: t.id })), themeRow]
			.map((t) => ({ t, r: rank(t, q) }))
			.filter((x) => x.r >= 0)
			.sort((a, b) => a.r - b.r)
			.map((x) => x.t);
	});

	// ---- Search inside Cosmo (owner only) and Notes, after the tool matches ----
	let remote = $state<Result[]>([]);
	let searching = $state(false);
	/** Turned off after the Drive API says this visitor isn't the owner. */
	let driveAllowed = true;
	let searchSeq = 0;

	const results = $derived<Result[]>([...toolMatches, ...remote]);
	const hasQuery = $derived(query.trim().length > 0);

	function oneLine(text: string, max = 110): string {
		const t = String(text || '').replace(/\s+/g, ' ').trim();
		return t.length > max ? `${t.slice(0, max - 1)}…` : t;
	}

	function fmtSize(bytes: number): string {
		if (!bytes) return '';
		const units = ['B', 'KB', 'MB', 'GB'];
		let v = bytes;
		let i = 0;
		while (v >= 1024 && i < units.length - 1) {
			v /= 1024;
			i++;
		}
		return `${v < 10 && i ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
	}

	async function searchDrive(q: string): Promise<Result[]> {
		if (!driveAllowed) return [];
		try {
			const res = await fetch(`/cosmo/api?action=list&q=${encodeURIComponent(q)}`, { credentials: 'same-origin' });
			if (res.status === 401 || res.status === 403) {
				driveAllowed = false;
				return [];
			}
			if (!res.ok) return [];
			const data = (await res.json()) as {
				folders?: Array<{ id: string; name: string }>;
				files?: Array<{ id: string; name: string; folder_id: string; size_bytes: number; match_snippet?: string; description?: string }>;
			};
			const folders = (data.folders || []).slice(0, 3).map<Result>((f) => ({
				id: `folder:${f.id}`,
				label: f.name,
				meta: 'folder',
				hint: 'Folder in Cosmo',
				icon: 'cosmo',
				group: 'In Cosmo',
				href: `${appUrl('cosmo', '/')}?folder=${encodeURIComponent(f.id)}`
			}));
			const files = (data.files || []).slice(0, 6).map<Result>((f) => ({
				id: `file:${f.id}`,
				label: f.name,
				meta: fmtSize(f.size_bytes),
				hint: oneLine(f.match_snippet || f.description || '') || 'File in Cosmo',
				icon: 'file',
				group: 'In Cosmo',
				href: `${appUrl('cosmo', '/')}?folder=${encodeURIComponent(f.folder_id || '')}&file=${encodeURIComponent(f.id)}`
			}));
			return [...folders, ...files];
		} catch {
			return [];
		}
	}

	async function searchNotes(q: string): Promise<Result[]> {
		try {
			const res = await fetch(`/notes/api?action=search&q=${encodeURIComponent(q)}`);
			if (!res.ok) return [];
			const data = (await res.json()) as { hits?: Array<{ path: string; course: string; title: string; snippet: string }> };
			return (data.hits || []).slice(0, 5).map<Result>((h) => ({
				id: `note:${h.path}`,
				label: h.title,
				meta: h.course,
				hint: oneLine(h.snippet),
				icon: 'notes',
				group: 'In Notes',
				href: `${appUrl('notes', '/')}?note=${encodeURIComponent(h.path)}`
			}));
		} catch {
			return [];
		}
	}

	$effect(() => {
		const q = query.trim();
		const seq = ++searchSeq;
		if (!open || q.length < 2) {
			remote = [];
			searching = false;
			return;
		}
		searching = true;
		const timer = setTimeout(async () => {
			const [drive, notes] = await Promise.all([searchDrive(q), searchNotes(q)]);
			if (seq !== searchSeq) return;
			remote = [...drive, ...notes];
			searching = false;
		}, 220);
		return () => clearTimeout(timer);
	});

	$effect(() => {
		if (hasQuery) selectedIdx = 0;
		else selectedIdx = -1;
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
		dialog.showModal(); // keeps focus inside, and gives it back afterwards
		void tick().then(() => (isTouch() ? sheetEl : inputEl)?.focus());
		if (!askedOwner) {
			askedOwner = true;
			fetch('/api/auth?action=me', { cache: 'no-store' })
				.then((r) => r.json() as Promise<{ isOwner?: boolean }>)
				.then((me) => (isOwner = !!me.isOwner))
				.catch(() => {});
		}

		// Stay inside what the on-screen keyboard leaves visible.
		const vv = window.visualViewport;
		const fit = () => {
			dialog.style.setProperty('--top', `${vv?.offsetTop ?? 0}px`);
			dialog.style.setProperty('--height', `${vv?.height ?? innerHeight}px`);
		};
		fit();
		vv?.addEventListener('resize', fit);
		vv?.addEventListener('scroll', fit);
		return () => {
			vv?.removeEventListener('resize', fit);
			vv?.removeEventListener('scroll', fit);
		};
	});

	function close() {
		open = false;
	}

	function pick(e: MouseEvent, item?: Result) {
		if (item?.action) item.action();
		// A click that opens a new tab leaves this one as it is.
		if (!(e.ctrlKey || e.metaKey || e.shiftKey)) close();
	}

	// ---- Keyboard ----
	function targets(): HTMLElement[] {
		return [...(bodyEl?.querySelectorAll<HTMLElement>('[data-item]') ?? [])];
	}

	function move(to: number, wrap: boolean) {
		const all = targets();
		if (!all.length) return;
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
		<span class="row-hint">{item.hint}</span>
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
					placeholder="Search tools, files, notes"
					aria-label="Search tools, files and notes"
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
					{#each results as item, idx (item.id)}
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
					{#if searching}Searching files and notes…{:else if !results.length}Nothing matches "{query.trim()}".{/if}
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
		overflow: hidden;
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
		box-shadow: 0 40px 90px -40px rgba(42, 34, 51, 0.6);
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
