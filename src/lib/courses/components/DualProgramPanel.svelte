<script lang="ts">
	import { onMount } from 'svelte';
	import type {
		DualProgramEvaluation,
		ProgramDefinition,
		SecondaryProgramDefinition
	} from '../types.ts';
	import type { WhatIfMajorSummary } from '../whatIf.ts';

	let {
		primaryProgram,
		allMajors,
		secondarySelection = $bindable<{
			type: 'major' | 'minor' | 'supplemental_studies';
			key: string;
		} | null>(null),
		completedCourses,
		inProgressCourses,
		plannedCourses,
		apiPath,
		onInspectCourse,
		onSendToRoadmap,
		onSwitchPrimaryMajor,
		onPersist
	}: {
		primaryProgram: ProgramDefinition | null;
		allMajors: ProgramDefinition[];
		secondarySelection: { type: 'major' | 'minor' | 'supplemental_studies'; key: string } | null;
		completedCourses: string[];
		inProgressCourses: string[];
		plannedCourses: string[];
		apiPath: (path: string) => string;
		onInspectCourse: (code: string) => void;
		onSendToRoadmap: (courses: string[]) => void;
		onSwitchPrimaryMajor?: (programKey: string) => void;
		onPersist: () => void;
	} = $props();

	let panelMode = $state<'pair' | 'whatif'>('pair');
	let secondaryCatalog = $state<SecondaryProgramDefinition[]>([]);
	let loadingCatalog = $state(true);
	let evaluation = $state<DualProgramEvaluation | null>(null);
	let evaluating = $state(false);
	let whatIfMajors = $state<WhatIfMajorSummary[]>([]);
	let loadingWhatIf = $state(false);
	let errorMsg = $state('');
	let filterKind = $state<'all' | 'minor' | 'supplemental_studies' | 'major'>('all');

	const minors = $derived(secondaryCatalog.filter((s) => s.kind === 'minor'));
	const supplementals = $derived(secondaryCatalog.filter((s) => s.kind === 'supplemental_studies'));
	const otherMajors = $derived(
		allMajors.filter((m) => m.key !== 'custom' && m.key !== primaryProgram?.key)
	);

	const activeSecondaryDef = $derived.by(() => {
		if (!secondarySelection || secondarySelection.type === 'major') return null;
		return secondaryCatalog.find((s) => s.key === secondarySelection?.key) ?? null;
	});

	onMount(async () => {
		try {
			const res = await fetch(apiPath('/api/dual'));
			if (res.ok) {
				const data = (await res.json()) as { programs?: SecondaryProgramDefinition[] };
				secondaryCatalog = data.programs ?? [];
			}
		} catch {
			errorMsg = 'Could not load UMich Minors & Supplemental Studies catalog.';
		} finally {
			loadingCatalog = false;
		}
	});

	let evalSeq = 0;

	$effect(() => {
		const primaryKey = primaryProgram?.key;
		const sel = secondarySelection;
		const sig = JSON.stringify({
			p: primaryKey,
			sel,
			c: completedCourses,
			ip: inProgressCourses,
			pl: plannedCourses
		});
		void sig;

		if (!primaryKey || !sel) {
			evaluation = null;
			return;
		}

		const seq = ++evalSeq;
		evaluating = true;
		errorMsg = '';

		void (async () => {
			try {
				const res = await fetch(apiPath('/api/dual'), {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({
						primary_key: primaryKey,
						secondary_type: sel.type,
						secondary_key: sel.key,
						completed: completedCourses,
						in_progress: inProgressCourses,
						planned: plannedCourses
					})
				});
				if (!res.ok) throw new Error(`Evaluation failed (${res.status})`);
				const data = (await res.json()) as DualProgramEvaluation;
				if (seq === evalSeq) evaluation = data;
			} catch (err) {
				if (seq === evalSeq) {
					errorMsg = err instanceof Error ? err.message : 'Dual program evaluation error';
				}
			} finally {
				if (seq === evalSeq) evaluating = false;
			}
		})();
	});

	function selectSecondary(type: 'major' | 'minor' | 'supplemental_studies', key: string) {
		secondarySelection = { type, key };
		onPersist();
	}

	function clearSecondary() {
		secondarySelection = null;
		evaluation = null;
		onPersist();
	}

	$effect(() => {
		if (panelMode !== 'whatif') return;
		const sig = JSON.stringify({ c: completedCourses, ip: inProgressCourses });
		void sig;
		loadingWhatIf = true;
		void (async () => {
			try {
				const res = await fetch(apiPath('/api/whatif'), {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({
						action: 'majors',
						completed: completedCourses,
						in_progress: inProgressCourses
					})
				});
				if (res.ok) {
					const data = (await res.json()) as { majors?: WhatIfMajorSummary[] };
					whatIfMajors = data.majors ?? [];
				}
			} catch {
				// ignore
			} finally {
				loadingWhatIf = false;
			}
		})();
	});
</script>

<section class="dual-shell">
	<div class="dual-head">
		<div>
			<h2>Dual Major, Minor &amp; What-If Major Comparison</h2>
			<p class="dual-sub">
				Pair <strong>{primaryProgram?.name ?? 'your primary major'}</strong> with 13 verified U-M minors,
				3 CoE Supplemental Studies, or a second major — or compare your progress across all 22 U-M degrees at once.
			</p>
		</div>
		<div class="mode-switch-row">
			<button
				type="button"
				class="tab-pill"
				class:active={panelMode === 'pair'}
				onclick={() => (panelMode = 'pair')}
			>
				Dual / Minor / Supplemental
			</button>
			<button
				type="button"
				class="tab-pill"
				class:active={panelMode === 'whatif'}
				onclick={() => (panelMode = 'whatif')}
			>
				⚡ What-If: All 22 Majors
			</button>
			{#if panelMode === 'pair' && secondarySelection}
				<button type="button" class="dual-btn ghost" onclick={clearSecondary}>
					Clear Secondary
				</button>
			{/if}
		</div>
	</div>

	{#if panelMode === 'whatif'}
		<div class="whatif-panel">
			{#if loadingWhatIf}
				<div class="muted-msg">Evaluating your completed &amp; in-progress courses against all 22 UMich majors…</div>
			{:else}
				<div class="whatif-grid">
					{#each whatIfMajors as m (m.key)}
						{@const isCurrent = primaryProgram?.key === m.key}
						<div class="whatif-card" class:current={isCurrent}>
							<div class="whatif-top">
								<div>
									<strong>{m.name}</strong>
									<div class="cred-meta mono">{m.school} · {m.total_credits} cr · {m.track_count} tracks</div>
								</div>
								<span class="whatif-pct mono">{m.completion_pct}%</span>
							</div>
							<div class="whatif-bar">
								<div class="whatif-fill" style="width: {m.completion_pct}%"></div>
							</div>
							<div class="whatif-stats mono">
								<span>{m.rules_satisfied}/{m.rules_total} rules met</span>
								<span>· {m.matched_courses.length} matched ({m.matched_credits} cr)</span>
							</div>
							{#if m.missing_core_courses.length > 0}
								<div class="whatif-missing">
									<span class="tiny-lbl">Key remaining core:</span>
									<div class="chip-row">
										{#each m.missing_core_courses.slice(0, 5) as code}
											<button type="button" class="course-pill mono" onclick={() => onInspectCourse(code)}>
												{code}
											</button>
										{/each}
									</div>
								</div>
							{/if}
							<div class="whatif-actions">
								{#if isCurrent}
									<span class="current-tag mono">Active Primary Major</span>
								{:else}
									{#if onSwitchPrimaryMajor}
										<button type="button" class="dual-btn" onclick={() => onSwitchPrimaryMajor(m.key)}>
											Switch Primary
										</button>
									{/if}
									<button
										type="button"
										class="dual-btn primary"
										onclick={() => {
											selectSecondary('major', m.key);
											panelMode = 'pair';
										}}
									>
										Pair as Dual →
									</button>
								{/if}
							</div>
						</div>
					{/each}
				</div>
			{/if}
		</div>
	{:else}

	<!-- Selector Bar / Quick Picker -->
	<div class="dual-picker-card">
		<div class="picker-tabs">
			<button type="button" class="tab-pill" class:active={filterKind === 'all'} onclick={() => (filterKind = 'all')}>
				All ({minors.length + supplementals.length + otherMajors.length})
			</button>
			<button type="button" class="tab-pill" class:active={filterKind === 'minor'} onclick={() => (filterKind = 'minor')}>
				Minors ({minors.length})
			</button>
			<button type="button" class="tab-pill" class:active={filterKind === 'supplemental_studies'} onclick={() => (filterKind = 'supplemental_studies')}>
				CoE Supplemental Studies ({supplementals.length})
			</button>
			<button type="button" class="tab-pill" class:active={filterKind === 'major'} onclick={() => (filterKind = 'major')}>
				Dual Major ({otherMajors.length})
			</button>
		</div>

		{#if loadingCatalog}
			<div class="muted-msg">Loading official UMich minors &amp; supplemental studies…</div>
		{:else}
			<div class="picker-grid">
				{#if filterKind === 'all' || filterKind === 'minor'}
					{#each minors as m (m.key)}
						{@const excluded = primaryProgram ? m.excluded_majors.includes(primaryProgram.key) : false}
						<button
							type="button"
							class="cred-chip"
							class:selected={secondarySelection?.type === 'minor' && secondarySelection.key === m.key}
							class:excluded={excluded}
							onclick={() => selectSecondary('minor', m.key)}
						>
							<span class="cred-name">{m.name}</span>
							<span class="cred-meta mono">
								{m.min_credits} cr · {m.school}{excluded ? ' · Ineligible' : ''}
							</span>
						</button>
					{/each}
				{/if}

				{#if filterKind === 'all' || filterKind === 'supplemental_studies'}
					{#each supplementals as s (s.key)}
						<button
							type="button"
							class="cred-chip supp"
							class:selected={secondarySelection?.type === 'supplemental_studies' && secondarySelection.key === s.key}
							onclick={() => selectSecondary('supplemental_studies', s.key)}
						>
							<span class="cred-name">{s.name}</span>
							<span class="cred-meta mono">{s.min_credits} cr · Supplemental Studies</span>
						</button>
					{/each}
				{/if}

				{#if filterKind === 'all' || filterKind === 'major'}
					{#each otherMajors as maj (maj.key)}
						<button
							type="button"
							class="cred-chip major"
							class:selected={secondarySelection?.type === 'major' && secondarySelection.key === maj.key}
							onclick={() => selectSecondary('major', maj.key)}
						>
							<span class="cred-name">{maj.name}</span>
							<span class="cred-meta mono">{maj.total_credits} cr · {maj.school}</span>
						</button>
					{/each}
				{/if}
			</div>
		{/if}
	</div>

	{#if errorMsg}
		<div class="dual-alert error">{errorMsg}</div>
	{/if}

	{#if evaluating}
		<div class="muted-msg">Evaluating overlap, cross-listings &amp; U-M double-counting policies…</div>
	{:else if evaluation}
		<!-- Policy Notices -->
		{#if evaluation.policies.length > 0}
			<div class="policy-stack">
				{#each evaluation.policies as pol}
					<div class="policy-card {pol.severity}">
						<div class="policy-top">
							<span class="policy-badge mono">{pol.severity.toUpperCase()}</span>
							<strong>{pol.title}</strong>
						</div>
						<p>{pol.detail}</p>
					</div>
				{/each}
			</div>
		{/if}

		<!-- KPI Summary Strip -->
		<div class="dual-kpis">
			<div class="kpi-box">
				<span class="kpi-lbl">Secondary Progress</span>
				<span class="kpi-val mono">
					{evaluation.secondary_completed_credits} / {evaluation.secondary_min_credits} cr
				</span>
				<span class="kpi-sub">
					+{evaluation.secondary_in_progress_credits} IP · +{evaluation.secondary_planned_credits} planned
				</span>
			</div>
			<div class="kpi-box">
				<span class="kpi-lbl">Net Additional Credits</span>
				<span class="kpi-val mono">~{evaluation.estimated_extra_credits} cr</span>
				<span class="kpi-sub">{evaluation.additional_courses_needed.length} remaining course(s)</span>
			</div>
			<div class="kpi-box">
				<span class="kpi-lbl">Double-Counted Courses</span>
				<span class="kpi-val mono">
					{evaluation.active_shared_courses.length}{evaluation.max_shared_allowed !== null ? ` / ${evaluation.max_shared_allowed} max` : ''}
				</span>
				<span class="kpi-sub">
					{evaluation.overlapping_courses.length} catalog overlap · {evaluation.shared_prerequisites.length} shared prereqs
				</span>
			</div>
			<div class="kpi-box action-box">
				<span class="kpi-lbl">Roadmap Integration</span>
				<button
					type="button"
					class="dual-btn primary"
					disabled={evaluation.additional_courses_needed.length === 0}
					onclick={() => onSendToRoadmap(evaluation!.additional_courses_needed)}
				>
					+ Add {evaluation.additional_courses_needed.length} Remaining to Roadmap →
				</button>
				<span class="kpi-sub">Schedules remaining courses in 4-Yr Planner</span>
			</div>
		</div>

		<!-- Shared / Overlapping Courses Matrix -->
		{#if evaluation.overlapping_courses.length > 0 || evaluation.shared_prerequisites.length > 0}
			<div class="overlap-panel">
				<h3>Course Overlap &amp; Shared Prerequisites</h3>
				{#if evaluation.active_shared_courses.length > 0}
					<div class="chip-group">
						<span class="group-lbl">Currently shared (done / IP / planned):</span>
						<div class="chip-row">
							{#each evaluation.active_shared_courses as code}
								<button type="button" class="course-pill shared mono" onclick={() => onInspectCourse(code)}>
									{code}
								</button>
							{/each}
						</div>
					</div>
				{/if}
				{#if evaluation.overlapping_courses.length > 0}
					<div class="chip-group">
						<span class="group-lbl">All overlapping requirement courses between both programs:</span>
						<div class="chip-row">
							{#each evaluation.overlapping_courses as code}
								<button type="button" class="course-pill mono" onclick={() => onInspectCourse(code)}>
									{code}
								</button>
							{/each}
						</div>
					</div>
				{/if}
				{#if evaluation.shared_prerequisites.length > 0}
					<div class="chip-group">
						<span class="group-lbl">Shared prerequisites:</span>
						<div class="chip-row">
							{#each evaluation.shared_prerequisites as code}
								<button type="button" class="course-pill prereq mono" onclick={() => onInspectCourse(code)}>
									{code}
								</button>
							{/each}
						</div>
					</div>
				{/if}
			</div>
		{/if}

		<!-- Secondary Requirement Rules Breakdown -->
		<div class="rules-grid">
			{#each evaluation.secondary_rules as rule, rIdx (rule.id)}
				{@const defRule = activeSecondaryDef?.requirement_rules[rIdx]}
				<div class="rule-card" class:satisfied={rule.satisfied_now} class:projected={!rule.satisfied_now && rule.satisfied_projected}>
					<div class="rule-top">
						<strong>{rule.label}</strong>
						<span class="rule-status mono" class:ok={rule.satisfied_now}>
							{rule.satisfied_now ? '✓ ' : ''}{rule.status_text}
						</span>
					</div>
					{#if defRule?.note}
						<p class="rule-note">{defRule.note}</p>
					{/if}
					{#if defRule?.courses}
						<div class="chip-row">
							{#each defRule.courses as code}
								{@const isDone = rule.completed_courses.includes(code)}
								{@const isIp = rule.in_progress_courses.includes(code)}
								{@const isShared = evaluation.overlapping_courses.includes(code)}
								<button
									type="button"
									class="course-pill mono"
									class:done={isDone}
									class:ip={isIp}
									class:shared={isShared && !isDone}
									onclick={() => onInspectCourse(code)}
								>
									{isDone ? '✓ ' : isIp ? '◔ ' : ''}{code}
								</button>
							{/each}
						</div>
					{/if}
				</div>
			{/each}
		</div>

		{#if activeSecondaryDef}
			<div class="source-footer">
				<span class="mono">Source: {activeSecondaryDef.official_source}</span>
				<ul>
					{#each activeSecondaryDef.policy_notes as note}
						<li>{note}</li>
					{/each}
				</ul>
			</div>
		{/if}
	{/if}
	{/if}
</section>

<style>
	.dual-shell {
		padding: 1.15rem 1.35rem 2.5rem;
		max-width: 1320px;
		margin: 0 auto;
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}

	.dual-head {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: flex-start;
		gap: 0.8rem;
	}

	.dual-head h2 {
		margin: 0 0 0.25rem;
		font-size: 1.18rem;
		color: var(--mp-text);
	}

	.dual-sub {
		margin: 0;
		font-size: 0.82rem;
		color: var(--mp-text-muted);
		max-width: 740px;
	}

	.dual-picker-card {
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border);
		border-radius: var(--r-md);
		padding: 0.8rem;
		display: flex;
		flex-direction: column;
		gap: 0.7rem;
	}

	.picker-tabs {
		display: flex;
		flex-wrap: wrap;
		gap: 0.35rem;
	}

	.tab-pill {
		padding: 0.3rem 0.65rem;
		border-radius: 99px;
		border: 1px solid var(--mp-border);
		background: var(--mp-bg-subtle);
		color: var(--mp-text-muted);
		font-size: 0.76rem;
		font-weight: 600;
		cursor: pointer;
	}

	.tab-pill.active {
		border-color: var(--mp-cyan);
		background: color-mix(in srgb, var(--mp-cyan) 15%, var(--mp-bg-elevated));
		color: var(--mp-text);
	}

	.picker-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(225px, 1fr));
		gap: 0.45rem;
		max-height: 245px;
		overflow-y: auto;
		padding-right: 0.2rem;
	}

	.cred-chip {
		text-align: left;
		padding: 0.5rem 0.65rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border);
		background: var(--mp-bg-subtle);
		color: var(--mp-text);
		cursor: pointer;
		display: flex;
		flex-direction: column;
		gap: 0.18rem;
	}

	.cred-chip:hover {
		border-color: var(--mp-cyan);
	}

	.cred-chip.selected {
		border-color: var(--mp-cyan);
		background: color-mix(in srgb, var(--mp-cyan) 14%, var(--mp-bg-elevated));
	}

	.cred-chip.excluded {
		opacity: 0.68;
		border-style: dashed;
	}

	.cred-name {
		font-size: 0.8rem;
		font-weight: 600;
	}

	.cred-meta {
		font-size: 0.69rem;
		color: var(--mp-text-faint);
	}

	.policy-stack {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}

	.policy-card {
		border-radius: var(--r-md);
		padding: 0.65rem 0.85rem;
		border: 1px solid var(--mp-border);
		background: var(--mp-bg-elevated);
	}

	.policy-card.error {
		border-color: var(--mp-red);
		background: color-mix(in srgb, var(--mp-red) 10%, var(--mp-bg-elevated));
	}

	.policy-card.warning {
		border-color: var(--mp-orange);
		background: color-mix(in srgb, var(--mp-orange) 10%, var(--mp-bg-elevated));
	}

	.policy-card.info {
		border-color: color-mix(in srgb, var(--mp-cyan) 50%, var(--mp-border));
	}

	.policy-top {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		font-size: 0.84rem;
		color: var(--mp-text);
	}

	.policy-badge {
		font-size: 0.65rem;
		font-weight: 700;
		padding: 0.08rem 0.36rem;
		border-radius: 6px;
		background: var(--mp-bg-subtle);
	}

	.policy-card.error .policy-badge {
		color: var(--mp-red);
	}

	.policy-card.warning .policy-badge {
		color: var(--mp-orange);
	}

	.policy-card.info .policy-badge {
		color: var(--mp-cyan);
	}

	.policy-card p {
		margin: 0.3rem 0 0;
		font-size: 0.78rem;
		color: var(--mp-text-muted);
		line-height: 1.45;
	}

	.dual-kpis {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(215px, 1fr));
		gap: 0.75rem;
	}

	.kpi-box {
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border);
		border-radius: var(--r-md);
		padding: 0.7rem 0.85rem;
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
	}

	.kpi-lbl {
		font-size: 0.69rem;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--mp-text-faint);
		font-weight: 600;
	}

	.kpi-val {
		font-size: 1.08rem;
		font-weight: 700;
		color: var(--mp-text);
	}

	.kpi-sub {
		font-size: 0.74rem;
		color: var(--mp-text-muted);
	}

	.dual-btn {
		padding: 0.4rem 0.72rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg-elevated);
		color: var(--mp-text);
		font-size: 0.78rem;
		font-weight: 600;
		cursor: pointer;
	}

	.dual-btn.primary {
		background: var(--mp-cyan);
		border-color: var(--mp-cyan);
		color: #0f172a;
	}

	.dual-btn:disabled {
		opacity: 0.45;
		cursor: default;
	}

	.overlap-panel {
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border);
		border-radius: var(--r-md);
		padding: 0.85rem 1rem;
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
	}

	.overlap-panel h3 {
		margin: 0;
		font-size: 0.88rem;
		color: var(--mp-text);
	}

	.chip-group {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
	}

	.group-lbl {
		font-size: 0.75rem;
		color: var(--mp-text-muted);
	}

	.chip-row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.35rem;
	}

	.course-pill {
		padding: 0.22rem 0.5rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg-subtle);
		color: var(--mp-text);
		font-size: 0.73rem;
		cursor: pointer;
	}

	.course-pill:hover {
		border-color: var(--mp-cyan);
		color: var(--mp-cyan);
	}

	.course-pill.done {
		border-color: var(--mp-green);
		background: color-mix(in srgb, var(--mp-green) 14%, var(--mp-bg-subtle));
		color: var(--mp-green);
	}

	.course-pill.ip {
		border-color: var(--mp-yellow);
		color: var(--mp-yellow);
	}

	.course-pill.shared {
		border-color: var(--mp-purple);
		background: color-mix(in srgb, var(--mp-purple) 14%, var(--mp-bg-subtle));
	}

	.rules-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(310px, 1fr));
		gap: 0.75rem;
	}

	.rule-card {
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border);
		border-radius: var(--r-md);
		padding: 0.8rem 0.9rem;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}

	.rule-card.satisfied {
		border-color: color-mix(in srgb, var(--mp-green) 55%, var(--mp-border));
	}

	.rule-card.projected {
		border-color: color-mix(in srgb, var(--mp-cyan) 50%, var(--mp-border));
	}

	.rule-top {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		gap: 0.5rem;
		font-size: 0.84rem;
		color: var(--mp-text);
	}

	.rule-status {
		font-size: 0.72rem;
		color: var(--mp-text-muted);
		flex-shrink: 0;
	}

	.rule-status.ok {
		color: var(--mp-green);
		font-weight: 700;
	}

	.rule-note {
		margin: 0;
		font-size: 0.75rem;
		color: var(--mp-text-muted);
	}

	.source-footer {
		background: var(--mp-bg-subtle);
		border: 1px solid var(--mp-border);
		border-radius: var(--r-md);
		padding: 0.7rem 0.9rem;
		font-size: 0.75rem;
		color: var(--mp-text-muted);
	}

	.source-footer ul {
		margin: 0.4rem 0 0;
		padding-left: 1.15rem;
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
	}

	.dual-alert.error {
		padding: 0.6rem 0.8rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-red);
		color: var(--mp-red);
		font-size: 0.82rem;
	}

	.muted-msg {
		font-size: 0.82rem;
		color: var(--mp-text-muted);
		padding: 0.6rem 0;
	}

	.mono {
		font-family: var(--mono-font, ui-monospace, monospace);
	}

	.mode-switch-row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
		align-items: center;
	}

	.whatif-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(310px, 1fr));
		gap: 0.75rem;
	}

	.whatif-card {
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border);
		border-radius: var(--r-md);
		padding: 0.8rem 0.9rem;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}

	.whatif-card.current {
		border-color: var(--mp-cyan);
		background: color-mix(in srgb, var(--mp-cyan) 7%, var(--mp-bg-elevated));
	}

	.whatif-top {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 0.5rem;
		font-size: 0.86rem;
		color: var(--mp-text);
	}

	.whatif-pct {
		font-size: 1rem;
		font-weight: 700;
		color: var(--mp-cyan);
		flex-shrink: 0;
	}

	.whatif-bar {
		height: 6px;
		border-radius: 99px;
		background: var(--mp-bg-subtle);
		overflow: hidden;
	}

	.whatif-fill {
		height: 100%;
		background: linear-gradient(90deg, var(--mp-green), var(--mp-cyan));
	}

	.whatif-stats {
		font-size: 0.72rem;
		color: var(--mp-text-muted);
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem;
	}

	.whatif-missing {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
	}

	.tiny-lbl {
		font-size: 0.7rem;
		color: var(--mp-text-faint);
	}

	.whatif-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
		margin-top: auto;
		padding-top: 0.25rem;
	}

	.current-tag {
		font-size: 0.72rem;
		color: var(--mp-cyan);
		font-weight: 700;
	}
</style>
