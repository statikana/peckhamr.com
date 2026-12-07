<script lang="ts">
	import { onMount } from 'svelte';
	import { appUrl } from '../../lib/apps.ts';
	import {
		getRemainingAuditCourses,
		type AuditStatus,
		type ParsedDegreeAudit
	} from '../../lib/courses/degreeAudit.ts';
	import { parseTranscriptFile } from '../../lib/courses/pdfTranscript.ts';
	import { detectPrereqDiscrepancy } from '../../lib/courses/prereqDiff.ts';
	import type { ParsedTranscript } from '../../lib/courses/transcript.ts';
	import type {
		AtlasStats,
		BootstrapResponse,
		CourseData,
		CourseNecessity,
		CourseProvenance,
		CustomPrereqLink,
		EligibleNextCourse,
		FlowchartDirection,
		FlowchartMode,
		FlowchartResponse,
		ImportanceScore,
		ProgramDefinition
	} from '../../lib/courses/types.ts';

	const STORAGE_PROGRAM = 'umflow-program-v2';
	const STORAGE_COMPLETED = 'umflow-completed-v1';
	const STORAGE_IN_PROGRESS = 'umflow-in-progress-v1';
	const STORAGE_CUSTOM = 'umflow-custom-courses-v1';
	const STORAGE_CUSTOM_TITLE = 'umflow-custom-title-v1';
	const STORAGE_CUSTOM_PREREQS = 'umflow-custom-prereqs-v1';
	const STORAGE_ATLAS_STATS = 'umflow-atlas-stats-v1';
	const STORAGE_ASSUME_IP = 'umflow-assume-ip-pass-v1';
	const STORAGE_CANVAS_VIEW = 'umflow-canvas-view-v1';
	const STORAGE_DEGREE_AUDIT = 'umflow-degree-audit-v1';

	let theme = $state<'light' | 'dark'>('light');
	let mermaidReady = $state(false);
	let loadingBootstrap = $state(true);
	let loadingFlowchart = $state(false);
	let errorMessage = $state('');

	let bootstrap = $state<BootstrapResponse | null>(null);
	let flowchart = $state<FlowchartResponse | null>(null);

	// Guided UI state
	let selectedProgram = $state('ce');
	let mode = $state<FlowchartMode>('track');
	let selectedTrack = $state('quantum');
	let selectedCourse = $state('EECS 473');
	let customPlanTitle = $state('My Course Plan');
	let customCourses = $state<string[]>(['EECS 473', 'EECS 479', 'EECS 400']);
	let customPrereqs = $state<Record<string, CustomPrereqLink[]>>({});
	let atlasOverrides = $state<Record<string, AtlasStats>>({});
	let atlasFileInput = $state<HTMLInputElement | null>(null);
	let atlasImportMessage = $state('');
	let direction = $state<FlowchartDirection>('TD');
	let includeAdvisory = $state(false);
	let includeUnlocks = $state(false);
	let includeLegend = $state(false);
	let highlightProgress = $state(true);
	let assumeInProgressPass = $state(false);
	let onlyEligibleNext = $state(false);
	let nextTermFilter = $state('');
	let hideSatisfiedAndAdvisory = $state(false);
	let expandedEligibleList = $state(true);
	let canvasView = $state<'diagram' | 'board' | 'audit' | 'code'>('diagram');
	let sidebarTab = $state<'plan' | 'progress' | 'settings'>('plan');
	let exportMenuOpen = $state(false);
	let boardFilter = $state<'all' | 'eligible' | 'remaining' | 'done'>('all');
	let boardTrackOnly = $state(false);
	let focusedSection = $state<{ label: string; courses: string[]; returnTo?: 'board' | 'audit' } | null>(null);
	let mobileSidebarOpen = $state(false);

	// Degree audit checklist state (persisted locally in browser)
	let degreeAudit = $state<ParsedDegreeAudit | null>(null);
	let auditStatusFilter = $state<'all' | 'not_complete' | 'in_progress' | 'complete'>('all');
	let auditSearch = $state('');
	let auditHideComplete = $state(false);
	let auditDragOver = $state(false);

	// Universal quick search (topbar)
	let quickSearch = $state('');
	let quickSearchOpen = $state(false);
	let quickSearchHits = $state<BootstrapResponse['courses']>([]);
	let quickSearching = $state(false);
	let quickSearchInputEl = $state<HTMLInputElement | null>(null);
	let quickSearchSeq = 0;

	// User progress (persisted in localStorage)
	let completedCourses = $state<string[]>([]);
	let inProgressCourses = $state<string[]>([]);

	// Search & filter inputs
	let schoolFilter = $state('');
	let courseSearch = $state('');
	let subjectFilter = $state('');
	let progressSearch = $state('');
	let remoteCourseHits = $state<BootstrapResponse['courses'] | null>(null);
	let searchingCourses = $state(false);
	let remoteProgressHits = $state<BootstrapResponse['courses'] | null>(null);
	let courseSearchSeq = 0;
	let progressSearchSeq = 0;
	let newPrereqCode = $state('');
	let newPrereqKind = $state<'enforced' | 'advisory'>('enforced');
	let newPrereqCoreq = $state(false);
	let importFileInput = $state<HTMLInputElement | null>(null);
	let transcriptFileInput = $state<HTMLInputElement | null>(null);
	let parsingTranscript = $state(false);
	let transcriptResult = $state<ParsedTranscript | null>(null);
	let transcriptError = $state('');
	let transcriptDragOver = $state(false);

	// Detail drawer
	let inspectedCourse = $state<CourseData | null>(null);
	let loadingDetail = $state(false);
	let drawerUnlockTrack = $state('');

	// SVG Pan/Zoom state
	let svgHtml = $state('');
	let renderError = $state('');
	let viewportEl = $state<HTMLDivElement | null>(null);
	let stageEl = $state<HTMLDivElement | null>(null);
	let zoom = $state(1);
	let panX = $state(0);
	let panY = $state(0);
	let isPanning = $state(false);
	let panStartX = 0;
	let panStartY = 0;
	let panMoved = false;
	let renderSeq = 0;

	let copyLabel = $state('Copy .mmd');

	let activeProgram = $derived.by<ProgramDefinition | null>(() => {
		if (!bootstrap) return null;
		return (
			bootstrap.programs.find((p) => p.key === selectedProgram) ??
			bootstrap.program ??
			null
		);
	});

	let programsBySchool = $derived.by(() => {
		const groups = new Map<string, ProgramDefinition[]>();
		for (const p of bootstrap?.programs ?? []) {
			const list = groups.get(p.school) ?? [];
			list.push(p);
			groups.set(p.school, list);
		}
		const entries = [...groups.entries()];
		const schoolOrder = (s: string) => {
			if (s === 'College of Engineering') return 0;
			if (s === 'College of LSA') return 1;
			if (s === 'School of Information') return 2;
			if (s === 'Ross School of Business') return 3;
			if (s.startsWith('All UMich Schools')) return 99;
			return 50;
		};
		entries.sort((a, b) => schoolOrder(a[0]) - schoolOrder(b[0]) || a[0].localeCompare(b[0]));
		for (const [, list] of entries) {
			list.sort((a, b) => a.name.localeCompare(b.name));
		}
		return entries;
	});

	let activeProgramCourseSet = $derived.by(() => {
		const s = new Set<string>();
		for (const cat of activeProgram?.categories ?? []) {
			for (const c of cat.courses) s.add(c);
		}
		return s;
	});

	let courseSummaryMap = $derived.by(() => {
		const map = new Map<
			string,
			{
				code: string;
				title: string;
				credits: string;
				is_mde: boolean;
				offered_terms: string[];
			}
		>();
		for (const c of bootstrap?.courses ?? []) {
			map.set(c.code, c);
		}
		return map;
	});

	let activeTrackObj = $derived.by(() => {
		if (!activeProgram) return null;
		return activeProgram.tracks.find((t) => t.key === selectedTrack) ?? activeProgram.tracks[0] ?? null;
	});

	function trackKindLabel(kind?: string): string {
		switch (kind) {
			case 'mandatory_concentration':
				return 'Mandatory Conc.';
			case 'official_concentration':
				return 'Official Conc.';
			case 'official_submajor':
				return 'Official Submajor';
			case 'official_pathway':
				return 'Official Pathway';
			case 'official_track':
				return 'Official Track';
			case 'suggested_focus':
				return 'Focus Guide';
			default:
				return '';
		}
	}

	let auditRemainingCourses = $derived.by(() => {
		if (!degreeAudit) return [];
		const activeSet = new Set([...completedCourses, ...inProgressCourses]);
		return getRemainingAuditCourses(degreeAudit, undefined, activeSet);
	});

	let auditInProgressTerms = $derived.by(() => {
		if (!degreeAudit) return [];
		return Object.entries(degreeAudit.inProgressByTerm);
	});

	let auditPrimaryProgram = $derived.by(() => {
		if (!degreeAudit || degreeAudit.programs.length === 0) return null;
		return (
			degreeAudit.programs.find((p) => !/UG Degree Program/i.test(p.program)) ??
			degreeAudit.programs[0]
		);
	});

	let filteredAuditSections = $derived.by(() => {
		if (!degreeAudit) return [];
		const q = auditSearch.trim().toLowerCase();
		const qCompact = q.replace(/\s+/g, '');

		const out = [];
		for (const sec of degreeAudit.sections) {
			const groups = [];
			for (const grp of sec.groups) {
				if (auditHideComplete && grp.status === 'complete' && auditStatusFilter === 'all' && !q) {
					continue;
				}
				const rows = grp.rows.filter((row) => {
					if (auditStatusFilter !== 'all' && row.status !== auditStatusFilter) {
						return false;
					}
					if (!q) return true;
					const hay = [
						sec.title,
						grp.title,
						row.label,
						row.valueText ?? '',
						...row.notes,
						...row.referencedCourses,
						...row.courses.flatMap((c) => [c.term, c.code, c.title, c.subtitle ?? '', c.mappedTo ?? ''])
					]
						.join(' ')
						.toLowerCase();
					return hay.includes(q) || hay.replace(/\s+/g, '').includes(qCompact);
				});
				if (rows.length > 0) {
					groups.push({ ...grp, rows });
				}
			}
			if (groups.length > 0) {
				out.push({ ...sec, groups });
			}
		}
		return out;
	});

	let boardSections = $derived.by(() => {
		if (!activeProgram || !flowchart) return [];
		const rules = activeProgram.requirement_rules ?? [];
		const rpMap = new Map(
			(flowchart.progress.rule_progress ?? []).map((rp) => [rp.id, rp])
		);
		const progMap = flowchart.progress.courses;
		const reasonsMap = flowchart.course_reasons ?? {};
		const trackSet = new Set(activeTrackObj?.courses ?? []);
		const eligibleNextSet = new Set(flowchart.eligible_next.map((c) => c.code));
		const graphCourseSet = new Set(
			flowchart.graph.nodes
				.filter((n): n is Extract<typeof n, { kind: 'course' }> => n.kind === 'course')
				.map((n) => n.code)
		);

		const matchesStatusFilter = (code: string) => {
			if (onlyEligibleNext && !eligibleNextSet.has(code)) return false;
			const st = progMap[code]?.status ?? 'locked';
			if (boardFilter === 'eligible') {
				return st === 'eligible' || st === 'eligible_with_coreq';
			}
			if (boardFilter === 'remaining') {
				return st !== 'completed' && st !== 'in_progress';
			}
			if (boardFilter === 'done') {
				return st === 'completed' || st === 'in_progress';
			}
			return true;
		};

		const buildCard = (code: string) => {
			const meta = courseSummaryMap.get(code);
			const p = progMap[code];
			const prov = reasonsMap[code];
			return {
				code,
				title: meta?.title ?? '',
				credits: meta?.credits ?? '',
				offered_terms: meta?.offered_terms ?? [],
				is_mde: activeProgram.mde_courses.includes(code),
				in_track: trackSet.has(code),
				status: p?.status ?? 'locked',
				missing_enforced: p?.missing_enforced ?? '',
				needed_coreqs: p?.needed_coreqs ?? [],
				importance: prov?.importance ?? null,
				necessity: prov?.necessity ?? null,
				track_note: activeTrackObj?.course_notes?.[code] ?? ''
			};
		};

		const sections: Array<{
			id: string;
			label: string;
			kind: string;
			ruleBadge: string;
			statusText: string;
			satisfied: boolean;
			minGrade: string;
			note: string;
			rolloverNote: string;
			concurrentWith: string[];
			cards: ReturnType<typeof buildCard>[];
		}> = [];

		const placed = new Set<string>();
		for (const rule of rules) {
			let codes = rule.courses;
			if (mode === 'course' || mode === 'custom') {
				codes = codes.filter((c) => graphCourseSet.has(c));
			} else if (mode === 'track' && boardTrackOnly) {
				codes = codes.filter((c) => trackSet.has(c));
			}
			const visible = codes.filter(matchesStatusFilter);
			if (visible.length === 0) continue;

			const cards = visible.map(buildCard);
			if (rule.kind !== 'required_all') {
				cards.sort((a, b) => {
					const tDiff = (b.in_track ? 1 : 0) - (a.in_track ? 1 : 0);
					if (mode === 'track' && tDiff !== 0) return tDiff;
					const impDiff = (b.importance?.score ?? -1) - (a.importance?.score ?? -1);
					if (impDiff !== 0) return impDiff;
					return a.code.localeCompare(b.code);
				});
			}

			for (const c of visible) placed.add(c);
			const rp = rpMap.get(rule.id);
			let ruleBadge = 'Required';
			if (rule.kind === 'required_all') ruleBadge = 'Strictly Required';
			else if (rule.kind === 'capstone') ruleBadge = `Capstone · Choose ${rule.required_count ?? 1}`;
			else if (rule.kind === 'choose_n')
				ruleBadge = `Choose ${rule.required_count ?? 1} of ${rule.courses.length}${rule.required_credits ? ` · ${rule.required_credits} cr` : ''}`;
			else if (rule.kind === 'min_credits') ruleBadge = `Min ${rule.required_credits ?? 0} credits`;

			sections.push({
				id: rule.id,
				label: rule.label,
				kind: rule.kind,
				ruleBadge,
				statusText: rp?.status_text ?? '',
				satisfied: Boolean(
					assumeInProgressPass || onlyEligibleNext ? rp?.satisfied_projected : rp?.satisfied_now
				),
				minGrade: rule.min_grade ?? '',
				note: rule.note ?? '',
				rolloverNote: rule.rollover_note ?? '',
				concurrentWith: rule.concurrent_with ?? [],
				cards
			});
		}

		// Any extra courses in the active graph/track not covered by a major requirement rule
		const extraPool =
			mode === 'track'
				? [...trackSet]
				: mode === 'course' || mode === 'custom'
					? [...graphCourseSet]
					: [];
		const extras = extraPool
			.filter((c) => !placed.has(c) && matchesStatusFilter(c))
			.sort()
			.map(buildCard);
		if (extras.length > 0) {
			sections.push({
				id: '__extra__',
				label: mode === 'custom' ? 'Custom / External Courses' : 'Additional Track / Prerequisite Courses',
				kind: 'extra',
				ruleBadge: 'Additional',
				statusText: `${extras.length} courses`,
				satisfied: false,
				minGrade: '',
				note: 'Courses in your selected plan outside the major requirement sections above.',
				rolloverNote: '',
				concurrentWith: [],
				cards: extras
			});
		}

		return sections;
	});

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

	const NECESSITY_GROUP_META: Array<{
		key: CourseNecessity;
		title: string;
		hint: string;
	}> = [
		{
			key: 'strictly_required',
			title: 'Strictly Required for Major',
			hint: 'Core courses you must take to graduate'
		},
		{
			key: 'prereq_for_track',
			title: 'Required Prerequisite for Active Plan',
			hint: 'Unlocks remaining courses in your selected track or plan'
		},
		{
			key: 'requirement_pool',
			title: 'Fills Requirement Pool / Track Elective',
			hint: 'Counts toward Core Electives, Upper-Level, Capstone, or Flex Tech pools'
		},
		{
			key: 'senior_design_concurrent',
			title: 'Senior Design Companions (Concurrent)',
			hint: 'Required courses that must be taken concurrently with your capstone'
		},
		{
			key: 'slot_satisfied',
			title: 'Requirement / Prereq Slot Already Satisfied',
			hint: 'Listed for completeness — another completed or in-progress course already covers this slot'
		},
		{
			key: 'advisory_only',
			title: 'Advisory / Optional Only',
			hint: 'Not strictly required for your major (recommended background only)'
		}
	];

	let visibleEligibleNext = $derived.by<EligibleNextCourse[]>(() => {
		const all = flowchart?.eligible_next ?? [];
		if (!hideSatisfiedAndAdvisory) return all;
		return all.filter(
			(item) => item.necessity !== 'slot_satisfied' && item.necessity !== 'advisory_only'
		);
	});

	let hiddenOptionalCount = $derived.by(() => {
		const all = flowchart?.eligible_next ?? [];
		return all.filter(
			(item) => item.necessity === 'slot_satisfied' || item.necessity === 'advisory_only'
		).length;
	});

	let eligibleNextGroups = $derived.by(() => {
		const byKey = new Map<CourseNecessity, EligibleNextCourse[]>();
		for (const item of visibleEligibleNext) {
			const list = byKey.get(item.necessity) ?? [];
			list.push(item);
			byKey.set(item.necessity, list);
		}
		return NECESSITY_GROUP_META.filter((g) => (byKey.get(g.key)?.length ?? 0) > 0).map((g) => ({
			...g,
			items: byKey.get(g.key)!
		}));
	});

	let inspectedUnlocks = $derived.by(() => {
		if (!inspectedCourse) return null;
		// Prefer inspectedCourse.unlocks_breakdown when drawerUnlockTrack differs from active flowchart track
		if (drawerUnlockTrack && drawerUnlockTrack !== selectedTrack) {
			return inspectedCourse.unlocks_breakdown ?? null;
		}
		return (
			flowchart?.course_reasons?.[inspectedCourse.code]?.unlocks_breakdown ??
			inspectedCourse.unlocks_breakdown ??
			null
		);
	});

	let inspectedProvenance = $derived.by<CourseProvenance | null>(() => {
		if (!inspectedCourse) return null;
		const fromFlow = flowchart?.course_reasons?.[inspectedCourse.code];
		if (fromFlow) return fromFlow;
		const rules = (activeProgram?.requirement_rules ?? []).filter((r) =>
			r.courses.includes(inspectedCourse!.code)
		);
		if (rules.length === 0) return null;
		return {
			necessity: rules.some((r) => r.kind === 'required_all')
				? 'strictly_required'
				: 'requirement_pool',
			necessity_label: rules.some((r) => r.kind === 'required_all')
				? 'Strictly Required'
				: 'Fills Requirement',
			reasons: rules.map((r) => ({
				kind:
					r.kind === 'required_all'
						? 'required'
						: r.kind === 'capstone'
							? 'capstone'
							: r.kind === 'choose_n'
								? 'choose_n'
								: 'min_credits',
				badge: r.label,
				detail: r.note || r.label,
				min_grade: r.min_grade || undefined,
				rollover_note: r.rollover_note || undefined
			}))
		};
	});

	let availableSubjects = $derived.by(() => {
		if (!bootstrap) return [];
		if (schoolFilter) {
			const sc = bootstrap.schools?.find((s) => s.code === schoolFilter);
			if (sc) return sc.subjects;
		}
		return bootstrap.subjects ?? [];
	});

	let filteredCoursePicker = $derived.by(() => {
		if (remoteCourseHits !== null) {
			return remoteCourseHits;
		}
		const all = bootstrap?.courses ?? [];
		const q = courseSearch.trim().toLowerCase();
		const qCompact = q.replace(/\s+/g, '');
		const subj = subjectFilter.trim().toUpperCase();

		let list = all;
		if (schoolFilter) {
			list = list.filter((c) => (c.school ?? '').toUpperCase() === schoolFilter);
		}
		if (subj) {
			list = list.filter((c) => c.code.startsWith(`${subj} `));
		}
		if (!q) {
			const inProg = list.filter((c) => activeProgramCourseSet.has(c.code));
			return (inProg.length > 0 ? inProg : list).slice(0, 35);
		}
		return list
			.filter((c) => {
				const codeL = c.code.toLowerCase();
				return (
					codeL.includes(q) ||
					codeL.replace(/\s+/g, '').includes(qCompact) ||
					c.title.toLowerCase().includes(q)
				);
			})
			.slice(0, 30);
	});

	let filteredProgressPicker = $derived.by(() => {
		if (remoteProgressHits !== null) {
			return remoteProgressHits;
		}
		const all = bootstrap?.courses ?? [];
		const q = progressSearch.trim().toLowerCase();
		const qCompact = q.replace(/\s+/g, '');
		if (!q) {
			const inProg = all.filter((c) => activeProgramCourseSet.has(c.code));
			return (inProg.length > 0 ? inProg : all).slice(0, 28);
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
			.slice(0, 24);
	});

	function handleSchoolFilterChange(nextSchool: string) {
		schoolFilter = nextSchool;
		if (nextSchool && subjectFilter) {
			const sc = bootstrap?.schools?.find((s) => s.code === nextSchool);
			if (sc && !sc.subjects.includes(subjectFilter)) {
				subjectFilter = '';
			}
		}
	}

	$effect(() => {
		const q = courseSearch.trim();
		const sc = schoolFilter.trim();
		const subj = subjectFilter.trim();
		const prog = selectedProgram;
		if (!bootstrap || (!q && !sc && !subj)) {
			remoteCourseHits = null;
			searchingCourses = false;
			return;
		}
		const seq = ++courseSearchSeq;
		searchingCourses = true;
		const timer = setTimeout(async () => {
			try {
				const sp = new URLSearchParams();
				sp.set('program', prog);
				if (q) sp.set('q', q);
				if (sc) sp.set('school', sc);
				if (subj) sp.set('subject', subj);
				sp.set('limit', '45');
				const res = await fetch(apiPath(`/api/courses?${sp.toString()}`));
				if (!res.ok || seq !== courseSearchSeq) return;
				const data = (await res.json()) as { courses: BootstrapResponse['courses'] };
				if (seq === courseSearchSeq) {
					remoteCourseHits = data.courses;
				}
			} catch {
				// keep local fallback
			} finally {
				if (seq === courseSearchSeq) searchingCourses = false;
			}
		}, 150);
		return () => clearTimeout(timer);
	});

	$effect(() => {
		const q = progressSearch.trim();
		const prog = selectedProgram;
		if (!bootstrap || !q) {
			remoteProgressHits = null;
			return;
		}
		const seq = ++progressSearchSeq;
		const timer = setTimeout(async () => {
			try {
				const sp = new URLSearchParams();
				sp.set('program', prog);
				sp.set('q', q);
				sp.set('limit', '30');
				const res = await fetch(apiPath(`/api/courses?${sp.toString()}`));
				if (!res.ok || seq !== progressSearchSeq) return;
				const data = (await res.json()) as { courses: BootstrapResponse['courses'] };
				if (seq === progressSearchSeq) {
					remoteProgressHits = data.courses;
				}
			} catch {
				// keep local fallback
			}
		}, 150);
		return () => clearTimeout(timer);
	});

	$effect(() => {
		const q = quickSearch.trim();
		const prog = selectedProgram;
		if (!bootstrap || !q) {
			quickSearchHits = [];
			quickSearching = false;
			return;
		}
		const seq = ++quickSearchSeq;
		quickSearching = true;
		const timer = setTimeout(async () => {
			try {
				const sp = new URLSearchParams();
				sp.set('program', prog);
				sp.set('q', q);
				sp.set('limit', '12');
				const res = await fetch(apiPath(`/api/courses?${sp.toString()}`));
				if (!res.ok || seq !== quickSearchSeq) return;
				const data = (await res.json()) as { courses: BootstrapResponse['courses'] };
				if (seq === quickSearchSeq) {
					quickSearchHits = data.courses;
				}
			} catch {
				// ignore
			} finally {
				if (seq === quickSearchSeq) quickSearching = false;
			}
		}, 120);
		return () => clearTimeout(timer);
	});

	$effect(() => {
		if (typeof window === 'undefined') return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === 'Escape') {
				exportMenuOpen = false;
				quickSearchOpen = false;
			} else if (
				e.key === '/' &&
				!(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement)
			) {
				e.preventDefault();
				quickSearchOpen = true;
				quickSearchInputEl?.focus();
			}
		};
		window.addEventListener('keydown', onKeyDown);
		return () => window.removeEventListener('keydown', onKeyDown);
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
			// ignore
		}
	}

	function toggleTheme() {
		applyTheme(theme === 'dark' ? 'light' : 'dark');
	}

	function persistState() {
		try {
			localStorage.setItem(STORAGE_PROGRAM, selectedProgram);
			localStorage.setItem(STORAGE_COMPLETED, JSON.stringify(completedCourses));
			localStorage.setItem(STORAGE_IN_PROGRESS, JSON.stringify(inProgressCourses));
			localStorage.setItem(STORAGE_CUSTOM, JSON.stringify(customCourses));
			localStorage.setItem(STORAGE_CUSTOM_TITLE, customPlanTitle);
			localStorage.setItem(STORAGE_CUSTOM_PREREQS, JSON.stringify(customPrereqs));
			localStorage.setItem(STORAGE_ATLAS_STATS, JSON.stringify(atlasOverrides));
			localStorage.setItem(STORAGE_ASSUME_IP, JSON.stringify(assumeInProgressPass));
			localStorage.setItem(STORAGE_CANVAS_VIEW, canvasView);
			if (degreeAudit) {
				localStorage.setItem(STORAGE_DEGREE_AUDIT, JSON.stringify(degreeAudit));
			} else {
				localStorage.removeItem(STORAGE_DEGREE_AUDIT);
			}
		} catch {
			// ignore
		}
	}

	function atlasCourseUrl(code: string): string {
		return `https://atlas.ai.umich.edu/courses/${encodeURIComponent(code.replace(/\s+/g, ''))}/`;
	}

	function formatImportanceTooltip(imp: ImportanceScore): string {
		const lines = [`Importance Score: ${imp.score}/100 (${imp.tier_label})`];
		for (const f of imp.factors) {
			lines.push(`• ${f.label} (${f.points}/${f.max_points}): ${f.detail}`);
		}
		return lines.join('\n');
	}

	const ATLAS_MAJOR_SLUGS: Record<string, string> = {
		ce: 'computer-engineering-bse',
		cs_lsa: 'computer-science-bs',
		cs_eng: 'computer-science-bse',
		ds_lsa: 'data-science-bs',
		ds_eng: 'data-science-bse',
		ee: 'electrical-engineering-bse',
		aero: 'aerospace-engineering-bse',
		bme: 'biomedical-engineering-bse',
		che: 'chemical-engineering-bse',
		cee: 'civil-engineering-bse',
		enve: 'environmental-engineering-bse',
		clasp: 'climate-and-meteorology-bse',
		ioe: 'industrial-and-operations-engineering-bse',
		me: 'mechanical-engineering-bse',
		mse: 'materials-science-and-engineering-bse',
		name: 'naval-architecture-and-marine-engineering-bse',
		ners: 'nuclear-engineering-and-radiological-sciences-bse',
		rob: 'robotics-bse',
		math: 'mathematics-bs',
		econ: 'economics-bs',
		si: 'information-bsi',
		ross_bba: 'business-administration-bba'
	};

	function buildAtlasBrowserExportScript(prog: ProgramDefinition): string {
		const codeSet = new Set<string>();
		for (const c of prog.categories) for (const x of c.courses) codeSet.add(x);
		for (const r of prog.requirement_rules ?? []) for (const x of r.courses) codeSet.add(x);
		for (const t of prog.tracks) for (const x of t.courses) codeSet.add(x);
		for (const x of customCourses) codeSet.add(x);
		if (selectedCourse) codeSet.add(selectedCourse);
		const codes = [...codeSet].sort();
		const slug = ATLAS_MAJOR_SLUGS[prog.key] ?? '';
		const slugJson = JSON.stringify(slug);
		const keyJson = JSON.stringify(prog.key);
		const codesJson = JSON.stringify(codes);
		return `(async () => {
  const PROGRAM_KEY = ${keyJson};
  const MAJOR_SLUG = ${slugJson};
  const CODES = ${codesJson};
  const out = {};
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const norm = (s) => s.trim().toUpperCase().replace(/^([A-Z]+)\\s*(\\d{3}[A-Z]?)$/, '$1 $2');
  const parseDoc = (html) => new DOMParser().parseFromString(html, 'text/html');

  // 1. Fetch Atlas's 10-year major graduate completion ratios across levels 100-500
  if (MAJOR_SLUG) {
    let majorHits = 0;
    for (const lvl of ['1', '2', '3', '4', '5']) {
      try {
        const r = await fetch('/majors/' + MAJOR_SLUG + '/courses/' + lvl + '/?limit=100&offset=0', { credentials: 'include' });
        if (!r.ok) continue;
        const data = await r.json();
        for (const item of data.results || []) {
          if (!item.course_code_spaced || typeof item.student_ratio !== 'number') continue;
          const code = norm(item.course_code_spaced);
          const entry = out[code] || { source: 'UMich Atlas' };
          entry.major_take_pct = { ...(entry.major_take_pct || {}), [PROGRAM_KEY]: Math.round(item.student_ratio * 100) };
          out[code] = entry;
          majorHits++;
        }
      } catch (e) { console.warn('[Atlas Export] Major level', lvl, 'skipped:', e); }
      await sleep(250);
    }
    console.log('[Atlas Export] Major graduate completion stats loaded:', majorHits, 'courses');
  }

  // 2. Fetch each course page and extract #cached-course-data (grades, evals) + #course-props-data (prereqs, description)
  const fetchCourseDoc = async (code) => {
    const candidates = [code.replace(/\\s+/g, '')];
    if (code.startsWith('ECE ')) candidates.push('EECS' + code.slice(4).trim());
    for (const slugCode of candidates) {
      const r = await fetch('/courses/' + encodeURIComponent(slugCode) + '/', { credentials: 'include' });
      if (r.ok) return parseDoc(await r.text());
    }
    return null;
  };

  for (let i = 0; i < CODES.length; i++) {
    const code = CODES[i];
    try {
      const doc = await fetchCourseDoc(code);
      if (doc) {
        const entry = out[code] || { source: 'UMich Atlas' };
        let touched = false;
        const script = doc.querySelector('#cached-course-data');
        if (script && script.textContent) {
          const d = JSON.parse(script.textContent);
          const med = d?.grades?.median_grade;
          if (Array.isArray(med) && med[0]) entry.median_grade = String(med[0]);
          if (typeof d?.grades?.withdraw_rate === 'number') entry.withdraw_rate = Math.round(d.grades.withdraw_rate * 100) / 100;
          const resp = d?.eval_summary?.responses || {};
          if (typeof resp.q4 === 'number') entry.desire_to_take_pct = Math.round(resp.q4);
          if (typeof resp.q891 === 'number') entry.workload_pct = Math.round(resp.q891);
          if (typeof resp.q1631 === 'number') entry.understanding_pct = Math.round(resp.q1631);
          if (typeof resp.q1632 === 'number') entry.increased_interest_pct = Math.round(resp.q1632);
          if (typeof resp.q1633 === 'number') entry.expectations_pct = Math.round(resp.q1633);
          if (typeof d?.yearly_enrollment === 'number') entry.yearly_enrollment = Math.round(d.yearly_enrollment);
          if (typeof d?.totalenrollment === 'number') entry.total_students = Math.round(d.totalenrollment);
          touched = true;
        }
        const propsScript = doc.querySelector('#course-props-data');
        if (propsScript && propsScript.textContent) {
          const pRaw = JSON.parse(propsScript.textContent);
          const p = Array.isArray(pRaw) ? pRaw[0] : pRaw;
          if (p && typeof p === 'object') {
            if (p.title) entry.title = String(p.title).trim();
            if (p.description) entry.description = String(p.description).trim();
            const enf = p.enforced_prereqs || p.enforced_prerequisites || p.enforced_prereq;
            if (enf) entry.enforced_raw = String(enf).trim();
            const adv = p.advisory_prereqs || p.advisory_prerequisites || p.advisory_prereq;
            if (adv) entry.advisory_raw = String(adv).trim();
            if (p.credits) entry.credits = String(p.credits).trim();
            else if (p.min_credits != null) {
              entry.credits = p.max_credits != null && p.max_credits !== p.min_credits
                ? p.min_credits + '-' + p.max_credits
                : String(p.min_credits);
            }
            touched = true;
          }
        }
        if (touched) out[code] = entry;
      }
    } catch (e) { console.warn('[Atlas Export] Failed', code, e); }
    if ((i + 1) % 10 === 0 || i === CODES.length - 1) {
      console.log('[Atlas Export]', i + 1, '/', CODES.length, 'done');
    }
    await sleep(450);
  }

  const blob = new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'atlas_' + PROGRAM_KEY + '.json';
  a.click();
  URL.revokeObjectURL(a.href);
  console.log('[Atlas Export] Downloaded atlas_' + PROGRAM_KEY + '.json with', Object.keys(out).length, 'courses!');
})();`;
	}

	async function copyAtlasExportScript() {
		if (!activeProgram) return;
		try {
			await navigator.clipboard.writeText(buildAtlasBrowserExportScript(activeProgram));
			atlasImportMessage = `Copied Atlas export script for ${activeProgram.name}! Paste in DevTools Console while logged into atlas.ai.umich.edu, then import the downloaded JSON.`;
		} catch {
			atlasImportMessage = 'Could not copy to clipboard.';
		}
	}

	async function handleAtlasImport(event: Event) {
		const input = event.target as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		try {
			const parsed = JSON.parse(await file.text()) as Record<string, AtlasStats>;
			if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
				throw new Error('Expected a JSON object mapping course codes to Atlas stats.');
			}
			const merged: Record<string, AtlasStats> = { ...atlasOverrides };
			for (const [rawCode, stats] of Object.entries(parsed)) {
				if (!stats || typeof stats !== 'object') continue;
				const prev = merged[rawCode] ?? {};
				merged[rawCode] = {
					...prev,
					...stats,
					major_take_pct: {
						...(prev.major_take_pct ?? {}),
						...(stats.major_take_pct ?? {})
					}
				};
			}
			atlasOverrides = merged;
			persistState();
			atlasImportMessage = `Imported Atlas stats for ${Object.keys(parsed).length} courses (${Object.keys(merged).length} total saved locally).`;
		} catch (err) {
			atlasImportMessage = err instanceof Error ? err.message : 'Invalid Atlas JSON file.';
		} finally {
			input.value = '';
		}
	}

	function handleProgramChange(nextKey: string) {
		selectedProgram = nextKey;
		focusedSection = null;
		const prog = bootstrap?.programs.find((p) => p.key === nextKey);
		if (prog) {
			if (prog.tracks.length === 0) {
				if (mode === 'track' || mode === 'full') {
					mode = customCourses.length > 0 ? 'custom' : 'course';
				}
			} else if (!prog.tracks.some((t) => t.key === selectedTrack)) {
				selectedTrack = prog.tracks[0].key;
			}
		}
		inspectedCourse = null;
		persistState();
	}

	function toggleCompleted(code: string) {
		if (completedCourses.includes(code)) {
			completedCourses = completedCourses.filter((c) => c !== code);
		} else {
			completedCourses = [...completedCourses, code].sort();
			inProgressCourses = inProgressCourses.filter((c) => c !== code);
		}
		persistState();
	}

	function toggleInProgress(code: string) {
		if (inProgressCourses.includes(code)) {
			inProgressCourses = inProgressCourses.filter((c) => c !== code);
		} else {
			inProgressCourses = [...inProgressCourses, code].sort();
			completedCourses = completedCourses.filter((c) => c !== code);
		}
		persistState();
	}

	function resetProgress() {
		completedCourses = [];
		inProgressCourses = [];
		transcriptResult = null;
		transcriptError = '';
		degreeAudit = null;
		persistState();
	}

	function clearDegreeAudit() {
		degreeAudit = null;
		if (transcriptResult?.documentType === 'degree_audit') {
			transcriptResult = null;
		}
		persistState();
	}

	async function processTranscriptFile(file: File, openAuditOnSuccess = false) {
		parsingTranscript = true;
		transcriptError = '';
		try {
			const parsed = await parseTranscriptFile(file, undefined, selectedProgram);
			const hasAudit = Boolean(parsed.degreeAudit && parsed.degreeAudit.sections.length > 0);
			if (parsed.completed.length === 0 && parsed.inProgress.length === 0 && !hasAudit) {
				transcriptError =
					'No UMich course rows found in that file. Export your Unofficial Transcript (SSR_TSRPT_SC.pdf) or Degree Audit Checklist (SAA_STD_DS.pdf) from Wolverine Access.';
				return;
			}
			completedCourses = parsed.completed;
			inProgressCourses = parsed.inProgress;
			highlightProgress = true;
			transcriptResult = parsed;
			degreeAudit = parsed.degreeAudit ?? null;

			if (
				parsed.documentType === 'degree_audit' &&
				parsed.detectedProgram &&
				parsed.detectedProgram !== selectedProgram &&
				bootstrap?.programs.some((p) => p.key === parsed.detectedProgram)
			) {
				handleProgramChange(parsed.detectedProgram);
			}

			if (openAuditOnSuccess && parsed.degreeAudit) {
				onlyEligibleNext = false;
				focusedSection = null;
				canvasView = 'audit';
			}

			persistState();
		} catch (err) {
			transcriptError =
				err instanceof Error ? err.message : 'Failed to parse transcript or degree audit PDF.';
		} finally {
			parsingTranscript = false;
		}
	}

	async function handleTranscriptInput(event: Event) {
		const input = event.target as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		await processTranscriptFile(file, canvasView === 'audit');
		input.value = '';
	}

	async function handleTranscriptDrop(event: DragEvent) {
		event.preventDefault();
		transcriptDragOver = false;
		auditDragOver = false;
		const file = event.dataTransfer?.files?.[0];
		if (file) {
			await processTranscriptFile(file, canvasView === 'audit');
		}
	}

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

	function flowchartRemainingAudit() {
		if (!degreeAudit || auditRemainingCourses.length === 0) return;
		const title = auditPrimaryProgram?.program ?? activeProgram?.name ?? 'Degree Audit';
		focusOnSection(`${title} — Remaining Audit Courses`, auditRemainingCourses, 'audit');
	}

	function addCustomCourse(code: string) {
		const norm = code.trim().toUpperCase().replace(/\s+/g, ' ');
		if (!norm) return;
		if (!customCourses.includes(norm)) {
			customCourses = [...customCourses, norm];
			persistState();
		}
		courseSearch = '';
	}

	function removeCustomCourse(code: string) {
		customCourses = customCourses.filter((c) => c !== code);
		persistState();
	}

	function seedCustomFromCurrentTrack() {
		const trk = activeProgram?.tracks.find((t) => t.key === selectedTrack);
		if (!trk) return;
		customCourses = [...trk.courses];
		customPlanTitle = `${activeProgram?.name ?? 'Custom'} — ${trk.label}`;
		persistState();
	}

	function addCustomPrereqLink(targetCode: string) {
		const raw = newPrereqCode.trim().toUpperCase().replace(/\s+/g, ' ');
		const match = /^([A-Z]+)\s*-?\s*(\d{3}[A-Z]?)$/.exec(raw);
		const norm = match ? `${match[1]} ${match[2]}` : raw;
		if (!norm || norm === targetCode) return;

		const existing = customPrereqs[targetCode] ?? [];
		if (existing.some((l) => l.code === norm && l.kind === newPrereqKind)) return;
		customPrereqs = {
			...customPrereqs,
			[targetCode]: [
				...existing,
				{ code: norm, kind: newPrereqKind, coreq: newPrereqCoreq }
			]
		};
		newPrereqCode = '';
		newPrereqCoreq = false;
		persistState();
	}

	function removeCustomPrereqLink(targetCode: string, idx: number) {
		const existing = customPrereqs[targetCode] ?? [];
		const next = existing.filter((_, i) => i !== idx);
		const copy = { ...customPrereqs };
		if (next.length === 0) delete copy[targetCode];
		else copy[targetCode] = next;
		customPrereqs = copy;
		persistState();
	}

	function exportPlanJson() {
		const payload = {
			schema: 'umflow-plan-v1',
			program: selectedProgram,
			custom_title: customPlanTitle,
			courses: customCourses,
			custom_prereqs: customPrereqs,
			completed: completedCourses,
			in_progress: inProgressCourses
		};
		downloadFile(
			`${fileSlug()}_plan.json`,
			JSON.stringify(payload, null, 2),
			'application/json;charset=utf-8'
		);
	}

	async function handleImportJson(event: Event) {
		const input = event.target as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		try {
			const parsed = JSON.parse(await file.text()) as {
				program?: string;
				custom_title?: string;
				courses?: string[];
				custom_prereqs?: Record<string, CustomPrereqLink[]>;
				completed?: string[];
				in_progress?: string[];
			};
			if (parsed.program && bootstrap?.programs.some((p) => p.key === parsed.program)) {
				selectedProgram = parsed.program;
			}
			if (typeof parsed.custom_title === 'string') customPlanTitle = parsed.custom_title;
			if (Array.isArray(parsed.courses)) customCourses = parsed.courses;
			if (parsed.custom_prereqs && typeof parsed.custom_prereqs === 'object') {
				customPrereqs = parsed.custom_prereqs;
			}
			if (Array.isArray(parsed.completed)) completedCourses = parsed.completed;
			if (Array.isArray(parsed.in_progress)) inProgressCourses = parsed.in_progress;
			mode = 'custom';
			persistState();
		} catch {
			errorMessage = 'Could not parse imported plan JSON file.';
		} finally {
			input.value = '';
		}
	}

	function toggleEligibleNextFilter() {
		onlyEligibleNext = !onlyEligibleNext;
		if (onlyEligibleNext) {
			focusedSection = null;
			highlightProgress = true;
			expandedEligibleList = true;
			if (mode === 'course') {
				mode = activeProgram && activeProgram.tracks.length > 0 ? 'track' : 'custom';
			}
		}
	}

	function selectWorkspaceTab(tab: 'board' | 'diagram' | 'audit' | 'next') {
		exportMenuOpen = false;
		if (tab === 'next') {
			focusedSection = null;
			onlyEligibleNext = true;
			highlightProgress = true;
			expandedEligibleList = true;
			if (mode === 'course') {
				mode = activeProgram && activeProgram.tracks.length > 0 ? 'track' : 'custom';
			}
		} else {
			onlyEligibleNext = false;
			if (tab === 'board' || tab === 'audit') focusedSection = null;
			canvasView = tab;
			persistState();
		}
	}

	function focusOnCourse(code: string) {
		focusedSection = null;
		selectedCourse = code;
		mode = 'course';
		canvasView = 'diagram';
		onlyEligibleNext = false;
		courseSearch = '';
		mobileSidebarOpen = false;
	}

	function focusOnSection(label: string, codes: string[], returnTo: 'board' | 'audit' = 'board') {
		if (codes.length === 0) return;
		focusedSection = { label, courses: [...codes], returnTo };
		canvasView = 'diagram';
		onlyEligibleNext = false;
		mobileSidebarOpen = false;
	}

	function clearFocusedSection(returnToOrigin = false) {
		const target = focusedSection?.returnTo ?? 'board';
		focusedSection = null;
		if (returnToOrigin) {
			canvasView = target;
			persistState();
		}
	}

	function saveFocusedSectionAsCustomPlan() {
		if (!focusedSection) return;
		customCourses = [...focusedSection.courses];
		customPlanTitle = focusedSection.label;
		focusedSection = null;
		mode = 'custom';
		persistState();
	}

	async function inspectCourse(code: string, trackOverride?: string) {
		loadingDetail = true;
		const effectiveTrack = trackOverride ?? (drawerUnlockTrack || selectedTrack);
		if (trackOverride !== undefined) {
			drawerUnlockTrack = trackOverride;
		}
		try {
			const params = new URLSearchParams({ program: selectedProgram });
			if (effectiveTrack) params.set('track', effectiveTrack);
			const res = await fetch(
				apiPath(`/api/courses/${encodeURIComponent(code)}?${params.toString()}`)
			);
			if (res.ok) {
				inspectedCourse = (await res.json()) as CourseData;
			} else {
				// Fallback stub for user-typed external courses
				inspectedCourse = {
					code,
					title: 'Custom / External Course',
					credits: '',
					description: 'Not in synced catalog — you can attach custom prerequisites below.',
					category_key: null,
					category_label: null,
					style_class: 'otherCourse',
					is_mde: false,
					offered_terms: [],
					standing_note: '',
					enforced_raw: '',
					advisory_raw: '',
					enforced: null,
					advisory: null,
					enforced_text: '',
					advisory_text: '',
					unlocks: []
				};
			}
		} catch {
			// ignore transient error
		} finally {
			loadingDetail = false;
		}
	}

	async function fetchFlowchart() {
		if (!bootstrap) return;
		if (!focusedSection && mode === 'custom' && customCourses.length === 0) {
			flowchart = null;
			svgHtml = '';
			return;
		}
		loadingFlowchart = true;
		errorMessage = '';
		try {
			const effectiveMode = focusedSection ? 'custom' : mode;
			const effectiveCourses = focusedSection ? focusedSection.courses : customCourses;
			const effectiveTitle = focusedSection ? focusedSection.label : customPlanTitle;
			const res = await fetch(apiPath('/api/flowchart'), {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					program: selectedProgram,
					mode: effectiveMode,
					track: selectedTrack,
					course: selectedCourse,
					courses: effectiveCourses,
					custom_title: effectiveTitle,
					custom_prereqs: customPrereqs,
					atlas_overrides: Object.keys(atlasOverrides).length > 0 ? atlasOverrides : undefined,
					completed: completedCourses,
					in_progress: inProgressCourses,
					include_advisory: includeAdvisory,
					include_unlocks: includeUnlocks,
					direction,
					include_legend: includeLegend,
					group_by_category: focusedSection ? true : undefined,
					highlight_progress: highlightProgress,
					assume_in_progress_pass: assumeInProgressPass,
					only_eligible_next: onlyEligibleNext,
					next_term: nextTermFilter || null,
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
		const m = (
			window as unknown as {
				mermaid?: {
					initialize: (cfg: Record<string, unknown>) => void;
					render: (id: string, def: string) => Promise<{ svg: string }>;
				};
			}
		).mermaid;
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

	function zoomAtClientPoint(nextZoomRaw: number, clientX: number, clientY: number) {
		const nextZoom = Math.min(Math.max(nextZoomRaw, 0.2), 4.0);
		if (nextZoom === zoom) return;
		if (stageEl) {
			const rect = stageEl.getBoundingClientRect();
			const originX = rect.left + rect.width / 2;
			const originY = rect.top;
			const dx = clientX - originX;
			const dy = clientY - originY;
			const ratio = nextZoom / zoom;
			panX -= dx * (ratio - 1);
			panY -= dy * (ratio - 1);
		}
		zoom = nextZoom;
	}

	function zoomByStep(delta: number) {
		if (viewportEl) {
			const vrect = viewportEl.getBoundingClientRect();
			zoomAtClientPoint(zoom + delta, vrect.left + vrect.width / 2, vrect.top + vrect.height / 2);
		} else {
			zoom = Math.min(Math.max(zoom + delta, 0.2), 4.0);
		}
	}

	function handleWheel(event: WheelEvent) {
		event.preventDefault();
		// Normalize deltaY across pixel, line, and page scroll modes
		let dy = event.deltaY;
		if (event.deltaMode === 1) dy *= 16;
		else if (event.deltaMode === 2) dy *= 240;
		const sensitivity = event.ctrlKey || event.metaKey ? 0.008 : 0.0018;
		const factor = Math.exp(-dy * sensitivity);
		zoomAtClientPoint(zoom * factor, event.clientX, event.clientY);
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
		if (focusedSection) {
			return (
				focusedSection.label
					.toLowerCase()
					.replace(/[^a-z0-9]+/g, '_')
					.replace(/^_|_$/g, '') || 'section_tree'
			);
		}
		if (mode === 'full') return `umich_${selectedProgram}_full`;
		if (mode === 'track') return `umich_${selectedProgram}_${selectedTrack}`;
		if (mode === 'course') return `umich_${selectedCourse.toLowerCase().replace(/\s+/g, '_')}`;
		return customPlanTitle.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'custom_plan';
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
		void selectedProgram;
		void mode;
		void selectedTrack;
		void selectedCourse;
		void customPlanTitle;
		void customCourses;
		void customPrereqs;
		void atlasOverrides;
		void direction;
		void includeAdvisory;
		void includeUnlocks;
		void includeLegend;
		void highlightProgress;
		void assumeInProgressPass;
		void onlyEligibleNext;
		void nextTermFilter;
		void completedCourses;
		void inProgressCourses;
		void focusedSection;
		void theme;
		if (bootstrap) {
			fetchFlowchart();
		}
	});

	$effect(() => {
		const el = viewportEl;
		if (!el) return;
		el.addEventListener('wheel', handleWheel, { passive: false });
		return () => {
			el.removeEventListener('wheel', handleWheel);
		};
	});

	$effect(() => {
		drawerUnlockTrack = selectedTrack;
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
			const savedProg = localStorage.getItem(STORAGE_PROGRAM);
			if (savedProg) selectedProgram = savedProg;
			const savedDone = localStorage.getItem(STORAGE_COMPLETED);
			if (savedDone) completedCourses = JSON.parse(savedDone);
			const savedIp = localStorage.getItem(STORAGE_IN_PROGRESS);
			if (savedIp) inProgressCourses = JSON.parse(savedIp);
			const savedCustom = localStorage.getItem(STORAGE_CUSTOM);
			if (savedCustom) customCourses = JSON.parse(savedCustom);
			const savedTitle = localStorage.getItem(STORAGE_CUSTOM_TITLE);
			if (savedTitle) customPlanTitle = savedTitle;
			const savedPrereqs = localStorage.getItem(STORAGE_CUSTOM_PREREQS);
			if (savedPrereqs) customPrereqs = JSON.parse(savedPrereqs);
			const savedAtlas = localStorage.getItem(STORAGE_ATLAS_STATS);
			if (savedAtlas) atlasOverrides = JSON.parse(savedAtlas);
			const savedAssumeIp = localStorage.getItem(STORAGE_ASSUME_IP);
			if (savedAssumeIp) assumeInProgressPass = Boolean(JSON.parse(savedAssumeIp));
			const savedView = localStorage.getItem(STORAGE_CANVAS_VIEW);
			if (
				savedView === 'diagram' ||
				savedView === 'board' ||
				savedView === 'audit' ||
				savedView === 'code'
			) {
				canvasView = savedView;
			}
			const savedAudit = localStorage.getItem(STORAGE_DEGREE_AUDIT);
			if (savedAudit) {
				degreeAudit = JSON.parse(savedAudit) as ParsedDegreeAudit;
			}
		} catch {
			// ignore malformed localStorage
		}

		if ((window as unknown as { mermaid?: unknown }).mermaid) {
			mermaidReady = true;
		}

		try {
			const res = await fetch(apiPath('/api/bootstrap'));
			if (!res.ok) throw new Error(`Bootstrap failed (${res.status})`);
			const data = (await res.json()) as BootstrapResponse;
			bootstrap = data;
			const prog = data.programs.find((p) => p.key === selectedProgram);
			if (!prog) {
				selectedProgram = data.default_program;
			} else if (prog.tracks.length === 0) {
				if (mode === 'track' || mode === 'full') {
					mode = customCourses.length > 0 ? 'custom' : 'course';
				}
			} else if (!prog.tracks.some((t) => t.key === selectedTrack)) {
				selectedTrack = prog.tracks[0].key;
			}
		} catch (err) {
			errorMessage = err instanceof Error ? err.message : 'Failed to load catalog';
		} finally {
			loadingBootstrap = false;
		}
	});
</script>

<svelte:head>
	<title>UMich Course & Degree Flowcharts — peckhamr.com/courses</title>
	<script
		src="https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.min.js"
		onload={() => {
			mermaidReady = true;
		}}
	></script>
</svelte:head>

<div class="shell">
	<input
		bind:this={atlasFileInput}
		type="file"
		accept="application/json,.json"
		style="display:none"
		onchange={handleAtlasImport}
	/>
	<input
		bind:this={transcriptFileInput}
		type="file"
		accept="application/pdf,.pdf,.txt,text/plain"
		style="display:none"
		onchange={handleTranscriptInput}
	/>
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
				<select
					class="program-select"
					aria-label="Select degree program"
					value={selectedProgram}
					onchange={(e) => handleProgramChange((e.target as HTMLSelectElement).value)}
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
											inspectCourse(hit.code);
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
											focusOnCourse(hit.code);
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
											addCustomCourse(hit.code);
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
					onclick={() => selectWorkspaceTab('board')}
					title="Clean card layout organized by degree requirement sections"
				>
					Sections
				</button>
				<button
					class="action-btn"
					class:active={!onlyEligibleNext && canvasView === 'diagram'}
					onclick={() => selectWorkspaceTab('diagram')}
					title="Interactive prerequisite arrow flowchart"
				>
					Flowchart
				</button>
				<button
					class="action-btn audit-tab-btn"
					class:active={!onlyEligibleNext && canvasView === 'audit'}
					onclick={() => selectWorkspaceTab('audit')}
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
					onclick={() => selectWorkspaceTab('next')}
					disabled={!bootstrap}
					title="Ranked list of courses you can take next semester"
				>
					▶ Next Semester{#if flowchart} ({flowchart.eligible_next.length}){/if}
				</button>
			</div>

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
								copyMermaid();
								exportMenuOpen = false;
							}}
						>
							<span>{copyLabel}</span>
							<span class="mono tiny muted">clipboard</span>
						</button>
						<button
							class="export-item"
							onclick={() => {
								downloadSvg();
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
								downloadMmd();
								exportMenuOpen = false;
							}}
						>
							<span>Download Mermaid</span>
							<span class="mono tiny muted">.mmd</span>
						</button>
						<button
							class="export-item"
							onclick={() => {
								downloadMd();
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
								onlyEligibleNext = false;
								canvasView = canvasView === 'code' ? 'diagram' : 'code';
								exportMenuOpen = false;
								persistState();
							}}
						>
							<span>{canvasView === 'code' ? 'Back to Flowchart' : 'View Mermaid Code'}</span>
							<span class="mono tiny muted">&lt;/&gt;</span>
						</button>
					</div>
				{/if}
			</div>

			<button class="icon-btn" onclick={toggleTheme} title="Toggle light/dark theme">
				{theme === 'dark' ? '☀' : '☾'}
			</button>
		</div>
	</header>

	<div class="workspace">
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
								focusedSection = null;
								mode = 'track';
							}}
						>
							Tracks
						</button>
						<button
							class="mode-btn"
							class:active={mode === 'course'}
							onclick={() => {
								focusedSection = null;
								mode = 'course';
							}}
						>
							Single Class
						</button>
						<button
							class="mode-btn"
							class:active={mode === 'custom'}
							onclick={() => {
								focusedSection = null;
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
								focusedSection = null;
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
										focusedSection = null;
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
									onchange={(e) => handleSchoolFilterChange((e.target as HTMLSelectElement).value)}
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
									onclick={() => focusOnCourse(c.code)}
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
								<button class="link-btn" onclick={exportPlanJson}>Export</button>
								<button class="link-btn" onclick={() => importFileInput?.click()}>Import</button>
								<input
									bind:this={importFileInput}
									type="file"
									accept="application/json"
									style="display:none"
									onchange={handleImportJson}
								/>
							</div>
						</div>
						<input
							class="search-input"
							type="text"
							placeholder="Plan title (e.g. Robotics + CS Minor)"
							bind:value={customPlanTitle}
							onchange={persistState}
						/>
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
						{#if activeProgram?.tracks.length}
							<button class="mini-btn" onclick={seedCustomFromCurrentTrack}>
								Load courses from current track
							</button>
						{/if}
						{#if bootstrap}
							{#if bootstrap.schools && bootstrap.schools.length > 0}
								<select
									class="search-input"
									value={schoolFilter}
									onchange={(e) => handleSchoolFilterChange((e.target as HTMLSelectElement).value)}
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
									onclick={() => addCustomCourse(c.code)}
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
							Upload a UMich transcript or degree audit PDF, or check off courses to track eligibility
						</div>
					{/if}
				</button>
			{:else if sidebarTab === 'progress'}
				<section class="panel">
					<div class="panel-head">
						<h2 class="panel-title">My Progress</h2>
						{#if completedCourses.length > 0 || inProgressCourses.length > 0 || degreeAudit}
							<button class="link-btn" onclick={resetProgress}>Reset</button>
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
						ondrop={handleTranscriptDrop}
					>
						<button
							class="transcript-btn"
							disabled={parsingTranscript}
							onclick={() => transcriptFileInput?.click()}
						>
							{parsingTranscript ? 'Reading PDF…' : 'Upload Transcript or Audit (PDF)'}
						</button>
						<span class="muted tiny">
							SSR_TSRPT_SC or SAA_STD_DS · parsed locally in browser
						</span>
					</div>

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
									onclick={() => handleProgramChange(transcriptResult!.detectedProgram!)}
								>
									Switch major to {transcriptResult.detectedProgramLabel}
								</button>
							{/if}
							{#if transcriptResult.degreeAudit && canvasView !== 'audit'}
								<button class="mini-btn" onclick={() => selectWorkspaceTab('audit')}>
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
									<span class="stat-val">{degreeAudit.ctp ?? flowchart?.progress.credits_completed ?? 0}</span>
									<span class="stat-lbl">CTP Done</span>
								</div>
								<div class="stat-box" title="{inProgressCourses.length} courses in progress">
									<span class="stat-val">{degreeAudit.inProgressCredits ?? flowchart?.progress.credits_in_progress ?? 0}</span>
									<span class="stat-lbl">IP Credits</span>
								</div>
								<div class="stat-box" title="Cumulative GPA from degree audit">
									<span class="stat-val">
										{degreeAudit.gpa && degreeAudit.gpa > 0
											? degreeAudit.gpa.toFixed(2)
											: degreeAudit.totalCountedCredits != null && degreeAudit.totalRequiredCredits != null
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
									(degreeAudit.totalCountedCredits / Math.max(1, degreeAudit.totalRequiredCredits)) * 100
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
									onclick={() => selectWorkspaceTab('audit')}
								>
									Checklist ({degreeAudit.summaryCounts.not_complete} left)
								</button>
								<button class="link-btn" onclick={clearDegreeAudit}>Clear audit</button>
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
						<input
							type="checkbox"
							bind:checked={assumeInProgressPass}
							onchange={persistState}
						/>
						<span>Count in-progress classes as done</span>
					</label>
				</section>

				<section class="panel">
					<div class="panel-head">
						<h2 class="panel-title">UMich Atlas Data</h2>
						{#if Object.keys(atlasOverrides).length > 0}
							<button
								class="link-btn"
								onclick={() => {
									atlasOverrides = {};
									atlasImportMessage = 'Cleared local Atlas stats.';
									persistState();
								}}
							>
								Clear ({Object.keys(atlasOverrides).length})
							</button>
						{/if}
					</div>
					<p class="tiny muted" style="margin: 0;">
						Import private Atlas grades, workload %, major adoption %, and non-CoE prerequisites (stays in your browser):
					</p>
					<div class="dir-row">
						<button
							class="mini-btn"
							onclick={copyAtlasExportScript}
							title="Copies a browser console script to run while logged into atlas.ai.umich.edu"
						>
							1. Copy Script
						</button>
						<button class="mini-btn" onclick={() => atlasFileInput?.click()}>
							2. Import JSON
						</button>
					</div>
					{#if atlasImportMessage}
						<div class="tiny muted">{atlasImportMessage}</div>
					{/if}
				</section>

				{#if bootstrap}
					<section class="panel catalog-meta-panel">
						<h2 class="panel-title">Synced UMich Catalog</h2>
						<div class="tiny mono muted">
							{bootstrap.total_courses.toLocaleString()} courses · {bootstrap.schools.length} schools · {bootstrap.subjects.length} subjects
						</div>
						<div class="tiny mono muted">
							Terms: {bootstrap.terms.map((t) => t.badge).join(' · ')}
						</div>
					</section>
				{/if}
			{/if}
		</aside>

		<main class="canvas-area">
			<div class="canvas-toolbar">
				<div class="canvas-title">
					{#if canvasView === 'audit' && !onlyEligibleNext}
						<strong>
							Degree Audit Checklist{#if auditPrimaryProgram} — {auditPrimaryProgram.program}{/if}
						</strong>
						{#if degreeAudit}
							<span class="muted mono">
								{degreeAudit.summaryCounts.complete} ✓ · {degreeAudit.summaryCounts.in_progress} ◔ · {degreeAudit.summaryCounts.not_complete} ◆
							</span>
						{:else}
							<span class="muted mono">Upload SAA_STD_DS.pdf from Wolverine Access</span>
						{/if}
					{:else if flowchart}
						<strong>{flowchart.title}</strong>
						<span class="muted mono">
							{#if onlyEligibleNext}
								{visibleEligibleNext.length} eligible next
							{:else if canvasView === 'board'}
								{boardSections.length} sections · {flowchart.graph.nodes.filter((n) => n.kind === 'course').length} courses
							{:else}
								{flowchart.graph.nodes.filter((n) => n.kind === 'course').length} courses ·
								{flowchart.graph.edges.length} edges
							{/if}
						</span>
					{:else if loadingBootstrap}
						<span>Loading UMich course catalog…</span>
					{:else}
						<span>Select a major, track, or course to begin</span>
					{/if}
				</div>
				<div class="zoom-controls">
					{#if !onlyEligibleNext}
						<button
							class="mini-btn ip-done-pill"
							class:active={assumeInProgressPass}
							onclick={() => {
								assumeInProgressPass = !assumeInProgressPass;
								persistState();
							}}
							title="Treat your current in-progress classes as passed so unlocked classes show as ▶ Eligible"
						>
							{assumeInProgressPass ? '✓ IP Counted as Done' : '◔ Count IP as Done'}
						</button>
					{/if}
					{#if canvasView === 'audit' && !onlyEligibleNext && degreeAudit}
						{#if auditRemainingCourses.length > 0}
							<button
								class="mini-btn audit-flow-btn"
								onclick={flowchartRemainingAudit}
								title="Open a prerequisite arrow flowchart for all {auditRemainingCourses.length} unfinished catalog courses referenced in this audit"
							>
								Flowchart Remaining ({auditRemainingCourses.length})
							</button>
						{/if}
						<button class="mini-btn" onclick={() => transcriptFileInput?.click()}>
							Upload New PDF
						</button>
					{:else if canvasView === 'diagram' && !onlyEligibleNext}
						<button
							class="mini-btn"
							onclick={() => (direction = direction === 'TD' ? 'LR' : 'TD')}
							title="Switch flowchart layout direction"
						>
							{direction === 'TD' ? '↓ TD' : '→ LR'}
						</button>
						<span class="hint muted">Scroll to zoom · Drag to pan</span>
						<button class="mini-btn" onclick={() => zoomByStep(-0.15)} aria-label="Zoom out">−</button>
						<span class="mono zoom-readout">{Math.round(zoom * 100)}%</span>
						<button class="mini-btn" onclick={() => zoomByStep(0.15)} aria-label="Zoom in">+</button>
						<button class="mini-btn" onclick={resetView}>Reset</button>
					{:else if canvasView === 'code'}
						<button
							class="mini-btn"
							onclick={() => {
								canvasView = 'diagram';
								persistState();
							}}
						>
							← Back to Flowchart
						</button>
						<button class="mini-btn" onclick={copyMermaid}>{copyLabel}</button>
					{/if}
				</div>
			</div>

			{#if errorMessage || renderError}
				<div class="error-banner">{errorMessage || renderError}</div>
			{/if}

			{#if focusedSection && canvasView !== 'board' && canvasView !== 'audit'}
				<div class="section-focus-bar">
					<div class="section-focus-info">
						<span class="mono bold">Section Tree</span>
						<span class="section-focus-name">{focusedSection.label}</span>
						<span class="mono tiny muted">({focusedSection.courses.length} courses)</span>
					</div>
					<div class="section-focus-actions">
						<button class="mini-btn" onclick={() => clearFocusedSection(true)}>
							{focusedSection.returnTo === 'audit' ? '← Back to Audit' : '← Back to Sections'}
						</button>
						<button class="mini-btn" onclick={saveFocusedSectionAsCustomPlan}>
							Save as Custom Plan
						</button>
						<button
							class="icon-btn"
							onclick={() => clearFocusedSection(false)}
							title="Return to full track / major flowchart"
							aria-label="Exit section tree"
						>
							×
						</button>
					</div>
				</div>
			{/if}

			{#if onlyEligibleNext && flowchart}
				<div class="eligible-strip" class:expanded={expandedEligibleList}>
					<div class="eligible-strip-head">
						<div class="eligible-strip-title">
							<strong>
								Eligible Next Semester ({visibleEligibleNext.length}{#if hideSatisfiedAndAdvisory && hiddenOptionalCount > 0}
									of {flowchart.eligible_next.length}{/if})
							</strong>
							<span class="muted tiny">
								Assuming {inProgressCourses.length} in-progress
								{inProgressCourses.length === 1 ? 'class passes' : 'classes pass'} · click any card for full catalog details
							</span>
						</div>
						<div class="eligible-strip-controls">
							<button
								class="mini-btn"
								class:active={mode === 'track'}
								onclick={() => (mode = 'track')}
							>
								Track
							</button>
							<button
								class="mini-btn"
								class:active={mode === 'full'}
								onclick={() => (mode = 'full')}
							>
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
												class:selected={inspectedCourse?.code === item.code}
											>
												<button
													class="eligible-card-hit"
													onclick={() => inspectCourse(item.code)}
												>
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
																Unlocks in {item.unlocks_in_track.track_label?.replace(/\s+Track$/i, '') ?? 'Track'}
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
															<span class="stat-tag" title="Official UMich Schedule of Classes lecture capacity">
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
															<span class="stat-tag atlas-tag">Workload {item.atlas_stats.workload_pct}%</span>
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
			{/if}

			{#if canvasView === 'code'}
				<div class="code-pane">
					<pre class="mono">{flowchart?.mermaid ?? ''}</pre>
				</div>
			{:else if canvasView === 'board' && !(onlyEligibleNext && expandedEligibleList)}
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
												<span
													class="board-status-pill mono"
													class:rule-done={sec.satisfied}
												>
													{sec.statusText}
												</span>
											{/if}
											<button
												class="board-section-tree-btn mono"
												onclick={() =>
													focusOnSection(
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
												class:selected={inspectedCourse?.code === card.code}
											>
												<button
													class="board-card-hit"
													onclick={() => inspectCourse(card.code)}
												>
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
														onclick={() => toggleCompleted(card.code)}
														title="Mark completed"
													>
														✓
													</button>
													<button
														class="status-btn ip"
														class:active={isIp}
														onclick={() => toggleInProgress(card.code)}
														title="Mark in progress"
													>
														◔
													</button>
													<button
														class="board-tree-btn mono"
														onclick={() => focusOnCourse(card.code)}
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
						<div class="empty-state">
							No courses match the current section filter.
						</div>
					{/if}
				</div>
			{:else if canvasView === 'audit' && !(onlyEligibleNext && expandedEligibleList)}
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
							ondrop={handleTranscriptDrop}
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
									onclick={() => transcriptFileInput?.click()}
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
									<button class="mini-btn audit-flow-btn" onclick={flowchartRemainingAudit}>
										Flowchart Remaining ({auditRemainingCourses.length})
									</button>
								{/if}
								<button class="mini-btn" onclick={() => transcriptFileInput?.click()}>
									Replace PDF
								</button>
								<button class="link-btn" onclick={clearDegreeAudit}>Clear</button>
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
									{@const iW = ((degreeAudit.summaryCounts.complete + degreeAudit.summaryCounts.in_progress) / t) * 100}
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
												onclick={() => inspectCourse(code)}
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
														grp.rows
															.filter((r) => !r.isNotUsedRow)
															.flatMap((r) => r.referencedCourses)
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
																onclick={() => focusOnSection(grp.title, groupRefCourses, 'audit')}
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
																						onclick={() => inspectCourse(refCode)}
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
																							focusOnSection(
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
																		<div class="audit-row-val mono">
																			{row.valueText}
																		</div>
																	{/if}
																	{#if row.courses.length > 0}
																		<div class="audit-course-list">
																			{#each row.courses as c}
																				{@const inspectTarget = c.mappedTo ?? (c.isDepartmentalX ? null : c.code)}
																				<div
																					class="audit-course-item"
																					class:acourse-ip={c.inProgress}
																				>
																					<span class="audit-course-term mono muted">{c.term}</span>
																					{#if inspectTarget}
																						<button
																							class="audit-course-code mono bold"
																							onclick={() => inspectCourse(inspectTarget)}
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
							<div class="empty-state">
								No audit requirements match the current filter.
							</div>
						{/if}
					{/if}
				</div>
			{:else if !(onlyEligibleNext && expandedEligibleList)}
				<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
				<!-- svelte-ignore a11y_click_events_have_key_events -->
				<div
					bind:this={viewportEl}
					class="svg-viewport"
					class:panning={isPanning}
					role="region"
					aria-label="Interactive course prerequisite flowchart"
					onpointerdown={handlePointerDown}
					onpointermove={handlePointerMove}
					onpointerup={handlePointerUp}
					onpointerleave={handlePointerUp}
					onclick={handleCanvasClick}
				>
					{#if loadingFlowchart && !svgHtml}
						<div class="empty-state">Rendering flowchart…</div>
					{:else if svgHtml}
						<div
							bind:this={stageEl}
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
			{@const userLinks = customPrereqs[inspectedCourse.code] ?? []}
			{@const drawerAtlas = atlasOverrides[inspectedCourse.code] ?? inspectedCourse.atlas_stats ?? null}
			{@const drawerMajorPct = drawerAtlas?.major_take_pct?.[selectedProgram]}
			{@const prereqDiff = detectPrereqDiscrepancy(
				inspectedCourse.enforced_raw,
				drawerAtlas?.enforced_raw,
				inspectedCourse.code
			)}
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
					<button class="icon-btn" onclick={() => (inspectedCourse = null)} aria-label="Close">
						×
					</button>
				</div>

				<div class="drawer-meta mono">
					{#if inspectedCourse.school}
						<span>{bootstrap?.schools?.find((s) => s.code === inspectedCourse!.school)?.name ?? inspectedCourse.school}</span>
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
								onclick={() => inspectCourse(peer)}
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
									<span
										class="reason-badge reason-{r.kind}"
										class:reason-satisfied={r.satisfied === true}
									>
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
									({Math.round(((inspectedCourse.enrollment_total ?? 0) / inspectedCourse.enrollment_capacity) * 100)}%)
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
							Log into <strong>atlas.ai.umich.edu</strong>, click <strong>Copy Export Script</strong>, paste in DevTools Console to download <code>atlas_{selectedProgram}.json</code>, then import below (stays private in your browser):
						</div>
					{/if}
					<div class="atlas-import-row">
						<button class="mini-btn" onclick={copyAtlasExportScript}>
							Copy Export Script
						</button>
						<button class="mini-btn" onclick={() => atlasFileInput?.click()}>
							Import Atlas JSON
						</button>
						{#if Object.keys(atlasOverrides).length > 0}
							<button
								class="link-btn"
								onclick={() => {
									atlasOverrides = {};
									atlasImportMessage = 'Cleared local Atlas stats.';
									persistState();
								}}
							>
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
							<strong>Enforced prerequisites exist</strong> per UMich Registrar, but the public SoC API does not expose course prerequisite text for {inspectedCourse.school || 'non-Engineering'} courses. Import from Atlas or verify in Wolverine Access.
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
								Public prerequisites aren't included in UMich's SoC API for {inspectedCourse.school} courses. Add Custom Prerequisite Links below or import from Atlas.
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
										onclick={() => removeCustomPrereqLink(inspectedCourse!.code, idx)}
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
								if (e.key === 'Enter') addCustomPrereqLink(inspectedCourse!.code);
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
							<button
								class="mini-btn"
								onclick={() => addCustomPrereqLink(inspectedCourse!.code)}
							>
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
									if (inspectedCourse) inspectCourse(inspectedCourse.code, nextTk);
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
											onclick={() => inspectCourse(u.code)}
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
											onclick={() => inspectCourse(u.code)}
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
								Does not unlock any courses in {inspectedUnlocks.track_label ?? 'this track'} (terminal / standalone here).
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
										onclick={() => inspectCourse(u.code)}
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
										<button class="unlock-chip mono" onclick={() => inspectCourse(ucode)}>
											{ucode}
										</button>
									{/each}
								</div>
							</details>
						{/if}
					{:else if inspectedCourse.unlocks.length > 0}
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

	.program-select {
		font-family: var(--mono-font);
		font-size: 0.78rem;
		padding: 0.25rem 0.55rem;
		border-radius: 6px;
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg);
		color: var(--mp-text);
		cursor: pointer;
		max-width: 280px;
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
		width: 310px;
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
		font-size: 0.76rem;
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

	.track-item-main {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 0.18rem;
		min-width: 0;
	}

	.track-kind-pill {
		display: inline-block;
		font-size: 0.64rem;
		font-weight: 600;
		letter-spacing: 0.02em;
		padding: 0.06rem 0.34rem;
		border-radius: 4px;
		line-height: 1.3;
		border: 1px solid var(--mp-border-subtle);
		color: var(--mp-text-muted);
		background: var(--mp-bg);
	}

	.track-kind-mandatory_concentration,
	.track-kind-official_concentration,
	.track-kind-official_submajor,
	.track-kind-official_pathway {
		color: var(--mp-accent);
		border-color: color-mix(in srgb, var(--mp-accent) 40%, transparent);
		background: color-mix(in srgb, var(--mp-accent) 10%, var(--mp-bg));
	}

	.track-kind-official_track {
		color: #0ea5e9;
		border-color: color-mix(in srgb, #0ea5e9 40%, transparent);
		background: color-mix(in srgb, #0ea5e9 10%, var(--mp-bg));
	}

	.track-official-note {
		margin: 0.5rem 0 0;
		font-size: 0.72rem;
		line-height: 1.4;
		color: var(--mp-text-muted);
		padding: 0.42rem 0.52rem;
		border-radius: 6px;
		border: 1px solid var(--mp-border-subtle);
		background: var(--mp-bg);
	}

	.track-count {
		font-family: var(--mono-font);
		font-size: 0.72rem;
		color: var(--mp-text-muted);
	}

	.search-input {
		width: 100%;
		box-sizing: border-box;
		padding: 0.42rem 0.6rem;
		border-radius: 6px;
		border: 1px solid var(--mp-border);
		background: var(--mp-bg-elevated);
		color: var(--mp-text);
		font-size: 0.8rem;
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
		max-height: 190px;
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
		font-size: 0.73rem;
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

	.cat-progress-list {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		padding: 0.35rem 0.5rem;
		border-radius: 6px;
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border-subtle);
	}

	.cat-prog-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.45rem;
		font-size: 0.74rem;
	}

	.cat-prog-name {
		color: var(--mp-text-body);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		min-width: 0;
	}

	.cat-prog-row .mono {
		white-space: nowrap;
		flex-shrink: 0;
	}

	.transcript-drop {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.25rem;
		padding: 0.5rem;
		border-radius: 6px;
		border: 1px dashed var(--mp-border-strong);
		background: var(--mp-bg-elevated);
		text-align: center;
		transition: border-color 0.15s ease, background-color 0.15s ease;
	}

	.transcript-drop.drag-over {
		border-color: var(--mp-cyan);
		background: color-mix(in srgb, var(--mp-cyan) 10%, var(--mp-bg-elevated));
	}

	.transcript-btn {
		width: 100%;
		font-family: var(--mono-font);
		font-size: 0.76rem;
		font-weight: 600;
		padding: 0.42rem 0.6rem;
		border-radius: 5px;
		border: 1px solid var(--mp-border);
		background: var(--mp-btn-bg);
		color: var(--mp-btn-fg);
		cursor: pointer;
	}

	.transcript-btn:hover:not(:disabled) {
		background: var(--mp-btn-hover);
		color: var(--mp-btn-hover-fg);
	}

	.transcript-btn:disabled {
		opacity: 0.6;
		cursor: wait;
	}

	.transcript-err {
		padding: 0.4rem 0.5rem;
		border-radius: 5px;
		background: color-mix(in srgb, var(--mp-red) 14%, transparent);
		border: 1px solid var(--mp-red);
		color: var(--mp-red);
	}

	.transcript-summary {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		padding: 0.45rem 0.55rem;
		border-radius: 6px;
		background: color-mix(in srgb, var(--mp-green) 11%, var(--mp-bg-elevated));
		border: 1px solid color-mix(in srgb, var(--mp-green) 45%, transparent);
		font-size: 0.78rem;
	}

	.transcript-summary-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.4rem;
		color: var(--mp-green);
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

	.eligible-toggle.active,
	.eligible-side-btn.active {
		background: var(--mp-yellow);
		border-color: var(--mp-yellow);
		color: #19181a;
		font-weight: 700;
	}

	.eligible-side-btn {
		margin-top: 0.2rem;
		width: 100%;
		font-family: var(--mono-font);
		font-size: 0.76rem;
		padding: 0.42rem 0.6rem;
		border-radius: 6px;
		border: 1px solid var(--mp-yellow);
		background: color-mix(in srgb, var(--mp-yellow) 12%, var(--mp-bg-elevated));
		color: var(--mp-text);
		cursor: pointer;
	}

	.eligible-side-btn:hover {
		background: color-mix(in srgb, var(--mp-yellow) 24%, var(--mp-bg-elevated));
	}

	.rule-done {
		color: var(--mp-green);
		font-weight: 600;
	}

	.eligible-strip {
		padding: 0.65rem 1rem;
		background: color-mix(in srgb, var(--mp-yellow) 6%, var(--mp-bg-elevated));
		border-bottom: 1px solid var(--mp-border);
		display: flex;
		flex-direction: column;
		gap: 0.55rem;
		max-height: 44vh;
		overflow: hidden;
	}

	.eligible-strip.expanded {
		flex: 1;
		max-height: none;
		border-bottom: none;
	}

	.eligible-strip-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.6rem;
		flex-wrap: wrap;
		flex-shrink: 0;
	}

	.eligible-strip-title {
		display: flex;
		align-items: baseline;
		gap: 0.55rem;
		font-size: 0.86rem;
		flex-wrap: wrap;
	}

	.eligible-strip-controls {
		display: flex;
		align-items: center;
		gap: 0.32rem;
		flex-wrap: wrap;
	}

	.eligible-filter-check {
		padding: 0.16rem 0.42rem;
		border-radius: 5px;
		border: 1px solid var(--mp-border);
		background: var(--mp-bg);
		cursor: pointer;
	}

	.eligible-groups {
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		padding-right: 0.25rem;
	}

	.eligible-group {
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
	}

	.eligible-group-head {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		flex-wrap: wrap;
		font-size: 0.78rem;
	}

	.eligible-group-title {
		font-family: var(--mono-font);
		font-size: 0.75rem;
		letter-spacing: 0.02em;
	}

	.necessity-dot {
		width: 8px;
		height: 8px;
		border-radius: 999px;
		flex-shrink: 0;
	}

	.nec-strictly_required {
		background: var(--mp-red);
	}
	.nec-prereq_for_track {
		background: var(--mp-orange);
	}
	.nec-requirement_pool {
		background: var(--mp-purple);
	}
	.nec-senior_design_concurrent {
		background: var(--mp-yellow);
	}
	.nec-slot_satisfied {
		background: var(--mp-green);
	}
	.nec-advisory_only {
		background: var(--mp-text-muted);
	}

	.eligible-cards {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(340px, 1fr));
		gap: 0.5rem;
	}

	.eligible-card {
		text-align: left;
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		padding: 0.56rem 0.68rem;
		border-radius: 7px;
		border: 1px solid var(--mp-border);
		border-left-width: 3px;
		background: var(--mp-bg);
		color: var(--mp-text);
		transition: border-color 0.12s ease, background 0.12s ease;
	}

	.eligible-card:hover {
		background: var(--mp-bg-hover);
		border-color: var(--mp-border-strong);
	}

	.eligible-card-hit {
		all: unset;
		display: flex;
		flex-direction: column;
		gap: 0.42rem;
		cursor: pointer;
		width: 100%;
	}

	.eligible-card-foot {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.4rem;
		padding-top: 0.32rem;
		margin-top: 0.1rem;
		border-top: 1px dashed var(--mp-border-subtle);
		font-size: 0.68rem;
	}

	.card-stats-row {
		display: flex;
		align-items: center;
		gap: 0.32rem;
		flex-wrap: wrap;
	}

	.stat-tag {
		padding: 0.06rem 0.32rem;
		border-radius: 4px;
		background: var(--mp-bg-elevated);
		color: var(--mp-text-muted);
		border: 1px solid var(--mp-border-subtle);
	}

	.stat-tag.warn {
		color: var(--mp-orange);
		border-color: color-mix(in srgb, var(--mp-orange) 40%, transparent);
	}

	.stat-tag.atlas-tag {
		color: var(--mp-cyan);
		border-color: color-mix(in srgb, var(--mp-cyan) 35%, transparent);
	}

	.atlas-link {
		font-family: var(--mono-font);
		font-size: 0.69rem;
		font-weight: 600;
		color: var(--mp-cyan);
		text-decoration: none;
		white-space: nowrap;
		padding: 0.08rem 0.36rem;
		border-radius: 4px;
		border: 1px solid color-mix(in srgb, var(--mp-cyan) 35%, transparent);
		background: color-mix(in srgb, var(--mp-cyan) 10%, transparent);
	}

	.atlas-link:hover {
		background: color-mix(in srgb, var(--mp-cyan) 22%, transparent);
		text-decoration: none;
	}

	.imp-pill {
		font-family: var(--mono-font);
		font-size: 0.66rem;
		font-weight: 700;
		padding: 0.08rem 0.38rem;
		border-radius: 999px;
		white-space: nowrap;
		border: 1px solid var(--mp-border);
	}

	.imp-essential {
		background: color-mix(in srgb, var(--mp-red) 16%, transparent);
		border-color: color-mix(in srgb, var(--mp-red) 45%, transparent);
		color: var(--mp-red);
	}

	.imp-high {
		background: color-mix(in srgb, var(--mp-orange) 16%, transparent);
		border-color: color-mix(in srgb, var(--mp-orange) 45%, transparent);
		color: var(--mp-orange);
	}

	.imp-moderate {
		background: color-mix(in srgb, var(--mp-purple) 16%, transparent);
		border-color: color-mix(in srgb, var(--mp-purple) 45%, transparent);
		color: var(--mp-purple);
	}

	.imp-low {
		background: var(--mp-bg-elevated);
		border-color: var(--mp-border);
		color: var(--mp-text-muted);
	}

	.importance-breakdown {
		margin-top: 0.35rem;
		padding-top: 0.48rem;
		border-top: 1px solid var(--mp-border-subtle);
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
	}

	.imp-factors {
		display: flex;
		flex-direction: column;
		gap: 0.38rem;
	}

	.imp-factor {
		display: flex;
		flex-direction: column;
		gap: 0.14rem;
		font-size: 0.74rem;
	}

	.imp-factor-top {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.4rem;
		font-weight: 500;
	}

	.imp-bar {
		height: 5px;
		border-radius: 999px;
		background: var(--mp-bg-elevated);
		overflow: hidden;
	}

	.imp-bar-fill {
		height: 100%;
		border-radius: 999px;
	}

	.imp-fill-essential {
		background: var(--mp-red);
	}
	.imp-fill-high {
		background: var(--mp-orange);
	}
	.imp-fill-moderate {
		background: var(--mp-purple);
	}
	.imp-fill-low {
		background: var(--mp-text-muted);
	}

	.stats-panel {
		padding: 0.62rem 0.7rem;
		border-radius: 6px;
		background: var(--mp-bg);
		border: 1px solid var(--mp-border-subtle);
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
	}

	.stats-kv-grid {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 0.35rem;
	}

	.stats-kv {
		display: flex;
		flex-direction: column;
		gap: 0.08rem;
		padding: 0.32rem 0.42rem;
		border-radius: 5px;
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border-subtle);
		font-size: 0.76rem;
	}

	.atlas-note {
		line-height: 1.4;
	}

	.atlas-import-row {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		flex-wrap: wrap;
	}

	.atlas-side-box {
		display: flex;
		flex-direction: column;
		gap: 0.32rem;
		padding: 0.45rem 0.55rem;
		border-radius: 6px;
		border: 1px solid var(--mp-border-subtle);
		background: var(--mp-bg-elevated);
	}

	.eligible-card.selected {
		box-shadow: 0 0 0 1px var(--mp-cyan);
	}

	.nec-border-strictly_required {
		border-left-color: var(--mp-red);
	}
	.nec-border-prereq_for_track {
		border-left-color: var(--mp-orange);
	}
	.nec-border-requirement_pool {
		border-left-color: var(--mp-purple);
	}
	.nec-border-senior_design_concurrent {
		border-left-color: var(--mp-yellow);
	}
	.nec-border-slot_satisfied {
		border-left-color: var(--mp-green);
	}
	.nec-border-advisory_only {
		border-left-color: var(--mp-text-muted);
	}

	.eligible-card-top {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 0.5rem;
	}

	.eligible-card-id {
		display: flex;
		align-items: baseline;
		gap: 0.42rem;
		flex-wrap: wrap;
		min-width: 0;
	}

	.card-code {
		font-size: 0.84rem;
		color: var(--mp-cyan);
		white-space: nowrap;
	}

	.card-title {
		font-size: 0.8rem;
		font-weight: 500;
		color: var(--mp-text);
		line-height: 1.25;
	}

	.eligible-card-badges {
		display: flex;
		align-items: center;
		gap: 0.25rem;
		flex-wrap: wrap;
		flex-shrink: 0;
		justify-content: flex-end;
	}

	.meta-pill {
		font-size: 0.66rem;
		padding: 0.08rem 0.34rem;
		border-radius: 4px;
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border-subtle);
		color: var(--mp-text-muted);
		white-space: nowrap;
	}

	.reason-list {
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
	}

	.reason-row {
		display: flex;
		align-items: flex-start;
		gap: 0.4rem;
		font-size: 0.74rem;
		line-height: 1.38;
	}

	.drawer-reason-row {
		flex-direction: column;
		gap: 0.16rem;
		padding-bottom: 0.32rem;
		border-bottom: 1px dashed var(--mp-border-subtle);
	}

	.drawer-reason-row:last-child {
		border-bottom: none;
		padding-bottom: 0;
	}

	.reason-badge {
		font-family: var(--mono-font);
		font-size: 0.65rem;
		font-weight: 600;
		padding: 0.08rem 0.36rem;
		border-radius: 4px;
		white-space: nowrap;
		flex-shrink: 0;
		border: 1px solid var(--mp-border);
		background: var(--mp-bg-elevated);
		color: var(--mp-text-body);
	}

	.reason-required {
		background: color-mix(in srgb, var(--mp-red) 15%, transparent);
		border-color: color-mix(in srgb, var(--mp-red) 40%, transparent);
		color: var(--mp-red);
	}

	.reason-prereq_for {
		background: color-mix(in srgb, var(--mp-orange) 16%, transparent);
		border-color: color-mix(in srgb, var(--mp-orange) 42%, transparent);
		color: var(--mp-orange);
	}

	.reason-choose_n,
	.reason-min_credits {
		background: color-mix(in srgb, var(--mp-purple) 16%, transparent);
		border-color: color-mix(in srgb, var(--mp-purple) 40%, transparent);
		color: var(--mp-purple);
	}

	.reason-capstone {
		background: color-mix(in srgb, var(--mp-red) 18%, transparent);
		border-color: color-mix(in srgb, var(--mp-red) 45%, transparent);
		color: var(--mp-red);
	}

	.reason-track {
		background: color-mix(in srgb, var(--mp-cyan) 15%, transparent);
		border-color: color-mix(in srgb, var(--mp-cyan) 40%, transparent);
		color: var(--mp-cyan);
	}

	.reason-policy,
	.reason-advisory_missing {
		background: color-mix(in srgb, var(--mp-yellow) 16%, transparent);
		border-color: color-mix(in srgb, var(--mp-yellow) 45%, transparent);
		color: var(--mp-yellow);
	}

	.reason-advisory_for {
		background: var(--mp-bg-elevated);
		border-color: var(--mp-border);
		color: var(--mp-text-muted);
	}

	.reason-badge.reason-satisfied {
		background: color-mix(in srgb, var(--mp-green) 16%, transparent);
		border-color: color-mix(in srgb, var(--mp-green) 42%, transparent);
		color: var(--mp-green);
	}

	.reason-text {
		color: var(--mp-text-body);
		min-width: 0;
	}

	.reason-meta {
		font-size: 0.67rem;
		color: var(--mp-text-muted);
		margin-left: 0.25rem;
	}

	.reason-rollover {
		display: block;
		font-size: 0.7rem;
		color: var(--mp-text-muted);
		margin-top: 0.12rem;
	}

	.provenance-box {
		padding: 0.62rem 0.7rem;
		border-radius: 6px;
		background: var(--mp-bg);
		border: 1px solid var(--mp-border);
		border-left-width: 3px;
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
	}

	.provenance-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.4rem;
		flex-wrap: wrap;
	}

	.provenance-head h4 {
		margin: 0;
	}

	.necessity-pill {
		font-family: var(--mono-font);
		font-size: 0.66rem;
		font-weight: 600;
		padding: 0.1rem 0.42rem;
		border-radius: 999px;
		border: 1px solid var(--mp-border);
	}

	.nec-pill-strictly_required {
		background: color-mix(in srgb, var(--mp-red) 15%, transparent);
		color: var(--mp-red);
		border-color: color-mix(in srgb, var(--mp-red) 40%, transparent);
	}
	.nec-pill-prereq_for_track {
		background: color-mix(in srgb, var(--mp-orange) 16%, transparent);
		color: var(--mp-orange);
		border-color: color-mix(in srgb, var(--mp-orange) 42%, transparent);
	}
	.nec-pill-requirement_pool {
		background: color-mix(in srgb, var(--mp-purple) 16%, transparent);
		color: var(--mp-purple);
		border-color: color-mix(in srgb, var(--mp-purple) 40%, transparent);
	}
	.nec-pill-senior_design_concurrent {
		background: color-mix(in srgb, var(--mp-yellow) 16%, transparent);
		color: var(--mp-yellow);
		border-color: color-mix(in srgb, var(--mp-yellow) 45%, transparent);
	}
	.nec-pill-slot_satisfied {
		background: color-mix(in srgb, var(--mp-green) 16%, transparent);
		color: var(--mp-green);
		border-color: color-mix(in srgb, var(--mp-green) 42%, transparent);
	}
	.nec-pill-advisory_only {
		background: var(--mp-bg-elevated);
		color: var(--mp-text-muted);
	}

	.coreq-pill {
		font-family: var(--mono-font);
		font-size: 0.66rem;
		padding: 0.08rem 0.32rem;
		border-radius: 999px;
		background: color-mix(in srgb, var(--mp-cyan) 18%, transparent);
		color: var(--mp-cyan);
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
		will-change: transform;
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
		width: 340px;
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

	.cadence-pill {
		padding: 0.08rem 0.4rem;
		border-radius: 999px;
		border: 1px solid var(--mp-border);
		background: var(--mp-bg);
		color: var(--mp-text);
		font-size: 0.72rem;
	}

	.cross-list-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.35rem;
		margin-top: -0.15rem;
	}

	.cross-list-pill {
		padding: 0.1rem 0.45rem;
		border-radius: 999px;
		border: 1px solid var(--mp-cyan);
		background: color-mix(in srgb, var(--mp-cyan) 10%, var(--mp-bg));
		color: var(--mp-cyan);
		font-size: 0.72rem;
		cursor: pointer;
		transition: background 0.12s ease;
	}

	.cross-list-pill:hover {
		background: color-mix(in srgb, var(--mp-cyan) 20%, var(--mp-bg));
	}

	.verified-pill {
		margin-left: 0.35rem;
		padding: 0.05rem 0.35rem;
		border-radius: 999px;
		font-size: 0.66rem;
		font-weight: 600;
		text-transform: none;
		letter-spacing: 0;
		color: var(--mp-green);
		border: 1px solid var(--mp-green);
	}

	.prereq-flag-callout,
	.prereq-diff-callout {
		margin-top: 0.35rem;
		padding: 0.45rem 0.55rem;
		border-radius: 6px;
		border: 1px solid var(--mp-yellow);
		background: color-mix(in srgb, var(--mp-yellow) 9%, var(--mp-bg));
		font-size: 0.78rem;
		line-height: 1.4;
		color: var(--mp-text-body);
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
	}

	.prereq-diff-head {
		font-size: 0.72rem;
		font-weight: 700;
		color: var(--mp-yellow);
	}

	.custom-prereq-box {
		padding: 0.6rem;
		border-radius: 6px;
		background: var(--mp-bg);
		border: 1px solid var(--mp-border-subtle);
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
	}

	.custom-prereq-form {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
	}

	.custom-prereq-controls {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		justify-content: space-between;
	}

	.mini-select {
		font-family: var(--mono-font);
		font-size: 0.74rem;
		padding: 0.25rem 0.4rem;
		border-radius: 5px;
		border: 1px solid var(--mp-border);
		background: var(--mp-bg-elevated);
		color: var(--mp-text);
	}

	.tiny-check {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		font-family: var(--mono-font);
		font-size: 0.73rem;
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

	.card-track-unlocks {
		display: flex;
		align-items: flex-start;
		gap: 0.4rem;
		padding-top: 0.25rem;
		font-size: 0.72rem;
	}

	.unlocks-panel {
		padding: 0.62rem 0.7rem;
		border-radius: 6px;
		background: var(--mp-bg);
		border: 1px solid var(--mp-border-subtle);
		display: flex;
		flex-direction: column;
		gap: 0.42rem;
	}

	.unlock-track-select {
		max-width: 175px;
		font-size: 0.7rem;
	}

	.unlock-sublabel {
		font-family: var(--mono-font);
		margin-top: 0.15rem;
	}

	.unlock-entry-list {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
	}

	.unlock-entry-btn {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		width: 100%;
		text-align: left;
		padding: 0.3rem 0.45rem;
		border-radius: 5px;
		border: 1px solid var(--mp-border);
		background: var(--mp-bg-elevated);
		color: var(--mp-text);
		font-size: 0.75rem;
		cursor: pointer;
	}

	.unlock-entry-btn:hover {
		border-color: var(--mp-cyan);
		background: var(--mp-bg-hover);
	}

	.unlock-entry-btn.indirect {
		border-style: dashed;
	}

	.unlock-entry-code {
		color: var(--mp-cyan);
		white-space: nowrap;
		flex-shrink: 0;
	}

	.unlock-entry-title {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: 0.73rem;
		color: var(--mp-text-body);
	}

	.unlock-entry-tags {
		display: inline-flex;
		gap: 0.2rem;
		flex-shrink: 0;
	}

	.unlock-tag {
		font-size: 0.63rem;
		padding: 0.05rem 0.3rem;
		border-radius: 4px;
		white-space: nowrap;
	}

	.unlock-tag.enf {
		background: color-mix(in srgb, var(--mp-orange) 16%, transparent);
		color: var(--mp-orange);
	}

	.unlock-tag.adv {
		background: var(--mp-bg);
		color: var(--mp-text-muted);
		border: 1px solid var(--mp-border);
	}

	.unlock-tag.coreq {
		background: color-mix(in srgb, var(--mp-cyan) 16%, transparent);
		color: var(--mp-cyan);
	}

	.unlock-tag.via {
		background: color-mix(in srgb, var(--mp-purple) 16%, transparent);
		color: var(--mp-purple);
		flex-shrink: 0;
	}

	.other-unlocks-details summary {
		cursor: pointer;
		user-select: none;
	}

	.view-switch {
		display: inline-flex;
		align-items: center;
		gap: 0.2rem;
		padding: 0.14rem;
		border-radius: 7px;
		background: var(--mp-bg);
		border: 1px solid var(--mp-border);
	}

	.view-switch .action-btn {
		border: none;
		padding: 0.24rem 0.55rem;
	}

	.ip-done-pill.active {
		border-color: var(--mp-cyan);
		background: color-mix(in srgb, var(--mp-cyan) 18%, var(--mp-bg-elevated));
		color: var(--mp-cyan);
		font-weight: 600;
	}

	.board-viewport {
		flex: 1;
		overflow-y: auto;
		padding: 0.85rem 1rem 1.5rem;
		display: flex;
		flex-direction: column;
		gap: 0.85rem;
	}

	.board-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.6rem;
		flex-wrap: wrap;
		padding: 0.5rem 0.7rem;
		border-radius: 7px;
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border);
	}

	.board-bar-group {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		flex-wrap: wrap;
	}

	.board-sections {
		display: flex;
		flex-direction: column;
		gap: 0.9rem;
	}

	.board-section {
		padding: 0.8rem 0.9rem;
		border-radius: 9px;
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border);
		display: flex;
		flex-direction: column;
		gap: 0.65rem;
	}

	.board-section.section-satisfied {
		border-color: color-mix(in srgb, var(--mp-green) 45%, var(--mp-border));
	}

	.board-section-head {
		display: flex;
		flex-direction: column;
		gap: 0.24rem;
	}

	.board-section-title-row {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		flex-wrap: wrap;
	}

	.board-section-title-row h3 {
		margin: 0;
		font-size: 0.95rem;
		color: var(--mp-text);
	}

	.board-rule-pill {
		font-size: 0.68rem;
		font-weight: 600;
		padding: 0.1rem 0.42rem;
		border-radius: 999px;
		background: color-mix(in srgb, var(--mp-purple) 15%, transparent);
		border: 1px solid color-mix(in srgb, var(--mp-purple) 38%, transparent);
		color: var(--mp-purple);
	}

	.board-status-pill {
		margin-left: auto;
		font-size: 0.72rem;
		padding: 0.1rem 0.45rem;
		border-radius: 5px;
		background: var(--mp-bg);
		border: 1px solid var(--mp-border);
		color: var(--mp-text-muted);
	}

	.board-status-pill.rule-done {
		border-color: color-mix(in srgb, var(--mp-green) 45%, transparent);
		background: color-mix(in srgb, var(--mp-green) 14%, transparent);
		color: var(--mp-green);
	}

	.board-section-note {
		margin: 0;
		font-size: 0.78rem;
		color: var(--mp-text-body);
		line-height: 1.4;
	}

	.board-section-rollover {
		margin: 0;
		font-size: 0.73rem;
		color: var(--mp-text-muted);
		line-height: 1.35;
	}

	.board-section-concurrent {
		margin: 0;
		color: var(--mp-yellow);
	}

	.board-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(225px, 1fr));
		gap: 0.5rem;
	}

	.board-card {
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		gap: 0.35rem;
		padding: 0.55rem 0.62rem;
		border-radius: 7px;
		background: var(--mp-bg);
		border: 1px solid var(--mp-border);
		border-left-width: 3px;
		transition: border-color 0.12s ease, background 0.12s ease;
	}

	.board-card:hover {
		background: var(--mp-bg-hover);
		border-color: var(--mp-border-strong);
	}

	.board-card.selected {
		box-shadow: 0 0 0 1px var(--mp-cyan);
	}

	.bstatus-completed {
		border-left-color: var(--mp-green);
		background: color-mix(in srgb, var(--mp-green) 7%, var(--mp-bg));
	}

	.bstatus-in_progress {
		border-left-color: var(--mp-cyan);
		background: color-mix(in srgb, var(--mp-cyan) 7%, var(--mp-bg));
	}

	.bstatus-eligible,
	.bstatus-eligible_with_coreq {
		border-left-color: var(--mp-yellow);
		background: color-mix(in srgb, var(--mp-yellow) 7%, var(--mp-bg));
	}

	.bstatus-locked {
		border-left-color: var(--mp-border-strong);
		opacity: 0.86;
	}

	.board-card-hit {
		all: unset;
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		cursor: pointer;
		width: 100%;
	}

	.board-card-top {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.35rem;
	}

	.board-card-code {
		font-size: 0.82rem;
		color: var(--mp-text);
		white-space: nowrap;
	}

	.bstatus-completed .board-card-code {
		color: var(--mp-green);
	}
	.bstatus-in_progress .board-card-code {
		color: var(--mp-cyan);
	}
	.bstatus-eligible .board-card-code,
	.bstatus-eligible_with_coreq .board-card-code {
		color: var(--mp-yellow);
	}

	.board-card-badges {
		display: inline-flex;
		align-items: center;
		gap: 0.2rem;
		flex-wrap: wrap;
		justify-content: flex-end;
	}

	.track-star-pill {
		font-size: 0.62rem;
		font-weight: 600;
		padding: 0.06rem 0.3rem;
		border-radius: 4px;
		background: color-mix(in srgb, var(--mp-cyan) 15%, transparent);
		border: 1px solid color-mix(in srgb, var(--mp-cyan) 38%, transparent);
		color: var(--mp-cyan);
	}

	.board-card-title {
		font-size: 0.77rem;
		font-weight: 500;
		line-height: 1.3;
		color: var(--mp-text-body);
	}

	.board-card-note {
		font-size: 0.7rem;
		line-height: 1.32;
		color: var(--mp-text-muted);
	}

	.board-card-meta {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		flex-wrap: wrap;
		font-size: 0.68rem;
		color: var(--mp-text-muted);
		margin-top: 0.1rem;
	}

	.board-card-actions {
		display: flex;
		align-items: center;
		gap: 0.24rem;
		padding-top: 0.28rem;
		border-top: 1px dashed var(--mp-border-subtle);
	}

	.board-tree-btn {
		margin-left: auto;
		font-size: 0.68rem;
		padding: 0.14rem 0.38rem;
		border-radius: 4px;
		border: 1px solid var(--mp-border);
		background: var(--mp-bg-elevated);
		color: var(--mp-text-muted);
		cursor: pointer;
	}

	.board-tree-btn:hover {
		border-color: var(--mp-cyan);
		color: var(--mp-cyan);
	}

	.board-section-tree-btn {
		margin-left: auto;
		font-size: 0.72rem;
		font-weight: 600;
		padding: 0.18rem 0.52rem;
		border-radius: 5px;
		border: 1px solid color-mix(in srgb, var(--mp-cyan) 42%, var(--mp-border));
		background: color-mix(in srgb, var(--mp-cyan) 10%, var(--mp-bg-elevated));
		color: var(--mp-cyan);
		cursor: pointer;
	}

	.board-section-tree-btn:hover {
		background: color-mix(in srgb, var(--mp-cyan) 20%, var(--mp-bg-elevated));
		border-color: var(--mp-cyan);
	}

	.section-focus-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.65rem;
		flex-wrap: wrap;
		padding: 0.42rem 0.9rem;
		background: color-mix(in srgb, var(--mp-cyan) 10%, var(--mp-bg-elevated));
		border-bottom: 1px solid color-mix(in srgb, var(--mp-cyan) 32%, var(--mp-border));
		font-size: 0.8rem;
	}

	.section-focus-info {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		flex-wrap: wrap;
	}

	.section-focus-name {
		color: var(--mp-text);
		font-weight: 600;
	}

	.section-focus-actions {
		display: flex;
		align-items: center;
		gap: 0.35rem;
	}

	.quick-search-wrap {
		position: relative;
		flex: 1 1 220px;
		max-width: 360px;
		min-width: 170px;
	}

	.quick-search-input {
		width: 100%;
		font-family: var(--mono-font);
		font-size: 0.78rem;
		padding: 0.36rem 0.65rem;
		border-radius: 7px;
		border: 1px solid var(--mp-border);
		background: var(--mp-bg);
		color: var(--mp-text);
		box-sizing: border-box;
		transition: border-color 0.15s ease, box-shadow 0.15s ease;
	}

	.quick-search-input:focus {
		outline: none;
		border-color: var(--mp-cyan);
		box-shadow: 0 0 0 2px color-mix(in srgb, var(--mp-cyan) 18%, transparent);
	}

	.quick-search-dropdown {
		position: absolute;
		top: calc(100% + 5px);
		left: 0;
		right: 0;
		z-index: 60;
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border-strong);
		border-radius: 8px;
		box-shadow: 0 12px 32px rgba(0, 0, 0, 0.28);
		max-height: 360px;
		overflow-y: auto;
		padding: 0.25rem;
		display: flex;
		flex-direction: column;
		gap: 0.14rem;
	}

	.quick-search-empty {
		padding: 0.6rem 0.7rem;
	}

	.quick-hit-row {
		display: flex;
		align-items: center;
		gap: 0.25rem;
		border-radius: 6px;
		padding: 0.12rem 0.2rem;
	}

	.quick-hit-row:hover {
		background: var(--mp-bg-hover);
	}

	.quick-hit-main {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 0.45rem;
		padding: 0.28rem 0.35rem;
		border: none;
		background: transparent;
		color: var(--mp-text);
		text-align: left;
		cursor: pointer;
		font-size: 0.78rem;
	}

	.quick-hit-title {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--mp-text-muted);
	}

	.quick-hit-school {
		font-size: 0.66rem;
		padding: 0.06rem 0.3rem;
		border-radius: 4px;
		background: var(--mp-bg);
		border: 1px solid var(--mp-border-subtle);
		color: var(--mp-text-muted);
		flex-shrink: 0;
	}

	.quick-hit-btn {
		font-size: 0.68rem;
		padding: 0.18rem 0.4rem;
		border-radius: 4px;
		border: 1px solid var(--mp-border);
		background: var(--mp-bg);
		color: var(--mp-text-muted);
		cursor: pointer;
		flex-shrink: 0;
	}

	.quick-hit-btn:hover {
		border-color: var(--mp-cyan);
		color: var(--mp-cyan);
	}

	.export-menu-wrap {
		position: relative;
	}

	.export-popover {
		position: absolute;
		top: calc(100% + 5px);
		right: 0;
		z-index: 60;
		width: 215px;
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border-strong);
		border-radius: 8px;
		box-shadow: 0 12px 30px rgba(0, 0, 0, 0.28);
		padding: 0.28rem;
		display: flex;
		flex-direction: column;
		gap: 0.12rem;
	}

	.export-item {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		width: 100%;
		padding: 0.42rem 0.55rem;
		border: none;
		border-radius: 5px;
		background: transparent;
		color: var(--mp-text);
		font-size: 0.78rem;
		text-align: left;
		cursor: pointer;
	}

	.export-item:hover:not(:disabled) {
		background: var(--mp-bg-hover);
	}

	.export-item:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}

	.export-sep {
		height: 1px;
		background: var(--mp-border-subtle);
		margin: 0.2rem 0.3rem;
	}

	.sidebar-tabs {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 0.25rem;
		padding: 0.22rem;
		border-radius: 8px;
		background: var(--mp-bg);
		border: 1px solid var(--mp-border-subtle);
		flex-shrink: 0;
	}

	.sidebar-tab {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.3rem;
		font-family: var(--mono-font);
		font-size: 0.75rem;
		font-weight: 600;
		padding: 0.36rem 0.4rem;
		border-radius: 6px;
		border: 1px solid transparent;
		background: transparent;
		color: var(--mp-text-muted);
		cursor: pointer;
		transition: background-color 0.15s ease, color 0.15s ease;
	}

	.sidebar-tab:hover {
		color: var(--mp-text);
		background: var(--mp-bg-hover);
	}

	.sidebar-tab.active {
		background: var(--mp-btn-bg);
		color: var(--mp-btn-fg);
	}

	.tab-badge {
		font-size: 0.65rem;
		padding: 0.04rem 0.32rem;
		border-radius: 999px;
		background: color-mix(in srgb, var(--mp-green) 22%, transparent);
		color: var(--mp-green);
	}

	.sidebar-tab.active .tab-badge {
		background: rgba(0, 0, 0, 0.22);
		color: inherit;
	}

	.tab-dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--mp-cyan);
	}

	.progress-snapshot-card {
		width: 100%;
		text-align: left;
		background: var(--mp-bg);
		border: 1px solid var(--mp-border-subtle);
		border-radius: 8px;
		padding: 0.7rem 0.75rem;
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		cursor: pointer;
		color: var(--mp-text);
		transition: border-color 0.15s ease, background-color 0.15s ease;
	}

	.progress-snapshot-card:hover {
		border-color: var(--mp-cyan);
		background: var(--mp-bg-hover);
	}

	.progress-snap-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}

	.progress-snap-row {
		display: flex;
		align-items: center;
		gap: 0.55rem;
		flex-wrap: wrap;
	}

	.snap-done {
		color: var(--mp-green);
		font-weight: 600;
	}

	.snap-ip {
		color: var(--mp-cyan);
		font-weight: 600;
	}

	.accent-link {
		color: var(--mp-cyan);
	}

	.eligible-tab-btn.active {
		background: color-mix(in srgb, var(--mp-yellow) 24%, var(--mp-bg)) !important;
		color: var(--mp-yellow) !important;
		border-color: color-mix(in srgb, var(--mp-yellow) 55%, var(--mp-border)) !important;
	}

	.catalog-meta-panel {
		gap: 0.3rem;
	}

	.audit-tab-btn {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
	}

	.audit-tab-pill {
		font-size: 0.65rem;
		padding: 0.04rem 0.3rem;
		border-radius: 999px;
		background: color-mix(in srgb, var(--mp-green) 20%, transparent);
		color: var(--mp-green);
	}

	.audit-tab-btn.active .audit-tab-pill {
		background: rgba(0, 0, 0, 0.2);
		color: inherit;
	}

	.audit-side-card {
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
		padding: 0.5rem 0.55rem;
		border-radius: 6px;
		background: var(--mp-bg-elevated);
		border: 1px solid color-mix(in srgb, var(--mp-cyan) 32%, var(--mp-border-subtle));
	}

	.audit-side-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.35rem;
		flex-wrap: wrap;
	}

	.audit-mini-meter {
		display: flex;
		flex-direction: column;
		gap: 0.22rem;
	}

	.audit-mini-meter-top {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.35rem;
	}

	.audit-bar-track {
		position: relative;
		height: 6px;
		border-radius: 999px;
		background: var(--mp-bg);
		border: 1px solid var(--mp-border-subtle);
		overflow: hidden;
	}

	.audit-bar-ip,
	.audit-bar-done {
		position: absolute;
		top: 0;
		left: 0;
		bottom: 0;
		border-radius: 999px;
	}

	.audit-bar-ip {
		background: color-mix(in srgb, var(--mp-cyan) 72%, transparent);
	}

	.audit-bar-done {
		background: var(--mp-green);
	}

	.audit-side-kv {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.4rem;
		flex-wrap: wrap;
		color: var(--mp-text-muted);
	}

	.audit-side-kv strong {
		color: var(--mp-text);
	}

	.audit-side-actions {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.4rem;
	}

	.audit-flow-btn {
		border-color: color-mix(in srgb, var(--mp-cyan) 50%, var(--mp-border));
		background: color-mix(in srgb, var(--mp-cyan) 14%, var(--mp-bg));
		color: var(--mp-cyan);
		font-weight: 600;
	}

	.audit-flow-btn:hover {
		background: color-mix(in srgb, var(--mp-cyan) 24%, var(--mp-bg));
		border-color: var(--mp-cyan);
	}

	.audit-viewport {
		flex: 1;
		overflow-y: auto;
		padding: 0.9rem 1rem 1.75rem;
		display: flex;
		flex-direction: column;
		gap: 0.85rem;
	}

	.audit-empty-card {
		margin: 2rem auto 0;
		max-width: 580px;
		width: 100%;
		padding: 1.75rem 1.5rem;
		border-radius: 12px;
		border: 2px dashed var(--mp-border-strong);
		background: var(--mp-bg-elevated);
		display: flex;
		flex-direction: column;
		align-items: center;
		text-align: center;
		gap: 0.9rem;
		transition: border-color 0.15s ease, background-color 0.15s ease;
	}

	.audit-empty-card.drag-over {
		border-color: var(--mp-cyan);
		background: color-mix(in srgb, var(--mp-cyan) 10%, var(--mp-bg-elevated));
	}

	.audit-empty-title {
		margin: 0;
		font-size: 1.15rem;
		color: var(--mp-text);
	}

	.audit-empty-sub {
		margin: 0;
		font-size: 0.86rem;
		line-height: 1.55;
		color: var(--mp-text-body);
		max-width: 500px;
	}

	.audit-empty-actions {
		width: 100%;
		max-width: 300px;
	}

	.audit-upload-primary {
		padding: 0.55rem 0.9rem;
		font-size: 0.82rem;
	}

	.audit-empty-hints {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		text-align: left;
		padding-top: 0.6rem;
		border-top: 1px solid var(--mp-border-subtle);
		width: 100%;
		line-height: 1.45;
	}

	.audit-hero {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		flex-wrap: wrap;
		padding: 0.75rem 0.95rem;
		border-radius: 9px;
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border);
	}

	.audit-hero-main {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
	}

	.audit-hero-title-row {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		flex-wrap: wrap;
	}

	.audit-hero-title-row h2 {
		margin: 0;
		font-size: 1.02rem;
		color: var(--mp-text);
	}

	.audit-hero-meta {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		flex-wrap: wrap;
	}

	.audit-hero-actions {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		flex-wrap: wrap;
	}

	.audit-kpi-grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
		gap: 0.55rem;
	}

	.audit-kpi-card {
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
		padding: 0.65rem 0.75rem;
		border-radius: 8px;
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border);
	}

	.audit-kpi-top {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.35rem;
	}

	.audit-kpi-val {
		font-size: 1.12rem;
		font-weight: 700;
		color: var(--mp-text);
	}

	.audit-kpi-counts {
		display: flex;
		align-items: center;
		gap: 0.65rem;
		font-size: 0.96rem;
		font-weight: 700;
	}

	.ast-complete {
		color: var(--mp-green);
	}
	.ast-in_progress {
		color: var(--mp-cyan);
	}
	.ast-not_complete {
		color: var(--mp-red);
	}

	.audit-kpi-sub {
		margin-top: auto;
	}

	.audit-terms-strip {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		flex-wrap: wrap;
		padding: 0.52rem 0.75rem;
		border-radius: 7px;
		background: color-mix(in srgb, var(--mp-cyan) 7%, var(--mp-bg-elevated));
		border: 1px solid color-mix(in srgb, var(--mp-cyan) 28%, var(--mp-border));
	}

	.audit-term-cluster {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		flex-wrap: wrap;
	}

	.audit-term-badge {
		font-size: 0.68rem;
		font-weight: 700;
		padding: 0.1rem 0.38rem;
		border-radius: 4px;
		background: color-mix(in srgb, var(--mp-cyan) 18%, transparent);
		color: var(--mp-cyan);
	}

	.audit-term-course {
		font-size: 0.7rem;
		padding: 0.08rem 0.35rem;
		border-radius: 4px;
		border: 1px solid var(--mp-border);
		background: var(--mp-bg);
		color: var(--mp-text);
		cursor: pointer;
	}

	.audit-term-course:hover {
		border-color: var(--mp-cyan);
		color: var(--mp-cyan);
	}

	.audit-filter-input {
		font-size: 0.75rem;
		padding: 0.26rem 0.55rem;
		border-radius: 5px;
		border: 1px solid var(--mp-border);
		background: var(--mp-bg);
		color: var(--mp-text);
		min-width: 210px;
	}

	.audit-filter-input:focus {
		outline: none;
		border-color: var(--mp-cyan);
	}

	.audit-sections {
		display: flex;
		flex-direction: column;
		gap: 0.9rem;
	}

	.audit-section {
		padding: 0.8rem 0.9rem;
		border-radius: 9px;
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border);
		display: flex;
		flex-direction: column;
		gap: 0.65rem;
	}

	.audit-section-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		flex-wrap: wrap;
	}

	.audit-section-head h3 {
		margin: 0;
		font-family: var(--mono-font);
		font-size: 0.84rem;
		letter-spacing: 0.04em;
		color: var(--mp-cyan);
	}

	.audit-groups {
		display: flex;
		flex-direction: column;
		gap: 0.65rem;
	}

	.audit-group {
		display: flex;
		flex-direction: column;
		gap: 0.42rem;
		padding: 0.6rem 0.7rem;
		border-radius: 7px;
		background: var(--mp-bg);
		border: 1px solid var(--mp-border-subtle);
	}

	.agroup-complete {
		border-color: color-mix(in srgb, var(--mp-green) 35%, var(--mp-border-subtle));
	}

	.agroup-in_progress {
		border-color: color-mix(in srgb, var(--mp-cyan) 35%, var(--mp-border-subtle));
	}

	.audit-group-head {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		flex-wrap: wrap;
	}

	.audit-group-title {
		font-size: 0.84rem;
		color: var(--mp-text);
		line-height: 1.35;
	}

	.audit-status-pill {
		font-size: 0.66rem;
		font-weight: 700;
		padding: 0.08rem 0.4rem;
		border-radius: 999px;
		white-space: nowrap;
		flex-shrink: 0;
	}

	.astatus-complete {
		background: color-mix(in srgb, var(--mp-green) 16%, transparent);
		border: 1px solid color-mix(in srgb, var(--mp-green) 42%, transparent);
		color: var(--mp-green);
	}

	.astatus-in_progress {
		background: color-mix(in srgb, var(--mp-cyan) 16%, transparent);
		border: 1px solid color-mix(in srgb, var(--mp-cyan) 42%, transparent);
		color: var(--mp-cyan);
	}

	.astatus-not_complete {
		background: color-mix(in srgb, var(--mp-red) 15%, transparent);
		border: 1px solid color-mix(in srgb, var(--mp-red) 42%, transparent);
		color: var(--mp-red);
	}

	.astatus-info {
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border);
		color: var(--mp-text-muted);
	}

	.audit-rows {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
	}

	.audit-row {
		display: grid;
		grid-template-columns: minmax(220px, 1fr) minmax(240px, 1.15fr);
		gap: 0.65rem;
		align-items: start;
		padding: 0.48rem 0.6rem;
		border-radius: 6px;
		background: var(--mp-bg-elevated);
		border: 1px solid var(--mp-border-subtle);
		border-left-width: 3px;
	}

	.arow-complete {
		border-left-color: var(--mp-green);
	}

	.arow-in_progress {
		border-left-color: var(--mp-cyan);
	}

	.arow-not_complete {
		border-left-color: var(--mp-red);
	}

	.arow-info {
		border-left-color: var(--mp-border-strong);
	}

	.arow-not-used {
		opacity: 0.78;
	}

	.audit-row-left {
		display: flex;
		align-items: flex-start;
		gap: 0.45rem;
		min-width: 0;
	}

	.audit-row-icon {
		width: 18px;
		height: 18px;
		border-radius: 999px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-size: 0.72rem;
		font-weight: 700;
		flex-shrink: 0;
		margin-top: 0.06rem;
	}

	.aicon-complete {
		background: color-mix(in srgb, var(--mp-green) 18%, transparent);
		color: var(--mp-green);
	}

	.aicon-in_progress {
		background: color-mix(in srgb, var(--mp-cyan) 18%, transparent);
		color: var(--mp-cyan);
	}

	.aicon-not_complete {
		background: color-mix(in srgb, var(--mp-red) 18%, transparent);
		color: var(--mp-red);
	}

	.aicon-info {
		background: var(--mp-bg);
		color: var(--mp-text-muted);
	}

	.audit-row-desc {
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
		min-width: 0;
	}

	.audit-row-label {
		font-size: 0.8rem;
		line-height: 1.38;
		color: var(--mp-text);
	}

	.audit-ref-pills {
		display: flex;
		align-items: center;
		gap: 0.28rem;
		flex-wrap: wrap;
	}

	.audit-ref-chip {
		font-size: 0.68rem;
		padding: 0.1rem 0.38rem;
		border-radius: 4px;
		border: 1px solid var(--mp-border);
		background: var(--mp-bg);
		color: var(--mp-text-body);
		cursor: pointer;
	}

	.audit-ref-chip:hover {
		border-color: var(--mp-cyan);
		color: var(--mp-cyan);
	}

	.aref-completed {
		border-color: color-mix(in srgb, var(--mp-green) 45%, transparent);
		background: color-mix(in srgb, var(--mp-green) 12%, var(--mp-bg));
		color: var(--mp-green);
	}

	.aref-in_progress {
		border-color: color-mix(in srgb, var(--mp-cyan) 45%, transparent);
		background: color-mix(in srgb, var(--mp-cyan) 12%, var(--mp-bg));
		color: var(--mp-cyan);
	}

	.aref-eligible,
	.aref-eligible_with_coreq {
		border-color: color-mix(in srgb, var(--mp-yellow) 55%, transparent);
		background: color-mix(in srgb, var(--mp-yellow) 14%, var(--mp-bg));
		color: var(--mp-yellow);
		font-weight: 600;
	}

	.aref-locked {
		color: var(--mp-text-muted);
	}

	.audit-ref-tree-btn {
		font-size: 0.65rem;
		padding: 0.08rem 0.34rem;
		border-radius: 4px;
		border: 1px solid color-mix(in srgb, var(--mp-cyan) 40%, var(--mp-border));
		background: transparent;
		color: var(--mp-cyan);
		cursor: pointer;
	}

	.audit-ref-tree-btn:hover {
		background: color-mix(in srgb, var(--mp-cyan) 15%, transparent);
	}

	.audit-row-right {
		display: flex;
		flex-direction: column;
		gap: 0.28rem;
		min-width: 0;
	}

	.audit-row-val {
		align-self: flex-end;
		font-size: 0.78rem;
		font-weight: 700;
		padding: 0.08rem 0.42rem;
		border-radius: 4px;
		background: var(--mp-bg);
		border: 1px solid var(--mp-border);
		color: var(--mp-text);
	}

	.audit-course-list {
		display: flex;
		flex-direction: column;
		gap: 0.22rem;
	}

	.audit-course-item {
		display: flex;
		align-items: baseline;
		gap: 0.42rem;
		flex-wrap: wrap;
		font-size: 0.76rem;
		padding: 0.16rem 0.32rem;
		border-radius: 4px;
		background: var(--mp-bg);
		border: 1px solid var(--mp-border-subtle);
	}

	.audit-course-item.acourse-ip {
		border-color: color-mix(in srgb, var(--mp-cyan) 32%, var(--mp-border-subtle));
	}

	.audit-course-term {
		font-size: 0.68rem;
		min-width: 3.7rem;
		flex-shrink: 0;
	}

	.audit-course-code {
		background: none;
		border: none;
		padding: 0;
		font-size: 0.76rem;
		color: var(--mp-cyan);
		cursor: pointer;
		white-space: nowrap;
	}

	button.audit-course-code:hover {
		text-decoration: underline;
	}

	span.audit-course-code {
		cursor: default;
		color: var(--mp-text-muted);
	}

	.audit-course-title {
		flex: 1;
		min-width: 100px;
		color: var(--mp-text-body);
		line-height: 1.3;
	}

	.audit-map-pill {
		font-size: 0.64rem;
		padding: 0.04rem 0.3rem;
		border-radius: 4px;
		background: color-mix(in srgb, var(--mp-purple) 15%, transparent);
		border: 1px solid color-mix(in srgb, var(--mp-purple) 38%, transparent);
		color: var(--mp-purple);
		white-space: nowrap;
	}

	.audit-course-cr {
		font-size: 0.7rem;
		white-space: nowrap;
		margin-left: auto;
	}

	.audit-grade-pill {
		font-size: 0.66rem;
		font-weight: 700;
		min-width: 1.55rem;
		text-align: center;
		padding: 0.05rem 0.28rem;
		border-radius: 4px;
		white-space: nowrap;
	}

	.agrade-pass {
		background: color-mix(in srgb, var(--mp-green) 16%, transparent);
		color: var(--mp-green);
	}

	.agrade-t {
		background: color-mix(in srgb, var(--mp-purple) 16%, transparent);
		color: var(--mp-purple);
	}

	.agrade-ip {
		background: color-mix(in srgb, var(--mp-cyan) 18%, transparent);
		color: var(--mp-cyan);
	}

	.agrade-nu {
		background: color-mix(in srgb, var(--mp-red) 15%, transparent);
		color: var(--mp-red);
	}

	.audit-row-notes {
		font-style: italic;
		padding-left: 0.2rem;
	}

	@media (max-width: 960px) {
		.audit-row {
			grid-template-columns: 1fr;
		}
		.audit-row-val {
			align-self: flex-start;
		}
		.audit-filter-input {
			min-width: 0;
			flex: 1;
		}
		.quick-search-wrap {
			order: 3;
			flex: 1 1 100%;
			max-width: none;
		}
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
