<script lang="ts">
	import type { CourseSectionGroup, NoteSummaryItem } from './organization';

	interface Props {
		courses: CourseSectionGroup[];
		focusCourseKey: string;
		starredNotes: NoteSummaryItem[];
		recentNotes: NoteSummaryItem[];
		syncUnlocked: boolean;
		onSelectNote: (path: string) => void;
		onClearFocus: () => void;
		onFocusCourse: (courseKey: string) => void;
		onOpenNewNote: (prefix?: string) => void;
		onCloseLibrary: () => void;
	}

	let {
		courses,
		focusCourseKey,
		starredNotes,
		recentNotes,
		syncUnlocked,
		onSelectNote,
		onClearFocus,
		onFocusCourse,
		onOpenNewNote,
		onCloseLibrary
	}: Props = $props();

	const focusedCourse = $derived.by(() => {
		if (!focusCourseKey) return null;
		return courses.find((c) => c.meta.key === focusCourseKey) || null;
	});

	function defaultPrefixForCourse(courseKey: string): string {
		if (courseKey === 'classes') return 'quantum/notes/';
		return `${courseKey}/notes/`;
	}
</script>

<div class="library-view">
	{#if focusedCourse}
		<div class="library-header">
			<div>
				<div class="library-kicker">
					<button type="button" class="link-btn" onclick={onClearFocus}>← All Vault Sections</button>
					<span>·</span>
					<span>{focusedCourse.totalCount} notes</span>
				</div>
				<h1 class="library-title">{focusedCourse.meta.code} — {focusedCourse.meta.name}</h1>
			</div>
			<div class="library-actions">
				{#if syncUnlocked}
					<button
						type="button"
						class="lib-primary-btn"
						onclick={() => onOpenNewNote(defaultPrefixForCourse(focusedCourse.meta.key))}
					>
						+ New {focusedCourse.meta.code} Note
					</button>
				{/if}
				<button type="button" class="lib-btn" onclick={onCloseLibrary}>Back to Note</button>
			</div>
		</div>

		<div class="course-subfolders-grid">
			{#each focusedCourse.subfolders as sf}
				<section
					class="lib-section-card"
					class:sf-personal={sf.key === 'notes'}
					class:sf-recordings={sf.key === 'recordings'}
				>
					<div class="lib-section-head">
						<h2>{sf.label}</h2>
						<span class="lib-badge">{sf.items.length}</span>
					</div>
					<div class="lib-note-list">
						{#each sf.items as item}
							<button
								type="button"
								class="lib-note-row"
								onclick={() => onSelectNote(item.note.path)}
							>
								<span class="lib-note-title">{item.note.title}</span>
								<span class="lib-note-rel">
									{item.displayRel.replace(/\.md$/i, '')}
									{#if item.note.doc_date}
										· {item.note.doc_date}
									{/if}
								</span>
							</button>
						{/each}
					</div>
				</section>
			{/each}
		</div>
	{:else}
		<div class="library-header">
			<div>
				<div class="library-kicker">CLASS NOTES LIBRARY</div>
				<h1 class="library-title">UMich Courses &amp; Study Index</h1>
			</div>
			<div class="library-actions">
				{#if syncUnlocked}
					<button type="button" class="lib-primary-btn" onclick={() => onOpenNewNote()}>
						+ New Note
					</button>
				{/if}
				<button type="button" class="lib-btn" onclick={onCloseLibrary}>Back to Reader</button>
			</div>
		</div>

		{#if starredNotes.length > 0}
			<section class="quick-strip">
				<h2 class="strip-heading">★ Starred Notes</h2>
				<div class="quick-cards">
					{#each starredNotes as sn}
						<button type="button" class="quick-card" onclick={() => onSelectNote(sn.path)}>
							<span class="quick-card-course">{sn.course}</span>
							<span class="quick-card-title">{sn.title}</span>
						</button>
					{/each}
				</div>
			</section>
		{/if}

		{#if recentNotes.length > 0}
			<section class="quick-strip">
				<h2 class="strip-heading">Recently Updated</h2>
				<div class="quick-cards">
					{#each recentNotes.slice(0, 6) as rn}
						<button type="button" class="quick-card" onclick={() => onSelectNote(rn.path)}>
							<span class="quick-card-course">{rn.course}</span>
							<span class="quick-card-title">{rn.title}</span>
						</button>
					{/each}
				</div>
			</section>
		{/if}

		<section class="domain-overview">
			<h2 class="strip-heading">UMich Classes ({courses.reduce((s, c) => s + c.totalCount, 0)})</h2>
			<div class="courses-grid">
				{#each courses as course}
					<div class="course-card">
						<div class="course-card-top">
							<div>
								<div class="course-card-code accent-{course.meta.accent}">{course.meta.code}</div>
								<h3 class="course-card-name">{course.meta.name}</h3>
							</div>
							<button
								type="button"
								class="lib-btn"
								onclick={() => onFocusCourse(course.meta.key)}
							>
								Browse ({course.totalCount})
							</button>
						</div>
						<div class="course-card-counts">
							{#each course.subfolders as sf}
								<span
									class="sf-pill"
									class:sf-personal={sf.key === 'notes'}
									class:sf-recordings={sf.key === 'recordings'}
								>
									{sf.label}: {sf.items.length}
								</span>
							{/each}
						</div>
						<div class="course-card-highlights">
							{#each (course.subfolders.find((s) => s.key === 'notes') || course.subfolders[0])?.items.slice(0, 3) || [] as item}
								<button
									type="button"
									class="highlight-link"
									onclick={() => onSelectNote(item.note.path)}
								>
									{item.note.title}
								</button>
							{/each}
						</div>
					</div>
				{/each}
			</div>
		</section>
	{/if}
</div>

<style>
	.library-view {
		display: flex;
		flex-direction: column;
		gap: 1.25rem;
	}

	.library-header {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 0.75rem;
		padding-bottom: 0.85rem;
		border-bottom: 1px solid var(--mp-border);
	}

	.library-kicker {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		font-family: var(--mono-font, ui-monospace, monospace);
		font-size: 0.72rem;
		color: var(--mp-text-muted);
		margin-bottom: 0.25rem;
	}

	.link-btn {
		background: transparent;
		border: none;
		padding: 0;
		color: var(--mp-cyan);
		font-family: inherit;
		font-size: inherit;
		cursor: pointer;
	}
	.link-btn:hover {
		color: var(--mp-red);
	}

	.library-title {
		margin: 0;
		font-size: 1.3rem;
		color: var(--mp-text);
	}

	.library-actions {
		display: flex;
		gap: 0.45rem;
		flex-wrap: wrap;
	}

	.lib-btn {
		background: var(--mp-bg);
		border: 1px solid var(--mp-border-strong);
		color: var(--mp-text-body);
		padding: 0.3rem 0.65rem;
		border-radius: 4px;
		font-family: var(--mono-font, ui-monospace, monospace);
		font-size: 0.74rem;
		cursor: pointer;
	}
	.lib-btn:hover {
		border-color: var(--mp-red);
		color: var(--mp-red);
	}

	.lib-primary-btn {
		background: var(--mp-btn-bg);
		border: 1px solid transparent;
		color: var(--mp-btn-fg);
		padding: 0.32rem 0.72rem;
		border-radius: 4px;
		font-family: var(--mono-font, ui-monospace, monospace);
		font-size: 0.74rem;
		font-weight: 600;
		cursor: pointer;
	}
	.lib-primary-btn:hover {
		background: var(--mp-btn-hover);
		color: var(--mp-btn-hover-fg);
	}

	.strip-heading {
		margin: 0 0 0.55rem;
		font-family: var(--mono-font, ui-monospace, monospace);
		font-size: 0.76rem;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		color: var(--mp-text-muted);
	}

	.quick-cards {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
		gap: 0.55rem;
	}

	.quick-card {
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
		text-align: left;
		padding: 0.6rem 0.75rem;
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border);
		border-radius: 4px;
		cursor: pointer;
	}
	.quick-card:hover {
		border-color: var(--mp-red);
		background: var(--mp-bg-subtle);
	}

	.quick-card-course {
		font-family: var(--mono-font, ui-monospace, monospace);
		font-size: 0.67rem;
		color: var(--mp-purple);
		text-transform: uppercase;
	}

	.quick-card-title {
		font-size: 0.83rem;
		font-weight: 600;
		color: var(--mp-text);
		line-height: 1.3;
	}

	.courses-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(290px, 1fr));
		gap: 0.85rem;
	}

	.course-card {
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border);
		border-radius: 5px;
		padding: 0.85rem;
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
	}

	.course-card-top {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 0.5rem;
	}

	.course-card-code {
		font-family: var(--mono-font, ui-monospace, monospace);
		font-size: 0.72rem;
		font-weight: 700;
		color: var(--mp-red);
	}
	.course-card-code.accent-purple {
		color: var(--mp-purple);
	}
	.course-card-code.accent-cyan {
		color: var(--mp-cyan);
	}
	.course-card-code.accent-green {
		color: var(--mp-green);
	}
	.course-card-code.accent-yellow {
		color: var(--mp-yellow);
	}
	.course-card-code.accent-orange {
		color: var(--mp-orange);
	}

	.course-card-name {
		margin: 0.1rem 0 0;
		font-size: 0.96rem;
		color: var(--mp-text);
	}

	.course-card-counts {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem;
	}

	.sf-pill {
		background: var(--mp-bg);
		border: 1px solid var(--mp-border);
		border-radius: 3px;
		padding: 0.12rem 0.42rem;
		font-family: var(--mono-font, ui-monospace, monospace);
		font-size: 0.68rem;
		color: var(--mp-text-muted);
	}
	.sf-pill.sf-personal {
		border-color: var(--mp-cyan);
		color: var(--mp-cyan);
	}
	.sf-pill.sf-recordings {
		border-color: var(--mp-purple);
		color: var(--mp-purple);
	}

	.course-card-highlights {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		border-top: 1px solid var(--mp-border);
		padding-top: 0.45rem;
	}

	.highlight-link {
		background: transparent;
		border: none;
		padding: 0.15rem 0;
		text-align: left;
		color: var(--mp-text-body);
		font-size: 0.8rem;
		cursor: pointer;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.highlight-link:hover {
		color: var(--mp-cyan);
	}

	.course-subfolders-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(340px, 1fr));
		gap: 0.95rem;
	}

	.lib-section-card {
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border);
		border-radius: 5px;
		padding: 0.85rem;
		display: flex;
		flex-direction: column;
		gap: 0.55rem;
	}
	.lib-section-card.sf-personal {
		border-top: 2px solid var(--mp-cyan);
	}
	.lib-section-card.sf-recordings {
		border-top: 2px solid var(--mp-purple);
	}

	.lib-section-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		border-bottom: 1px solid var(--mp-border);
		padding-bottom: 0.45rem;
	}

	.lib-section-head h2 {
		margin: 0;
		font-size: 0.92rem;
		color: var(--mp-text);
	}

	.lib-badge {
		font-family: var(--mono-font, ui-monospace, monospace);
		font-size: 0.72rem;
		color: var(--mp-text-muted);
	}

	.lib-note-list {
		display: flex;
		flex-direction: column;
		gap: 2px;
		max-height: 360px;
		overflow-y: auto;
	}

	.lib-note-row {
		display: flex;
		flex-direction: column;
		text-align: left;
		padding: 0.35rem 0.45rem;
		border: none;
		border-radius: 3px;
		background: transparent;
		cursor: pointer;
	}
	.lib-note-row:hover {
		background: var(--mp-bg-subtle);
	}

	.lib-note-title {
		font-size: 0.82rem;
		font-weight: 500;
		color: var(--mp-text);
	}

	.lib-note-rel {
		font-family: var(--mono-font, ui-monospace, monospace);
		font-size: 0.68rem;
		color: var(--mp-text-faint);
	}
</style>
