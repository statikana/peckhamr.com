<script lang="ts">
	import { tick } from 'svelte';
	import { appUrl } from './apps';

	interface ToolItem {
		id: string;
		label: string;
		path: string;
		hint: string;
		category: 'Tools' | 'Site' | 'Drive' | 'Notes';
		keywords: string;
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

	let query = $state('');
	let selectedIdx = $state(0);
	let inputEl = $state<HTMLInputElement | null>(null);

	const items = $derived<ToolItem[]>([
		{
			id: 'home',
			label: 'Home',
			path: '/',
			hint: 'Ryan Peckham — portfolio & experience',
			category: 'Site',
			keywords: 'home main index portfolio ryan peckham about',
			href: appUrl('home', '/')
		},
		{
			id: 'courses',
			label: 'UMich Courses',
			path: '/courses',
			hint: 'Flowcharts, degree audit, minors & 4-yr roadmap',
			category: 'Tools',
			keywords: 'umich courses planner degree audit flowchart roadmap minors eecs',
			href: appUrl('courses', '/')
		},
		{
			id: 'notes',
			label: 'Class Notes',
			path: '/notes',
			hint: 'Markdown/LaTeX notes, vault editor & scan upload',
			category: 'Tools',
			keywords: 'notes markdown latex study lectures ai search upload scan obsidian',
			href: appUrl('notes', '/')
		},
		{
			id: 'studio',
			label: 'Studio',
			path: '/studio',
			hint: 'Browser & GPU audio/video/PDF converter',
			category: 'Tools',
			keywords: 'studio media convert ffmpeg pdf audio video transcribe ocr guitar tab',
			href: appUrl('studio', '/')
		},
		{
			id: 'tex',
			label: 'TeX',
			path: '/tex',
			hint: 'LaTeX editor with live preview and PDF builds on the rig',
			category: 'Tools',
			keywords: 'tex latex editor pdf compile katex math paper resume overleaf',
			href: appUrl('tex', '/')
		},
		{
			id: 'keys',
			label: 'Keys',
			path: '/keys',
			hint: 'Cosmo links and Studio / TeX API keys in one place',
			category: 'Tools',
			keywords: 'keys links share upload api key token access permissions tex studio',
			href: appUrl('keys', '/')
		},
		{
			id: 'magic',
			label: 'MTG Commander Arena',
			path: '/magic',
			hint: 'Multiplayer Commander rules engine',
			category: 'Tools',
			keywords: 'magic mtg commander edh arena deck game',
			href: appUrl('magic', '/')
		},
		{
			id: 'cosmo',
			label: 'Cosmo Drive',
			path: '/cosmo',
			hint: 'Personal cloud drive (R2), folders & share links',
			category: 'Tools',
			keywords: 'cosmo drive cloud files folders share storage clipboard sync',
			href: appUrl('cosmo', '/')
		},
		{
			id: 'terminal',
			label: 'Terminal',
			path: '/terminal',
			hint: 'Fullscreen interactive shell',
			category: 'Tools',
			keywords: 'terminal shell cli bash',
			href: appUrl('terminal', '/')
		},
		{
			id: 'resume',
			label: 'Résumé',
			path: '/resume',
			hint: 'Interactive PDF viewer & download',
			category: 'Site',
			keywords: 'resume cv pdf download',
			href: appUrl('home', '/resume')
		},
		{
			id: 'theme',
			label: theme === 'light' ? 'Switch to Dark Theme' : 'Switch to Light Theme',
			path: 'theme',
			hint: 'Light / dark mode',
			category: 'Site',
			keywords: 'theme dark light monokai mode color',
			action: () => {
				onToggleTheme?.();
				closeLauncher();
			}
		}
	]);

	const toolMatches = $derived.by(() => {
		const q = query.trim().toLowerCase();
		if (!q) return items;
		return items.filter(
			(item) =>
				item.label.toLowerCase().includes(q) ||
				item.path.toLowerCase().includes(q) ||
				item.hint.toLowerCase().includes(q) ||
				item.keywords.includes(q)
		);
	});

	// ---- Search inside Drive (owner only) and Notes, after the tool matches ----
	let remote = $state<ToolItem[]>([]);
	let searching = $state(false);
	/** Turned off after the Drive API says this visitor isn't the owner. */
	let driveAllowed = true;
	let searchSeq = 0;

	const filtered = $derived([...toolMatches, ...remote]);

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

	async function searchDrive(q: string): Promise<ToolItem[]> {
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
			const folders = (data.folders || []).slice(0, 3).map<ToolItem>((f) => ({
				id: `folder:${f.id}`,
				label: f.name,
				path: 'folder',
				hint: 'Folder in Drive',
				category: 'Drive',
				keywords: '',
				href: `${appUrl('cosmo', '/')}?folder=${encodeURIComponent(f.id)}`
			}));
			const files = (data.files || []).slice(0, 6).map<ToolItem>((f) => ({
				id: `file:${f.id}`,
				label: f.name,
				path: fmtSize(f.size_bytes) || 'file',
				hint: oneLine(f.match_snippet || f.description || '') || 'File in Drive',
				category: 'Drive',
				keywords: '',
				href: `${appUrl('cosmo', '/')}?folder=${encodeURIComponent(f.folder_id || '')}&file=${encodeURIComponent(f.id)}`
			}));
			return [...folders, ...files];
		} catch {
			return [];
		}
	}

	async function searchNotes(q: string): Promise<ToolItem[]> {
		try {
			const res = await fetch(`/notes/api?action=search&q=${encodeURIComponent(q)}`);
			if (!res.ok) return [];
			const data = (await res.json()) as { hits?: Array<{ path: string; course: string; title: string; snippet: string }> };
			return (data.hits || []).slice(0, 5).map<ToolItem>((h) => ({
				id: `note:${h.path}`,
				label: h.title,
				path: h.course,
				hint: oneLine(h.snippet),
				category: 'Notes',
				keywords: '',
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
		if (selectedIdx >= filtered.length) {
			selectedIdx = Math.max(0, filtered.length - 1);
		}
	});

	$effect(() => {
		if (open) {
			query = '';
			selectedIdx = 0;
			void tick().then(() => inputEl?.focus());
		}
	});

	function closeLauncher() {
		open = false;
	}

	function activate(item: ToolItem) {
		if (item.action) {
			item.action();
		} else if (item.href && typeof window !== 'undefined') {
			closeLauncher();
			window.location.href = item.href;
		}
	}

	function onGlobalKeydown(e: KeyboardEvent) {
		if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
			e.preventDefault();
			open = !open;
			return;
		}
		if (!open) return;
		if (e.key === 'Escape') {
			e.preventDefault();
			closeLauncher();
		} else if (e.key === 'ArrowDown') {
			e.preventDefault();
			if (filtered.length > 0) selectedIdx = (selectedIdx + 1) % filtered.length;
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			if (filtered.length > 0) selectedIdx = (selectedIdx - 1 + filtered.length) % filtered.length;
		} else if (e.key === 'Enter' && filtered[selectedIdx]) {
			e.preventDefault();
			activate(filtered[selectedIdx]);
		}
	}
</script>

<svelte:window onkeydown={onGlobalKeydown} />

{#if open}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<div class="launcher-backdrop" onclick={closeLauncher}>
		<div
			class="launcher-dialog"
			role="dialog"
			tabindex="-1"
			aria-modal="true"
			aria-label="Tools launcher"
			onclick={(e) => e.stopPropagation()}
		>
			<div class="launcher-head">
				<span class="launcher-prompt b-serif" aria-hidden="true">RP<span>.</span></span>
				<input
					bind:this={inputEl}
					type="search"
					class="launcher-input"
					placeholder="Jump to a tool, or search files and notes…"
					bind:value={query}
					aria-label="Search tools, files and notes"
				/>
				<button type="button" class="launcher-esc" onclick={closeLauncher}>ESC</button>
			</div>

			<div class="launcher-list" role="listbox">
				{#if filtered.length === 0}
					<div class="launcher-empty">{searching ? 'Searching…' : 'No matches.'}</div>
				{:else}
					{#each filtered as item, idx (item.id)}
						{#if (item.category === 'Drive' || item.category === 'Notes') && filtered[idx - 1]?.category !== item.category}
							<div class="launcher-group">{item.category === 'Drive' ? 'In Drive' : 'In Notes'}</div>
						{/if}
						{#if item.href}
							<a
								href={item.href}
								class="launcher-row"
								class:selected={idx === selectedIdx}
								role="option"
								aria-selected={idx === selectedIdx}
								onmouseenter={() => (selectedIdx = idx)}
								onclick={closeLauncher}
							>
								<span class="row-main">
									<span class="row-label">{item.label}</span>
									<span class="row-hint">{item.hint}</span>
								</span>
								<span class="row-path">{item.path}</span>
							</a>
						{:else}
							<button
								type="button"
								class="launcher-row"
								class:selected={idx === selectedIdx}
								role="option"
								aria-selected={idx === selectedIdx}
								onmouseenter={() => (selectedIdx = idx)}
								onclick={() => activate(item)}
							>
								<span class="row-main">
									<span class="row-label">{item.label}</span>
									<span class="row-hint">{item.hint}</span>
								</span>
								<span class="row-path">{item.path}</span>
							</button>
						{/if}
					{/each}
					{#if searching && remote.length === 0}
						<div class="launcher-group">Searching files and notes…</div>
					{/if}
				{/if}
			</div>

			<div class="launcher-foot">
				<span><kbd>↑</kbd><kbd>↓</kbd> navigate</span>
				<span><kbd>↵</kbd> open</span>
				<span><kbd>⌘K</kbd> toggle</span>
			</div>
		</div>
	</div>
{/if}

<style>
	.launcher-backdrop {
		position: fixed;
		inset: 0;
		z-index: 120;
		background: rgba(15, 14, 17, 0.48);
		backdrop-filter: blur(4px);
		display: flex;
		align-items: flex-start;
		justify-content: center;
		padding: min(14vh, 7.5rem) 1rem 2rem;
	}

	.launcher-dialog {
		width: min(500px, 100%);
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border-strong);
		border-radius: var(--r-md);
		box-shadow: 0 20px 52px rgba(0, 0, 0, 0.28);
		overflow: hidden;
		font-family: var(--body-font, system-ui, sans-serif);
	}

	.launcher-head {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		padding: 0.72rem 0.9rem;
		border-bottom: 1px solid var(--mp-border);
	}

	.launcher-prompt {
		font-family: var(--ui-font);
		font-size: 0.95rem;
		font-weight: 700;
		color: var(--mp-red);
	}

	.launcher-input {
		flex: 1;
		border: none;
		background: transparent;
		color: var(--mp-text);
		font-size: 0.92rem;
		outline: none;
		min-width: 0;
	}

	.launcher-input::placeholder {
		color: var(--mp-text-faint);
	}

	.launcher-esc {
		font-family: var(--ui-font);
		font-size: 0.66rem;
		padding: 0.18rem 0.42rem;
		border: 1px solid var(--mp-border-strong);
		border-radius: 6px;
		background: var(--mp-bg-subtle);
		color: var(--mp-text-muted);
		cursor: pointer;
	}

	.launcher-list {
		max-height: min(52vh, 360px);
		overflow-y: auto;
		overflow-x: hidden;
		padding: 0.35rem;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.launcher-empty {
		padding: 1.5rem 1rem;
		text-align: center;
		font-size: 0.85rem;
		color: var(--mp-text-muted);
	}

	.launcher-group {
		padding: 0.55rem 0.65rem 0.2rem;
		font-family: var(--ui-font);
		font-size: 0.66rem;
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--mp-text-faint);
	}

	.launcher-row {
		box-sizing: border-box;
		width: 100%;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		padding: 0.55rem 0.65rem;
		border-radius: var(--r-sm);
		border: 1px solid transparent;
		background: transparent;
		color: var(--mp-text);
		text-decoration: none;
		text-align: left;
		cursor: pointer;
		transition: background-color 0.1s ease, border-color 0.1s ease;
	}

	.launcher-row.selected {
		background: var(--mp-bg-subtle);
		border-color: var(--mp-border);
	}

	.row-main {
		display: flex;
		flex-direction: column;
		gap: 0.12rem;
		flex: 1 1 auto;
		min-width: 0;
		overflow: hidden;
	}

	.row-label {
		font-size: 0.88rem;
		font-weight: 600;
		color: var(--mp-text);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.row-hint {
		font-size: 0.76rem;
		color: var(--mp-text-muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.row-path {
		font-family: var(--ui-font);
		font-size: 0.72rem;
		color: var(--mp-cyan);
		flex-shrink: 0;
	}

	.launcher-foot {
		display: flex;
		align-items: center;
		gap: 1rem;
		padding: 0.5rem 0.85rem;
		border-top: 1px solid var(--mp-border);
		background: var(--mp-bg-subtle);
		font-family: var(--ui-font);
		font-size: 0.68rem;
		color: var(--mp-text-faint);
	}

	.launcher-foot kbd {
		font-family: inherit;
		padding: 0.08rem 0.28rem;
		border: 1px solid var(--mp-border-strong);
		border-radius: 6px;
		background: var(--mp-bg-elevated);
		color: var(--mp-text-muted);
		margin-right: 0.2rem;
	}

	/* ---------------- Bloom ---------------- */
	.launcher-backdrop {
		background: color-mix(in srgb, var(--b-bg) 55%, transparent);
		backdrop-filter: blur(6px);
		-webkit-backdrop-filter: blur(6px);
	}
	.launcher-dialog {
		border: none;
		border-radius: 28px;
		background: var(--card-solid);
		box-shadow: 0 40px 90px -40px rgba(42, 34, 51, 0.6);
		overflow: hidden;
	}
	.launcher-head {
		border-bottom-color: var(--line);
		padding-block: 0.9rem;
	}
	.launcher-prompt {
		font-family: var(--serif);
		font-size: 1.5rem;
		line-height: 1;
		color: var(--ink);
	}
	.launcher-prompt span {
		color: var(--hot);
	}
	.launcher-input {
		font-family: var(--sans);
		font-size: 1.05rem;
	}
	.launcher-esc {
		border: none;
		border-radius: 999px;
		background: var(--t2);
	}
	.launcher-row {
		border-radius: 16px;
	}
	.launcher-row.selected {
		background: var(--t2);
	}
	.row-label {
		font-weight: 600;
	}
	.launcher-foot kbd {
		border-radius: 6px;
	}
</style>
