<script lang="ts">
	import { detectPrereqDiscrepancy } from '../prereqDiff.ts';
	import type {
		AtlasStats,
		BootstrapResponse,
		CourseData,
		CourseProvenance,
		CourseUnlocksBreakdown,
		CustomPrereqLink,
		FlowchartResponse,
		ProgramDefinition,
		RoadmapSemester
	} from '../types.ts';

	let {
		inspectedCourse,
		bootstrap,
		flowchart,
		activeProgram,
		selectedProgram,
		selectedTrack,
		drawerUnlockTrack,
		completedCourses,
		inProgressCourses,
		customPrereqs,
		atlasOverrides,
		atlasImportMessage,
		inspectedProvenance,
		inspectedUnlocks,
		loadingDetail,
		roadmapSemesters = [],
		newPrereqCode = $bindable(''),
		newPrereqKind = $bindable<'enforced' | 'advisory'>('enforced'),
		newPrereqCoreq = $bindable(false),
		onClose,
		onInspectCourse,
		onToggleCompleted,
		onToggleInProgress,
		onFocusOnCourse,
		onAddToCustomPlan,
		onAddToRoadmapSemester,
		onCopyAtlasExportScript,
		onTriggerAtlasImport,
		onClearAtlasOverrides,
		onAddCustomPrereqLink,
		onRemoveCustomPrereqLink
	}: {
		inspectedCourse: CourseData;
		bootstrap: BootstrapResponse | null;
		flowchart: FlowchartResponse | null;
		activeProgram: ProgramDefinition | null;
		selectedProgram: string;
		selectedTrack: string;
		drawerUnlockTrack: string;
		completedCourses: string[];
		inProgressCourses: string[];
		customPrereqs: Record<string, CustomPrereqLink[]>;
		atlasOverrides: Record<string, AtlasStats>;
		atlasImportMessage: string;
		inspectedProvenance: CourseProvenance | null;
		inspectedUnlocks: CourseUnlocksBreakdown | null;
		loadingDetail: boolean;
		roadmapSemesters?: RoadmapSemester[];
		newPrereqCode: string;
		newPrereqKind: 'enforced' | 'advisory';
		newPrereqCoreq: boolean;
		onClose: () => void;
		onInspectCourse: (code: string, trackKey?: string) => void;
		onToggleCompleted: (code: string) => void;
		onToggleInProgress: (code: string) => void;
		onFocusOnCourse: (code: string) => void;
		onAddToCustomPlan: (code: string) => void;
		onAddToRoadmapSemester: (termId: string, code: string) => void;
		onCopyAtlasExportScript: () => void;
		onTriggerAtlasImport: () => void;
		onClearAtlasOverrides: () => void;
		onAddCustomPrereqLink: (dstCode: string) => void;
		onRemoveCustomPrereqLink: (dstCode: string, idx: number) => void;
	} = $props();

	let targetTermId = $state('');

	$effect(() => {
		if (!targetTermId && roadmapSemesters.length > 0) {
			targetTermId = roadmapSemesters[0].id;
		}
	});

	function atlasCourseUrl(code: string): string {
		return `https://atlas.ai.umich.edu/courses/${encodeURIComponent(code.replace(/\s+/g, ''))}/`;
	}

	const isDone = $derived(completedCourses.includes(inspectedCourse.code));
	const isIp = $derived(inProgressCourses.includes(inspectedCourse.code));
	const progInfo = $derived(flowchart?.progress.courses[inspectedCourse.code]);
	const userLinks = $derived(customPrereqs[inspectedCourse.code] ?? []);
	const drawerAtlas = $derived(
		atlasOverrides[inspectedCourse.code] ?? inspectedCourse.atlas_stats ?? null
	);
	const drawerMajorPct = $derived(drawerAtlas?.major_take_pct?.[selectedProgram]);
	const prereqDiff = $derived(
		detectPrereqDiscrepancy(
			inspectedCourse.enforced_raw,
			drawerAtlas?.enforced_raw,
			inspectedCourse.code
		)
	);
	const plannedInTerm = $derived(
		roadmapSemesters.find((s) => s.courses.includes(inspectedCourse.code))?.label ?? null
	);
</script>

<aside class="drawer">
	<div class="drawer-head">
		<div>
			<div class="drawer-code mono">
				{inspectedCourse.code}
				{#if inspectedCourse.is_mde}
					<span class="mde-pill">{activeProgram?.capstone_badge ?? '★ Capstone'}</span>
				{/if}
			</div>
			<h3 class="drawer-title">{inspectedCourse.title || 'Course Details'}</h3>
		</div>
		<button class="icon-btn" onclick={onClose} aria-label="Close">×</button>
	</div>

	<div class="drawer-meta mono">
		{#if inspectedCourse.school}
			<span>
				{bootstrap?.schools?.find((s) => s.code === inspectedCourse.school)?.name ??
					inspectedCourse.school}
			</span>
		{/if}
		{#if inspectedCourse.credits || drawerAtlas?.credits}
			<span>{inspectedCourse.credits || drawerAtlas?.credits} credits</span>
		{/if}
		{#if inspectedCourse.offered_terms.length > 0}
			<span>Offered: {inspectedCourse.offered_terms.join(' · ')}</span>
		{:else}
			<span>Not listed in synced terms</span>
		{/if}
		{#if inspectedCourse.offering_cadence}
			<span
				class="cadence-pill"
				title={inspectedCourse.historical_terms?.length
					? `Registrar history: ${inspectedCourse.historical_terms.join(', ')}`
					: 'UMich Registrar multi-year offering cadence'}
			>
				{inspectedCourse.offering_cadence}
			</span>
		{/if}
	</div>

	{#if inspectedCourse.cross_listed && inspectedCourse.cross_listed.length > 0}
		<div class="cross-list-row">
			<span class="mono tiny muted">Cross-listed:</span>
			{#each inspectedCourse.cross_listed as peer}
				<button
					class="cross-list-pill mono"
					onclick={() => onInspectCourse(peer)}
					title="Inspect cross-listed equivalent {peer} (counts interchangeably for prerequisites)"
				>
					{peer} ↗
				</button>
			{/each}
		</div>
	{/if}

	{#if progInfo}
		<div class="status-banner status-{progInfo.status}">
			Status: <strong>{progInfo.status.replace(/_/g, ' ')}</strong>
			{#if progInfo.missing_enforced}
				<div class="missing-note">Missing: {progInfo.missing_enforced}</div>
			{/if}
		</div>
	{/if}

	<div class="drawer-actions">
		<button
			class="action-btn"
			class:active={isDone}
			onclick={() => onToggleCompleted(inspectedCourse.code)}
		>
			{isDone ? '✓ Completed' : 'Mark Completed'}
		</button>
		<button
			class="action-btn"
			class:active={isIp}
			onclick={() => onToggleInProgress(inspectedCourse.code)}
		>
			{isIp ? '◔ In Progress' : 'In Progress'}
		</button>
		<button class="action-btn" onclick={() => onFocusOnCourse(inspectedCourse.code)}>
			Focus Flowchart
		</button>
		<button class="action-btn" onclick={() => onAddToCustomPlan(inspectedCourse.code)}>
			+ Custom Plan
		</button>
	</div>

	{#if roadmapSemesters.length > 0}
		<div class="drawer-roadmap-row">
			<select aria-label="Choose roadmap semester" bind:value={targetTermId}>
				{#each roadmapSemesters as sem}
					<option value={sem.id}>{sem.label} ({sem.courses.length})</option>
				{/each}
			</select>
			<button
				class="mini-btn"
				onclick={() => {
					if (targetTermId) onAddToRoadmapSemester(targetTermId, inspectedCourse.code);
				}}
			>
				{plannedInTerm ? `Move (in ${plannedInTerm})` : '+ Roadmap'}
			</button>
		</div>
	{/if}

	{#if inspectedProvenance}
		<div class="drawer-block provenance-box nec-border-{inspectedProvenance.necessity}">
			<div class="provenance-head">
				<h4>Why This Course Is Listed</h4>
				<span class="necessity-pill nec-pill-{inspectedProvenance.necessity}">
					{inspectedProvenance.necessity_label}
				</span>
			</div>
			<div class="reason-list">
				{#each inspectedProvenance.reasons as r}
					<div class="reason-row drawer-reason-row">
						<span class="reason-badge reason-{r.kind}" class:reason-satisfied={r.satisfied === true}>
							{r.badge}
						</span>
						<div class="reason-text">
							{r.detail}
							{#if r.min_grade}
								<span class="reason-meta mono">[Min {r.min_grade}]</span>
							{/if}
							{#if r.rollover_note}
								<div class="reason-rollover">↳ {r.rollover_note}</div>
							{/if}
						</div>
					</div>
				{/each}
			</div>

			{#if inspectedProvenance.importance}
				{@const imp = inspectedProvenance.importance}
				<div class="importance-breakdown">
					<div class="provenance-head">
						<h4>Importance Score</h4>
						<span class="imp-pill imp-{imp.tier}">
							{imp.score}/100 · {imp.tier_label}
						</span>
					</div>
					<div class="imp-factors">
						{#each imp.factors as f}
							<div class="imp-factor">
								<div class="imp-factor-top">
									<span>{f.label}</span>
									<span class="mono muted">{f.points}/{f.max_points}</span>
								</div>
								<div class="imp-bar">
									<div
										class="imp-bar-fill imp-fill-{imp.tier}"
										style="width: {Math.round((f.points / Math.max(1, f.max_points)) * 100)}%"
									></div>
								</div>
								<div class="tiny muted">{f.detail}</div>
							</div>
						{/each}
					</div>
				</div>
			{/if}
		</div>
	{/if}

	<div class="drawer-block stats-panel">
		<div class="provenance-head">
			<h4>UMich Statistics &amp; Atlas</h4>
			<a
				class="atlas-link"
				href={atlasCourseUrl(inspectedCourse.code)}
				target="_blank"
				rel="noopener noreferrer"
			>
				Open in Atlas ↗
			</a>
		</div>
		<div class="stats-kv-grid mono">
			{#if inspectedCourse.enrollment_capacity && inspectedCourse.enrollment_capacity > 0}
				<div class="stats-kv">
					<span class="muted tiny">SoC Capacity</span>
					<strong>{inspectedCourse.enrollment_capacity} seats</strong>
				</div>
				<div class="stats-kv">
					<span class="muted tiny">Enrolled</span>
					<strong>
						{inspectedCourse.enrollment_total ?? 0}
						({Math.round(
							((inspectedCourse.enrollment_total ?? 0) / inspectedCourse.enrollment_capacity) * 100
						)}%)
					</strong>
				</div>
				{#if (inspectedCourse.wait_total ?? 0) > 0}
					<div class="stats-kv">
						<span class="muted tiny">Waitlist</span>
						<strong>{inspectedCourse.wait_total}</strong>
					</div>
				{/if}
			{/if}
			{#if drawerAtlas?.median_grade}
				<div class="stats-kv">
					<span class="muted tiny">Atlas Median</span>
					<strong>{drawerAtlas.median_grade}</strong>
				</div>
			{/if}
			{#if typeof drawerAtlas?.withdraw_rate === 'number'}
				<div class="stats-kv">
					<span class="muted tiny">Withdraw Rate</span>
					<strong>{drawerAtlas.withdraw_rate}%</strong>
				</div>
			{/if}
			{#if typeof drawerAtlas?.workload_pct === 'number'}
				<div class="stats-kv">
					<span class="muted tiny">Atlas Workload</span>
					<strong>{drawerAtlas.workload_pct}%</strong>
				</div>
			{/if}
			{#if typeof drawerAtlas?.desire_to_take_pct === 'number'}
				<div class="stats-kv">
					<span class="muted tiny">Desire to Take</span>
					<strong>{drawerAtlas.desire_to_take_pct}%</strong>
				</div>
			{/if}
			{#if typeof drawerAtlas?.understanding_pct === 'number'}
				<div class="stats-kv">
					<span class="muted tiny">Understanding</span>
					<strong>{drawerAtlas.understanding_pct}%</strong>
				</div>
			{/if}
			{#if typeof drawerAtlas?.expectations_pct === 'number'}
				<div class="stats-kv">
					<span class="muted tiny">Expectations</span>
					<strong>{drawerAtlas.expectations_pct}%</strong>
				</div>
			{/if}
			{#if typeof drawerAtlas?.yearly_enrollment === 'number'}
				<div class="stats-kv">
					<span class="muted tiny">Yearly Enroll</span>
					<strong>{drawerAtlas.yearly_enrollment.toLocaleString()}/yr</strong>
				</div>
			{/if}
			{#if typeof drawerMajorPct === 'number'}
				<div class="stats-kv">
					<span class="muted tiny">{selectedProgram.toUpperCase()} Students</span>
					<strong>{drawerMajorPct}% take it</strong>
				</div>
			{/if}
		</div>
		{#if !drawerAtlas}
			<div class="tiny muted atlas-note">
				Log into <strong>atlas.ai.umich.edu</strong>, click <strong>Copy Export Script</strong>,
				paste in DevTools Console to download <code>atlas_{selectedProgram}.json</code>, then import
				below (stays private in your browser):
			</div>
		{/if}
		<div class="atlas-import-row">
			<button class="mini-btn" onclick={onCopyAtlasExportScript}>Copy Export Script</button>
			<button class="mini-btn" onclick={onTriggerAtlasImport}>Import Atlas JSON</button>
			{#if Object.keys(atlasOverrides).length > 0}
				<button class="link-btn" onclick={onClearAtlasOverrides}>
					Clear ({Object.keys(atlasOverrides).length})
				</button>
			{/if}
			{#if atlasImportMessage}
				<span class="tiny muted">{atlasImportMessage}</span>
			{/if}
		</div>
	</div>

	{#if inspectedCourse.description || drawerAtlas?.description}
		<div class="drawer-block">
			<h4>Description</h4>
			<p>{inspectedCourse.description || drawerAtlas?.description}</p>
		</div>
	{/if}

	<div class="drawer-block">
		<h4>
			Enforced Prerequisites
			{#if prereqDiff.hasBoth && !prereqDiff.differs}
				<span class="verified-pill" title="Matches UMich Atlas (MPathways live)">✓ Verified</span>
			{/if}
		</h4>
		{#if !inspectedCourse.enforced_text && !drawerAtlas?.enforced_raw && (inspectedCourse.prereq_flag === 'enforced' || inspectedCourse.prereq_flag === 'both')}
			<div class="prereq-flag-callout">
				<strong>Enforced prerequisites exist</strong> per UMich Registrar, but the public SoC API
				does not expose course prerequisite text for {inspectedCourse.school || 'non-Engineering'} courses.
				Import from Atlas or verify in Wolverine Access.
			</div>
		{:else}
			<p class="mono small">
				{inspectedCourse.enforced_text || drawerAtlas?.enforced_raw || 'None'}
			</p>
			{#if (inspectedCourse.enforced_raw && inspectedCourse.enforced_raw !== 'None') || drawerAtlas?.enforced_raw}
				<p class="muted tiny">
					Catalog: {inspectedCourse.enforced_raw || drawerAtlas?.enforced_raw}
				</p>
			{:else if inspectedCourse.school && inspectedCourse.school !== 'ENG' && !inspectedCourse.enforced_text}
				<p class="muted tiny">
					Public prerequisites aren't included in UMich's SoC API for {inspectedCourse.school} courses.
					Add Custom Prerequisite Links below or import from Atlas.
				</p>
			{/if}
		{/if}
		{#if prereqDiff.differs && drawerAtlas?.enforced_raw}
			<div class="prereq-diff-callout">
				<div class="prereq-diff-head mono">⚠ Atlas / MPathways differs from Bulletin</div>
				<p class="mono tiny">{drawerAtlas.enforced_raw}</p>
				{#if prereqDiff.onlyInAtlas.length > 0 || prereqDiff.onlyInBulletin.length > 0}
					<div class="tiny muted">
						{#if prereqDiff.onlyInAtlas.length > 0}
							<span>Atlas adds: <strong>{prereqDiff.onlyInAtlas.join(', ')}</strong></span>
						{/if}
						{#if prereqDiff.onlyInAtlas.length > 0 && prereqDiff.onlyInBulletin.length > 0}
							<span> · </span>
						{/if}
						{#if prereqDiff.onlyInBulletin.length > 0}
							<span>Bulletin only: <strong>{prereqDiff.onlyInBulletin.join(', ')}</strong></span>
						{/if}
					</div>
				{/if}
			</div>
		{/if}
	</div>

	<div class="drawer-block">
		<h4>Advisory Prerequisites</h4>
		<p class="mono small">
			{inspectedCourse.advisory_text || drawerAtlas?.advisory_raw || 'None'}
		</p>
	</div>

	<div class="drawer-block custom-prereq-box">
		<h4>Custom Prerequisite Links</h4>
		{#if userLinks.length > 0}
			<div class="chip-wrap">
				{#each userLinks as link, idx}
					<span class="chip">
						<span class="chip-label">
							{link.code} ({link.kind === 'advisory' ? 'adv' : 'enf'}{link.coreq ? ', co-req' : ''})
						</span>
						<button
							class="chip-x"
							onclick={() => onRemoveCustomPrereqLink(inspectedCourse.code, idx)}
						>
							×
						</button>
					</span>
				{/each}
			</div>
		{/if}
		<div class="custom-prereq-form">
			<input
				class="search-input"
				type="text"
				placeholder="Add prereq (e.g. PSYCH 111)"
				bind:value={newPrereqCode}
				onkeydown={(e) => {
					if (e.key === 'Enter') onAddCustomPrereqLink(inspectedCourse.code);
				}}
			/>
			<div class="custom-prereq-controls">
				<select class="mini-select" bind:value={newPrereqKind}>
					<option value="enforced">Enforced</option>
					<option value="advisory">Advisory</option>
				</select>
				<label class="tiny-check">
					<input type="checkbox" bind:checked={newPrereqCoreq} />
					co-req
				</label>
				<button class="mini-btn" onclick={() => onAddCustomPrereqLink(inspectedCourse.code)}>
					+ Link
				</button>
			</div>
		</div>
	</div>

	{#if inspectedCourse.standing_note}
		<div class="drawer-block">
			<h4>Standing Requirement</h4>
			<p class="mono small">{inspectedCourse.standing_note}</p>
		</div>
	{/if}

	<div class="drawer-block unlocks-panel">
		<div class="provenance-head">
			<h4>Unlocks in Track</h4>
			{#if activeProgram && activeProgram.tracks.length > 0}
				<select
					class="mini-select unlock-track-select"
					aria-label="Inspect unlocks for track"
					value={drawerUnlockTrack || selectedTrack}
					onchange={(e) => {
						const nextTk = (e.target as HTMLSelectElement).value;
						onInspectCourse(inspectedCourse.code, nextTk);
					}}
				>
					{#each activeProgram.tracks as trk}
						<option value={trk.key}>{trk.label}</option>
					{/each}
				</select>
			{/if}
		</div>

		{#if inspectedUnlocks}
			{@const trackTotal =
				inspectedUnlocks.in_track_direct.length + inspectedUnlocks.in_track_transitive.length}
			{#if trackTotal > 0}
				{#if inspectedUnlocks.in_track_direct.length > 0}
					<div class="unlock-sublabel tiny muted">
						Direct in {inspectedUnlocks.track_label ?? 'Track'} ({inspectedUnlocks.in_track_direct.length})
					</div>
					<div class="unlock-entry-list">
						{#each inspectedUnlocks.in_track_direct as u}
							<button
								class="unlock-entry-btn"
								onclick={() => onInspectCourse(u.code)}
								title={u.title || u.code}
							>
								<span class="mono bold unlock-entry-code">{u.code}</span>
								{#if u.title}
									<span class="unlock-entry-title">{u.title}</span>
								{/if}
								<span class="unlock-entry-tags mono">
									{#if u.kind === 'advisory'}
										<span class="unlock-tag adv">adv</span>
									{:else if u.coreq}
										<span class="unlock-tag coreq">co-req</span>
									{:else}
										<span class="unlock-tag enf">enf</span>
									{/if}
								</span>
							</button>
						{/each}
					</div>
				{/if}

				{#if inspectedUnlocks.in_track_transitive.length > 0}
					<div class="unlock-sublabel tiny muted">
						Downstream / Indirect in {inspectedUnlocks.track_label ?? 'Track'} ({inspectedUnlocks.in_track_transitive.length})
					</div>
					<div class="unlock-entry-list">
						{#each inspectedUnlocks.in_track_transitive as u}
							<button
								class="unlock-entry-btn indirect"
								onclick={() => onInspectCourse(u.code)}
								title={u.title || u.code}
							>
								<span class="mono bold unlock-entry-code">{u.code}</span>
								{#if u.title}
									<span class="unlock-entry-title">{u.title}</span>
								{/if}
								{#if u.via && u.via.length > 0}
									<span class="unlock-tag via mono">via {u.via.join(' → ')}</span>
								{/if}
							</button>
						{/each}
					</div>
				{/if}
			{:else}
				<p class="muted tiny">
					Does not unlock any courses in {inspectedUnlocks.track_label ?? 'this track'} (terminal / standalone
					here).
				</p>
			{/if}

			{#if inspectedUnlocks.in_major_direct.length > 0}
				<div class="unlock-sublabel tiny muted">
					Other Direct Unlocks in {activeProgram?.name ?? 'Major'} ({inspectedUnlocks.in_major_direct.length})
				</div>
				<div class="chip-wrap">
					{#each inspectedUnlocks.in_major_direct as u}
						<button
							class="unlock-chip mono"
							onclick={() => onInspectCourse(u.code)}
							title="{u.title || u.code} ({u.kind})"
						>
							{u.code}{#if u.kind === 'advisory'} <span class="muted">adv</span>{/if}
						</button>
					{/each}
				</div>
			{/if}

			{#if inspectedUnlocks.other_direct.length > 0}
				<details class="other-unlocks-details">
					<summary class="tiny muted mono">
						Other UMich catalog unlocks ({inspectedUnlocks.other_direct.length})
					</summary>
					<div class="chip-wrap" style="margin-top: 0.35rem;">
						{#each inspectedUnlocks.other_direct as ucode}
							<button class="unlock-chip mono" onclick={() => onInspectCourse(ucode)}>
								{ucode}
							</button>
						{/each}
					</div>
				</details>
			{/if}
		{:else if inspectedCourse.unlocks.length > 0}
			<div class="chip-wrap">
				{#each inspectedCourse.unlocks as ucode}
					<button class="unlock-chip mono" onclick={() => onInspectCourse(ucode)}>
						{ucode}
					</button>
				{/each}
			</div>
		{:else}
			<p class="muted small">No downstream courses in synced catalog.</p>
		{/if}
	</div>

	{#if loadingDetail}
		<div class="muted tiny">Refreshing…</div>
	{/if}
</aside>
