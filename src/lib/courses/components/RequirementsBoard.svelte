<script lang="ts">
	import type {
		FlowchartMode,
		ImportanceScore,
		ProgramDefinition,
		TrackSummary
	} from '../types.ts';

	export interface BoardCardItem {
		code: string;
		title: string;
		credits: string;
		offered_terms: string[];
		status: string;
		needed_coreqs: string[];
		is_mde: boolean;
		in_track: boolean;
		track_note: string;
		importance: ImportanceScore | null;
	}

	export interface BoardSectionItem {
		id: string;
		label: string;
		ruleBadge: string;
		minGrade?: string;
		statusText: string;
		satisfied: boolean;
		note?: string;
		rolloverNote?: string;
		concurrentWith: string[];
		cards: BoardCardItem[];
	}

	let {
		boardSections,
		boardFilter = $bindable<'all' | 'eligible' | 'remaining' | 'done'>('all'),
		boardTrackOnly = $bindable(false),
		mode,
		activeProgram,
		activeTrackObj,
		inspectedCourseCode = null,
		formatImportanceTooltip,
		onInspectCourse,
		onFocusOnSection,
		onFocusOnCourse,
		onToggleCompleted,
		onToggleInProgress
	}: {
		boardSections: BoardSectionItem[];
		boardFilter: 'all' | 'eligible' | 'remaining' | 'done';
		boardTrackOnly: boolean;
		mode: FlowchartMode;
		activeProgram: ProgramDefinition | null;
		activeTrackObj: TrackSummary | null;
		inspectedCourseCode?: string | null;
		formatImportanceTooltip: (imp: ImportanceScore) => string;
		onInspectCourse: (code: string) => void;
		onFocusOnSection: (label: string, courses: string[]) => void;
		onFocusOnCourse: (code: string) => void;
		onToggleCompleted: (code: string) => void;
		onToggleInProgress: (code: string) => void;
	} = $props();
</script>

<div class="board-viewport">
	<div class="board-bar">
		<div class="board-bar-group">
			<button
				class="mini-btn"
				class:active={boardFilter === 'all'}
				onclick={() => (boardFilter = 'all')}
			>
				All Classes
			</button>
			<button
				class="mini-btn"
				class:active={boardFilter === 'eligible'}
				onclick={() => (boardFilter = 'eligible')}
			>
				▶ Eligible
			</button>
			<button
				class="mini-btn"
				class:active={boardFilter === 'remaining'}
				onclick={() => (boardFilter = 'remaining')}
			>
				Remaining
			</button>
			<button
				class="mini-btn"
				class:active={boardFilter === 'done'}
				onclick={() => (boardFilter = 'done')}
			>
				✓ Done / ◔ IP
			</button>
		</div>
		<div class="board-bar-group">
			{#if mode === 'track' && activeTrackObj}
				<label class="tiny-check eligible-filter-check">
					<input type="checkbox" bind:checked={boardTrackOnly} />
					<span>Only {activeTrackObj.label} courses</span>
				</label>
			{/if}
			<span class="muted tiny">
				Click any course for prerequisites, track unlocks &amp; focused arrow graph
			</span>
		</div>
	</div>

	{#if boardSections.length > 0}
		<div class="board-sections">
			{#each boardSections as sec}
				<section class="board-section" class:section-satisfied={sec.satisfied}>
					<div class="board-section-head">
						<div class="board-section-title-row">
							<h3>{sec.label}</h3>
							<span class="board-rule-pill mono">{sec.ruleBadge}</span>
							{#if sec.minGrade}
								<span class="meta-pill mono">Min {sec.minGrade}</span>
							{/if}
							{#if sec.statusText}
								<span class="board-status-pill mono" class:rule-done={sec.satisfied}>
									{sec.statusText}
								</span>
							{/if}
							<button
								class="board-section-tree-btn mono"
								onclick={() =>
									onFocusOnSection(
										sec.label,
										sec.cards.map((c) => c.code)
									)}
								title="Open arrow dependency tree for all {sec.cards.length} courses in {sec.label}"
							>
								Tree ({sec.cards.length})
							</button>
						</div>
						{#if sec.note}
							<p class="board-section-note">{sec.note}</p>
						{/if}
						{#if sec.rolloverNote}
							<p class="board-section-rollover">↳ {sec.rolloverNote}</p>
						{/if}
						{#if sec.concurrentWith.length > 0}
							<p class="board-section-concurrent mono tiny">
								Concurrent with: {sec.concurrentWith.join(', ')}
							</p>
						{/if}
					</div>

					<div class="board-grid">
						{#each sec.cards as card}
							{@const isDone = card.status === 'completed'}
							{@const isIp = card.status === 'in_progress'}
							{@const isElig =
								card.status === 'eligible' || card.status === 'eligible_with_coreq'}
							<div
								class="board-card bstatus-{card.status}"
								class:selected={inspectedCourseCode === card.code}
							>
								<button class="board-card-hit" onclick={() => onInspectCourse(card.code)}>
									<div class="board-card-top">
										<span class="mono bold board-card-code">
											{#if isDone}✓{:else if isIp}◔{:else if isElig}▶{/if}
											{card.code}
										</span>
										<div class="board-card-badges">
											{#if card.in_track && mode === 'track'}
												<span class="track-star-pill mono">Track</span>
											{/if}
											{#if card.is_mde}
												<span class="mde-pill">{activeProgram?.capstone_badge ?? '★'}</span>
											{/if}
											{#if card.importance && !isDone && !isIp}
												<span
													class="imp-pill imp-{card.importance.tier}"
													title={formatImportanceTooltip(card.importance)}
												>
													{card.importance.score}
												</span>
											{/if}
										</div>
									</div>
									{#if card.title}
										<div class="board-card-title">{card.title}</div>
									{/if}
									{#if card.track_note && mode === 'track'}
										<div class="board-card-note">{card.track_note}</div>
									{/if}
									<div class="board-card-meta mono">
										{#if card.credits}
											<span>{card.credits} cr</span>
										{/if}
										{#if card.offered_terms.length > 0}
											<span>{card.offered_terms.join(' · ')}</span>
										{/if}
										{#if card.status === 'eligible_with_coreq' && card.needed_coreqs.length > 0}
											<span class="coreq-pill">co-req: {card.needed_coreqs.join(', ')}</span>
										{/if}
									</div>
								</button>
								<div class="board-card-actions">
									<button
										class="status-btn done"
										class:active={isDone}
										onclick={() => onToggleCompleted(card.code)}
										title="Mark completed"
									>
										✓
									</button>
									<button
										class="status-btn ip"
										class:active={isIp}
										onclick={() => onToggleInProgress(card.code)}
										title="Mark in progress"
									>
										◔
									</button>
									<button
										class="board-tree-btn mono"
										onclick={() => onFocusOnCourse(card.code)}
										title="Open arrow dependency flowchart for {card.code}"
									>
										Tree
									</button>
								</div>
							</div>
						{/each}
					</div>
				</section>
			{/each}
		</div>
	{:else}
		<div class="empty-state">No courses match the current section filter.</div>
	{/if}
</div>
