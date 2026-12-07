<script lang="ts">
	import type { ParsedDegreeAudit } from '../degreeAudit.ts';
	import type { ParsedTranscript } from '../transcript.ts';
	import type {
		AtlasStats,
		BootstrapResponse,
		FlowchartDirection,
		FlowchartMode,
		FlowchartResponse,
		ProgramDefinition,
		TrackKind,
		TrackSummary
	} from '../types.ts';
	import type { WorkspaceTab } from './CourseTopbar.svelte';

	const AP_PRESETS: Array<{ id: string; label: string; courses: string[]; note: string }> = [
		{ id: 'calc_ab', label: 'AP Calc AB', courses: ['MATH 115'], note: 'MATH 115 (4 cr)' },
		{ id: 'calc_bc', label: 'AP Calc BC', courses: ['MATH 115', 'MATH 116'], note: 'MATH 115 + 116 (8 cr)' },
		{ id: 'phys_mech', label: 'AP Physics C: Mech', courses: ['PHYSICS 140', 'PHYSICS 141'], note: 'PHYSICS 140 + 141 (5 cr)' },
		{ id: 'phys_em', label: 'AP Physics C: E&M', courses: ['PHYSICS 240', 'PHYSICS 241'], note: 'PHYSICS 240 + 241 (5 cr)' },
		{ id: 'chem', label: 'AP Chemistry', courses: ['CHEM 130', 'CHEM 125', 'CHEM 126'], note: 'CHEM 130 + 125 + 126 (5 cr)' },
		{ id: 'cs_a', label: 'AP CS A (CoE)', courses: ['ENGR 101'], note: 'EECS 180 / ENGR 101 equiv' },
		{ id: 'cs_a_lsa', label: 'AP CS A (LSA)', courses: ['EECS 183'], note: 'EECS 183 equiv' },
		{ id: 'micro', label: 'AP Micro', courses: ['ECON 101'], note: 'ECON 101 (4 cr)' },
		{ id: 'macro', label: 'AP Macro', courses: ['ECON 102'], note: 'ECON 102 (4 cr)' },
		{ id: 'stats', label: 'AP Stats', courses: ['STATS 250'], note: 'STATS 250 (4 cr)' }
	];

	let {
		bootstrap,
		flowchart,
		activeProgram,
		activeTrackObj,
		selectedProgram,
		mobileSidebarOpen = $bindable(false),
		sidebarTab = $bindable<'plan' | 'progress' | 'settings'>('plan'),
		mode = $bindable<FlowchartMode>('track'),
		selectedTrack = $bindable(''),
		selectedCourse,
		customPlanTitle = $bindable(''),
		customCourses,
		completedCourses,
		inProgressCourses,
		degreeAudit,
		auditPrimaryProgram,
		auditInProgressTerms,
		transcriptResult = $bindable<ParsedTranscript | null>(null),
		transcriptError,
		parsingTranscript,
		transcriptDragOver = $bindable(false),
		schoolFilter,
		subjectFilter = $bindable(''),
		availableSubjects,
		courseSearch = $bindable(''),
		progressSearch = $bindable(''),
		searchingCourses,
		filteredCoursePicker,
		filteredProgressPicker,
		direction = $bindable<FlowchartDirection>('TD'),
		includeAdvisory = $bindable(false),
		includeUnlocks = $bindable(false),
		includeLegend = $bindable(false),
		highlightProgress = $bindable(true),
		assumeInProgressPass = $bindable(false),
		atlasOverrides,
		atlasImportMessage,
		canvasView,
		onlyEligibleNext,
		importFileInput = $bindable<HTMLInputElement | null>(null),
		onClearFocusedSection,
		onSchoolFilterChange,
		onFocusOnCourse,
		onInspectCourse,
		onAddCustomCourse,
		onRemoveCustomCourse,
		onSeedCustomFromTrack,
		onExportPlanJson,
		onImportJson,
		onResetProgress,
		onTriggerTranscriptUpload,
		onTranscriptDrop,
		onProgramChange,
		onSelectWorkspaceTab,
		onClearDegreeAudit,
		onToggleCompleted,
		onToggleInProgress,
		onApplyApPreset,
		onCopyAtlasExportScript,
		onTriggerAtlasImport,
		onClearAtlasOverrides,
		onPersist
	}: {
		bootstrap: BootstrapResponse | null;
		flowchart: FlowchartResponse | null;
		activeProgram: ProgramDefinition | null;
		activeTrackObj: TrackSummary | null;
		selectedProgram: string;
		mobileSidebarOpen: boolean;
		sidebarTab: 'plan' | 'progress' | 'settings';
		mode: FlowchartMode;
		selectedTrack: string;
		selectedCourse: string;
		customPlanTitle: string;
		customCourses: string[];
		completedCourses: string[];
		inProgressCourses: string[];
		degreeAudit: ParsedDegreeAudit | null;
		auditPrimaryProgram: ParsedDegreeAudit['programs'][number] | null;
		auditInProgressTerms: Array<[string, string[]]>;
		transcriptResult: ParsedTranscript | null;
		transcriptError: string;
		parsingTranscript: boolean;
		transcriptDragOver: boolean;
		schoolFilter: string;
		subjectFilter: string;
		availableSubjects: string[];
		courseSearch: string;
		progressSearch: string;
		searchingCourses: boolean;
		filteredCoursePicker: BootstrapResponse['courses'];
		filteredProgressPicker: BootstrapResponse['courses'];
		direction: FlowchartDirection;
		includeAdvisory: boolean;
		includeUnlocks: boolean;
		includeLegend: boolean;
		highlightProgress: boolean;
		assumeInProgressPass: boolean;
		atlasOverrides: Record<string, AtlasStats>;
		atlasImportMessage: string;
		canvasView: 'diagram' | 'board' | 'audit' | 'planner' | 'dual' | 'code';
		onlyEligibleNext: boolean;
		importFileInput: HTMLInputElement | null;
		onClearFocusedSection: () => void;
		onSchoolFilterChange: (school: string) => void;
		onFocusOnCourse: (code: string) => void;
		onInspectCourse: (code: string) => void;
		onAddCustomCourse: (code: string) => void;
		onRemoveCustomCourse: (code: string) => void;
		onSeedCustomFromTrack: () => void;
		onExportPlanJson: () => void;
		onImportJson: (e: Event) => void;
		onResetProgress: () => void;
		onTriggerTranscriptUpload: () => void;
		onTranscriptDrop: (e: DragEvent) => void;
		onProgramChange: (programKey: string) => void;
		onSelectWorkspaceTab: (tab: WorkspaceTab) => void;
		onClearDegreeAudit: () => void;
		onToggleCompleted: (code: string) => void;
		onToggleInProgress: (code: string) => void;
		onApplyApPreset: (courses: string[]) => void;
		onCopyAtlasExportScript: () => void;
		onTriggerAtlasImport: () => void;
		onClearAtlasOverrides: () => void;
		onPersist: () => void;
	} = $props();

	function trackKindLabel(kind?: TrackKind): string {
		switch (kind) {
			case 'mandatory_concentration':
				return 'Required Conc.';
			case 'official_concentration':
				return 'Concentration';
			case 'official_submajor':
				return 'Sub-Major';
			case 'official_pathway':
				return 'Pathway';
			case 'official_track':
				return 'Official Track';
			case 'suggested_focus':
				return 'Focus Area';
			default:
				return '';
		}
	}
</script>

<aside class="sidebar" class:open={mobileSidebarOpen}>
	<div class="sidebar-tabs" role="tablist" aria-label="Sidebar sections">
		<button
			class="sidebar-tab"
			class:active={sidebarTab === 'plan'}
			role="tab"
			aria-selected={sidebarTab === 'plan'}
			onclick={() => (sidebarTab = 'plan')}
		>
			Plan
		</button>
		<button
			class="sidebar-tab"
			class:active={sidebarTab === 'progress'}
			role="tab"
			aria-selected={sidebarTab === 'progress'}
			onclick={() => (sidebarTab = 'progress')}
		>
			Progress{#if completedCourses.length + inProgressCourses.length > 0}
				<span class="tab-badge mono">{completedCourses.length + inProgressCourses.length}</span>
			{/if}
		</button>
		<button
			class="sidebar-tab"
			class:active={sidebarTab === 'settings'}
			role="tab"
			aria-selected={sidebarTab === 'settings'}
			onclick={() => (sidebarTab = 'settings')}
		>
			Settings{#if Object.keys(atlasOverrides).length > 0}
				<span class="tab-dot" title="Atlas stats loaded"></span>
			{/if}
		</button>
	</div>

	{#if sidebarTab === 'plan'}
		<section class="panel">
			<h2 class="panel-title">Scope</h2>
			<div class="mode-grid">
				<button
					class="mode-btn"
					class:active={mode === 'track'}
					disabled={!activeProgram || activeProgram.tracks.length === 0}
					title={activeProgram && activeProgram.tracks.length === 0
						? 'Select a degree major to explore built-in tracks'
						: 'Explore specialization tracks'}
					onclick={() => {
						onClearFocusedSection();
						mode = 'track';
					}}
				>
					Tracks
				</button>
				<button
					class="mode-btn"
					class:active={mode === 'course'}
					onclick={() => {
						onClearFocusedSection();
						mode = 'course';
					}}
				>
					Single Class
				</button>
				<button
					class="mode-btn"
					class:active={mode === 'custom'}
					onclick={() => {
						onClearFocusedSection();
						mode = 'custom';
					}}
				>
					Custom Plan
				</button>
				<button
					class="mode-btn"
					class:active={mode === 'full'}
					disabled={!activeProgram || activeProgram.categories.length === 0}
					title={activeProgram && activeProgram.categories.length === 0
						? 'Select a degree major to view its full requirement flowchart'
						: 'Full degree requirement flowchart'}
					onclick={() => {
						onClearFocusedSection();
						mode = 'full';
					}}
				>
					Full Major
				</button>
			</div>
		</section>

		{#if mode === 'track' && activeProgram}
			<section class="panel">
				<h2 class="panel-title">{activeProgram.school} · Tracks</h2>
				<div class="track-list">
					{#each activeProgram.tracks as trk}
						<button
							class="track-item"
							class:active={selectedTrack === trk.key}
							title={trk.official_note || trk.label}
							onclick={() => {
								onClearFocusedSection();
								selectedTrack = trk.key;
								mobileSidebarOpen = false;
							}}
						>
							<span class="track-item-main">
								<span class="track-name">{trk.label}</span>
								{#if trk.track_kind}
									<span class="track-kind-pill track-kind-{trk.track_kind}">
										{trackKindLabel(trk.track_kind)}
									</span>
								{/if}
							</span>
							<span class="track-count">{trk.courses.length}</span>
						</button>
					{/each}
				</div>
				{#if activeTrackObj?.official_note}
					<p class="track-official-note">{activeTrackObj.official_note}</p>
				{/if}
			</section>
		{:else if mode === 'course'}
			<section class="panel">
				<h2 class="panel-title">Target Course ({selectedCourse})</h2>
				{#if bootstrap}
					{#if bootstrap.schools && bootstrap.schools.length > 0}
						<select
							class="search-input"
							value={schoolFilter}
							onchange={(e) => onSchoolFilterChange((e.target as HTMLSelectElement).value)}
							aria-label="Filter by school"
						>
							<option value="">All UMich Schools ({bootstrap.schools.length})</option>
							{#each bootstrap.schools as sc}
								<option value={sc.code}>{sc.name} ({sc.subjects.length})</option>
							{/each}
						</select>
					{/if}
					<select class="search-input" bind:value={subjectFilter} aria-label="Filter by subject">
						<option value="">
							{schoolFilter
								? `All ${schoolFilter} Subjects (${availableSubjects.length})`
								: `All UMich Subjects (${availableSubjects.length})`}
						</option>
						{#each availableSubjects as subj}
							<option value={subj}>{subj}</option>
						{/each}
					</select>
				{/if}
				<input
					class="search-input"
					type="search"
					placeholder="Search all {bootstrap?.total_courses?.toLocaleString() ?? '9,000+'} courses..."
					bind:value={courseSearch}
				/>
				<label class="toggle-row">
					<input type="checkbox" bind:checked={includeUnlocks} />
					<span>Also show courses unlocked by {selectedCourse}</span>
				</label>
				<div class="course-list">
					{#if searchingCourses}
						<div class="tiny muted" style="padding: 0.35rem 0.5rem">Searching catalog…</div>
					{/if}
					{#each filteredCoursePicker as c}
						<button
							class="course-row"
							class:active={selectedCourse === c.code}
							onclick={() => onFocusOnCourse(c.code)}
						>
							<span class="mono bold">{c.code}</span>
							<span class="course-row-title">{c.title}</span>
						</button>
					{:else}
						{#if !searchingCourses}
							<div class="tiny muted" style="padding: 0.35rem 0.5rem">No matching courses found.</div>
						{/if}
					{/each}
				</div>
			</section>
		{:else if mode === 'custom'}
			<section class="panel">
				<div class="panel-head">
					<h2 class="panel-title">Custom Plan ({customCourses.length})</h2>
					<div class="panel-head-actions">
						<button class="link-btn" onclick={onExportPlanJson}>Export</button>
						<button class="link-btn" onclick={() => importFileInput?.click()}>Import</button>
						<input
							bind:this={importFileInput}
							type="file"
							accept="application/json"
							style="display:none"
							onchange={onImportJson}
						/>
					</div>
				</div>
				<input
					class="search-input"
					type="text"
					placeholder="Plan title (e.g. Robotics + CS Minor)"
					bind:value={customPlanTitle}
					onchange={onPersist}
				/>
				<div class="chip-wrap">
					{#each customCourses as code}
						<span class="chip">
							<button class="chip-label" onclick={() => onInspectCourse(code)}>{code}</button>
							<button
								class="chip-x"
								onclick={() => onRemoveCustomCourse(code)}
								aria-label="Remove {code}"
							>
								×
							</button>
						</span>
					{/each}
				</div>
				{#if activeProgram?.tracks.length}
					<button class="mini-btn" onclick={onSeedCustomFromTrack}>
						Load courses from current track
					</button>
				{/if}
				{#if bootstrap}
					{#if bootstrap.schools && bootstrap.schools.length > 0}
						<select
							class="search-input"
							value={schoolFilter}
							onchange={(e) => onSchoolFilterChange((e.target as HTMLSelectElement).value)}
							aria-label="Filter by school"
						>
							<option value="">All UMich Schools ({bootstrap.schools.length})</option>
							{#each bootstrap.schools as sc}
								<option value={sc.code}>{sc.name} ({sc.subjects.length})</option>
							{/each}
						</select>
					{/if}
					<select class="search-input" bind:value={subjectFilter} aria-label="Filter by subject">
						<option value="">
							{schoolFilter
								? `All ${schoolFilter} Subjects (${availableSubjects.length})`
								: `All UMich Subjects (${availableSubjects.length})`}
						</option>
						{#each availableSubjects as subj}
							<option value={subj}>{subj}</option>
						{/each}
					</select>
				{/if}
				<input
					class="search-input"
					type="search"
					placeholder="Add any UMich course..."
					bind:value={courseSearch}
				/>
				<label class="toggle-row">
					<input type="checkbox" bind:checked={includeUnlocks} />
					<span>Include unlocked follow-on courses</span>
				</label>
				<div class="course-list">
					{#if searchingCourses}
						<div class="tiny muted" style="padding: 0.35rem 0.5rem">Searching catalog…</div>
					{/if}
					{#each filteredCoursePicker as c}
						<button
							class="course-row"
							disabled={customCourses.includes(c.code)}
							onclick={() => onAddCustomCourse(c.code)}
						>
							<span class="mono bold">+ {c.code}</span>
							<span class="course-row-title">{c.title}</span>
						</button>
					{:else}
						{#if !searchingCourses}
							<div class="tiny muted" style="padding: 0.35rem 0.5rem">No matching courses found.</div>
						{/if}
					{/each}
				</div>
			</section>
		{/if}

		<button class="progress-snapshot-card" onclick={() => (sidebarTab = 'progress')}>
			<div class="progress-snap-head">
				<span class="panel-title">My Progress</span>
				<span class="mono tiny accent-link">Edit →</span>
			</div>
			{#if completedCourses.length > 0 || inProgressCourses.length > 0 || degreeAudit}
				<div class="progress-snap-row mono tiny">
					<span class="snap-done">✓ {completedCourses.length} done</span>
					<span class="snap-ip">◔ {inProgressCourses.length} in progress</span>
					{#if degreeAudit && degreeAudit.totalCountedCredits != null && degreeAudit.totalRequiredCredits != null}
						<span class="muted">
							{degreeAudit.totalCountedCredits}/{degreeAudit.totalRequiredCredits} cr
						</span>
					{:else if flowchart}
						<span class="muted">{flowchart.progress.credits_completed} cr</span>
					{/if}
				</div>
				{#if degreeAudit}
					<div class="progress-snap-row mono tiny muted">
						<span>Audit loaded</span>
						{#if degreeAudit.gpa != null && degreeAudit.gpa > 0}
							<span>· GPA {degreeAudit.gpa.toFixed(3)}</span>
						{/if}
						{#if degreeAudit.expectedGradTerm}
							<span>· Grad {degreeAudit.expectedGradTerm}</span>
						{/if}
					</div>
				{/if}
			{:else}
				<div class="tiny muted">
					Upload a UMich transcript or degree audit PDF, apply AP presets, or check off courses
				</div>
			{/if}
		</button>
	{:else if sidebarTab === 'progress'}
		<section class="panel">
			<div class="panel-head">
				<h2 class="panel-title">My Progress</h2>
				{#if completedCourses.length > 0 || inProgressCourses.length > 0 || degreeAudit}
					<button class="link-btn" onclick={onResetProgress}>Reset</button>
				{/if}
			</div>

			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div
				class="transcript-drop"
				class:drag-over={transcriptDragOver}
				ondragover={(e) => {
					e.preventDefault();
					transcriptDragOver = true;
				}}
				ondragleave={() => (transcriptDragOver = false)}
				ondrop={onTranscriptDrop}
			>
				<button
					class="transcript-btn"
					disabled={parsingTranscript}
					onclick={onTriggerTranscriptUpload}
				>
					{parsingTranscript ? 'Reading PDF…' : 'Upload Transcript or Audit (PDF)'}
				</button>
				<span class="muted tiny">SSR_TSRPT_SC or SAA_STD_DS · parsed locally in browser</span>
			</div>

			<!-- Quick AP / Transfer Credit Presets -->
			<details class="ap-presets-box">
				<summary class="tiny mono muted">⚡ Quick-Add U-M AP Credit Presets</summary>
				<div class="ap-preset-grid">
					{#each AP_PRESETS as preset (preset.id)}
						{@const allDone = preset.courses.every((c) => completedCourses.includes(c))}
						<button
							type="button"
							class="ap-chip mono"
							class:done={allDone}
							title={preset.note}
							onclick={() => onApplyApPreset(preset.courses)}
						>
							{allDone ? '✓ ' : '+ '}{preset.label}
						</button>
					{/each}
				</div>
			</details>

			{#if transcriptError}
				<div class="transcript-err tiny">{transcriptError}</div>
			{/if}

			{#if transcriptResult}
				<div class="transcript-summary">
					<div class="transcript-summary-head">
						<strong>
							{transcriptResult.documentType === 'degree_audit' ? 'Audit' : 'Transcript'}:
							{transcriptResult.completed.length} done · {transcriptResult.inProgress.length} in progress
						</strong>
						<button
							class="link-btn"
							onclick={() => (transcriptResult = null)}
							aria-label="Dismiss summary"
						>
							×
						</button>
					</div>
					{#if transcriptResult.degreeAudit && auditInProgressTerms.length > 0}
						<div class="muted tiny mono">
							In progress:
							{auditInProgressTerms.map(([t, cs]) => `${t} (${cs.length})`).join(' · ')}
						</div>
					{/if}
					{#if transcriptResult.mappedEquivalents.length > 0}
						<div class="muted tiny mono">
							Mapped:
							{transcriptResult.mappedEquivalents.map((m) => `${m.from}→${m.to}`).join(', ')}
						</div>
					{/if}
					{#if transcriptResult.detectedProgram && transcriptResult.detectedProgram !== selectedProgram}
						<button
							class="mini-btn"
							onclick={() => onProgramChange(transcriptResult!.detectedProgram!)}
						>
							Switch major to {transcriptResult.detectedProgramLabel}
						</button>
					{/if}
					{#if transcriptResult.degreeAudit && canvasView !== 'audit'}
						<button class="mini-btn" onclick={() => onSelectWorkspaceTab('audit')}>
							Open Degree Audit Checklist →
						</button>
					{/if}
				</div>
			{/if}

			{#if degreeAudit}
				<div class="audit-side-card">
					<div class="audit-side-head">
						<span class="mono bold tiny">
							{auditPrimaryProgram?.program ?? 'Degree Audit'}
						</span>
						{#if degreeAudit.expectedGradTerm}
							<span class="meta-pill mono">Grad {degreeAudit.expectedGradTerm}</span>
						{/if}
					</div>
					<div class="stats-grid">
						<div class="stat-box" title="Official Credits Toward Program (completed)">
							<span class="stat-val"
								>{degreeAudit.ctp ?? flowchart?.progress.credits_completed ?? 0}</span
							>
							<span class="stat-lbl">CTP Done</span>
						</div>
						<div class="stat-box" title="{inProgressCourses.length} courses in progress">
							<span class="stat-val"
								>{degreeAudit.inProgressCredits ?? flowchart?.progress.credits_in_progress ?? 0}</span
							>
							<span class="stat-lbl">IP Credits</span>
						</div>
						<div class="stat-box" title="Cumulative GPA from degree audit">
							<span class="stat-val">
								{degreeAudit.gpa && degreeAudit.gpa > 0
									? degreeAudit.gpa.toFixed(2)
									: degreeAudit.totalCountedCredits != null &&
										  degreeAudit.totalRequiredCredits != null
										? `${Math.round((degreeAudit.totalCountedCredits / degreeAudit.totalRequiredCredits) * 100)}%`
										: '—'}
							</span>
							<span class="stat-lbl">
								{degreeAudit.gpa && degreeAudit.gpa > 0 ? 'Cum GPA' : 'Degree %'}
							</span>
						</div>
					</div>
					{#if degreeAudit.totalCountedCredits != null && degreeAudit.totalRequiredCredits != null}
						{@const ctpPct = Math.min(
							100,
							((degreeAudit.ctp ?? 0) / Math.max(1, degreeAudit.totalRequiredCredits)) * 100
						)}
						{@const totPct = Math.min(
							100,
							(degreeAudit.totalCountedCredits / Math.max(1, degreeAudit.totalRequiredCredits)) *
								100
						)}
						<div class="audit-mini-meter">
							<div class="audit-mini-meter-top mono tiny">
								<span>Total Credits</span>
								<strong>
									{degreeAudit.totalCountedCredits}/{degreeAudit.totalRequiredCredits} cr
								</strong>
							</div>
							<div class="audit-bar-track">
								<div class="audit-bar-ip" style="width: {totPct}%"></div>
								<div class="audit-bar-done" style="width: {ctpPct}%"></div>
							</div>
						</div>
					{/if}
					<div class="audit-side-kv mono tiny">
						{#if degreeAudit.residencyCredits != null && degreeAudit.residencyRequired != null}
							<span>
								UM-AA Res:
								<strong>{degreeAudit.residencyCredits}/{degreeAudit.residencyRequired}</strong>
							</span>
						{/if}
						{#if degreeAudit.majorGpa != null}
							<span>Major GPA: <strong>{degreeAudit.majorGpa.toFixed(3)}</strong></span>
						{/if}
					</div>
					<div class="audit-side-actions">
						<button
							class="mini-btn"
							class:active={canvasView === 'audit' && !onlyEligibleNext}
							onclick={() => onSelectWorkspaceTab('audit')}
						>
							Checklist ({degreeAudit.summaryCounts.not_complete} left)
						</button>
						<button class="link-btn" onclick={onClearDegreeAudit}>Clear audit</button>
					</div>
				</div>
			{:else if flowchart}
				<div class="stats-grid">
					<div class="stat-box">
						<span class="stat-val">{flowchart.progress.credits_completed}</span>
						<span class="stat-lbl">Credits Done</span>
					</div>
					<div class="stat-box">
						<span class="stat-val">{completedCourses.length}</span>
						<span class="stat-lbl">Completed</span>
					</div>
					<div class="stat-box">
						<span class="stat-val">{inProgressCourses.length}</span>
						<span class="stat-lbl">In Progress</span>
					</div>
				</div>
			{/if}

			{#if flowchart && flowchart.progress.rule_progress && flowchart.progress.rule_progress.length > 0}
				<div class="cat-progress-list">
					{#each flowchart.progress.rule_progress as rp}
						<div class="cat-prog-row" title={rp.label}>
							<span class="cat-prog-name">{rp.label}</span>
							<span
								class="mono tiny"
								class:rule-done={rp.satisfied_now || rp.satisfied_projected}
								class:muted={!rp.satisfied_now && !rp.satisfied_projected}
							>
								{rp.status_text}
							</span>
						</div>
					{/each}
				</div>
			{/if}

			<input
				class="search-input"
				type="search"
				placeholder="Search any course to check off ✓ / ◔..."
				bind:value={progressSearch}
			/>
			<div class="course-list compact">
				{#each filteredProgressPicker as c}
					{@const isDone = completedCourses.includes(c.code)}
					{@const isIp = inProgressCourses.includes(c.code)}
					<div class="prog-row">
						<button class="prog-code mono" onclick={() => onInspectCourse(c.code)}>
							{c.code}
						</button>
						<div class="prog-btns">
							<button
								class="status-btn done"
								class:active={isDone}
								onclick={() => onToggleCompleted(c.code)}
								title="Mark completed"
							>
								✓
							</button>
							<button
								class="status-btn ip"
								class:active={isIp}
								onclick={() => onToggleInProgress(c.code)}
								title="Mark in progress"
							>
								◔
							</button>
						</div>
					</div>
				{/each}
			</div>
		</section>
	{:else}
		<section class="panel">
			<h2 class="panel-title">Display &amp; Flowchart</h2>
			<div class="dir-row">
				<button
					class="mini-btn"
					class:active={direction === 'TD'}
					onclick={() => (direction = 'TD')}
				>
					Top ↓ Down
				</button>
				<button
					class="mini-btn"
					class:active={direction === 'LR'}
					onclick={() => (direction = 'LR')}
				>
					Left → Right
				</button>
			</div>
			<label class="toggle-row">
				<input type="checkbox" bind:checked={includeAdvisory} />
				<span>Show advisory prereqs (dashed)</span>
			</label>
			<label class="toggle-row">
				<input type="checkbox" bind:checked={includeLegend} />
				<span>Show diagram legend</span>
			</label>
			<label class="toggle-row">
				<input type="checkbox" bind:checked={highlightProgress} />
				<span>Highlight completed / eligible</span>
			</label>
			<label
				class="toggle-row"
				title="Treat your current in-progress (◔) classes as passed so next-semester unlocked classes light up as ▶ Eligible"
			>
				<input type="checkbox" bind:checked={assumeInProgressPass} onchange={onPersist} />
				<span>Count in-progress classes as done</span>
			</label>
		</section>

		<section class="panel">
			<div class="panel-head">
				<h2 class="panel-title">UMich Atlas Data</h2>
				{#if Object.keys(atlasOverrides).length > 0}
					<button class="link-btn" onclick={onClearAtlasOverrides}>
						Clear ({Object.keys(atlasOverrides).length})
					</button>
				{/if}
			</div>
			<p class="tiny muted" style="margin: 0;">
				Import private Atlas grades, workload %, major adoption %, and non-CoE prerequisites (stays
				in your browser):
			</p>
			<div class="dir-row">
				<button
					class="mini-btn"
					onclick={onCopyAtlasExportScript}
					title="Copies a browser console script to run while logged into atlas.ai.umich.edu"
				>
					1. Copy Script
				</button>
				<button class="mini-btn" onclick={onTriggerAtlasImport}>2. Import JSON</button>
			</div>
			{#if atlasImportMessage}
				<div class="tiny muted">{atlasImportMessage}</div>
			{/if}
		</section>

		{#if bootstrap}
			<section class="panel catalog-meta-panel">
				<h2 class="panel-title">Synced UMich Catalog</h2>
				<div class="tiny mono muted">
					{bootstrap.total_courses.toLocaleString()} courses · {bootstrap.schools.length} schools · {bootstrap.subjects.length}
					subjects
				</div>
				<div class="tiny mono muted">
					Terms: {bootstrap.terms.map((t) => t.badge).join(' · ')}
				</div>
			</section>
		{/if}
	{/if}
</aside>
