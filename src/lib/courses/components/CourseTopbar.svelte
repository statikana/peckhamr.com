<script lang="ts">
	import ToolsButton from '../../bloom/ToolsButton.svelte';
	import { appUrl } from '../../apps';
	import type { ParsedDegreeAudit } from '../degreeAudit.ts';
	import type { BootstrapResponse, FlowchartResponse, ProgramDefinition } from '../types.ts';

	export type WorkspaceTab = 'board' | 'diagram' | 'audit' | 'planner' | 'dual' | 'next';

	let {
		bootstrap,
		flowchart,
		programsBySchool,
		selectedProgram,
		onlyEligibleNext,
		canvasView,
		degreeAudit,
		roadmapCount = 0,
		secondaryLabel = '',
		mobileSidebarOpen = $bindable(false),
		quickSearch = $bindable(''),
		quickSearchOpen = $bindable(false),
		quickSearchHits,
		quickSearching,
		quickSearchInputEl = $bindable<HTMLInputElement | null>(null),
		exportMenuOpen = $bindable(false),
		copyLabel,
		svgHtml,
		theme,
		onProgramChange,
		onSelectWorkspaceTab,
		onInspectCourse,
		onFocusOnCourse,
		onAddCustomCourse,
		onCopyMermaid,
		onDownloadSvg,
		onDownloadMmd,
		onDownloadMd,
		onToggleCodeView,
		onOpenShareModal,
		onOpenShortcuts,
		onToggleTheme
	}: {
		bootstrap: BootstrapResponse | null;
		flowchart: FlowchartResponse | null;
		programsBySchool: Array<[string, ProgramDefinition[]]>;
		selectedProgram: string;
		onlyEligibleNext: boolean;
		canvasView: 'diagram' | 'board' | 'audit' | 'planner' | 'dual' | 'code';
		degreeAudit: ParsedDegreeAudit | null;
		roadmapCount?: number;
		secondaryLabel?: string;
		mobileSidebarOpen: boolean;
		quickSearch: string;
		quickSearchOpen: boolean;
		quickSearchHits: BootstrapResponse['courses'];
		quickSearching: boolean;
		quickSearchInputEl: HTMLInputElement | null;
		exportMenuOpen: boolean;
		copyLabel: string;
		svgHtml: string;
		theme: 'light' | 'dark';
		onProgramChange: (programKey: string) => void;
		onSelectWorkspaceTab: (tab: WorkspaceTab) => void;
		onInspectCourse: (code: string) => void;
		onFocusOnCourse: (code: string) => void;
		onAddCustomCourse: (code: string) => void;
		onCopyMermaid: () => void;
		onDownloadSvg: () => void;
		onDownloadMmd: () => void;
		onDownloadMd: () => void;
		onToggleCodeView: () => void;
		onOpenShareModal: () => void;
		onOpenShortcuts?: () => void;
		onToggleTheme: () => void;
	} = $props();
</script>

<header class="topbar">
	<div class="brand">
		<button
			class="icon-btn mobile-only"
			onclick={() => (mobileSidebarOpen = !mobileSidebarOpen)}
			aria-label="Toggle controls"
		>
			☰
		</button>
		<a class="b-mark" href={appUrl('home', '/')} aria-label="Back to peckhamr.com">RP<span>.</span></a>
		<span class="title-sep" aria-hidden="true"></span>
		<h1 class="app-title">Courses <em class="b-grad">planner</em></h1>
		<ToolsButton class="action-btn tools" />
		{#if bootstrap}
			<select
				class="program-select"
				aria-label="Select degree program"
				value={selectedProgram}
				onchange={(e) => onProgramChange((e.target as HTMLSelectElement).value)}
			>
				{#each programsBySchool as [school, progs]}
					<optgroup label={school}>
						{#each progs as p}
							<option value={p.key}>{p.name}</option>
						{/each}
					</optgroup>
				{/each}
			</select>
		{/if}
	</div>

	{#if bootstrap}
		<div class="quick-search-wrap">
			<input
				bind:this={quickSearchInputEl}
				class="quick-search-input"
				type="search"
				placeholder="Search {bootstrap.total_courses.toLocaleString()} UMich courses… (press /)"
				bind:value={quickSearch}
				onfocus={() => (quickSearchOpen = true)}
				onblur={() => setTimeout(() => (quickSearchOpen = false), 160)}
			/>
			{#if quickSearchOpen && quickSearch.trim().length > 0}
				<div class="quick-search-dropdown">
					{#if quickSearching}
						<div class="quick-search-empty tiny muted">Searching catalog…</div>
					{:else if quickSearchHits.length === 0}
						<div class="quick-search-empty tiny muted">No matching courses found.</div>
					{:else}
						{#each quickSearchHits as hit}
							<div class="quick-hit-row">
								<button
									class="quick-hit-main"
									onmousedown={(e) => {
										e.preventDefault();
										onInspectCourse(hit.code);
										quickSearchOpen = false;
										quickSearch = '';
									}}
								>
									<span class="mono bold">{hit.code}</span>
									<span class="quick-hit-title">{hit.title || 'View details'}</span>
									{#if hit.school}
										<span class="quick-hit-school mono">{hit.school}</span>
									{/if}
								</button>
								<button
									class="quick-hit-btn mono"
									title="Open arrow tree for {hit.code}"
									onmousedown={(e) => {
										e.preventDefault();
										onFocusOnCourse(hit.code);
										quickSearchOpen = false;
										quickSearch = '';
									}}
								>
									Tree
								</button>
								<button
									class="quick-hit-btn mono"
									title="Add {hit.code} to Custom Plan"
									onmousedown={(e) => {
										e.preventDefault();
										onAddCustomCourse(hit.code);
										quickSearchOpen = false;
										quickSearch = '';
									}}
								>
									+ Plan
								</button>
							</div>
						{/each}
					{/if}
				</div>
			{/if}
		</div>
	{/if}

	<div class="top-actions">
		<div class="view-switch" role="group" aria-label="Workspace view">
			<button
				class="action-btn"
				class:active={!onlyEligibleNext && canvasView === 'board'}
				onclick={() => onSelectWorkspaceTab('board')}
				title="Clean card layout organized by degree requirement sections"
			>
				Sections
			</button>
			<button
				class="action-btn"
				class:active={!onlyEligibleNext && canvasView === 'diagram'}
				onclick={() => onSelectWorkspaceTab('diagram')}
				title="Interactive prerequisite arrow flowchart"
			>
				Flowchart
			</button>
			<button
				class="action-btn"
				class:active={!onlyEligibleNext && canvasView === 'planner'}
				onclick={() => onSelectWorkspaceTab('planner')}
				title="Multi-semester 4-year roadmap planner with live validation"
			>
				Roadmap{#if roadmapCount > 0}
					<span class="audit-tab-pill mono">{roadmapCount}</span>
				{/if}
			</button>
			<button
				class="action-btn"
				class:active={!onlyEligibleNext && canvasView === 'dual'}
				onclick={() => onSelectWorkspaceTab('dual')}
				title="Dual major, 13 verified UMich minors & CoE Supplemental Studies"
			>
				Minors / Dual{#if secondaryLabel}
					<span class="audit-tab-pill mono">{secondaryLabel}</span>
				{/if}
			</button>
			<button
				class="action-btn audit-tab-btn"
				class:active={!onlyEligibleNext && canvasView === 'audit'}
				onclick={() => onSelectWorkspaceTab('audit')}
				title="UMich Degree Audit Checklist report view (SAA_STD_DS.pdf)"
			>
				Audit{#if degreeAudit}
					<span class="audit-tab-pill mono"
						>{degreeAudit.summaryCounts.complete + degreeAudit.summaryCounts.in_progress}/{degreeAudit.summaryCounts.total}</span
					>
				{/if}
			</button>
			<button
				class="action-btn eligible-tab-btn"
				class:active={onlyEligibleNext}
				onclick={() => onSelectWorkspaceTab('next')}
				disabled={!bootstrap}
				title="Ranked list of courses you can take next semester"
			>
				▶ Next{#if flowchart} ({flowchart.eligible_next.length}){/if}
			</button>
		</div>

		<button
			class="action-btn"
			onclick={onOpenShareModal}
			title="Share plan URL or configure optional cloud sync"
		>
			Share
		</button>

		<div class="export-menu-wrap">
			<button
				class="action-btn"
				disabled={!flowchart}
				onclick={() => (exportMenuOpen = !exportMenuOpen)}
				aria-expanded={exportMenuOpen}
				title="Export diagram or view Mermaid code"
			>
				Export ▾
			</button>
			{#if exportMenuOpen}
				<div class="export-popover">
					<button
						class="export-item"
						onclick={() => {
							onCopyMermaid();
							exportMenuOpen = false;
						}}
					>
						<span>{copyLabel}</span>
						<span class="mono tiny muted">clipboard</span>
					</button>
					<button
						class="export-item"
						onclick={() => {
							onDownloadSvg();
							exportMenuOpen = false;
						}}
						disabled={!svgHtml}
					>
						<span>Download SVG</span>
						<span class="mono tiny muted">.svg</span>
					</button>
					<button
						class="export-item"
						onclick={() => {
							onDownloadMmd();
							exportMenuOpen = false;
						}}
					>
						<span>Download Mermaid</span>
						<span class="mono tiny muted">.mmd</span>
					</button>
					<button
						class="export-item"
						onclick={() => {
							onDownloadMd();
							exportMenuOpen = false;
						}}
					>
						<span>Download Markdown</span>
						<span class="mono tiny muted">.md</span>
					</button>
					<div class="export-sep"></div>
					<button
						class="export-item"
						onclick={() => {
							onToggleCodeView();
							exportMenuOpen = false;
						}}
					>
						<span>{canvasView === 'code' ? 'Back to Flowchart' : 'View Mermaid Code'}</span>
						<span class="mono tiny muted">&lt;/&gt;</span>
					</button>
				</div>
			{/if}
		</div>

		{#if onOpenShortcuts}
			<button class="icon-btn mono" onclick={onOpenShortcuts} title="Keyboard shortcuts (?)">
				?
			</button>
		{/if}
		<button class="icon-btn" onclick={onToggleTheme} title="Toggle light/dark theme">
			{theme === 'dark' ? '☀' : '☾'}
		</button>
	</div>
</header>
