<script lang="ts">
	import type {
		DomainSectionGroup,
		NoteDomain,
		NoteSortMode,
		NoteSummaryItem
	} from './organization';

	export interface SyncStatusInfo {
		last_vault_sync_at: number;
		last_vault_hostname: string;
		last_git_sync_at: number;
		last_git_commit: string;
		pending_edits_count: number;
	}

	interface Props {
		open: boolean;
		loading: boolean;
		totalNotes: number;
		totalMatched: number;
		domains: DomainSectionGroup[];
		recentNotes: NoteSummaryItem[];
		allTags: Array<{ tag: string; count: number }>;
		selectedPath: string;
		starredPaths: ReadonlySet<string>;
		domainFilter: 'all' | NoteDomain;
		kindFilter: 'all' | 'lecture' | 'homework' | 'topic' | 'crib' | 'starred';
		tagFilter: string;
		quickFilter: string;
		sortMode: NoteSortMode;
		syncStatus: SyncStatusInfo | null;
		syncUnlocked: boolean;
		showLibrary: boolean;
		onSelectNote: (path: string) => void;
		onOpenLibrary: (courseKey?: string) => void;
		onOpenNewNote: () => void;
		onOpenSyncModal: () => void;
		onDomainChange: (d: 'all' | NoteDomain) => void;
		onKindChange: (k: 'all' | 'lecture' | 'homework' | 'topic' | 'crib' | 'starred') => void;
		onTagChange: (t: string) => void;
		onQuickFilterChange: (q: string) => void;
		onSortChange: (s: NoteSortMode) => void;
	}

	let {
		open,
		loading,
		totalNotes,
		totalMatched,
		domains,
		recentNotes,
		allTags,
		selectedPath,
		starredPaths,
		domainFilter,
		kindFilter,
		tagFilter,
		quickFilter,
		sortMode,
		syncStatus,
		syncUnlocked,
		showLibrary,
		onSelectNote,
		onOpenLibrary,
		onOpenNewNote,
		onOpenSyncModal,
		onDomainChange,
		onKindChange,
		onTagChange,
		onQuickFilterChange,
		onSortChange
	}: Props = $props();

	let collapsedCourses = $state<Record<string, boolean>>({});
	let collapsedSubfolders = $state<Record<string, boolean>>({});
	let showRecentTray = $state(false);
	let showTagsTray = $state(false);

	function isFiltering(): boolean {
		return Boolean(quickFilter.trim() || tagFilter || kindFilter !== 'all');
	}

	function isCourseCollapsed(key: string): boolean {
		if (isFiltering()) return false;
		return Boolean(collapsedCourses[key]);
	}

	function isSubfolderCollapsed(courseKey: string, subKey: string): boolean {
		if (isFiltering()) return false;
		const id = `${courseKey}::${subKey}`;
		if (id in collapsedSubfolders) return collapsedSubfolders[id];
		return false;
	}

	function toggleSubfolder(courseKey: string, subKey: string) {
		const id = `${courseKey}::${subKey}`;
		collapsedSubfolders[id] = !isSubfolderCollapsed(courseKey, subKey);
	}

	function collapseOrExpandAll() {
		const allCourseKeys = domains.flatMap((d) => d.courses.map((c) => c.meta.key));
		const anyExpanded = allCourseKeys.some((k) => !collapsedCourses[k]);
		const next: Record<string, boolean> = {};
		for (const k of allCourseKeys) next[k] = anyExpanded;
		collapsedCourses = next;
	}

	function formatRelativeTime(tsMs: number): string {
		if (!tsMs) return 'not synced';
		const diffSec = Math.max(0, Math.floor((Date.now() - tsMs) / 1000));
		if (diffSec < 60) return `${diffSec}s ago`;
		const diffMin = Math.floor(diffSec / 60);
		if (diffMin < 60) return `${diffMin}m ago`;
		const diffHr = Math.floor(diffMin / 60);
		if (diffHr < 24) return `${diffHr}h ago`;
		const diffDays = Math.floor(diffHr / 24);
		return `${diffDays}d ago`;
	}

	const syncFreshness = $derived.by(() => {
		if (!syncStatus) return { dot: 'idle', label: 'vault sync' };
		if (syncStatus.pending_edits_count > 0) {
			return {
				dot: 'pending',
				label: `${syncStatus.pending_edits_count} pending -> vault`
			};
		}
		if (syncStatus.last_vault_sync_at > 0) {
			const ageMin = (Date.now() - syncStatus.last_vault_sync_at) / 60000;
			const gitSuffix = syncStatus.last_git_commit ? ` · git ${syncStatus.last_git_commit}` : '';
			return {
				dot: ageMin < 10 ? 'live' : 'stale',
				label: `synced ${formatRelativeTime(syncStatus.last_vault_sync_at)}${gitSuffix}`
			};
		}
		return { dot: 'idle', label: 'vault sync ready' };
	});
</script>

<aside class="sidebar-left" class:open>
	<!-- Header & Live Vault Sync Bar -->
	<div class="sidebar-top">
		<div class="sidebar-header-row">
			<button
				type="button"
				class="library-toggle"
				class:active={showLibrary}
				onclick={() => onOpenLibrary()}
				title="Browse organized Vault Library overview"
			>
				<span>vault</span>
				<span class="count-pill">{totalMatched === totalNotes ? totalNotes : `${totalMatched}/${totalNotes}`}</span>
			</button>
			<div class="sidebar-top-actions">
				{#if syncUnlocked}
					<button
						type="button"
						class="mini-btn accent"
						onclick={onOpenNewNote}
						title="Create a new note and sync back to Obsidian vault"
					>
						+ new
					</button>
				{/if}
				<button
					type="button"
					class="mini-btn"
					onclick={collapseOrExpandAll}
					title="Expand or collapse all course groups"
				>
					±
				</button>
			</div>
		</div>

		<button
			type="button"
			class="sync-status-strip"
			onclick={onOpenSyncModal}
			title="Open Obsidian Vault bidirectional sync status & unlock editor"
		>
			<span class="sync-dot {syncFreshness.dot}"></span>
			<span class="sync-label">{syncFreshness.label}</span>
			<span class="sync-lock-tag" class:unlocked={syncUnlocked}>
				{syncUnlocked ? 'write' : 'ro'}
			</span>
		</button>

		<!-- Quick Tree Filter -->
		<div class="sidebar-filter-row">
			<input
				type="search"
				class="sidebar-filter-input"
				placeholder="Filter tree, course, #tag..."
				value={quickFilter}
				oninput={(e) => onQuickFilterChange((e.currentTarget as HTMLInputElement).value)}
			/>
			<select
				class="sidebar-sort-select"
				aria-label="Sort notes"
				value={sortMode}
				onchange={(e) => onSortChange((e.currentTarget as HTMLSelectElement).value as NoteSortMode)}
			>
				<option value="smart">Smart</option>
				<option value="recent">Recent</option>
				<option value="alpha">A–Z</option>
			</select>
		</div>

		<!-- Domain Tabs -->
		<div class="domain-tabs" role="tablist" aria-label="Vault sections">
			{#each [
				{ id: 'all', label: 'All' },
				{ id: 'classes', label: 'Classes' },
				{ id: 'tools', label: 'Auto' },
				{ id: 'personal', label: 'Personal' }
			] as tab}
				<button
					type="button"
					role="tab"
					aria-selected={domainFilter === tab.id}
					class="domain-tab"
					class:active={domainFilter === tab.id}
					onclick={() => onDomainChange(tab.id as 'all' | NoteDomain)}
				>
					{tab.label}
				</button>
			{/each}
		</div>

		<!-- Kind Filter Pills -->
		<div class="kind-pills">
			{#each [
				{ id: 'all', label: 'All' },
				{ id: 'lecture', label: 'Notes' },
				{ id: 'homework', label: 'HW' },
				{ id: 'topic', label: 'Topics' },
				{ id: 'crib', label: 'Crib' },
				{ id: 'starred', label: `★ ${starredPaths.size}` }
			] as pill}
				<button
					type="button"
					class="kind-pill"
					class:active={kindFilter === pill.id}
					onclick={() =>
						onKindChange(pill.id as 'all' | 'lecture' | 'homework' | 'topic' | 'crib' | 'starred')}
				>
					{pill.label}
				</button>
			{/each}
		</div>

		{#if tagFilter}
			<div class="active-tag-bar">
				<span>tag: <strong>#{tagFilter}</strong></span>
				<button type="button" class="clear-tag-btn" onclick={() => onTagChange('')}>×</button>
			</div>
		{/if}
	</div>

	<!-- Collapsible Recent & Tags Trays -->
	<div class="trays-bar">
		<button
			type="button"
			class="tray-toggle"
			class:active={showRecentTray}
			onclick={() => {
				showRecentTray = !showRecentTray;
				if (showRecentTray) showTagsTray = false;
			}}
		>
			{showRecentTray ? '▾' : '▸'} Recent ({Math.min(6, recentNotes.length)})
		</button>
		{#if allTags.length > 0}
			<button
				type="button"
				class="tray-toggle"
				class:active={showTagsTray}
				onclick={() => {
					showTagsTray = !showTagsTray;
					if (showTagsTray) showRecentTray = false;
				}}
			>
				{showTagsTray ? '▾' : '▸'} Tags ({allTags.length})
			</button>
		{/if}
	</div>

	{#if showRecentTray && recentNotes.length > 0}
		<div class="tray-panel">
			{#each recentNotes.slice(0, 6) as rn}
				<button
					type="button"
					class="tray-note-btn"
					class:selected={selectedPath === rn.path}
					onclick={() => onSelectNote(rn.path)}
					title={rn.path}
				>
					<span class="tray-note-title">{rn.title}</span>
					<span class="tray-note-meta">{rn.course} · {formatRelativeTime(rn.updated_at)}</span>
				</button>
			{/each}
		</div>
	{/if}

	{#if showTagsTray && allTags.length > 0}
		<div class="tray-panel tags-cloud">
			{#each allTags.slice(0, 28) as t}
				<button
					type="button"
					class="tag-chip"
					class:active={tagFilter === t.tag}
					onclick={() => onTagChange(tagFilter === t.tag ? '' : t.tag)}
				>
					#{t.tag} <span class="tag-count">{t.count}</span>
				</button>
			{/each}
		</div>
	{/if}

	<!-- Hierarchical Organized Tree -->
	{#if loading}
		<div class="sidebar-empty">Loading vault tree...</div>
	{:else if domains.length === 0}
		<div class="sidebar-empty">
			No notes match the current filter.
			{#if quickFilter || tagFilter || kindFilter !== 'all' || domainFilter !== 'all'}
				<button
					type="button"
					class="reset-filters-btn"
					onclick={() => {
						onDomainChange('all');
						onKindChange('all');
						onTagChange('');
						onQuickFilterChange('');
					}}
				>
					Reset filters
				</button>
			{/if}
		</div>
	{:else}
		<nav class="tree-nav" aria-label="Vault directory tree">
			{#each domains as dom}
				<div class="domain-block">
					<div class="domain-heading">
						<span>{dom.label}</span>
						<span class="domain-count">{dom.totalCount}</span>
					</div>

					{#each dom.courses as course}
						{@const cCollapsed = isCourseCollapsed(course.meta.key)}
						<div class="course-group">
							<div class="course-header-wrap">
								<button
									type="button"
									class="course-header"
									onclick={() => (collapsedCourses[course.meta.key] = !cCollapsed)}
								>
									<span class="caret">{cCollapsed ? '▸' : '▾'}</span>
									<span class="course-dot accent-{course.meta.accent}"></span>
									<span class="course-title-stack">
										<span class="course-code">{course.meta.code}</span>
										<span class="course-subname">{course.meta.name}</span>
									</span>
									<span class="course-count">{course.totalCount}</span>
								</button>
								<button
									type="button"
									class="course-dash-btn"
									onclick={() => onOpenLibrary(course.meta.key)}
									title="Open {course.meta.code} overview"
								>
									⊞
								</button>
							</div>

							{#if !cCollapsed}
								<div class="course-subfolders">
									{#each course.subfolders as sf}
										{@const sfCollapsed = isSubfolderCollapsed(course.meta.key, sf.key)}
										{@const showSubHeader = course.subfolders.length > 1 || sf.key !== 'plans'}
										<div class="subfolder-block">
											{#if showSubHeader}
												<button
													type="button"
													class="subfolder-header"
													onclick={() => toggleSubfolder(course.meta.key, sf.key)}
												>
													<span class="caret">{sfCollapsed ? '▸' : '▾'}</span>
													<span class="subfolder-name">{sf.label}</span>
													<span class="subfolder-count">{sf.items.length}</span>
												</button>
											{/if}

											{#if !sfCollapsed || !showSubHeader}
												<div class="subfolder-items">
													{#each sf.items as item}
														<button
															type="button"
															class="note-item"
															class:selected={!showLibrary && selectedPath === item.note.path}
															onclick={() => onSelectNote(item.note.path)}
															title={item.vaultDisplayPath}
														>
															<span class="note-item-row">
																<span class="note-item-title">{item.note.title}</span>
																{#if starredPaths.has(item.note.path)}
																	<span class="star-mark" aria-label="Starred">★</span>
																{/if}
															</span>
															<span class="note-item-sub">
																{item.displayRel.replace(/\.md$/i, '')}
																{#if item.note.doc_date}
																	· {item.note.doc_date}
																{/if}
															</span>
														</button>
													{/each}
												</div>
											{/if}
										</div>
									{/each}
								</div>
							{/if}
						</div>
					{/each}
				</div>
			{/each}
		</nav>
	{/if}
</aside>

<style>
	.sidebar-left {
		width: 300px;
		background: var(--mp-bg-elevated);
		border-right: 1px solid var(--mp-border);
		display: flex;
		flex-direction: column;
		flex-shrink: 0;
		overflow: hidden;
	}

	.sidebar-top {
		padding: 0.6rem 0.7rem 0.55rem;
		border-bottom: 1px solid var(--mp-border);
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
		flex-shrink: 0;
	}

	.sidebar-header-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.4rem;
	}

	.library-toggle {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		background: transparent;
		border: 1px solid transparent;
		border-radius: 4px;
		padding: 0.16rem 0.35rem;
		color: var(--mp-text);
		font-family: var(--mono-font, ui-monospace, monospace);
		font-size: 0.76rem;
		font-weight: 700;
		cursor: pointer;
	}
	.library-toggle:hover,
	.library-toggle.active {
		border-color: var(--mp-border-strong);
		background: var(--mp-bg-subtle);
		color: var(--mp-red);
	}

	.count-pill {
		color: var(--mp-text-muted);
		font-size: 0.68rem;
		font-weight: 500;
	}

	.sidebar-top-actions {
		display: flex;
		align-items: center;
		gap: 0.25rem;
	}

	.mini-btn {
		background: var(--mp-bg);
		border: 1px solid var(--mp-border-strong);
		color: var(--mp-text-muted);
		border-radius: 3px;
		padding: 0.14rem 0.42rem;
		font-family: var(--mono-font, ui-monospace, monospace);
		font-size: 0.7rem;
		cursor: pointer;
	}
	.mini-btn:hover {
		border-color: var(--mp-red);
		color: var(--mp-red);
	}
	.mini-btn.accent {
		border-color: var(--mp-green);
		color: var(--mp-green);
		font-weight: 600;
	}

	.sync-status-strip {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		width: 100%;
		padding: 0.28rem 0.5rem;
		background: var(--mp-bg);
		border: 1px solid var(--mp-border);
		border-radius: 4px;
		color: var(--mp-text-muted);
		font-family: var(--mono-font, ui-monospace, monospace);
		font-size: 0.68rem;
		cursor: pointer;
		text-align: left;
	}
	.sync-status-strip:hover {
		border-color: var(--mp-border-strong);
		color: var(--mp-text);
	}

	.sync-dot {
		width: 7px;
		height: 7px;
		border-radius: 50%;
		flex-shrink: 0;
		background: var(--mp-text-faint);
	}
	.sync-dot.live {
		background: var(--mp-green);
	}
	.sync-dot.pending {
		background: var(--mp-yellow);
	}
	.sync-dot.stale {
		background: var(--mp-orange);
	}

	.sync-label {
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.sync-lock-tag {
		font-size: 0.62rem;
		padding: 0.04rem 0.3rem;
		border-radius: 3px;
		background: var(--mp-bg-subtle);
		color: var(--mp-text-faint);
		text-transform: uppercase;
	}
	.sync-lock-tag.unlocked {
		color: var(--mp-green);
		border: 1px solid var(--mp-green);
		background: transparent;
	}

	.sidebar-filter-row {
		display: flex;
		gap: 0.3rem;
	}

	.sidebar-filter-input {
		flex: 1;
		min-width: 0;
		background: var(--mp-bg);
		border: 1px solid var(--mp-border);
		border-radius: 4px;
		padding: 0.28rem 0.48rem;
		color: var(--mp-text);
		font-family: var(--mono-font, ui-monospace, monospace);
		font-size: 0.72rem;
		outline: none;
	}
	.sidebar-filter-input:focus {
		border-color: var(--mp-accent);
	}

	.sidebar-sort-select {
		background: var(--mp-bg);
		border: 1px solid var(--mp-border);
		border-radius: 4px;
		padding: 0.25rem 0.3rem;
		color: var(--mp-text-muted);
		font-family: var(--mono-font, ui-monospace, monospace);
		font-size: 0.69rem;
	}

	.domain-tabs {
		display: grid;
		grid-template-columns: repeat(4, 1fr);
		gap: 2px;
		background: var(--mp-bg);
		border: 1px solid var(--mp-border);
		border-radius: 4px;
		padding: 2px;
	}

	.domain-tab {
		background: transparent;
		border: none;
		border-radius: 3px;
		padding: 0.2rem 0.2rem;
		color: var(--mp-text-muted);
		font-family: var(--mono-font, ui-monospace, monospace);
		font-size: 0.68rem;
		cursor: pointer;
	}
	.domain-tab.active {
		background: var(--mp-bg-subtle);
		color: var(--mp-text);
		font-weight: 700;
	}

	.kind-pills {
		display: flex;
		flex-wrap: wrap;
		gap: 0.22rem;
	}

	.kind-pill {
		background: transparent;
		border: 1px solid var(--mp-border);
		border-radius: 3px;
		padding: 0.1rem 0.38rem;
		color: var(--mp-text-muted);
		font-family: var(--mono-font, ui-monospace, monospace);
		font-size: 0.66rem;
		cursor: pointer;
	}
	.kind-pill:hover,
	.kind-pill.active {
		border-color: var(--mp-red);
		color: var(--mp-red);
		background: var(--mp-bg-subtle);
	}

	.active-tag-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 0.2rem 0.45rem;
		background: var(--mp-bg-subtle);
		border: 1px solid var(--mp-purple);
		border-radius: 3px;
		font-family: var(--mono-font, ui-monospace, monospace);
		font-size: 0.69rem;
		color: var(--mp-purple);
	}

	.clear-tag-btn {
		background: transparent;
		border: none;
		color: var(--mp-text-muted);
		cursor: pointer;
		font-size: 0.85rem;
		line-height: 1;
	}

	.trays-bar {
		display: flex;
		gap: 0.3rem;
		padding: 0.3rem 0.7rem;
		border-bottom: 1px solid var(--mp-border);
		flex-shrink: 0;
	}

	.tray-toggle {
		background: transparent;
		border: none;
		color: var(--mp-text-muted);
		font-family: var(--mono-font, ui-monospace, monospace);
		font-size: 0.68rem;
		cursor: pointer;
		padding: 0.1rem 0.25rem;
		border-radius: 3px;
	}
	.tray-toggle:hover,
	.tray-toggle.active {
		color: var(--mp-text);
		background: var(--mp-bg-subtle);
	}

	.tray-panel {
		padding: 0.35rem 0.55rem 0.5rem;
		border-bottom: 1px solid var(--mp-border);
		background: var(--mp-bg);
		max-height: 170px;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: 2px;
		flex-shrink: 0;
	}

	.tray-panel.tags-cloud {
		flex-direction: row;
		flex-wrap: wrap;
		gap: 0.25rem;
	}

	.tray-note-btn {
		display: flex;
		flex-direction: column;
		text-align: left;
		background: transparent;
		border: none;
		border-radius: 3px;
		padding: 0.26rem 0.4rem;
		cursor: pointer;
		color: var(--mp-text-body);
	}
	.tray-note-btn:hover,
	.tray-note-btn.selected {
		background: var(--mp-bg-subtle);
		color: var(--mp-text);
	}

	.tray-note-title {
		font-size: 0.75rem;
		font-weight: 500;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.tray-note-meta {
		font-family: var(--mono-font, ui-monospace, monospace);
		font-size: 0.64rem;
		color: var(--mp-text-faint);
	}

	.tag-chip {
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border);
		border-radius: 3px;
		padding: 0.1rem 0.35rem;
		font-family: var(--mono-font, ui-monospace, monospace);
		font-size: 0.66rem;
		color: var(--mp-purple);
		cursor: pointer;
	}
	.tag-chip:hover,
	.tag-chip.active {
		border-color: var(--mp-purple);
		background: var(--mp-bg-subtle);
	}
	.tag-count {
		color: var(--mp-text-faint);
	}

	.sidebar-empty {
		padding: 1rem 0.85rem;
		color: var(--mp-text-muted);
		font-size: 0.78rem;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		align-items: flex-start;
	}

	.reset-filters-btn {
		background: var(--mp-bg);
		border: 1px solid var(--mp-border-strong);
		color: var(--mp-red);
		border-radius: 4px;
		padding: 0.25rem 0.55rem;
		font-family: var(--mono-font, ui-monospace, monospace);
		font-size: 0.72rem;
		cursor: pointer;
	}

	.tree-nav {
		flex: 1;
		overflow-y: auto;
		padding: 0.45rem 0 1.5rem;
	}

	.domain-block {
		margin-bottom: 0.6rem;
	}

	.domain-heading {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 0.32rem 0.75rem 0.2rem;
		font-family: var(--mono-font, ui-monospace, monospace);
		font-size: 0.64rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--mp-text-faint);
	}

	.domain-count {
		font-weight: 500;
	}

	.course-group {
		margin-bottom: 0.2rem;
	}

	.course-header-wrap {
		display: flex;
		align-items: center;
	}

	.course-header {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		flex: 1;
		min-width: 0;
		padding: 0.36rem 0.45rem 0.36rem 0.65rem;
		background: transparent;
		border: none;
		color: var(--mp-text);
		font-family: var(--mono-font, ui-monospace, monospace);
		font-size: 0.75rem;
		cursor: pointer;
		text-align: left;
	}
	.course-header:hover {
		background: var(--mp-bg-subtle);
	}

	.course-dash-btn {
		background: transparent;
		border: none;
		color: var(--mp-text-faint);
		padding: 0.3rem 0.55rem 0.3rem 0.25rem;
		font-size: 0.75rem;
		cursor: pointer;
	}
	.course-dash-btn:hover {
		color: var(--mp-red);
	}

	.course-dot {
		width: 7px;
		height: 7px;
		border-radius: 2px;
		flex-shrink: 0;
		background: var(--mp-text-faint);
	}
	.course-dot.accent-purple {
		background: var(--mp-purple);
	}
	.course-dot.accent-cyan {
		background: var(--mp-cyan);
	}
	.course-dot.accent-green {
		background: var(--mp-green);
	}
	.course-dot.accent-yellow {
		background: var(--mp-yellow);
	}
	.course-dot.accent-orange {
		background: var(--mp-orange);
	}
	.course-dot.accent-red {
		background: var(--mp-red);
	}

	.course-title-stack {
		display: flex;
		flex-direction: column;
		min-width: 0;
		flex: 1;
	}

	.course-code {
		font-weight: 700;
		color: var(--mp-text);
		line-height: 1.15;
	}

	.course-subname {
		font-family: var(--body-font, system-ui, sans-serif);
		font-size: 0.68rem;
		color: var(--mp-text-faint);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.caret {
		color: var(--mp-text-faint);
		width: 11px;
		flex-shrink: 0;
	}

	.course-count {
		color: var(--mp-text-faint);
		font-size: 0.68rem;
		flex-shrink: 0;
	}

	.course-subfolders {
		padding-left: 0.55rem;
	}

	.subfolder-block {
		margin-bottom: 0.15rem;
	}

	.subfolder-header {
		display: flex;
		align-items: center;
		gap: 0.32rem;
		width: 100%;
		padding: 0.24rem 0.65rem;
		background: transparent;
		border: none;
		color: var(--mp-text-muted);
		font-family: var(--mono-font, ui-monospace, monospace);
		font-size: 0.69rem;
		font-weight: 600;
		cursor: pointer;
		text-align: left;
	}
	.subfolder-header:hover {
		color: var(--mp-text);
		background: var(--mp-bg-subtle);
	}

	.subfolder-name {
		flex: 1;
	}

	.subfolder-count {
		color: var(--mp-text-faint);
		font-size: 0.65rem;
	}

	.subfolder-items {
		display: flex;
		flex-direction: column;
		padding-left: 0.55rem;
		border-left: 1px solid var(--mp-border);
		margin-left: 0.85rem;
	}

	.note-item {
		display: flex;
		flex-direction: column;
		gap: 0.08rem;
		width: 100%;
		text-align: left;
		padding: 0.32rem 0.55rem;
		background: transparent;
		border: none;
		border-left: 2px solid transparent;
		color: var(--mp-text-muted);
		font-family: inherit;
		cursor: pointer;
	}
	.note-item:hover {
		background: var(--mp-bg-subtle);
		color: var(--mp-text);
	}
	.note-item.selected {
		background: var(--mp-bg-subtle);
		border-left-color: var(--mp-red);
		color: var(--mp-text);
		font-weight: 600;
	}

	.note-item-row {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.3rem;
	}

	.note-item-title {
		font-size: 0.79rem;
		font-weight: 500;
		line-height: 1.25;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}

	.star-mark {
		color: var(--mp-yellow);
		font-size: 0.72rem;
		flex-shrink: 0;
	}

	.note-item-sub {
		font-family: var(--mono-font, ui-monospace, monospace);
		font-size: 0.64rem;
		color: var(--mp-text-faint);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	@media (max-width: 768px) {
		.sidebar-left {
			position: absolute;
			top: 0;
			bottom: 0;
			left: 0;
			z-index: 40;
			transform: translateX(-100%);
			transition: transform 0.2s ease;
		}
		.sidebar-left.open {
			transform: translateX(0);
		}
	}
</style>
