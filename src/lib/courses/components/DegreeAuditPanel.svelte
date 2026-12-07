<script lang="ts">
	import type { AuditStatus, ParsedDegreeAudit } from '../degreeAudit.ts';
	import type { FlowchartResponse, ProgramDefinition } from '../types.ts';

	let {
		degreeAudit,
		activeProgram,
		flowchart,
		completedCourses,
		inProgressCourses,
		parsingTranscript,
		transcriptError,
		auditPrimaryProgram,
		auditRemainingCourses,
		auditInProgressTerms,
		filteredAuditSections,
		auditStatusFilter = $bindable<'all' | 'not_complete' | 'in_progress' | 'complete'>('all'),
		auditSearch = $bindable(''),
		auditHideComplete = $bindable(false),
		auditDragOver = $bindable(false),
		onTriggerUpload,
		onTranscriptDrop,
		onFlowchartRemaining,
		onSendRemainingToRoadmap,
		onClearAudit,
		onInspectCourse,
		onFocusOnSection
	}: {
		degreeAudit: ParsedDegreeAudit | null;
		activeProgram: ProgramDefinition | null;
		flowchart: FlowchartResponse | null;
		completedCourses: string[];
		inProgressCourses: string[];
		parsingTranscript: boolean;
		transcriptError: string;
		auditPrimaryProgram: ParsedDegreeAudit['programs'][number] | null;
		auditRemainingCourses: string[];
		auditInProgressTerms: Array<[string, string[]]>;
		filteredAuditSections: ParsedDegreeAudit['sections'];
		auditStatusFilter: 'all' | 'not_complete' | 'in_progress' | 'complete';
		auditSearch: string;
		auditHideComplete: boolean;
		auditDragOver: boolean;
		onTriggerUpload: () => void;
		onTranscriptDrop: (e: DragEvent) => void;
		onFlowchartRemaining: () => void;
		onSendRemainingToRoadmap: (courses: string[]) => void;
		onClearAudit: () => void;
		onInspectCourse: (code: string) => void;
		onFocusOnSection: (label: string, courses: string[], returnTo?: 'board' | 'audit') => void;
	} = $props();

	function auditStatusSymbol(st: AuditStatus): string {
		if (st === 'complete') return '✓';
		if (st === 'in_progress') return '◔';
		if (st === 'not_complete') return '◆';
		return '•';
	}

	function auditStatusLabel(st: AuditStatus): string {
		if (st === 'complete') return 'Complete';
		if (st === 'in_progress') return 'In Progress';
		if (st === 'not_complete') return 'Not Complete';
		return 'Info';
	}
</script>

<div class="audit-viewport">
	{#if !degreeAudit}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="audit-empty-card"
			class:drag-over={auditDragOver}
			ondragover={(e) => {
				e.preventDefault();
				auditDragOver = true;
			}}
			ondragleave={() => (auditDragOver = false)}
			ondrop={onTranscriptDrop}
		>
			<h2 class="audit-empty-title">Import a UMich Degree Audit Checklist</h2>
			<p class="audit-empty-sub">
				Drop your official Wolverine Access <strong>Degree Audit Checklist Report</strong>
				(<code>SAA_STD_DS.pdf</code> or <code>AuditChecklist_*.pdf</code>) here to inspect every
				requirement, track Intellectual Breadth, Residency &amp; General Electives, map directed
				transfer credits, and see live prerequisite eligibility for remaining classes.
			</p>
			<div class="audit-empty-actions">
				<button
					class="transcript-btn audit-upload-primary"
					disabled={parsingTranscript}
					onclick={onTriggerUpload}
				>
					{parsingTranscript ? 'Reading PDF…' : 'Upload Degree Audit Checklist (PDF)'}
				</button>
			</div>
			{#if transcriptError}
				<div class="transcript-err tiny" style="width: 100%; max-width: 460px;">
					{transcriptError}
				</div>
			{/if}
			<div class="audit-empty-hints tiny muted">
				<div>
					<strong>Where to get it:</strong> Wolverine Access → Student Business → Academic Progress /
					Degree Audit → <em>Checklist Report (PDF)</em>.
				</div>
				<div>
					<strong>100% private:</strong> Parsed locally in your browser with PDF.js and saved only
					in your browser's local storage — your file, grades, and UMID are never sent to a server.
				</div>
			</div>
		</div>
	{:else}
		<div class="audit-hero">
			<div class="audit-hero-main">
				<div class="audit-hero-title-row">
					<h2>{auditPrimaryProgram?.program ?? activeProgram?.name ?? 'Degree Audit Checklist'}</h2>
					{#if degreeAudit.requirementTerm}
						<span class="meta-pill mono">Req Term: {degreeAudit.requirementTerm}</span>
					{/if}
					{#if degreeAudit.expectedGradTerm}
						<span class="meta-pill mono">Expected Grad: {degreeAudit.expectedGradTerm}</span>
					{/if}
				</div>
				<div class="audit-hero-meta mono tiny muted">
					{#if degreeAudit.studentName}
						<span>{degreeAudit.studentName}</span>
					{/if}
					{#if degreeAudit.uniqname}
						<span>({degreeAudit.uniqname})</span>
					{/if}
					{#if degreeAudit.generatedOn}
						<span>· Generated {degreeAudit.generatedOn}</span>
					{/if}
					<span>· Local only (stored in browser)</span>
				</div>
			</div>
			<div class="audit-hero-actions">
				{#if auditRemainingCourses.length > 0}
					<button class="mini-btn audit-flow-btn" onclick={onFlowchartRemaining}>
						Flowchart Remaining ({auditRemainingCourses.length})
					</button>
					<button
						class="mini-btn"
						onclick={() => onSendRemainingToRoadmap(auditRemainingCourses)}
						title="Auto-schedule remaining audit courses into 4-Year Roadmap"
					>
						Plan in Roadmap →
					</button>
				{/if}
				<button class="mini-btn" onclick={onTriggerUpload}>Replace PDF</button>
				<button class="link-btn" onclick={onClearAudit}>Clear</button>
			</div>
		</div>

		<div class="audit-kpi-grid">
			<div class="audit-kpi-card">
				<div class="audit-kpi-top mono tiny muted">
					<span>Degree Credits</span>
					<span>{degreeAudit.totalRequiredCredits ?? activeProgram?.total_credits ?? 128} req'd</span>
				</div>
				<div class="audit-kpi-val mono">
					{degreeAudit.totalCountedCredits ??
						(degreeAudit.ctp ?? 0) + (degreeAudit.inProgressCredits ?? 0)}
					<span class="muted tiny">
						/ {degreeAudit.totalRequiredCredits ?? activeProgram?.total_credits ?? 128} cr
					</span>
				</div>
				{#if degreeAudit.totalRequiredCredits}
					{@const req = Math.max(1, degreeAudit.totalRequiredCredits)}
					{@const ctpW = Math.min(100, ((degreeAudit.ctp ?? 0) / req) * 100)}
					{@const totW = Math.min(
						100,
						((degreeAudit.totalCountedCredits ??
							(degreeAudit.ctp ?? 0) + (degreeAudit.inProgressCredits ?? 0)) /
							req) *
							100
					)}
					<div class="audit-bar-track">
						<div class="audit-bar-ip" style="width: {totW}%"></div>
						<div class="audit-bar-done" style="width: {ctpW}%"></div>
					</div>
				{/if}
				<div class="audit-kpi-sub mono tiny muted">
					{degreeAudit.ctp ?? 0} CTP + {degreeAudit.inProgressCredits ?? 0} IP
				</div>
			</div>

			{#if degreeAudit.residencyCredits != null && degreeAudit.residencyRequired != null}
				{@const resW = Math.min(
					100,
					(degreeAudit.residencyCredits / Math.max(1, degreeAudit.residencyRequired)) * 100
				)}
				<div class="audit-kpi-card">
					<div class="audit-kpi-top mono tiny muted">
						<span>UM-AA Residency</span>
						<span>{degreeAudit.residencyRequired} cr min</span>
					</div>
					<div class="audit-kpi-val mono">
						{degreeAudit.residencyCredits}
						<span class="muted tiny">/ {degreeAudit.residencyRequired} cr</span>
					</div>
					<div class="audit-bar-track">
						<div
							class={degreeAudit.residencyCredits >= degreeAudit.residencyRequired
								? 'audit-bar-done'
								: 'audit-bar-ip'}
							style="width: {resW}%"
						></div>
					</div>
					<div class="audit-kpi-sub mono tiny muted">
						{degreeAudit.residencyCredits >= degreeAudit.residencyRequired
							? 'Meets Ann Arbor minimum'
							: `${Math.max(0, degreeAudit.residencyRequired - degreeAudit.residencyCredits).toFixed(0)} cr needed`}
					</div>
				</div>
			{/if}

			{#if degreeAudit.upperTechResidencyCredits != null && degreeAudit.upperTechResidencyRequired != null}
				{@const techW = Math.min(
					100,
					(degreeAudit.upperTechResidencyCredits /
						Math.max(1, degreeAudit.upperTechResidencyRequired)) *
						100
				)}
				<div class="audit-kpi-card">
					<div class="audit-kpi-top mono tiny muted">
						<span>300+ Tech Residency</span>
						<span>CoE UM-AA</span>
					</div>
					<div class="audit-kpi-val mono">
						{degreeAudit.upperTechResidencyCredits}
						<span class="muted tiny">/ {degreeAudit.upperTechResidencyRequired} cr</span>
					</div>
					<div class="audit-bar-track">
						<div
							class={degreeAudit.upperTechResidencyCredits >=
							degreeAudit.upperTechResidencyRequired
								? 'audit-bar-done'
								: 'audit-bar-ip'}
							style="width: {techW}%"
						></div>
					</div>
					<div class="audit-kpi-sub mono tiny muted">
						{Math.max(
							0,
							degreeAudit.upperTechResidencyRequired - degreeAudit.upperTechResidencyCredits
						).toFixed(0)} cr remaining
					</div>
				</div>
			{/if}

			<div class="audit-kpi-card">
				<div class="audit-kpi-top mono tiny muted">
					<span>GPA</span>
					<span>2.00 min</span>
				</div>
				<div class="audit-kpi-val mono">
					{degreeAudit.gpa && degreeAudit.gpa > 0 ? degreeAudit.gpa.toFixed(3) : '—'}
					{#if degreeAudit.majorGpa != null}
						<span class="muted tiny">· Maj {degreeAudit.majorGpa.toFixed(3)}</span>
					{/if}
				</div>
				<div class="audit-kpi-sub mono tiny muted">
					{degreeAudit.gpa && degreeAudit.gpa > 0
						? 'Cumulative UM-AA GPA'
						: 'No graded UM-AA terms yet'}
				</div>
			</div>

			<div class="audit-kpi-card">
				<div class="audit-kpi-top mono tiny muted">
					<span>Checklist Items</span>
					<span>{degreeAudit.summaryCounts.total} tracked</span>
				</div>
				<div class="audit-kpi-counts mono">
					<span class="ast-complete">✓ {degreeAudit.summaryCounts.complete}</span>
					<span class="ast-in_progress">◔ {degreeAudit.summaryCounts.in_progress}</span>
					<span class="ast-not_complete">◆ {degreeAudit.summaryCounts.not_complete}</span>
				</div>
				{#if degreeAudit.summaryCounts.total > 0}
					{@const t = degreeAudit.summaryCounts.total}
					{@const cW = (degreeAudit.summaryCounts.complete / t) * 100}
					{@const iW =
						((degreeAudit.summaryCounts.complete + degreeAudit.summaryCounts.in_progress) / t) *
						100}
					<div class="audit-bar-track">
						<div class="audit-bar-ip" style="width: {iW}%"></div>
						<div class="audit-bar-done" style="width: {cW}%"></div>
					</div>
				{/if}
				<div class="audit-kpi-sub mono tiny muted">
					{degreeAudit.summaryCounts.complete} done · {degreeAudit.summaryCounts.in_progress} IP · {degreeAudit.summaryCounts.not_complete} left
				</div>
			</div>
		</div>

		{#if auditInProgressTerms.length > 0}
			<div class="audit-terms-strip">
				<span class="mono bold tiny muted">In Progress by Term:</span>
				{#each auditInProgressTerms as [term, codes]}
					<div class="audit-term-cluster">
						<span class="audit-term-badge mono">{term}</span>
						{#each codes as code}
							<button
								class="audit-term-course mono"
								onclick={() => onInspectCourse(code)}
								title="Inspect {code}"
							>
								{code}
							</button>
						{/each}
					</div>
				{/each}
			</div>
		{/if}

		<div class="board-bar">
			<div class="board-bar-group">
				<button
					class="mini-btn"
					class:active={auditStatusFilter === 'all'}
					onclick={() => (auditStatusFilter = 'all')}
				>
					All ({degreeAudit.summaryCounts.total})
				</button>
				<button
					class="mini-btn"
					class:active={auditStatusFilter === 'not_complete'}
					onclick={() => (auditStatusFilter = 'not_complete')}
				>
					◆ Not Complete ({degreeAudit.summaryCounts.not_complete})
				</button>
				<button
					class="mini-btn"
					class:active={auditStatusFilter === 'in_progress'}
					onclick={() => (auditStatusFilter = 'in_progress')}
				>
					◔ In Progress ({degreeAudit.summaryCounts.in_progress})
				</button>
				<button
					class="mini-btn"
					class:active={auditStatusFilter === 'complete'}
					onclick={() => (auditStatusFilter = 'complete')}
				>
					✓ Complete ({degreeAudit.summaryCounts.complete})
				</button>
			</div>
			<div class="board-bar-group">
				{#if auditStatusFilter === 'all'}
					<label class="tiny-check eligible-filter-check">
						<input type="checkbox" bind:checked={auditHideComplete} />
						<span>Hide complete groups</span>
					</label>
				{/if}
				<input
					class="audit-filter-input mono"
					type="search"
					placeholder="Filter requirements, courses, terms…"
					bind:value={auditSearch}
				/>
			</div>
		</div>

		{#if filteredAuditSections.length > 0}
			<div class="audit-sections">
				{#each filteredAuditSections as sec}
					<section class="audit-section">
						<div class="audit-section-head">
							<h3>{sec.title}</h3>
							{#if sec.metaLine}
								<span class="meta-pill mono">{sec.metaLine}</span>
							{/if}
						</div>

						<div class="audit-groups">
							{#each sec.groups as grp}
								{@const groupRefCourses = [
									...new Set(
										grp.rows.filter((r) => !r.isNotUsedRow).flatMap((r) => r.referencedCourses)
									)
								]}
								<div class="audit-group agroup-{grp.status}">
									<div class="audit-group-head">
										<span class="audit-status-pill astatus-{grp.status} mono">
											{auditStatusSymbol(grp.status)} {auditStatusLabel(grp.status)}
										</span>
										<strong class="audit-group-title">{grp.title}</strong>
										{#if grp.metaLine}
											<span class="meta-pill mono">{grp.metaLine}</span>
										{/if}
										{#if groupRefCourses.length >= 2}
											<button
												class="board-section-tree-btn mono"
												onclick={() => onFocusOnSection(grp.title, groupRefCourses, 'audit')}
												title="Open prerequisite arrow tree for {groupRefCourses.length} courses in {grp.title}"
											>
												Tree ({groupRefCourses.length})
											</button>
										{/if}
									</div>

									<div class="audit-rows">
										{#each grp.rows as row}
											{@const showRefPills =
												row.referencedCourses.length > 0 &&
												(row.status === 'not_complete' || row.referencedCourses.length > 1)}
											<div
												class="audit-row arow-{row.status}"
												class:arow-not-used={row.isNotUsedRow}
											>
												<div class="audit-row-left">
													<span
														class="audit-row-icon aicon-{row.status} mono"
														title={auditStatusLabel(row.status)}
													>
														{auditStatusSymbol(row.status)}
													</span>
													<div class="audit-row-desc">
														<div class="audit-row-label">{row.label}</div>
														{#if showRefPills}
															<div class="audit-ref-pills">
																{#each row.referencedCourses as refCode}
																	{@const live = flowchart?.progress.courses[refCode]}
																	{@const liveSt =
																		live?.status ??
																		(completedCourses.includes(refCode)
																			? 'completed'
																			: inProgressCourses.includes(refCode)
																				? 'in_progress'
																				: null)}
																	<button
																		class="audit-ref-chip mono {liveSt ? `aref-${liveSt}` : ''}"
																		onclick={() => onInspectCourse(refCode)}
																		title={live?.missing_enforced
																			? `${refCode} — Missing: ${live.missing_enforced}`
																			: liveSt
																				? `${refCode} (${liveSt.replace(/_/g, ' ')})`
																				: `Inspect ${refCode}`}
																	>
																		{#if liveSt === 'completed'}✓{:else if liveSt === 'in_progress'}◔{:else if liveSt === 'eligible' || liveSt === 'eligible_with_coreq'}▶{:else if liveSt === 'locked'}🔒{/if}
																		{refCode}
																	</button>
																{/each}
																{#if row.referencedCourses.length > 1}
																	<button
																		class="audit-ref-tree-btn mono"
																		onclick={() =>
																			onFocusOnSection(
																				row.label.slice(0, 60),
																				row.referencedCourses,
																				'audit'
																			)}
																		title="View prerequisite tree for these options"
																	>
																		Tree
																	</button>
																{/if}
															</div>
														{/if}
													</div>
												</div>

												<div class="audit-row-right">
													{#if row.valueText}
														<div class="audit-row-val mono">{row.valueText}</div>
													{/if}
													{#if row.courses.length > 0}
														<div class="audit-course-list">
															{#each row.courses as c}
																{@const inspectTarget =
																	c.mappedTo ?? (c.isDepartmentalX ? null : c.code)}
																<div
																	class="audit-course-item"
																	class:acourse-ip={c.inProgress}
																>
																	<span class="audit-course-term mono muted">{c.term}</span>
																	{#if inspectTarget}
																		<button
																			class="audit-course-code mono bold"
																			onclick={() => onInspectCourse(inspectTarget)}
																			title={c.mappedTo
																				? `Inspect equivalent ${c.mappedTo}`
																				: `Inspect ${c.code}`}
																		>
																			{c.code}
																		</button>
																	{:else}
																		<span class="audit-course-code mono bold muted">
																			{c.code}
																		</span>
																	{/if}
																	<span class="audit-course-title">
																		{c.title}
																		{#if c.subtitle}
																			<span class="muted">({c.subtitle})</span>
																		{/if}
																	</span>
																	{#if c.mappedTo}
																		<span
																			class="audit-map-pill mono"
																			title="Mapped to {c.mappedTo} for prerequisites and requirement tracking"
																		>
																			→ {c.mappedTo}
																		</span>
																	{/if}
																	<span class="audit-course-cr mono muted">
																		{c.credits.toFixed(2)}
																	</span>
																	<span
																		class="audit-grade-pill mono {c.inProgress
																			? 'agrade-ip'
																			: c.isTransfer
																				? 'agrade-t'
																				: row.isNotUsedRow
																					? 'agrade-nu'
																					: 'agrade-pass'}"
																	>
																		{c.inProgress ? 'IP' : c.grade}
																	</span>
																</div>
															{/each}
														</div>
													{:else if !row.valueText}
														<span class="tiny muted mono">—</span>
													{/if}
													{#if row.notes.length > 0}
														<div class="audit-row-notes tiny muted">
															{#each row.notes as note}
																<div>↳ {note}</div>
															{/each}
														</div>
													{/if}
												</div>
											</div>
										{/each}
									</div>
								</div>
							{/each}
						</div>
					</section>
				{/each}
			</div>
		{:else}
			<div class="empty-state">No audit requirements match the current filter.</div>
		{/if}
	{/if}
</div>
