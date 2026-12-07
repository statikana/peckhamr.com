<script lang="ts">
	import { tick } from 'svelte';
	import { appUrl } from './apps';

	interface ToolItem {
		id: string;
		label: string;
		path: string;
		hint: string;
		category: 'Tools' | 'Site';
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
			id: 'media',
			label: 'Media Studio',
			path: '/media',
			hint: 'Browser & GPU audio/video/PDF converter',
			category: 'Tools',
			keywords: 'media convert ffmpeg pdf audio video transcribe guitar tab',
			href: appUrl('media', '/')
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
			hint: 'Monokai Pro Light / Dark',
			category: 'Site',
			keywords: 'theme dark light monokai mode color',
			action: () => {
				onToggleTheme?.();
				closeLauncher();
			}
		}
	]);

	const filtered = $derived.by(() => {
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
				<span class="launcher-prompt" aria-hidden="true">/</span>
				<input
					bind:this={inputEl}
					type="search"
					class="launcher-input"
					placeholder="Jump to tool or page…"
					bind:value={query}
					aria-label="Filter tools"
				/>
				<button type="button" class="launcher-esc" onclick={closeLauncher}>ESC</button>
			</div>

			<div class="launcher-list" role="listbox">
				{#if filtered.length === 0}
					<div class="launcher-empty">No matching tools.</div>
				{:else}
					{#each filtered as item, idx (item.id)}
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
		border-radius: 8px;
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
		font-family: var(--mono-font, ui-monospace, monospace);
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
		font-family: var(--mono-font, ui-monospace, monospace);
		font-size: 0.66rem;
		padding: 0.18rem 0.42rem;
		border: 1px solid var(--mp-border-strong);
		border-radius: 3px;
		background: var(--mp-bg-subtle);
		color: var(--mp-text-muted);
		cursor: pointer;
	}

	.launcher-list {
		max-height: min(52vh, 360px);
		overflow-y: auto;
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

	.launcher-row {
		width: 100%;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		padding: 0.55rem 0.65rem;
		border-radius: 5px;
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
		min-width: 0;
	}

	.row-label {
		font-size: 0.88rem;
		font-weight: 600;
		color: var(--mp-text);
	}

	.row-hint {
		font-size: 0.76rem;
		color: var(--mp-text-muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.row-path {
		font-family: var(--mono-font, ui-monospace, monospace);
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
		font-family: var(--mono-font, ui-monospace, monospace);
		font-size: 0.68rem;
		color: var(--mp-text-faint);
	}

	.launcher-foot kbd {
		font-family: inherit;
		padding: 0.08rem 0.28rem;
		border: 1px solid var(--mp-border-strong);
		border-radius: 3px;
		background: var(--mp-bg-elevated);
		color: var(--mp-text-muted);
		margin-right: 0.2rem;
	}
</style>
