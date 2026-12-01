<script lang="ts">
	import { onMount } from 'svelte';
	import { appUrl } from '../../lib/apps.ts';
	import type {
		BootstrapResponse,
		CourseData,
		FlowchartDirection,
		FlowchartMode,
		FlowchartResponse
	} from '../../lib/courses/types.ts';

	const STORAGE_COMPLETED = 'umflow-completed-v1';
	const STORAGE_IN_PROGRESS = 'umflow-in-progress-v1';
	const STORAGE_CUSTOM = 'umflow-custom-courses-v1';

	let theme = $state<'light' | 'dark'>('light');
	let mermaidReady = $state(false);
	let loadingBootstrap = $state(true);
	let loadingFlowchart = $state(false);
	let errorMessage = $state('');

	let bootstrap = $state<BootstrapResponse | null>(null);
	let flowchart = $state<FlowchartResponse | null>(null);

	// Guided UI state
	let mode = $state<FlowchartMode>('track');
	let selectedTrack = $state('quantum');
	let selectedCourse = $state('EECS 473');
	let customCourses = $state<string[]>(['EECS 473', 'EECS 479', 'EECS 400']);
	let direction = $state<FlowchartDirection>('TD');
	let includeAdvisory = $state(true);
	let includeUnlocks = $state(false);
	let includeLegend = $state(true);
	let highlightProgress = $state(true);
	let showRawCode = $state(false);
	let mobileSidebarOpen = $state(false);

	// User progress (persisted in localStorage)
	let completedCourses = $state<string[]>([]);
	let inProgressCourses = $state<string[]>([]);
	let showProgressSection = $state(true);

	// Search inputs
	let courseSearch = $state('');
	let progressSearch = $state('');

	// Detail drawer
	let inspectedCourse = $state<CourseData | null>(null);
	let loadingDetail = $state(false);

	// SVG Pan/Zoom state
	let svgHtml = $state('');
	let renderError = $state('');
	let zoom = $state(1);
	let panX = $state(0);
	let panY = $state(0);
	let isPanning = $state(false);
	let panStartX = 0;
	let panStartY = 0;
	let panMoved = false;
	let renderSeq = 0;

	// Copy feedback
	let copyLabel = $state('Copy .mmd');

	// Map sanitized Mermaid node IDs back to course codes for SVG click handling
	let nodeIdToCode = $derived.by(() => {
		const map = new Map<string, string>();
		if (!flowchart) return map;
		for (const node of flowchart.graph.nodes) {
			if (node.kind === 'course') {
				map.set(node.id, node.code);
			}
		}
		return map;
	});

	let filteredCoursePicker = $derived.by(() => {
		const all = bootstrap?.courses ?? [];
		const q = courseSearch.trim().toLowerCase();
		const qCompact = q.replace(/\s+/g, '');
		if (!q) {
			return all.filter((c) => c.category_key !== null).slice(0, 30);
		}
		return all
			.filter((c) => {
				const codeL = c.code.toLowerCase();
				return (
					codeL.includes(q) ||
					codeL.replace(/\s+/g, '').includes(qCompact) ||
					c.title.toLowerCase().includes(q)
				);
			})
			.slice(0, 25);
	});

	let filteredProgressPicker = $derived.by(() => {
		const all = bootstrap?.courses ?? [];
		const q = progressSearch.trim().toLowerCase();
		const qCompact = q.replace(/\s+/g, '');
		if (!q) {
			return all
				.filter((c) => c.category_key === 'coe_core' || c.category_key === 'ce_core' || c.category_key === 'core_electives')
				.slice(0, 24);
		}
		return all
			.filter((c) => {
				const codeL = c.code.toLowerCase();
				return (
					codeL.includes(q) ||
					codeL.replace(/\s+/g, '').includes(qCompact) ||
					c.title.toLowerCase().includes(q)
				);
			})
			.slice(0, 20);
	});

	function apiPath(path: string): string {
		return appUrl('courses', path);
	}

	function applyTheme(next: 'light' | 'dark') {
		theme = next === 'dark' ? 'dark' : 'light';
		if (typeof document !== 'undefined') {
			document.documentElement.setAttribute('data-theme', theme);
		}
		try {
			localStorage.setItem('peckhamr-theme', theme);
		} catch {
			// ignore storage quota errors
		}
	}

	function toggleTheme() {
		applyTheme(theme === 'dark' ? 'light' : 'dark');
	}

	function persistProgress() {
		try {
			localStorage.setItem(STORAGE_COMPLETED, JSON.stringify(completedCourses));
			localStorage.setItem(STORAGE_IN_PROGRESS, JSON.stringify(inProgressCourses));
			localStorage.setItem(STORAGE_CUSTOM, JSON.stringify(customCourses));
		} catch {
			// ignore
		}
	}

	function toggleCompleted(code: string) {
		if (completedCourses.includes(code)) {
			completedCourses = completedCourses.filter((c) => c !== code);
		} else {
			completedCourses = [...completedCourses, code].sort();
			inProgressCourses = inProgressCourses.filter((c) => c !== code);
		}
		persistProgress();
	}

	function toggleInProgress(code: string) {
		if (inProgressCourses.includes(code)) {
			inProgressCourses = inProgressCourses.filter((c) => c !== code);
		} else {
			inProgressCourses = [...inProgressCourses, code].sort();
			completedCourses = completedCourses.filter((c) => c !== code);
		}
		persistProgress();
	}

	function resetProgress() {
		completedCourses = [];
		inProgressCourses = [];
		persistProgress();
	}

	function addCustomCourse(code: string) {
		if (!customCourses.includes(code)) {
			customCourses = [...customCourses, code];
			persistProgress();
		}
		courseSearch = '';
	}

	function removeCustomCourse(code: string) {
		customCourses = customCourses.filter((c) => c !== code);
		persistProgress();
	}

	function focusOnCourse(code: string) {
		selectedCourse = code;
		mode = 'course';
		courseSearch = '';
		mobileSidebarOpen = false;
	}

	async function inspectCourse(code: string) {
		loadingDetail = true;
		try {
			const res = await fetch(apiPath(`/api/courses/${encodeURIComponent(code)}`));
			if (res.ok) {
				inspectedCourse = (await res.json()) as CourseData;
			}
		} catch {
			// ignore transient error
		} finally {
			loadingDetail = false;
		}
	}

	async function fetchFlowchart() {
		if (!bootstrap) return;
		if (mode === 'custom' && customCourses.length === 0) {
			flowchart = null;
			svgHtml = '';
			return;
		}
		loadingFlowchart = true;
		errorMessage = '';
		try {
			const res = await fetch(apiPath('/api/flowchart'), {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					mode,
					track: selectedTrack,
					course: selectedCourse,
					courses: customCourses,
					completed: completedCourses,
					in_progress: inProgressCourses,
					include_advisory: includeAdvisory,
					include_unlocks: includeUnlocks,
					direction,
					include_legend: includeLegend,
					highlight_progress: highlightProgress,
					theme
				})
			});
			const data = (await res.json()) as FlowchartResponse & { detail?: string };
			if (!res.ok) {
				errorMessage = data.detail || 'Failed to build flowchart';
				return;
			}
			flowchart = data;
		} catch (err) {
			errorMessage = err instanceof Error ? err.message : 'Network error loading flowchart';
		} finally {
			loadingFlowchart = false;
		}
	}

	async function renderMermaidDiagram(code: string, activeTheme: 'light' | 'dark') {
		if (!mermaidReady || !code || typeof window === 'undefined') return;
		const m = (window as unknown as { mermaid?: { initialize: (cfg: Record<string, unknown>) => void; render: (id: string, def: string) => Promise<{ svg: string }> } }).mermaid;
		if (!m) return;

		const seq = ++renderSeq;
		renderError = '';
		try {
			m.initialize({
				startOnLoad: false,
				securityLevel: 'strict',
				htmlLabels: true,
				theme: activeTheme === 'dark' ? 'dark' : 'default',
				flowchart: {
					useMaxWidth: false,
					curve: 'basis',
					nodeSpacing: 34,
					rankSpacing: 46
				}
			});
			const { svg } = await m.render(`umflow_svg_${seq}`, code);
			if (seq === renderSeq) {
				svgHtml = svg;
			}
		} catch (err) {
			if (seq === renderSeq) {
				renderError = err instanceof Error ? err.message : 'Mermaid render error';
			}
		}
	}

	function handleCanvasClick(event: MouseEvent) {
		if (panMoved) return;
		const target = event.target as HTMLElement | null;
		const nodeGroup = target?.closest?.('g.node') as SVGGElement | null;
		if (!nodeGroup) return;

		// Mermaid generates IDs like "flowchart-EECS_370-12"
		const rawId = nodeGroup.id || '';
		for (const [nid, code] of nodeIdToCode.entries()) {
			if (
				rawId === nid ||
				rawId.startsWith(`flowchart-${nid}-`) ||
				rawId.includes(`-${nid}-`)
			) {
				inspectCourse(code);
				return;
			}
		}
	}

	function handlePointerDown(event: PointerEvent) {
		if (event.button !== 0) return;
		isPanning = true;
		panMoved = false;
		panStartX = event.clientX - panX;
		panStartY = event.clientY - panY;
	}

	function handlePointerMove(event: PointerEvent) {
		if (!isPanning) return;
		const nextX = event.clientX - panStartX;
		const nextY = event.clientY - panStartY;
		if (Math.abs(nextX - panX) > 4 || Math.abs(nextY - panY) > 4) {
			panMoved = true;
		}
		panX = nextX;
		panY = nextY;
	}

	function handlePointerUp() {
		isPanning = false;
	}

	function handleWheel(event: WheelEvent) {
		if (!event.ctrlKey && !event.metaKey) return;
		event.preventDefault();
		const factor = event.deltaY < 0 ? 1.12 : 0.89;
		zoom = Math.min(Math.max(zoom * factor, 0.25), 3.0);
	}

	function resetView() {
		zoom = 1;
		panX = 0;
		panY = 0;
	}

	async function copyMermaid() {
		if (!flowchart) return;
		try {
			await navigator.clipboard.writeText(flowchart.mermaid);
			copyLabel = 'Copied!';
			setTimeout(() => {
				copyLabel = 'Copy .mmd';
			}, 1600);
		} catch {
			copyLabel = 'Copy failed';
		}
	}

	function downloadFile(filename: string, content: string, mime: string) {
		const blob = new Blob([content], { type: mime });
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = filename;
		a.click();
		URL.revokeObjectURL(url);
	}

	function fileSlug(): string {
		if (mode === 'full') return 'umich_ce_full';
		if (mode === 'track') return `umich_ce_${selectedTrack}`;
		if (mode === 'course') return `umich_${selectedCourse.toLowerCase().replace(/\s+/g, '_')}`;
		return 'umich_ce_custom_plan';
	}

	function downloadMmd() {
		if (!flowchart) return;
		downloadFile(`${fileSlug()}.mmd`, flowchart.mermaid, 'text/plain;charset=utf-8');
	}

	function downloadMd() {
		if (!flowchart) return;
		const md = `# ${flowchart.title}\n\n\`\`\`mermaid\n${flowchart.mermaid.trimEnd()}\n\`\`\`\n`;
		downloadFile(`${fileSlug()}.md`, md, 'text/markdown;charset=utf-8');
	}

	function downloadSvg() {
		if (!svgHtml) return;
		downloadFile(`${fileSlug()}.svg`, svgHtml, 'image/svg+xml;charset=utf-8');
	}

	$effect(() => {
		// Re-fetch flowchart whenever guided controls or progress change
		void mode;
		void selectedTrack;
		void selectedCourse;
		void customCourses;
		void direction;
		void includeAdvisory;
		void includeUnlocks;
		void includeLegend;
		void highlightProgress;
		void completedCourses;
		void inProgressCourses;
		void theme;
		if (bootstrap) {
			fetchFlowchart();
		}
	});

	$effect(() => {
		if (mermaidReady && flowchart?.mermaid) {
			renderMermaidDiagram(flowchart.mermaid, theme);
		}
	});

	onMount(async () => {
		try {
			const savedTheme = localStorage.getItem('peckhamr-theme');
			if (savedTheme === 'dark' || savedTheme === 'light') {
				applyTheme(savedTheme);
			}
			const savedDone = localStorage.getItem(STORAGE_COMPLETED);
			if (savedDone) completedCourses = JSON.parse(savedDone);
			const savedIp = localStorage.getItem(STORAGE_IN_PROGRESS);
			if (savedIp) inProgressCourses = JSON.parse(savedIp);
			const savedCustom = localStorage.getItem(STORAGE_CUSTOM);
			if (savedCustom) customCourses = JSON.parse(savedCustom);
		} catch {
			// ignore malformed localStorage
		}

		if ((window as unknown as { mermaid?: unknown }).mermaid) {
			mermaidReady = true;
		}

		try {
			const res = await fetch(apiPath('/api/bootstrap'));
			if (!res.ok) throw new Error(`Bootstrap failed (${res.status})`);
			bootstrap = (await res.json()) as BootstrapResponse;
		} catch (err) {
			errorMessage = err instanceof Error ? err.message : 'Failed to load catalog';
		} finally {
			loadingBootstrap = false;
		}
	});
</script>

<svelte:head>
	<title>UMich CE Course Flowcharts — courses.peckhamr.com</title>
	<script
		src="https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.min.js"
		onload={() => {
			mermaidReady = true;
		}}
	></script>
</svelte:head>

<div class="shell">
	<header class="topbar">
		<div class="brand">
			<button
				class="icon-btn mobile-only"
				onclick={() => (mobileSidebarOpen = !mobileSidebarOpen)}
				aria-label="Toggle controls"
			>
				☰
			</button>
			<a class="home-link" href={appUrl('home', '/')}>peckhamr.com</a>
			<span class="sep">/</span>
			<span class="app-title">courses</span>
			{#if bootstrap}
				<span class="badge">{bootstrap.program.name}</span>
				<span class="term-pill">
					{bootstrap.terms.map((t) => t.badge).join(' · ')}
				</span>
			{/if}
		</div>

		<div class="top-actions">
			<button class="action-btn" onclick={copyMermaid} disabled={!flowchart}>
				{copyLabel}
			</button>
			<button class="action-btn" onclick={downloadMmd} disabled={!flowchart}>.mmd</button>
			<button class="action-btn" onclick={downloadMd} disabled={!flowchart}>.md</button>
			<button class="action-btn" onclick={downloadSvg} disabled={!svgHtml}>.svg</button>
			<button
				class="action-btn"
				class:active={showRawCode}
				onclick={() => (showRawCode = !showRawCode)}
			>
				{showRawCode ? 'Diagram' : 'Code'}
			</button>
			<button class="icon-btn" onclick={toggleTheme} title="Toggle light/dark theme">
				{theme === 'dark' ? '☀' : '☾'}
			</button>
		</div>
	</header>

	<div class="workspace">
		<aside class="sidebar" class:open={mobileSidebarOpen}>
			<section class="panel">
				<h2 class="panel-title">View Mode</h2>
				<div class="mode-grid">
					<button class="mode-btn" class:active={mode === 'track'} onclick={() => (mode = 'track')}>
						Tracks
					</button>
					<button
						class="mode-btn"
						class:active={mode === 'course'}
						onclick={() => (mode = 'course')}
					>
						Single Class
					</button>
					<button
						class="mode-btn"
						class:active={mode === 'custom'}
						onclick={() => (mode = 'custom')}
					>
						Custom Plan
					</button>
					<button class="mode-btn" class:active={mode === 'full'} onclick={() => (mode = 'full')}>
						Full CE
					</button>
				</div>
			</section>

			{#if mode === 'track' && bootstrap}
				<section class="panel">
					<h2 class="panel-title">CE Specialization Track</h2>
					<div class="track-list">
						{#each bootstrap.tracks as trk}
							<button
								class="track-item"
								class:active={selectedTrack === trk.key}
								onclick={() => {
									selectedTrack = trk.key;
									mobileSidebarOpen = false;
								}}
							>
								<span class="track-name">{trk.label}</span>
								<span class="track-count">{trk.courses.length}</span>
							</button>
						{/each}
					</div>
				</section>
			{:else if mode === 'course'}
				<section class="panel">
					<h2 class="panel-title">Target Course ({selectedCourse})</h2>
					<input
						class="search-input"
						type="search"
						placeholder="Search any UMich course (e.g. EECS 479, 445)..."
						bind:value={courseSearch}
					/>
					<label class="toggle-row">
						<input type="checkbox" bind:checked={includeUnlocks} />
						<span>Also show courses unlocked by {selectedCourse}</span>
					</label>
					<div class="course-list">
						{#each filteredCoursePicker as c}
							<button
								class="course-row"
								class:active={selectedCourse === c.code}
								onclick={() => focusOnCourse(c.code)}
							>
								<span class="mono bold">{c.code}</span>
								<span class="course-row-title">{c.title}</span>
							</button>
						{/each}
					</div>
				</section>
			{:else if mode === 'custom'}
				<section class="panel">
					<h2 class="panel-title">Selected Courses ({customCourses.length})</h2>
					<div class="chip-wrap">
						{#each customCourses as code}
							<span class="chip">
								<button class="chip-label" onclick={() => inspectCourse(code)}>{code}</button>
								<button
									class="chip-x"
									onclick={() => removeCustomCourse(code)}
									aria-label="Remove {code}"
								>
									×
								</button>
							</span>
						{/each}
					</div>
					<input
						class="search-input"
						type="search"
						placeholder="Add a course to your custom plan..."
						bind:value={courseSearch}
					/>
					<label class="toggle-row">
						<input type="checkbox" bind:checked={includeUnlocks} />
						<span>Include unlocked follow-on courses</span>
					</label>
					<div class="course-list">
						{#each filteredCoursePicker as c}
							<button
								class="course-row"
								disabled={customCourses.includes(c.code)}
								onclick={() => addCustomCourse(c.code)}
							>
								<span class="mono bold">+ {c.code}</span>
								<span class="course-row-title">{c.title}</span>
							</button>
						{/each}
					</div>
				</section>
			{/if}

			<section class="panel">
				<h2 class="panel-title">Diagram Options</h2>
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
					<span>Show legend</span>
				</label>
				<label class="toggle-row">
					<input type="checkbox" bind:checked={highlightProgress} />
					<span>Highlight completed / eligible</span>
				</label>
			</section>

			<section class="panel">
				<div class="panel-head">
					<h2 class="panel-title">My Progress</h2>
					<div class="panel-head-actions">
						{#if completedCourses.length > 0 || inProgressCourses.length > 0}
							<button class="link-btn" onclick={resetProgress}>Reset</button>
						{/if}
						<button class="link-btn" onclick={() => (showProgressSection = !showProgressSection)}>
							{showProgressSection ? 'Hide' : 'Show'}
						</button>
					</div>
				</div>

				{#if flowchart}
					<div class="stats-grid">
						<div class="stat-box">
							<span class="stat-val">{flowchart.progress.credits_completed}</span>
							<span class="stat-lbl">Credits Done</span>
						</div>
						<div class="stat-box">
							<span class="stat-val">
								{Math.min(flowchart.progress.core_electives_completed, 2)}/{flowchart.progress.core_electives_required}
							</span>
							<span class="stat-lbl">Core Electives</span>
						</div>
						<div class="stat-box">
							<span class="stat-val">{flowchart.progress.mde_completed.length}/1</span>
							<span class="stat-lbl">MDE Capstone</span>
						</div>
					</div>
				{/if}

				{#if showProgressSection}
					<input
						class="search-input"
						type="search"
						placeholder="Check off completed / in-progress..."
						bind:value={progressSearch}
					/>
					<div class="course-list compact">
						{#each filteredProgressPicker as c}
							{@const isDone = completedCourses.includes(c.code)}
							{@const isIp = inProgressCourses.includes(c.code)}
							<div class="prog-row">
								<button class="prog-code mono" onclick={() => inspectCourse(c.code)}>
									{c.code}
								</button>
								<div class="prog-btns">
									<button
										class="status-btn done"
										class:active={isDone}
										onclick={() => toggleCompleted(c.code)}
										title="Mark completed"
									>
										✓
									</button>
									<button
										class="status-btn ip"
										class:active={isIp}
										onclick={() => toggleInProgress(c.code)}
										title="Mark in progress"
									>
										◔
									</button>
								</div>
							</div>
						{/each}
					</div>
				{/if}
			</section>
		</aside>

		<main class="canvas-area">
			<div class="canvas-toolbar">
				<div class="canvas-title">
					{#if flowchart}
						<strong>{flowchart.title}</strong>
						<span class="muted mono">
							{flowchart.graph.nodes.filter((n) => n.kind === 'course').length} courses ·
							{flowchart.graph.edges.length} edges
						</span>
					{:else if loadingBootstrap}
						<span>Loading UMich CE catalog…</span>
					{:else}
						<span>Select a course or track to generate a flowchart</span>
					{/if}
				</div>
				{#if !showRawCode}
					<div class="zoom-controls">
						<span class="hint muted">Click any node for details · Drag to pan · Ctrl+Scroll to zoom</span>
						<button class="mini-btn" onclick={() => (zoom = Math.max(zoom - 0.15, 0.25))}>−</button>
						<span class="mono zoom-readout">{Math.round(zoom * 100)}%</span>
						<button class="mini-btn" onclick={() => (zoom = Math.min(zoom + 0.15, 3.0))}>+</button>
						<button class="mini-btn" onclick={resetView}>Reset</button>
					</div>
				{/if}
			</div>

			{#if errorMessage || renderError}
				<div class="error-banner">{errorMessage || renderError}</div>
			{/if}

			{#if showRawCode}
				<div class="code-pane">
					<pre class="mono">{flowchart?.mermaid ?? ''}</pre>
				</div>
			{:else}
				<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
				<!-- svelte-ignore a11y_click_events_have_key_events -->
				<div
					class="svg-viewport"
					class:panning={isPanning}
					role="region"
					aria-label="Interactive course prerequisite flowchart"
					onpointerdown={handlePointerDown}
					onpointermove={handlePointerMove}
					onpointerup={handlePointerUp}
					onpointerleave={handlePointerUp}
					onwheel={handleWheel}
					onclick={handleCanvasClick}
				>
					{#if loadingFlowchart && !svgHtml}
						<div class="empty-state">Rendering flowchart…</div>
					{:else if svgHtml}
						<div
							class="svg-stage"
							style="transform: translate({panX}px, {panY}px) scale({zoom});"
						>
							{@html svgHtml}
						</div>
					{:else}
						<div class="empty-state">
							{mode === 'custom'
								? 'Add one or more courses in the left panel to build your custom flowchart.'
								: 'Initializing Mermaid renderer…'}
						</div>
					{/if}
				</div>
			{/if}
		</main>

		{#if inspectedCourse}
			{@const isDone = completedCourses.includes(inspectedCourse.code)}
			{@const isIp = inProgressCourses.includes(inspectedCourse.code)}
			{@const progInfo = flowchart?.progress.courses[inspectedCourse.code]}
			<aside class="drawer">
				<div class="drawer-head">
					<div>
						<div class="drawer-code mono">
							{inspectedCourse.code}
							{#if inspectedCourse.is_mde}
								<span class="mde-pill">★ MDE</span>
							{/if}
						</div>
						<h3 class="drawer-title">{inspectedCourse.title || 'Course Details'}</h3>
					</div>
					<button class="icon-btn" onclick={() => (inspectedCourse = null)} aria-label="Close">
						×
					</button>
				</div>

				<div class="drawer-meta mono">
					{#if inspectedCourse.credits}
						<span>{inspectedCourse.credits} credits</span>
					{/if}
					{#if inspectedCourse.offered_terms.length > 0}
						<span>Offered: {inspectedCourse.offered_terms.join(' · ')}</span>
					{:else}
						<span>Not listed in synced terms</span>
					{/if}
				</div>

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
						onclick={() => toggleCompleted(inspectedCourse!.code)}
					>
						{isDone ? '✓ Completed' : 'Mark Completed'}
					</button>
					<button
						class="action-btn"
						class:active={isIp}
						onclick={() => toggleInProgress(inspectedCourse!.code)}
					>
						{isIp ? '◔ In Progress' : 'In Progress'}
					</button>
					<button class="action-btn" onclick={() => focusOnCourse(inspectedCourse!.code)}>
						Focus Flowchart
					</button>
					<button
						class="action-btn"
						onclick={() => {
							addCustomCourse(inspectedCourse!.code);
							mode = 'custom';
						}}
					>
						+ Custom Plan
					</button>
				</div>

				{#if inspectedCourse.description}
					<div class="drawer-block">
						<h4>Description</h4>
						<p>{inspectedCourse.description}</p>
					</div>
				{/if}

				<div class="drawer-block">
					<h4>Enforced Prerequisites</h4>
					<p class="mono small">{inspectedCourse.enforced_text || 'None'}</p>
					{#if inspectedCourse.enforced_raw && inspectedCourse.enforced_raw !== 'None'}
						<p class="muted tiny">Bulletin: {inspectedCourse.enforced_raw}</p>
					{/if}
				</div>

				<div class="drawer-block">
					<h4>Advisory Prerequisites</h4>
					<p class="mono small">{inspectedCourse.advisory_text || 'None'}</p>
				</div>

				{#if inspectedCourse.standing_note}
					<div class="drawer-block">
						<h4>Standing Requirement</h4>
						<p class="mono small">{inspectedCourse.standing_note}</p>
					</div>
				{/if}

				<div class="drawer-block">
					<h4>Unlocks ({inspectedCourse.unlocks.length})</h4>
					{#if inspectedCourse.unlocks.length > 0}
						<div class="chip-wrap">
							{#each inspectedCourse.unlocks as ucode}
								<button class="unlock-chip mono" onclick={() => inspectCourse(ucode)}>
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
		{/if}
	</div>
</div>

<style>
	.shell {
		display: flex;
		flex-direction: column;
		height: 100vh;
		overflow: hidden;
		background: var(--mp-bg);
		color: var(--mp-text);
	}

	.mono {
		font-family: var(--mono-font);
	}

	.bold {
		font-weight: 600;
	}

	.muted {
		color: var(--mp-text-muted);
	}

	.small {
		font-size: 0.85rem;
	}

	.tiny {
		font-size: 0.76rem;
	}

	.topbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		padding: 0.6rem 1rem;
		background: var(--mp-bg-elevated);
		border-bottom: 1px solid var(--mp-border);
		flex-shrink: 0;
	}

	.brand {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex-wrap: wrap;
		font-family: var(--mono-font);
		font-size: 0.92rem;
	}

	.home-link {
		color: var(--mp-text-muted);
	}

	.home-link:hover {
		color: var(--mp-accent);
	}

	.sep {
		color: var(--mp-text-faint);
	}

	.app-title {
		font-weight: 700;
		color: var(--mp-text);
	}

	.badge {
		padding: 0.15rem 0.5rem;
		border-radius: 999px;
		background: var(--mp-bg-subtle);
		border: 1px solid var(--mp-border);
		font-size: 0.75rem;
		color: var(--mp-text-body);
	}

	.term-pill {
		padding: 0.15rem 0.5rem;
		border-radius: 999px;
		background: color-mix(in srgb, var(--mp-cyan) 14%, transparent);
		border: 1px solid color-mix(in srgb, var(--mp-cyan) 35%, transparent);
		color: var(--mp-cyan);
		font-size: 0.74rem;
	}

	.top-actions {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		flex-wrap: wrap;
	}

	.action-btn,
	.mini-btn,
	.icon-btn {
		font-family: var(--mono-font);
		font-size: 0.78rem;
		padding: 0.35rem 0.65rem;
		border-radius: 6px;
		border: 1px solid var(--mp-border);
		background: var(--mp-bg);
		color: var(--mp-text);
		cursor: pointer;
		transition: border-color 0.15s ease, background-color 0.15s ease;
	}

	.action-btn:hover:not(:disabled),
	.mini-btn:hover:not(:disabled),
	.icon-btn:hover {
		border-color: var(--mp-accent);
		background: var(--mp-bg-hover);
	}

	.action-btn.active,
	.mini-btn.active {
		background: var(--mp-btn-bg);
		color: var(--mp-btn-fg);
		border-color: var(--mp-btn-bg);
	}

	.action-btn:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}

	.mobile-only {
		display: none;
	}

	.workspace {
		display: flex;
		flex: 1;
		min-height: 0;
		position: relative;
	}

	.sidebar {
		width: 300px;
		flex-shrink: 0;
		background: var(--mp-bg-elevated);
		border-right: 1px solid var(--mp-border);
		overflow-y: auto;
		padding: 0.85rem;
		display: flex;
		flex-direction: column;
		gap: 0.9rem;
	}

	.panel {
		background: var(--mp-bg);
		border: 1px solid var(--mp-border-subtle);
		border-radius: 8px;
		padding: 0.75rem;
		display: flex;
		flex-direction: column;
		gap: 0.55rem;
	}

	.panel-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}

	.panel-head-actions {
		display: flex;
		gap: 0.5rem;
	}

	.panel-title {
		margin: 0;
		font-family: var(--mono-font);
		font-size: 0.78rem;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--mp-text-muted);
	}

	.link-btn {
		background: none;
		border: none;
		padding: 0;
		font-family: var(--mono-font);
		font-size: 0.74rem;
		color: var(--mp-cyan);
		cursor: pointer;
	}

	.mode-grid {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.4rem;
	}

	.mode-btn {
		font-family: var(--mono-font);
		font-size: 0.78rem;
		padding: 0.45rem 0.5rem;
		border-radius: 6px;
		border: 1px solid var(--mp-border);
		background: var(--mp-bg-elevated);
		color: var(--mp-text);
		cursor: pointer;
	}

	.mode-btn.active {
		background: var(--mp-btn-bg);
		color: var(--mp-btn-fg);
		border-color: var(--mp-btn-bg);
		font-weight: 600;
	}

	.track-list {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
	}

	.track-item {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		text-align: left;
		padding: 0.48rem 0.6rem;
		border-radius: 6px;
		border: 1px solid var(--mp-border-subtle);
		background: var(--mp-bg-elevated);
		color: var(--mp-text);
		font-size: 0.83rem;
		cursor: pointer;
	}

	.track-item:hover {
		border-color: var(--mp-border-strong);
		background: var(--mp-bg-hover);
	}

	.track-item.active {
		border-color: var(--mp-accent);
		background: color-mix(in srgb, var(--mp-accent) 12%, var(--mp-bg-elevated));
		font-weight: 600;
	}

	.track-count {
		font-family: var(--mono-font);
		font-size: 0.72rem;
		color: var(--mp-text-muted);
	}

	.search-input {
		width: 100%;
		box-sizing: border-box;
		padding: 0.45rem 0.6rem;
		border-radius: 6px;
		border: 1px solid var(--mp-border);
		background: var(--mp-bg-elevated);
		color: var(--mp-text);
		font-size: 0.82rem;
		font-family: var(--mono-font);
	}

	.search-input:focus {
		outline: none;
		border-color: var(--mp-cyan);
	}

	.course-list {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		max-height: 220px;
		overflow-y: auto;
	}

	.course-list.compact {
		max-height: 200px;
	}

	.course-row {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 0.1rem;
		padding: 0.35rem 0.5rem;
		border-radius: 5px;
		border: 1px solid transparent;
		background: var(--mp-bg-elevated);
		color: var(--mp-text);
		font-size: 0.78rem;
		cursor: pointer;
		text-align: left;
	}

	.course-row:hover:not(:disabled) {
		border-color: var(--mp-border-strong);
	}

	.course-row.active {
		border-color: var(--mp-accent);
	}

	.course-row:disabled {
		opacity: 0.45;
		cursor: default;
	}

	.course-row-title {
		color: var(--mp-text-muted);
		font-size: 0.74rem;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		max-width: 100%;
	}

	.chip-wrap {
		display: flex;
		flex-wrap: wrap;
		gap: 0.35rem;
	}

	.chip {
		display: inline-flex;
		align-items: center;
		border-radius: 999px;
		background: var(--mp-bg-subtle);
		border: 1px solid var(--mp-border);
		overflow: hidden;
	}

	.chip-label {
		background: none;
		border: none;
		padding: 0.2rem 0.45rem;
		font-family: var(--mono-font);
		font-size: 0.74rem;
		color: var(--mp-text);
		cursor: pointer;
	}

	.chip-x {
		background: none;
		border: none;
		padding: 0.2rem 0.4rem 0.2rem 0.1rem;
		color: var(--mp-text-muted);
		cursor: pointer;
		font-size: 0.85rem;
	}

	.chip-x:hover {
		color: var(--mp-red);
	}

	.dir-row {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.4rem;
	}

	.toggle-row {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		font-size: 0.82rem;
		color: var(--mp-text-body);
		cursor: pointer;
	}

	.stats-grid {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 0.35rem;
	}

	.stat-box {
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border-subtle);
		border-radius: 6px;
		padding: 0.4rem 0.3rem;
		text-align: center;
		display: flex;
		flex-direction: column;
	}

	.stat-val {
		font-family: var(--mono-font);
		font-weight: 700;
		font-size: 0.92rem;
		color: var(--mp-text);
	}

	.stat-lbl {
		font-size: 0.67rem;
		color: var(--mp-text-muted);
	}

	.prog-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 0.22rem 0.35rem;
		border-radius: 5px;
		background: var(--mp-bg-elevated);
	}

	.prog-code {
		background: none;
		border: none;
		padding: 0;
		color: var(--mp-text);
		font-size: 0.78rem;
		cursor: pointer;
	}

	.prog-code:hover {
		color: var(--mp-cyan);
	}

	.prog-btns {
		display: flex;
		gap: 0.25rem;
	}

	.status-btn {
		width: 24px;
		height: 22px;
		border-radius: 4px;
		border: 1px solid var(--mp-border);
		background: var(--mp-bg);
		color: var(--mp-text-muted);
		cursor: pointer;
		font-size: 0.75rem;
	}

	.status-btn.done.active {
		background: var(--mp-green);
		border-color: var(--mp-green);
		color: #fff;
	}

	.status-btn.ip.active {
		background: var(--mp-cyan);
		border-color: var(--mp-cyan);
		color: #fff;
	}

	.canvas-area {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		background: var(--mp-bg);
	}

	.canvas-toolbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		padding: 0.55rem 1rem;
		border-bottom: 1px solid var(--mp-border-subtle);
		background: var(--mp-bg);
		flex-wrap: wrap;
	}

	.canvas-title {
		display: flex;
		align-items: baseline;
		gap: 0.65rem;
		font-size: 0.92rem;
		flex-wrap: wrap;
	}

	.zoom-controls {
		display: flex;
		align-items: center;
		gap: 0.35rem;
	}

	.hint {
		font-size: 0.74rem;
		margin-right: 0.35rem;
	}

	.zoom-readout {
		font-size: 0.76rem;
		min-width: 3.1rem;
		text-align: center;
	}

	.error-banner {
		margin: 0.75rem 1rem 0;
		padding: 0.6rem 0.85rem;
		border-radius: 6px;
		background: color-mix(in srgb, var(--mp-red) 15%, transparent);
		border: 1px solid var(--mp-red);
		color: var(--mp-red);
		font-size: 0.84rem;
	}

	.svg-viewport {
		flex: 1;
		overflow: hidden;
		position: relative;
		cursor: grab;
		user-select: none;
		display: flex;
		align-items: flex-start;
		justify-content: center;
		padding: 1.25rem;
	}

	.svg-viewport.panning {
		cursor: grabbing;
	}

	.svg-stage {
		transform-origin: top center;
		transition: transform 0.04s linear;
	}

	.svg-stage :global(g.node) {
		cursor: pointer;
	}

	.svg-stage :global(g.node:hover rect),
	.svg-stage :global(g.node:hover polygon) {
		filter: brightness(0.95);
	}

	.empty-state {
		margin-top: 4rem;
		color: var(--mp-text-muted);
		font-family: var(--mono-font);
		font-size: 0.9rem;
	}

	.code-pane {
		flex: 1;
		overflow: auto;
		padding: 1rem;
		background: var(--mp-bg-elevated);
	}

	.code-pane pre {
		margin: 0;
		font-size: 0.82rem;
		line-height: 1.5;
		color: var(--mp-text-body);
		white-space: pre;
	}

	.drawer {
		width: 330px;
		flex-shrink: 0;
		background: var(--mp-bg-elevated);
		border-left: 1px solid var(--mp-border);
		overflow-y: auto;
		padding: 1rem;
		display: flex;
		flex-direction: column;
		gap: 0.85rem;
	}

	.drawer-head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 0.5rem;
	}

	.drawer-code {
		font-size: 0.82rem;
		font-weight: 700;
		color: var(--mp-cyan);
		display: flex;
		align-items: center;
		gap: 0.4rem;
	}

	.mde-pill {
		font-size: 0.7rem;
		padding: 0.1rem 0.4rem;
		border-radius: 999px;
		background: color-mix(in srgb, var(--mp-red) 18%, transparent);
		color: var(--mp-red);
	}

	.drawer-title {
		margin: 0.2rem 0 0;
		font-size: 1.02rem;
		line-height: 1.3;
	}

	.drawer-meta {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		font-size: 0.78rem;
		color: var(--mp-text-muted);
	}

	.status-banner {
		padding: 0.5rem 0.65rem;
		border-radius: 6px;
		font-size: 0.8rem;
		border: 1px solid var(--mp-border);
		background: var(--mp-bg);
	}

	.status-completed {
		border-color: var(--mp-green);
		color: var(--mp-green);
	}

	.status-in_progress {
		border-color: var(--mp-cyan);
		color: var(--mp-cyan);
	}

	.status-eligible,
	.status-eligible_with_coreq {
		border-color: var(--mp-yellow);
		color: var(--mp-yellow);
	}

	.missing-note {
		margin-top: 0.25rem;
		font-family: var(--mono-font);
		font-size: 0.74rem;
		color: var(--mp-text-body);
	}

	.drawer-actions {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.4rem;
	}

	.drawer-block h4 {
		margin: 0 0 0.25rem;
		font-family: var(--mono-font);
		font-size: 0.74rem;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--mp-text-muted);
	}

	.drawer-block p {
		margin: 0;
		line-height: 1.45;
		font-size: 0.86rem;
		color: var(--mp-text-body);
	}

	.unlock-chip {
		font-size: 0.74rem;
		padding: 0.22rem 0.5rem;
		border-radius: 5px;
		border: 1px solid var(--mp-border);
		background: var(--mp-bg);
		color: var(--mp-text);
		cursor: pointer;
	}

	.unlock-chip:hover {
		border-color: var(--mp-cyan);
		color: var(--mp-cyan);
	}

	@media (max-width: 960px) {
		.mobile-only {
			display: inline-flex;
		}

		.hint {
			display: none;
		}

		.sidebar {
			position: absolute;
			z-index: 20;
			top: 0;
			bottom: 0;
			left: 0;
			transform: translateX(-100%);
			transition: transform 0.2s ease;
			box-shadow: 0 8px 30px rgba(0, 0, 0, 0.22);
		}

		.sidebar.open {
			transform: translateX(0);
		}

		.drawer {
			position: absolute;
			z-index: 25;
			top: 0;
			bottom: 0;
			right: 0;
			width: min(340px, 92vw);
			box-shadow: -8px 0 30px rgba(0, 0, 0, 0.22);
		}
	}
</style>
