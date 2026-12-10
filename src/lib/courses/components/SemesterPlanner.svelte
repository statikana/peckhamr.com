<script lang="ts">
	import type {
		AtlasStats,
		CustomPrereqLink,
		ProgramDefinition,
		RoadmapIssue,
		RoadmapSemester,
		RoadmapValidationReport,
		SemesterSeason
	} from '../types.ts';

	interface CourseLookupEntry {
		code: string;
		title: string;
		credits: string;
		offered_terms: string[];
	}

	let {
		semesters = $bindable<RoadmapSemester[]>([]),
		program,
		completedCourses,
		inProgressCourses,
		targetCourses,
		courseMap,
		customPrereqs,
		atlasOverrides,
		completedCredits = 0,
		inProgressCredits = 0,
		initialGpa = null,
		apiPath,
		onInspectCourse,
		onPersist
	}: {
		semesters: RoadmapSemester[];
		program: ProgramDefinition | null;
		completedCourses: string[];
		inProgressCourses: string[];
		targetCourses: string[];
		courseMap: Map<string, CourseLookupEntry>;
		customPrereqs: Record<string, CustomPrereqLink[]>;
		atlasOverrides: Record<string, AtlasStats>;
		completedCredits?: number;
		inProgressCredits?: number;
		initialGpa?: number | null;
		apiPath: (path: string) => string;
		onInspectCourse: (code: string) => void;
		onPersist: () => void;
	} = $props();

	let showGpaCalc = $state(false);
	let currentGpaInput = $state(3.7);
	let gradedCreditsInput = $state(45);
	let futureTermGpaInput = $state(3.85);

	$effect(() => {
		if (initialGpa && initialGpa > 0) {
			currentGpaInput = Number(initialGpa.toFixed(3));
		}
		if (completedCredits > 0) {
			gradedCreditsInput = completedCredits;
		}
	});

	const projectedGradGpa = $derived.by(() => {
		const futureCr = Math.max(0, totalPlannedCredits + inProgressCredits);
		const curCr = Math.max(0, gradedCreditsInput);
		const totalCr = curCr + futureCr;
		if (totalCr <= 0) return currentGpaInput;
		return (currentGpaInput * curCr + futureTermGpaInput * futureCr) / totalCr;
	});

	function exportCsv() {
		const rows = [['Term ID', 'Term Label', 'Course Code', 'Title', 'Credits']];
		for (const sem of semesters) {
			for (const c of sem.courses) {
				const meta = courseMap.get(c);
				rows.push([
					sem.id,
					sem.label,
					c,
					`"${(meta?.title ?? '').replace(/"/g, '""')}"`,
					meta?.credits ?? ''
				]);
			}
		}
		const blob = new Blob([rows.map((r) => r.join(',')).join('\n')], { type: 'text/csv' });
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = `${program?.key ?? 'umich'}-roadmap.csv`;
		a.click();
		URL.revokeObjectURL(url);
	}

	let report = $state<RoadmapValidationReport | null>(null);
	let criticalPath = $state<{
		min_semesters_remaining: number;
		critical_chain: Array<{
			code: string;
			title: string;
			credits: string;
			offered_terms: string[];
			offering_cadence?: string;
			in_progress: boolean;
		}>;
		top_bottlenecks: Array<{ code: string; title: string; unlocks_count: number }>;
	} | null>(null);
	let validating = $state(false);
	let autoBuilding = $state(false);
	let errorMsg = $state('');
	let statusBanner = $state('');
	let maxCreditsPerTerm = $state(16);
	let startSeason = $state<SemesterSeason>('FA');
	let startYear = $state(2026);

	// Per-term inline course add input
	let addInputs = $state<Record<string, string>>({});
	let addDropdownTerm = $state<string | null>(null);
	let draggedCourse = $state<{ code: string; fromTermId: string } | null>(null);
	let dragOverTermId = $state<string | null>(null);

	let validateSeq = 0;

	const plannedSet = $derived(new Set(semesters.flatMap((s) => s.courses)));
	const totalDegreeCredits = $derived(program?.total_credits ?? 128);
	const totalPlannedCredits = $derived(report?.total_planned_credits ?? 0);
	const projectedTotalCredits = $derived(completedCredits + inProgressCredits + totalPlannedCredits);
	const projectedGradTerm = $derived.by(() => {
		for (let i = semesters.length - 1; i >= 0; i--) {
			if (semesters[i].courses.length > 0) return semesters[i].label;
		}
		return 'Not scheduled yet';
	});

	const summaryById = $derived.by(() => {
		const m = new Map<string, RoadmapValidationReport['semesters'][number]>();
		for (const s of report?.semesters ?? []) m.set(s.id, s);
		return m;
	});

	const issuesByCourseAndTerm = $derived.by(() => {
		const m = new Map<string, RoadmapIssue[]>();
		for (const iss of report?.issues ?? []) {
			if (!iss.semester_id) continue;
			const codes = iss.course ? [iss.course] : (iss.related_courses ?? []);
			for (const c of codes) {
				const k = `${iss.semester_id}::${c}`;
				const arr = m.get(k) ?? [];
				arr.push(iss);
				m.set(k, arr);
			}
		}
		return m;
	});

	const unplannedTargets = $derived.by(() => {
		const done = new Set([...completedCourses, ...inProgressCourses]);
		return [...new Set(targetCourses)].filter((c) => !done.has(c) && !plannedSet.has(c));
	});

	async function runValidation() {
		const seq = ++validateSeq;
		validating = true;
		errorMsg = '';
		try {
			const [valRes, cpRes] = await Promise.all([
				fetch(apiPath('/api/roadmap'), {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({
						action: 'validate',
						program: program?.key ?? null,
						semesters,
						completed: completedCourses,
						in_progress: inProgressCourses,
						target_courses: targetCourses,
						custom_prereqs: customPrereqs,
						atlas_overrides: atlasOverrides
					})
				}),
				fetch(apiPath('/api/whatif'), {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({
						action: 'critical_path',
						program: program?.key ?? null,
						target_courses: [...new Set([...targetCourses, ...semesters.flatMap((s) => s.courses)])],
						completed: completedCourses,
						in_progress: inProgressCourses
					})
				})
			]);
			if (!valRes.ok) throw new Error(`Validation failed (${valRes.status})`);
			const data = (await valRes.json()) as { report: RoadmapValidationReport };
			if (seq === validateSeq) {
				report = data.report;
				if (cpRes.ok) {
					criticalPath = (await cpRes.json()) as typeof criticalPath;
				}
			}
		} catch (err) {
			if (seq === validateSeq) {
				errorMsg = err instanceof Error ? err.message : 'Roadmap validation error';
			}
		} finally {
			if (seq === validateSeq) validating = false;
		}
	}

	// Re-validate reactively whenever roadmap or progress changes
	$effect(() => {
		const _sig = JSON.stringify({
			p: program?.key,
			s: semesters,
			c: completedCourses,
			ip: inProgressCourses,
			t: targetCourses,
			cp: customPrereqs
		});
		void _sig;
		const timer = setTimeout(() => {
			void runValidation();
		}, 120);
		return () => clearTimeout(timer);
	});

	async function handleAutoBuild() {
		autoBuilding = true;
		errorMsg = '';
		statusBanner = '';
		try {
			const res = await fetch(apiPath('/api/roadmap'), {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					action: 'autobuild',
					program: program?.key ?? null,
					target_courses: targetCourses,
					completed: completedCourses,
					in_progress: inProgressCourses,
					start_season: startSeason,
					start_year: startYear,
					max_credits_per_term: maxCreditsPerTerm
				})
			});
			if (!res.ok) throw new Error(`Auto-build failed (${res.status})`);
			const data = (await res.json()) as {
				semesters: RoadmapSemester[];
				report: RoadmapValidationReport;
			};
			semesters = data.semesters;
			report = data.report;
			onPersist();
			statusBanner = `Auto-scheduled ${data.report.unique_planned_courses.length} courses across ${data.semesters.filter((s) => s.courses.length > 0).length} semesters.`;
		} catch (err) {
			errorMsg = err instanceof Error ? err.message : 'Failed to auto-build roadmap';
		} finally {
			autoBuilding = false;
		}
	}

	function addSemester(includeSummer = false) {
		const last = semesters[semesters.length - 1];
		let season: SemesterSeason = 'FA';
		let year = startYear;
		if (last) {
			if (last.season === 'FA') {
				season = 'WN';
				year = last.year + 1;
			} else if (last.season === 'WN') {
				season = includeSummer ? 'SP' : 'FA';
				year = last.year;
			} else if (last.season === 'SP') {
				season = includeSummer ? 'SU' : 'FA';
				year = last.year;
			} else {
				season = 'FA';
				year = last.year;
			}
		}
		const seasonNames: Record<SemesterSeason, string> = {
			FA: 'Fall',
			WN: 'Winter',
			SP: 'Spring',
			SU: 'Summer'
		};
		const id = `${season}${String(year).slice(-2)}`;
		if (semesters.some((s) => s.id === id)) return;
		semesters = [
			...semesters,
			{ id, label: `${seasonNames[season]} ${year}`, season, year, courses: [] }
		];
		onPersist();
	}

	function removeSemester(id: string) {
		if (semesters.length <= 1) return;
		semesters = semesters.filter((s) => s.id !== id);
		onPersist();
	}

	function clearAllCourses() {
		semesters = semesters.map((s) => ({ ...s, courses: [] }));
		onPersist();
		statusBanner = 'Cleared all planned courses from semesters.';
	}

	function addCourseToSemester(termId: string, rawCode: string) {
		const code = rawCode.trim().toUpperCase().replace(/\s+/g, ' ');
		if (!code) return;
		semesters = semesters.map((s) => {
			if (s.id === termId) {
				if (s.courses.includes(code)) return s;
				return { ...s, courses: [...s.courses, code] };
			}
			// Move cleanly if already in another semester
			return s.courses.includes(code)
				? { ...s, courses: s.courses.filter((c) => c !== code) }
				: s;
		});
		addInputs[termId] = '';
		addDropdownTerm = null;
		onPersist();
	}

	function removeCourseFromSemester(termId: string, code: string) {
		semesters = semesters.map((s) =>
			s.id === termId ? { ...s, courses: s.courses.filter((c) => c !== code) } : s
		);
		onPersist();
	}

	function moveCourse(code: string, fromIdx: number, delta: -1 | 1) {
		const toIdx = fromIdx + delta;
		if (toIdx < 0 || toIdx >= semesters.length) return;
		const targetId = semesters[toIdx].id;
		addCourseToSemester(targetId, code);
	}

	function handleDragStart(code: string, fromTermId: string) {
		draggedCourse = { code, fromTermId };
	}

	function handleDrop(termId: string) {
		if (draggedCourse && draggedCourse.fromTermId !== termId) {
			addCourseToSemester(termId, draggedCourse.code);
		}
		draggedCourse = null;
		dragOverTermId = null;
	}

	function getSuggestions(query: string): CourseLookupEntry[] {
		const q = query.trim().toUpperCase();
		if (!q) return [];
		const out: CourseLookupEntry[] = [];
		for (const entry of courseMap.values()) {
			if (entry.code.includes(q) || entry.title.toUpperCase().includes(q)) {
				out.push(entry);
				if (out.length >= 8) break;
			}
		}
		return out;
	}

	function exportMarkdown() {
		const lines: string[] = [
			`# ${program?.name ?? 'UMich'} — Multi-Semester Course Roadmap`,
			'',
			`- **Projected Graduation Term:** ${projectedGradTerm}`,
			`- **Credits:** ${completedCredits} completed + ${inProgressCredits} in-progress + ${totalPlannedCredits} planned = **${projectedTotalCredits} / ${totalDegreeCredits} cr**`,
			''
		];
		for (const sem of semesters) {
			if (sem.courses.length === 0) continue;
			const sum = summaryById.get(sem.id);
			lines.push(
				`## ${sem.label} (${sum?.total_credits ?? 0} cr${sum?.avg_workload_pct != null ? `, avg Atlas workload ${sum.avg_workload_pct}%` : ''})`
			);
			for (const c of sem.courses) {
				const meta = courseMap.get(c);
				lines.push(`- **${c}**${meta?.title ? ` — ${meta.title}` : ''}${meta?.credits ? ` (${meta.credits} cr)` : ''}`);
			}
			lines.push('');
		}
		if ((report?.issues.length ?? 0) > 0) {
			lines.push('## Validation Notes');
			for (const iss of report!.issues) {
				lines.push(`- [${iss.severity.toUpperCase()}] ${iss.message}`);
			}
		}
		const blob = new Blob([lines.join('\n')], { type: 'text/markdown' });
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = `${program?.key ?? 'umich'}-roadmap.md`;
		a.click();
		URL.revokeObjectURL(url);
	}
</script>

<section class="planner-shell">
	<div class="planner-header">
		<div class="planner-title-block">
			<h2>4-Year Multi-Semester Roadmap Planner</h2>
			<p class="planner-sub">
				Drag courses across terms or auto-schedule remaining requirements. Live-checked against U-M prerequisites,
				Fall/Winter offering cadence, ME/ROB non-concurrency, and senior-design blocks.
			</p>
		</div>

		<div class="planner-controls">
			<label class="planner-field">
				<span>Start</span>
				<select bind:value={startSeason}>
					<option value="FA">Fall</option>
					<option value="WN">Winter</option>
				</select>
				<input type="number" min="2025" max="2032" bind:value={startYear} class="year-input" />
			</label>
			<label class="planner-field">
				<span>Max cr/term</span>
				<input type="number" min="12" max="18" bind:value={maxCreditsPerTerm} class="cr-input" />
			</label>
			<button
				type="button"
				class="planner-btn primary"
				onclick={handleAutoBuild}
				disabled={autoBuilding}
			>
				{autoBuilding ? 'Scheduling…' : '⚡ Auto-Build Roadmap'}
			</button>
			<button type="button" class="planner-btn" onclick={() => addSemester(false)}>
				+ Term
			</button>
			<button type="button" class="planner-btn" onclick={() => addSemester(true)} title="Add Spring/Summer half-term">
				+ Sp/Su
			</button>
			<button type="button" class="planner-btn" onclick={() => (showGpaCalc = !showGpaCalc)}>
				{showGpaCalc ? 'Hide GPA' : 'GPA Calc'}
			</button>
			<button type="button" class="planner-btn" onclick={exportMarkdown}>
				.md
			</button>
			<button type="button" class="planner-btn" onclick={exportCsv}>
				.csv
			</button>
			<button type="button" class="planner-btn ghost" onclick={clearAllCourses}>
				Clear
			</button>
		</div>
	</div>

	{#if showGpaCalc}
		<div class="gpa-calc-card">
			<div class="gpa-inputs">
				<label class="planner-field">
					<span>Current GPA</span>
					<input type="number" min="0" max="4" step="0.01" bind:value={currentGpaInput} class="gpa-in" />
				</label>
				<label class="planner-field">
					<span>Graded Credits</span>
					<input type="number" min="0" max="200" step="1" bind:value={gradedCreditsInput} class="gpa-in" />
				</label>
				<label class="planner-field">
					<span>Target Future GPA</span>
					<input type="number" min="0" max="4" step="0.05" bind:value={futureTermGpaInput} class="gpa-in" />
				</label>
			</div>
			<div class="gpa-result mono">
				<span>Projected Cumulative GPA ({gradedCreditsInput + totalPlannedCredits + inProgressCredits} cr):</span>
				<strong class="gpa-big">{projectedGradGpa.toFixed(3)}</strong>
				<span class="tiny-muted">
					{#if projectedGradGpa >= 3.8}Summa/Magna Cum Laude pace
					{:else if projectedGradGpa >= 3.5}Cum Laude / Dean's Honors pace
					{:else if projectedGradGpa >= 3.2}SUGS eligibility pace (>=3.2)
					{:else}Good academic standing (>=2.0){/if}
				</span>
			</div>
		</div>
	{/if}

	<!-- Credit Pace & Graduation KPI Strip -->
	<div class="planner-kpis">
		<div class="kpi-card">
			<span class="kpi-label">Projected Credits</span>
			<span class="kpi-value mono">{projectedTotalCredits} / {totalDegreeCredits} cr</span>
			<div class="pace-bar">
				<div
					class="pace-seg done"
					style="width: {Math.min(100, (completedCredits / Math.max(1, totalDegreeCredits)) * 100)}%"
				></div>
				<div
					class="pace-seg ip"
					style="width: {Math.min(100, (inProgressCredits / Math.max(1, totalDegreeCredits)) * 100)}%"
				></div>
				<div
					class="pace-seg planned"
					style="width: {Math.min(100, (totalPlannedCredits / Math.max(1, totalDegreeCredits)) * 100)}%"
				></div>
			</div>
		</div>
		<div class="kpi-card">
			<span class="kpi-label">Projected Finish</span>
			<span class="kpi-value">{projectedGradTerm}</span>
			<span class="kpi-meta">{report?.unique_planned_courses.length ?? 0} courses planned ({totalPlannedCredits} cr)</span>
		</div>
		<div class="kpi-card">
			<span class="kpi-label">Schedule Health</span>
			{#if validating}
				<span class="kpi-value muted">Validating…</span>
			{:else if report && report.error_count === 0 && report.warning_count === 0}
				<span class="kpi-value ok">✓ All Clear</span>
				<span class="kpi-meta">0 prereq, cadence, or concurrency conflicts</span>
			{:else if report}
				<span class="kpi-value" class:err={report.error_count > 0} class:warn={report.error_count === 0}>
					{report.error_count} error{report.error_count === 1 ? '' : 's'} · {report.warning_count} warning{report.warning_count === 1 ? '' : 's'}
				</span>
				<span class="kpi-meta">See diagnostics below</span>
			{/if}
		</div>
		<div class="kpi-card">
			<span class="kpi-label">Unplanned Targets</span>
			<span class="kpi-value mono">{unplannedTargets.length}</span>
			<span class="kpi-meta">Remaining courses from active track/plan</span>
		</div>
	</div>

	{#if errorMsg}
		<div class="planner-alert err">{errorMsg}</div>
	{/if}
	{#if statusBanner}
		<div class="planner-alert ok">
			<span>{statusBanner}</span>
			<button type="button" onclick={() => (statusBanner = '')}>✕</button>
		</div>
	{/if}

	{#if criticalPath && criticalPath.critical_chain.length > 0}
		<div class="critpath-card">
			<div class="critpath-head">
				<span class="critpath-title">
					⛓ Critical-Path Prerequisite Bottleneck
					<span class="critpath-badge mono">
						Min {criticalPath.min_semesters_remaining} future term{criticalPath.min_semesters_remaining === 1 ? '' : 's'}
					</span>
				</span>
				<span class="tiny-muted">Delaying any class in this chain delays graduation by 1 term</span>
			</div>
			<div class="critpath-chain">
				{#each criticalPath.critical_chain as node, i}
					{#if i > 0}
						<span class="critpath-arrow mono" aria-hidden="true">→</span>
					{/if}
					<button
						type="button"
						class="critpath-node mono"
						class:ip={node.in_progress}
						title={node.title || node.code}
						onclick={() => onInspectCourse(node.code)}
					>
						<span>{node.in_progress ? '◔ ' : ''}{node.code}</span>
						{#if node.offering_cadence && /only/i.test(node.offering_cadence)}
							<span class="critpath-cad">{node.offering_cadence}</span>
						{/if}
					</button>
				{/each}
			</div>
		</div>
	{/if}

	<!-- Quick-add strip for unplanned target courses -->
	{#if unplannedTargets.length > 0 && semesters.length > 0}
		<div class="unplanned-bar">
			<span class="unplanned-label">Unplanned from active plan ({unplannedTargets.length}):</span>
			<div class="unplanned-chips">
				{#each unplannedTargets.slice(0, 18) as code}
					<button
						type="button"
						class="unplanned-chip mono"
						title="Click to add {code} to {semesters[0].label}"
						onclick={() => {
							const firstLight = semesters.find((s) => (summaryById.get(s.id)?.total_credits ?? 0) < maxCreditsPerTerm) ?? semesters[0];
							addCourseToSemester(firstLight.id, code);
						}}
					>
						+ {code}
					</button>
				{/each}
				{#if unplannedTargets.length > 18}
					<span class="tiny-muted">+{unplannedTargets.length - 18} more</span>
				{/if}
			</div>
		</div>
	{/if}

	<!-- Multi-Semester Column Grid -->
	<div class="semesters-grid">
		{#each semesters as sem, semIdx (sem.id)}
			{@const sum = summaryById.get(sem.id)}
			{@const semCredits = sum?.total_credits ?? 0}
			{@const isOverload = (sem.season === 'SP' || sem.season === 'SU') ? semCredits > 9 : semCredits > 18}
			{@const isUnderload = sem.courses.length > 0 && sem.season !== 'SP' && sem.season !== 'SU' && semCredits < 12 && semIdx < semesters.length - 1}
			{@const semErrors = (sum?.issues ?? []).filter((i) => i.severity === 'error').length}
			{@const semWarnings = (sum?.issues ?? []).filter((i) => i.severity === 'warning').length}
			<div
				class="sem-col"
				class:drag-over={dragOverTermId === sem.id}
				class:has-errors={semErrors > 0}
				role="region"
				aria-label={sem.label}
				ondragover={(e) => {
					e.preventDefault();
					dragOverTermId = sem.id;
				}}
				ondragleave={() => {
					if (dragOverTermId === sem.id) dragOverTermId = null;
				}}
				ondrop={(e) => {
					e.preventDefault();
					handleDrop(sem.id);
				}}
			>
				<div class="sem-head">
					<div>
						<div class="sem-title-row">
							<strong>{sem.label}</strong>
							<span class="sem-code mono">{sem.id}</span>
						</div>
						<div class="sem-badges">
							<span class="cr-pill mono" class:overload={isOverload} class:underload={isUnderload}>
								{semCredits} cr
							</span>
							{#if sum?.avg_workload_pct != null}
								<span
									class="wl-pill mono"
									class:heavy={sum.avg_workload_pct >= 65}
									title="Average Atlas Workload %"
								>
									WL {sum.avg_workload_pct}%
								</span>
							{/if}
							{#if semErrors > 0}
								<span class="status-pill err mono">{semErrors} err</span>
							{:else if semWarnings > 0}
								<span class="status-pill warn mono">{semWarnings} warn</span>
							{/if}
						</div>
					</div>
					{#if semesters.length > 1}
						<button
							type="button"
							class="sem-del-btn"
							title="Remove {sem.label}"
							onclick={() => removeSemester(sem.id)}
						>
							✕
						</button>
					{/if}
				</div>

				<div class="sem-courses">
					{#if sem.courses.length === 0}
						<div class="sem-empty">Drop courses here or add below</div>
					{:else}
						{#each sem.courses as code (code)}
							{@const meta = courseMap.get(code)}
							{@const cIssues = issuesByCourseAndTerm.get(`${sem.id}::${code}`) ?? []}
							{@const hasErr = cIssues.some((i) => i.severity === 'error')}
							{@const hasWarn = !hasErr && cIssues.some((i) => i.severity === 'warning')}
							{@const isBottleneck = (sum?.bottleneck_courses ?? []).includes(code)}
							<div
								class="sem-course-card"
								class:card-err={hasErr}
								class:card-warn={hasWarn}
								draggable="true"
								role="listitem"
								ondragstart={() => handleDragStart(code, sem.id)}
								ondragend={() => {
									draggedCourse = null;
									dragOverTermId = null;
								}}
							>
								<div class="card-top">
									<button
										type="button"
										class="course-code-btn mono"
										onclick={() => onInspectCourse(code)}
									>
										{code}
									</button>
									<div class="card-actions">
										{#if isBottleneck}
											<span class="bneck-badge" title="Bottleneck: unlocks 2+ later planned courses">⛓</span>
										{/if}
										{#if meta?.credits}
											<span class="card-cr mono">{meta.credits}</span>
										{/if}
										<button
											type="button"
											class="mini-move"
											disabled={semIdx === 0}
											title="Move to earlier semester"
											onclick={() => moveCourse(code, semIdx, -1)}
										>
											←
										</button>
										<button
											type="button"
											class="mini-move"
											disabled={semIdx === semesters.length - 1}
											title="Move to next semester"
											onclick={() => moveCourse(code, semIdx, 1)}
										>
											→
										</button>
										<button
											type="button"
											class="mini-move rm"
											title="Remove from {sem.label}"
											onclick={() => removeCourseFromSemester(sem.id, code)}
										>
											✕
										</button>
									</div>
								</div>
								{#if meta?.title}
									<div class="card-title">{meta.title}</div>
								{/if}
								{#if cIssues.length > 0}
									<div class="card-issues">
										{#each cIssues as iss}
											<div class="card-issue-line {iss.severity}">{iss.message}</div>
										{/each}
									</div>
								{/if}
							</div>
						{/each}
					{/if}
				</div>

				<!-- Add course to this semester -->
				<div class="sem-add-wrap">
					<input
						type="text"
						class="sem-add-input"
						placeholder="+ Add course (e.g. EECS 370)…"
						value={addInputs[sem.id] ?? ''}
						oninput={(e) => {
							addInputs[sem.id] = (e.target as HTMLInputElement).value;
							addDropdownTerm = sem.id;
						}}
						onfocus={() => (addDropdownTerm = sem.id)}
						onblur={() => setTimeout(() => { if (addDropdownTerm === sem.id) addDropdownTerm = null; }, 160)}
						onkeydown={(e) => {
							if (e.key === 'Enter' && (addInputs[sem.id] ?? '').trim()) {
								e.preventDefault();
								const hits = getSuggestions(addInputs[sem.id] ?? '');
								addCourseToSemester(sem.id, hits[0]?.code ?? addInputs[sem.id]);
							}
						}}
					/>
					{#if addDropdownTerm === sem.id && (addInputs[sem.id] ?? '').trim().length >= 2}
						{@const hits = getSuggestions(addInputs[sem.id] ?? '')}
						{#if hits.length > 0}
							<div class="sem-add-dropdown">
								{#each hits as hit}
									<button
										type="button"
										class="sem-add-option"
										onmousedown={(e) => {
											e.preventDefault();
											addCourseToSemester(sem.id, hit.code);
										}}
									>
										<span class="mono bold">{hit.code}</span>
										<span class="opt-title">{hit.title}</span>
									</button>
								{/each}
							</div>
						{/if}
					{/if}
				</div>
			</div>
		{/each}
	</div>

	<!-- Diagnostics & Validation Summary -->
	{#if report && report.issues.length > 0}
		<div class="diagnostics-box">
			<h3>Validation &amp; Sequencing Diagnostics ({report.issues.length})</h3>
			<div class="diag-list">
				{#each report.issues as iss}
					<div class="diag-row {iss.severity}">
						<span class="diag-tag mono">{iss.severity.toUpperCase()}</span>
						{#if iss.semester_id}
							<span class="diag-term mono">{iss.semester_id}</span>
						{/if}
						<span class="diag-msg">{iss.message}</span>
					</div>
				{/each}
			</div>
		</div>
	{/if}
</section>

<style>
	.planner-shell {
		padding: 1.15rem 1.35rem 2.5rem;
		max-width: 1480px;
		margin: 0 auto;
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}

	.planner-header {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
		justify-content: space-between;
		gap: 0.9rem;
	}

	.planner-title-block h2 {
		margin: 0 0 0.25rem;
		font-size: 1.18rem;
		color: var(--mp-text);
	}

	.planner-sub {
		margin: 0;
		font-size: 0.82rem;
		color: var(--mp-text-muted);
		max-width: 660px;
	}

	.planner-controls {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.45rem;
	}

	.planner-field {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		font-size: 0.76rem;
		color: var(--mp-text-muted);
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border);
		border-radius: var(--r-sm);
		padding: 0.26rem 0.45rem;
	}

	.planner-field select,
	.planner-field input {
		border: none;
		background: transparent;
		color: var(--mp-text);
		font-size: 0.78rem;
		font-family: var(--ui-font);
		outline: none;
	}

	.year-input {
		width: 54px;
	}

	.cr-input {
		width: 40px;
	}

	.planner-btn {
		padding: 0.38rem 0.7rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg-elevated);
		color: var(--mp-text);
		font-size: 0.78rem;
		font-weight: 600;
		cursor: pointer;
	}

	.planner-btn:hover:not(:disabled) {
		border-color: var(--mp-cyan);
		color: var(--mp-cyan);
	}

	.planner-btn.primary {
		background: var(--mp-cyan);
		border-color: var(--mp-cyan);
		color: #0f172a;
	}

	.planner-btn.primary:hover:not(:disabled) {
		filter: brightness(1.06);
		color: #0f172a;
	}

	.planner-btn.ghost {
		background: transparent;
		color: var(--mp-text-muted);
	}

	.planner-kpis {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
		gap: 0.75rem;
	}

	.kpi-card {
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border);
		border-radius: var(--r-md);
		padding: 0.7rem 0.85rem;
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
	}

	.kpi-label {
		font-size: 0.7rem;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--mp-text-faint);
		font-weight: 600;
	}

	.kpi-value {
		font-size: 1.05rem;
		font-weight: 700;
		color: var(--mp-text);
	}

	.kpi-value.ok {
		color: var(--mp-green);
	}

	.kpi-value.err {
		color: var(--mp-red);
	}

	.kpi-value.warn {
		color: var(--mp-orange);
	}

	.kpi-meta {
		font-size: 0.74rem;
		color: var(--mp-text-muted);
	}

	.pace-bar {
		height: 6px;
		border-radius: 99px;
		background: var(--mp-bg-subtle);
		overflow: hidden;
		display: flex;
		margin-top: 0.15rem;
	}

	.pace-seg.done {
		background: var(--mp-green);
	}

	.pace-seg.ip {
		background: var(--mp-yellow);
	}

	.pace-seg.planned {
		background: var(--mp-cyan);
	}

	.planner-alert {
		padding: 0.55rem 0.8rem;
		border-radius: var(--r-sm);
		font-size: 0.82rem;
		display: flex;
		justify-content: space-between;
		align-items: center;
	}

	.planner-alert.ok {
		background: color-mix(in srgb, var(--mp-green) 14%, var(--mp-bg-elevated));
		border: 1px solid color-mix(in srgb, var(--mp-green) 45%, transparent);
		color: var(--mp-text);
	}

	.planner-alert.err {
		background: color-mix(in srgb, var(--mp-red) 14%, var(--mp-bg-elevated));
		border: 1px solid color-mix(in srgb, var(--mp-red) 45%, transparent);
		color: var(--mp-red);
	}

	.planner-alert button {
		border: none;
		background: transparent;
		color: inherit;
		cursor: pointer;
	}

	.unplanned-bar {
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border);
		border-radius: var(--r-md);
		padding: 0.6rem 0.8rem;
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
	}

	.unplanned-label {
		font-size: 0.75rem;
		font-weight: 600;
		color: var(--mp-text-muted);
	}

	.unplanned-chips {
		display: flex;
		flex-wrap: wrap;
		gap: 0.35rem;
		align-items: center;
	}

	.unplanned-chip {
		padding: 0.2rem 0.5rem;
		font-size: 0.72rem;
		border-radius: var(--r-sm);
		border: 1px dashed var(--mp-border-strong);
		background: var(--mp-bg-subtle);
		color: var(--mp-text);
		cursor: pointer;
	}

	.unplanned-chip:hover {
		border-color: var(--mp-cyan);
		color: var(--mp-cyan);
	}

	.semesters-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(270px, 1fr));
		gap: 0.85rem;
		align-items: start;
	}

	.sem-col {
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border);
		border-radius: var(--r-md);
		padding: 0.7rem;
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
		transition: border-color 0.12s ease;
	}

	.sem-col.drag-over {
		border-color: var(--mp-cyan);
		box-shadow: 0 0 0 2px color-mix(in srgb, var(--mp-cyan) 25%, transparent);
	}

	.sem-col.has-errors {
		border-color: color-mix(in srgb, var(--mp-red) 55%, var(--mp-border));
	}

	.sem-head {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 0.4rem;
		padding-bottom: 0.45rem;
		border-bottom: 1px solid var(--mp-border);
	}

	.sem-title-row {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		font-size: 0.9rem;
		color: var(--mp-text);
	}

	.sem-code {
		font-size: 0.68rem;
		color: var(--mp-text-faint);
	}

	.sem-badges {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem;
		margin-top: 0.3rem;
	}

	.cr-pill,
	.wl-pill,
	.status-pill {
		font-size: 0.68rem;
		padding: 0.1rem 0.4rem;
		border-radius: var(--r-sm);
		background: var(--mp-bg-subtle);
		color: var(--mp-text-muted);
		border: 1px solid var(--mp-border);
	}

	.cr-pill.overload,
	.wl-pill.heavy {
		border-color: var(--mp-orange);
		color: var(--mp-orange);
	}

	.cr-pill.underload {
		border-color: var(--mp-yellow);
		color: var(--mp-yellow);
	}

	.status-pill.err {
		border-color: var(--mp-red);
		color: var(--mp-red);
	}

	.status-pill.warn {
		border-color: var(--mp-orange);
		color: var(--mp-orange);
	}

	.sem-del-btn {
		border: none;
		background: transparent;
		color: var(--mp-text-faint);
		cursor: pointer;
		font-size: 0.78rem;
		padding: 0.1rem 0.25rem;
	}

	.sem-del-btn:hover {
		color: var(--mp-red);
	}

	.sem-courses {
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
		min-height: 76px;
	}

	.sem-empty {
		border: 1px dashed var(--mp-border);
		border-radius: var(--r-sm);
		padding: 1.1rem 0.6rem;
		text-align: center;
		font-size: 0.76rem;
		color: var(--mp-text-faint);
	}

	.sem-course-card {
		background: var(--mp-bg-subtle);
		border: 1px solid var(--mp-border);
		border-radius: var(--r-sm);
		padding: 0.48rem 0.55rem;
		display: flex;
		flex-direction: column;
		gap: 0.22rem;
		cursor: grab;
	}

	.sem-course-card.card-err {
		border-color: var(--mp-red);
		background: color-mix(in srgb, var(--mp-red) 7%, var(--mp-bg-subtle));
	}

	.sem-course-card.card-warn {
		border-color: var(--mp-orange);
		background: color-mix(in srgb, var(--mp-orange) 7%, var(--mp-bg-subtle));
	}

	.card-top {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.3rem;
	}

	.course-code-btn {
		border: none;
		background: transparent;
		padding: 0;
		font-size: 0.82rem;
		font-weight: 700;
		color: var(--mp-text);
		cursor: pointer;
	}

	.course-code-btn:hover {
		color: var(--mp-cyan);
		text-decoration: underline;
	}

	.card-actions {
		display: inline-flex;
		align-items: center;
		gap: 0.18rem;
	}

	.bneck-badge {
		font-size: 0.74rem;
		color: var(--mp-purple);
		margin-right: 0.1rem;
	}

	.card-cr {
		font-size: 0.66rem;
		color: var(--mp-text-faint);
		margin-right: 0.2rem;
	}

	.mini-move {
		border: 1px solid var(--mp-border);
		background: var(--mp-bg-elevated);
		color: var(--mp-text-muted);
		border-radius: 6px;
		font-size: 0.68rem;
		padding: 0.05rem 0.28rem;
		cursor: pointer;
	}

	.mini-move:disabled {
		opacity: 0.35;
		cursor: default;
	}

	.mini-move.rm:hover {
		border-color: var(--mp-red);
		color: var(--mp-red);
	}

	.card-title {
		font-size: 0.74rem;
		color: var(--mp-text-muted);
		line-height: 1.25;
	}

	.card-issues {
		display: flex;
		flex-direction: column;
		gap: 0.18rem;
		margin-top: 0.2rem;
	}

	.card-issue-line {
		font-size: 0.7rem;
		line-height: 1.3;
		padding: 0.18rem 0.35rem;
		border-radius: var(--r-sm);
	}

	.card-issue-line.error {
		color: var(--mp-red);
		background: color-mix(in srgb, var(--mp-red) 10%, transparent);
	}

	.card-issue-line.warning {
		color: var(--mp-orange);
		background: color-mix(in srgb, var(--mp-orange) 10%, transparent);
	}

	.sem-add-wrap {
		position: relative;
	}

	.sem-add-input {
		width: 100%;
		box-sizing: border-box;
		padding: 0.36rem 0.5rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border);
		background: var(--mp-bg);
		color: var(--mp-text);
		font-size: 0.76rem;
	}

	.sem-add-dropdown {
		position: absolute;
		left: 0;
		right: 0;
		top: calc(100% + 4px);
		z-index: 30;
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border-strong);
		border-radius: var(--r-sm);
		box-shadow: 0 10px 24px rgba(0, 0, 0, 0.22);
		max-height: 200px;
		overflow-y: auto;
	}

	.sem-add-option {
		width: 100%;
		border: none;
		background: transparent;
		padding: 0.4rem 0.55rem;
		text-align: left;
		display: flex;
		gap: 0.45rem;
		font-size: 0.75rem;
		color: var(--mp-text);
		cursor: pointer;
	}

	.sem-add-option:hover {
		background: var(--mp-bg-subtle);
	}

	.opt-title {
		color: var(--mp-text-muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.diagnostics-box {
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border);
		border-radius: var(--r-md);
		padding: 0.85rem 1rem;
	}

	.diagnostics-box h3 {
		margin: 0 0 0.55rem;
		font-size: 0.88rem;
		color: var(--mp-text);
	}

	.diag-list {
		display: flex;
		flex-direction: column;
		gap: 0.38rem;
	}

	.diag-row {
		display: flex;
		align-items: baseline;
		gap: 0.45rem;
		font-size: 0.78rem;
		padding: 0.35rem 0.5rem;
		border-radius: var(--r-sm);
		background: var(--mp-bg-subtle);
	}

	.diag-tag {
		font-size: 0.66rem;
		font-weight: 700;
		padding: 0.08rem 0.34rem;
		border-radius: 6px;
		flex-shrink: 0;
	}

	.diag-row.error .diag-tag {
		color: var(--mp-red);
		background: color-mix(in srgb, var(--mp-red) 15%, transparent);
	}

	.diag-row.warning .diag-tag {
		color: var(--mp-orange);
		background: color-mix(in srgb, var(--mp-orange) 15%, transparent);
	}

	.diag-row.info .diag-tag {
		color: var(--mp-cyan);
		background: color-mix(in srgb, var(--mp-cyan) 15%, transparent);
	}

	.diag-term {
		font-size: 0.7rem;
		color: var(--mp-text-faint);
		flex-shrink: 0;
	}

	.diag-msg {
		color: var(--mp-text-body, var(--mp-text));
	}

	.mono {
		font-family: var(--mono-font, ui-monospace, monospace);
	}

	.bold {
		font-weight: 700;
	}

	.tiny-muted {
		font-size: 0.72rem;
		color: var(--mp-text-faint);
	}

	.critpath-card {
		background: color-mix(in srgb, var(--mp-purple) 8%, var(--mp-bg-elevated));
		border: 1px solid color-mix(in srgb, var(--mp-purple) 36%, var(--mp-border));
		border-radius: var(--r-md);
		padding: 0.65rem 0.85rem;
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
	}

	.critpath-head {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: 0.4rem;
	}

	.critpath-title {
		font-size: 0.8rem;
		font-weight: 700;
		color: var(--mp-text);
		display: inline-flex;
		align-items: center;
		gap: 0.45rem;
	}

	.critpath-badge {
		font-size: 0.7rem;
		padding: 0.1rem 0.45rem;
		border-radius: 99px;
		background: color-mix(in srgb, var(--mp-purple) 18%, var(--mp-bg-subtle));
		color: var(--mp-purple);
		border: 1px solid color-mix(in srgb, var(--mp-purple) 40%, transparent);
	}

	.critpath-chain {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.35rem;
	}

	.critpath-arrow {
		color: var(--mp-text-faint);
		font-size: 0.8rem;
	}

	.critpath-node {
		padding: 0.22rem 0.52rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg-elevated);
		color: var(--mp-text);
		font-size: 0.74rem;
		font-weight: 600;
		cursor: pointer;
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
	}

	.critpath-node:hover {
		border-color: var(--mp-cyan);
		color: var(--mp-cyan);
	}

	.critpath-node.ip {
		border-color: var(--mp-yellow);
		color: var(--mp-yellow);
	}

	.critpath-cad {
		font-size: 0.64rem;
		color: var(--mp-orange);
	}

	.gpa-calc-card {
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border);
		border-radius: var(--r-md);
		padding: 0.7rem 0.85rem;
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: 0.75rem;
	}

	.gpa-inputs {
		display: flex;
		flex-wrap: wrap;
		gap: 0.45rem;
	}

	.gpa-in {
		width: 58px;
	}

	.gpa-result {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.5rem;
		font-size: 0.8rem;
	}

	.gpa-big {
		font-size: 1.08rem;
		color: var(--mp-green);
	}
</style>
