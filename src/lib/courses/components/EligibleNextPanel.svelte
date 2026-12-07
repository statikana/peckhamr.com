<script lang="ts">
	import type {
		BootstrapResponse,
		EligibleNextCourse,
		FlowchartMode,
		FlowchartResponse,
		ImportanceScore,
		ProgramDefinition
	} from '../types.ts';

	export interface EligibleNextGroup {
		key: string;
		title: string;
		hint: string;
		items: EligibleNextCourse[];
	}

	let {
		bootstrap,
		flowchart,
		activeProgram,
		selectedProgram,
		inProgressCourses,
		visibleEligibleNext,
		eligibleNextGroups,
		hiddenOptionalCount,
		inspectedCourseCode = null,
		mode = $bindable<FlowchartMode>('track'),
		nextTermFilter = $bindable(''),
		hideSatisfiedAndAdvisory = $bindable(false),
		expandedEligibleList = $bindable(true),
		formatImportanceTooltip,
		onInspectCourse
	}: {
		bootstrap: BootstrapResponse | null;
		flowchart: FlowchartResponse;
		activeProgram: ProgramDefinition | null;
		selectedProgram: string;
		inProgressCourses: string[];
		visibleEligibleNext: EligibleNextCourse[];
		eligibleNextGroups: EligibleNextGroup[];
		hiddenOptionalCount: number;
		inspectedCourseCode?: string | null;
		mode: FlowchartMode;
		nextTermFilter: string;
		hideSatisfiedAndAdvisory: boolean;
		expandedEligibleList: boolean;
		formatImportanceTooltip: (imp: ImportanceScore) => string;
		onInspectCourse: (code: string) => void;
	} = $props();

	function atlasCourseUrl(code: string): string {
		return `https://atlas.ai.umich.edu/courses/${encodeURIComponent(code.replace(/\s+/g, ''))}/`;
	}
</script>

<div class="eligible-strip" class:expanded={expandedEligibleList}>
	<div class="eligible-strip-head">
		<div class="eligible-strip-title">
			<strong>
				Eligible Next Semester ({visibleEligibleNext.length}{#if hideSatisfiedAndAdvisory && hiddenOptionalCount > 0}
					of {flowchart.eligible_next.length}{/if})
			</strong>
			<span class="muted tiny">
				Assuming {inProgressCourses.length} in-progress
				{inProgressCourses.length === 1 ? 'class passes' : 'classes pass'} · click any card for full
				catalog details
			</span>
		</div>
		<div class="eligible-strip-controls">
			<button class="mini-btn" class:active={mode === 'track'} onclick={() => (mode = 'track')}>
				Track
			</button>
			<button class="mini-btn" class:active={mode === 'full'} onclick={() => (mode = 'full')}>
				Full Major
			</button>
			{#if bootstrap && bootstrap.terms.length > 0}
				<span class="sep">|</span>
				<button
					class="mini-btn"
					class:active={nextTermFilter === ''}
					onclick={() => (nextTermFilter = '')}
				>
					All Terms
				</button>
				{#each bootstrap.terms as t}
					<button
						class="mini-btn"
						class:active={nextTermFilter === t.badge}
						onclick={() => (nextTermFilter = t.badge)}
					>
						{t.badge}
					</button>
				{/each}
			{/if}
			{#if hiddenOptionalCount > 0}
				<span class="sep">|</span>
				<label class="tiny-check eligible-filter-check">
					<input type="checkbox" bind:checked={hideSatisfiedAndAdvisory} />
					<span>Hide satisfied/advisory ({hiddenOptionalCount})</span>
				</label>
			{/if}
			<button
				class="mini-btn"
				class:active={!expandedEligibleList}
				onclick={() => (expandedEligibleList = !expandedEligibleList)}
				title="Show or hide the trimmed prerequisite graph below the list"
			>
				{expandedEligibleList ? 'Show Graph' : 'Hide Graph'}
			</button>
		</div>
	</div>
	{#if eligibleNextGroups.length > 0}
		<div class="eligible-groups">
			{#each eligibleNextGroups as group}
				<div class="eligible-group">
					<div class="eligible-group-head">
						<span class="necessity-dot nec-{group.key}"></span>
						<strong class="eligible-group-title">{group.title} ({group.items.length})</strong>
						<span class="muted tiny">{group.hint}</span>
					</div>
					<div class="eligible-cards">
						{#each group.items as item}
							{@const atlasMajorPct = item.atlas_stats?.major_take_pct?.[selectedProgram]}
							<div
								class="eligible-card nec-border-{item.necessity}"
								class:selected={inspectedCourseCode === item.code}
							>
								<button class="eligible-card-hit" onclick={() => onInspectCourse(item.code)}>
									<div class="eligible-card-top">
										<div class="eligible-card-id">
											<span class="mono bold card-code">{item.code}</span>
											{#if item.title}
												<span class="card-title">{item.title}</span>
											{/if}
										</div>
										<div class="eligible-card-badges">
											{#if item.importance}
												<span
													class="imp-pill imp-{item.importance.tier}"
													title={formatImportanceTooltip(item.importance)}
												>
													{item.importance.score}/100 · {item.importance.tier_label}
												</span>
											{/if}
											{#if item.credits}
												<span class="meta-pill mono">{item.credits} cr</span>
											{/if}
											{#if item.offered_terms.length > 0}
												<span class="meta-pill mono">{item.offered_terms.join(' · ')}</span>
											{/if}
											{#if item.is_mde}
												<span class="mde-pill">{activeProgram?.capstone_badge ?? '★'}</span>
											{/if}
											{#if item.status === 'eligible_with_coreq'}
												<span class="coreq-pill">co-req: {item.needed_coreqs.join(', ')}</span>
											{/if}
										</div>
									</div>
									<div class="reason-list">
										{#each item.reasons as r}
											<div class="reason-row">
												<span
													class="reason-badge reason-{r.kind}"
													class:reason-satisfied={r.satisfied === true}
												>
													{r.badge}
												</span>
												<span class="reason-text">
													{r.detail}
													{#if r.min_grade}
														<span class="reason-meta mono">[Min {r.min_grade}]</span>
													{/if}
													{#if r.rollover_note}
														<span class="reason-rollover">↳ {r.rollover_note}</span>
													{/if}
												</span>
											</div>
										{/each}
									</div>
									{#if item.unlocks_in_track && (item.unlocks_in_track.direct.length > 0 || item.unlocks_in_track.transitive.length > 0)}
										<div class="card-track-unlocks">
											<span class="reason-badge reason-track">
												Unlocks in {item.unlocks_in_track.track_label?.replace(/\s+Track$/i, '') ??
													'Track'}
											</span>
											<span class="reason-text mono tiny">
												{#if item.unlocks_in_track.direct.length > 0}
													{item.unlocks_in_track.direct
														.map(
															(u) =>
																`${u.code}${u.kind === 'advisory' ? ' (adv)' : u.coreq ? ' (co-req)' : ''}`
														)
														.join(', ')}
												{/if}
												{#if item.unlocks_in_track.transitive.length > 0}
													{#if item.unlocks_in_track.direct.length > 0}
														{' · '}
													{/if}
													<span class="muted">
														indirect:
														{item.unlocks_in_track.transitive
															.map((u) => `${u.code} (via ${u.via?.join('→')})`)
															.join(', ')}
													</span>
												{/if}
											</span>
										</div>
									{/if}
								</button>
								<div class="eligible-card-foot mono">
									<div class="card-stats-row">
										{#if item.enrollment_capacity && item.enrollment_capacity > 0}
											<span
												class="stat-tag"
												title="Official UMich Schedule of Classes lecture capacity"
											>
												{item.enrollment_capacity} seats/term
											</span>
										{/if}
										{#if item.wait_total && item.wait_total > 0}
											<span class="stat-tag warn">{item.wait_total} waitlisted</span>
										{/if}
										{#if item.atlas_stats?.median_grade}
											<span class="stat-tag atlas-tag">Median {item.atlas_stats.median_grade}</span>
										{/if}
										{#if typeof item.atlas_stats?.workload_pct === 'number'}
											<span class="stat-tag atlas-tag">
												Workload {item.atlas_stats.workload_pct}%
											</span>
										{/if}
										{#if typeof atlasMajorPct === 'number'}
											<span class="stat-tag atlas-tag">
												{atlasMajorPct}% of {selectedProgram.toUpperCase()}
											</span>
										{/if}
									</div>
									<a
										class="atlas-link"
										href={atlasCourseUrl(item.code)}
										target="_blank"
										rel="noopener noreferrer"
										title="Open {item.code} profile on UMich Atlas (grades, workload, evaluations)"
									>
										Atlas ↗
									</a>
								</div>
							</div>
						{/each}
					</div>
				</div>
			{/each}
		</div>
	{:else}
		<div class="muted tiny">
			No remaining eligible courses match this filter{nextTermFilter ? ` for ${nextTermFilter}` : ''}.
		</div>
	{/if}
</div>
