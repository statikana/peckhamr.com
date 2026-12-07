<script lang="ts">
	import { onMount, type Component } from 'svelte';
	import { appUrl } from '../../lib/apps.ts';
	import '../../lib/courses/courses.css';
	import CourseDetailDrawer from '../../lib/courses/components/CourseDetailDrawer.svelte';
	import CourseTopbar, { type WorkspaceTab } from '../../lib/courses/components/CourseTopbar.svelte';
	import DegreeAuditPanel from '../../lib/courses/components/DegreeAuditPanel.svelte';
	import RequirementsBoard from '../../lib/courses/components/RequirementsBoard.svelte';
	import {
		getRemainingAuditCourses,
		type ParsedDegreeAudit
	} from '../../lib/courses/degreeAudit.ts';
	import { parseTranscriptFile } from '../../lib/courses/pdfTranscript.ts';
	import {
		decodeShareablePlan,
		extractPlanTokenFromHash,
		sanitizeShareablePlan
	} from '../../lib/courses/planShare.ts';
	import { createDefaultSemesters, parseTermId } from '../../lib/courses/roadmapTerms.ts';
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
		ProgramDefinition,
		RoadmapSemester,
		ShareablePlanPayload,
		SharedPlanRecord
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
	const STORAGE_ROADMAP = 'umflow-roadmap-v1';
	const STORAGE_SECONDARY = 'umflow-secondary-v1';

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
	let canvasView = $state<'diagram' | 'board' | 'audit' | 'planner' | 'dual' | 'code'>('diagram');
	let sidebarTab = $state<'plan' | 'progress' | 'settings'>('plan');
	let exportMenuOpen = $state(false);
	let boardFilter = $state<'all' | 'eligible' | 'remaining' | 'done'>('all');
	let boardTrackOnly = $state(false);
	let focusedSection = $state<{ label: string; courses: string[]; returnTo?: 'board' | 'audit' } | null>(null);
	let mobileSidebarOpen = $state(false);

	// 1.1 Multi-Semester Roadmap, 1.2 Dual/Minor, 1.3 Share/Cloud Sync state
	let roadmapSemesters = $state<RoadmapSemester[]>(createDefaultSemesters('FA', 2026, 6));
	let secondarySelection = $state<{
		type: 'major' | 'minor' | 'supplemental_studies';
		key: string;
	} | null>(null);
	let shareModalOpen = $state(false);
	let sharedPreviewMeta = $state<{ title: string; source: 'hash' | 'short' } | null>(null);
	let savedLocalBackup = $state<ShareablePlanPayload | null>(null);

	// Lazy-loaded heavy view components
	let SemesterPlannerComponent = $state.raw<Component<any> | null>(null);
	let DualProgramPanelComponent = $state.raw<Component<any> | null>(null);
	let ShareSyncModalComponent = $state.raw<Component<any> | null>(null);

	$effect(() => {
		if (canvasView === 'planner' && !SemesterPlannerComponent) {
			void import('../../lib/courses/components/SemesterPlanner.svelte').then((m) => {
				SemesterPlannerComponent = m.default;
			});
		}
	});

	$effect(() => {
		if (canvasView === 'dual' && !DualProgramPanelComponent) {
			void import('../../lib/courses/components/DualProgramPanel.svelte').then((m) => {
				DualProgramPanelComponent = m.default;
			});
		}
	});

	$effect(() => {
		if (shareModalOpen && !ShareSyncModalComponent) {
			void import('../../lib/courses/components/ShareSyncModal.svelte').then((m) => {
				ShareSyncModalComponent = m.default;
			});
		}
	});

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
		if (sharedPreviewMeta) return; // Never clobber localStorage while previewing a shared link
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
			localStorage.setItem(STORAGE_ROADMAP, JSON.stringify(roadmapSemesters));
			if (secondarySelection) {
				localStorage.setItem(STORAGE_SECONDARY, JSON.stringify(secondarySelection));
			} else {
				localStorage.removeItem(STORAGE_SECONDARY);
			}
			if (degreeAudit) {
				localStorage.setItem(STORAGE_DEGREE_AUDIT, JSON.stringify(degreeAudit));
			} else {
				localStorage.removeItem(STORAGE_DEGREE_AUDIT);
			}
		} catch {
			// ignore
		}
	}

	let roadmapPlannedCourses = $derived([...new Set(roadmapSemesters.flatMap((s) => s.courses))]);
	let bootstrapCourseMap = $derived(
		new Map((bootstrap?.courses ?? []).map((c) => [c.code, c]))
	);
	let activeRoadmapTargets = $derived.by(() => {
		if (mode === 'custom' && customCourses.length > 0) return customCourses;
		if (mode === 'track' && activeTrackObj) return activeTrackObj.courses;
		if (activeProgram) {
			const set = new Set<string>();
			for (const r of activeProgram.requirement_rules ?? []) {
				if (r.kind === 'required_all') for (const c of r.courses) set.add(c);
			}
			if (set.size > 0) return [...set];
		}
		return flowchart?.graph.target_courses ?? [];
	});

	let currentShareablePlan = $derived<ShareablePlanPayload>({
		v: 1,
		title:
			mode === 'custom'
				? customPlanTitle
				: `${activeProgram?.name ?? selectedProgram.toUpperCase()}${activeTrackObj ? ` — ${activeTrackObj.label}` : ''}`,
		program: selectedProgram,
		mode,
		track: selectedTrack || null,
		course: selectedCourse || null,
		secondary: secondarySelection,
		completed: completedCourses,
		in_progress: inProgressCourses,
		custom_courses: customCourses.length > 0 ? customCourses : undefined,
		custom_title: customPlanTitle || undefined,
		custom_prereqs: Object.keys(customPrereqs).length > 0 ? customPrereqs : undefined,
		roadmap: roadmapSemesters
			.filter((s) => s.courses.length > 0)
			.map((s) => ({ id: s.id, label: s.label, courses: s.courses }))
	});

	function addCourseToRoadmapSemester(termId: string, rawCode: string) {
		const code = rawCode.trim().toUpperCase().replace(/\s+/g, ' ');
		if (!code) return;
		roadmapSemesters = roadmapSemesters.map((s) => {
			if (s.id === termId) {
				return s.courses.includes(code) ? s : { ...s, courses: [...s.courses, code] };
			}
			return s.courses.includes(code)
				? { ...s, courses: s.courses.filter((c) => c !== code) }
				: s;
		});
		persistState();
	}

	function sendCoursesToRoadmap(codes: string[]) {
		const done = new Set([...completedCourses, ...inProgressCourses]);
		const existing = new Set(roadmapSemesters.flatMap((s) => s.courses));
		const toAdd = codes
			.map((c) => c.trim().toUpperCase().replace(/\s+/g, ' '))
			.filter((c) => c && !done.has(c) && !existing.has(c));
		if (toAdd.length > 0 && roadmapSemesters.length > 0) {
			const updated = roadmapSemesters.map((s) => ({ ...s, courses: [...s.courses] }));
			let cursor = 0;
			for (const code of toAdd) {
				while (cursor < updated.length - 1 && updated[cursor].courses.length >= 4) cursor++;
				updated[cursor].courses.push(code);
			}
			roadmapSemesters = updated;
			persistState();
		}
		selectWorkspaceTab('planner');
	}

	function applyShareablePlanPayload(plan: ShareablePlanPayload) {
		selectedProgram = plan.program || selectedProgram;
		mode = plan.mode || 'track';
		if (plan.track) selectedTrack = plan.track;
		if (plan.course) selectedCourse = plan.course;
		secondarySelection = plan.secondary ?? null;
		completedCourses = [...plan.completed];
		inProgressCourses = [...plan.in_progress];
		if (plan.custom_courses) customCourses = [...plan.custom_courses];
		if (plan.custom_title) customPlanTitle = plan.custom_title;
		customPrereqs = plan.custom_prereqs ? { ...plan.custom_prereqs } : {};
		if (plan.roadmap && plan.roadmap.length > 0) {
			roadmapSemesters = plan.roadmap.map((r) => {
				const parsed = parseTermId(r.id);
				return {
					id: r.id,
					label: r.label || parsed.label,
					season: parsed.season,
					year: parsed.year,
					courses: [...r.courses]
				};
			});
		}
	}

	function importSharedPreviewIntoWorkspace() {
		sharedPreviewMeta = null;
		savedLocalBackup = null;
		persistState();
		if (typeof window !== 'undefined') {
			const cleanUrl = `${window.location.origin}${window.location.pathname}`;
			window.history.replaceState({}, '', cleanUrl);
		}
	}

	function exitSharedPreview() {
		if (savedLocalBackup) {
			applyShareablePlanPayload(savedLocalBackup);
		}
		sharedPreviewMeta = null;
		savedLocalBackup = null;
		if (typeof window !== 'undefined') {
			const cleanUrl = `${window.location.origin}${window.location.pathname}`;
			window.history.replaceState({}, '', cleanUrl);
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

	function selectWorkspaceTab(tab: WorkspaceTab) {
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
			if (tab === 'board' || tab === 'audit' || tab === 'planner' || tab === 'dual') {
				focusedSection = null;
			}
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
				savedView === 'planner' ||
				savedView === 'dual' ||
				savedView === 'code'
			) {
				canvasView = savedView;
			}
			const savedRoadmap = localStorage.getItem(STORAGE_ROADMAP);
			if (savedRoadmap) {
				const parsed = JSON.parse(savedRoadmap) as RoadmapSemester[];
				if (Array.isArray(parsed) && parsed.length > 0) {
					roadmapSemesters = parsed;
				}
			}
			const savedSecondary = localStorage.getItem(STORAGE_SECONDARY);
			if (savedSecondary) {
				secondarySelection = JSON.parse(savedSecondary);
			}
			const savedAudit = localStorage.getItem(STORAGE_DEGREE_AUDIT);
			if (savedAudit) {
				degreeAudit = JSON.parse(savedAudit) as ParsedDegreeAudit;
			}
		} catch {
			// ignore malformed localStorage
		}

		// Non-destructive Shared Plan URL preview (#plan=... or ?share=...)
		try {
			const hashToken = extractPlanTokenFromHash(window.location.hash);
			const shareId = new URLSearchParams(window.location.search).get('share');
			if (hashToken) {
				const decoded = await decodeShareablePlan(hashToken);
				if (decoded) {
					savedLocalBackup = sanitizeShareablePlan(currentShareablePlan);
					sharedPreviewMeta = {
						title: decoded.title || `${decoded.program.toUpperCase()} Shared Plan`,
						source: 'hash'
					};
					applyShareablePlanPayload(decoded);
					if (decoded.roadmap && decoded.roadmap.length > 0) canvasView = 'planner';
				}
			} else if (shareId) {
				const snapRes = await fetch(apiPath(`/api/plans/${encodeURIComponent(shareId)}`));
				if (snapRes.ok) {
					const snapData = (await snapRes.json()) as { ok?: boolean; snapshot?: SharedPlanRecord };
					if (snapData.ok && snapData.snapshot?.plan) {
						savedLocalBackup = sanitizeShareablePlan(currentShareablePlan);
						sharedPreviewMeta = {
							title: snapData.snapshot.title || 'Shared Course Plan',
							source: 'short'
						};
						applyShareablePlanPayload(snapData.snapshot.plan);
						if (snapData.snapshot.plan.roadmap && snapData.snapshot.plan.roadmap.length > 0) {
							canvasView = 'planner';
						}
					}
				}
			}
		} catch {
			// ignore malformed share URL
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

<div class="shell courses-shell">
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

	<CourseTopbar
		{bootstrap}
		{flowchart}
		{programsBySchool}
		{selectedProgram}
		{onlyEligibleNext}
		{canvasView}
		{degreeAudit}
		roadmapCount={roadmapPlannedCourses.length}
		secondaryLabel={secondarySelection ? secondarySelection.key.replace(/_(minor|supp)$/, '').toUpperCase() : ''}
		bind:mobileSidebarOpen
		bind:quickSearch
		bind:quickSearchOpen
		{quickSearchHits}
		{quickSearching}
		bind:quickSearchInputEl
		bind:exportMenuOpen
		{copyLabel}
		{svgHtml}
		{theme}
		onProgramChange={handleProgramChange}
		onSelectWorkspaceTab={selectWorkspaceTab}
		onInspectCourse={(code) => inspectCourse(code)}
		onFocusOnCourse={focusOnCourse}
		onAddCustomCourse={addCustomCourse}
		onCopyMermaid={copyMermaid}
		onDownloadSvg={downloadSvg}
		onDownloadMmd={downloadMmd}
		onDownloadMd={downloadMd}
		onToggleCodeView={() => {
			onlyEligibleNext = false;
			canvasView = canvasView === 'code' ? 'diagram' : 'code';
			persistState();
		}}
		onOpenShareModal={() => (shareModalOpen = true)}
		onToggleTheme={toggleTheme}
	/>

	{#if sharedPreviewMeta}
		<div class="shared-preview-banner">
			<div>
				<strong>Viewing Shared Plan:</strong> {sharedPreviewMeta.title}
				<span class="muted tiny"> — Preview mode (your own saved workspace has not been modified).</span>
			</div>
			<div class="shared-preview-actions">
				<button class="mini-btn audit-flow-btn" onclick={importSharedPreviewIntoWorkspace}>
					Import into My Workspace
				</button>
				<button class="mini-btn" onclick={exitSharedPreview}>
					Return to My Plan
				</button>
			</div>
		</div>
	{/if}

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
					{:else if canvasView === 'planner' && !onlyEligibleNext}
						<strong>4-Year Roadmap Planner — {activeProgram?.name ?? selectedProgram.toUpperCase()}</strong>
						<span class="muted mono">
							{roadmapSemesters.length} terms · {roadmapPlannedCourses.length} planned courses
						</span>
					{:else if canvasView === 'dual' && !onlyEligibleNext}
						<strong>Dual Major, Minor &amp; Supplemental Studies</strong>
						<span class="muted mono">
							Primary: {activeProgram?.name ?? selectedProgram.toUpperCase()}
						</span>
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
				<RequirementsBoard
					{boardSections}
					bind:boardFilter
					bind:boardTrackOnly
					{mode}
					{activeProgram}
					{activeTrackObj}
					inspectedCourseCode={inspectedCourse?.code ?? null}
					{formatImportanceTooltip}
					onInspectCourse={(code) => inspectCourse(code)}
					onFocusOnSection={(label, codes) => focusOnSection(label, codes)}
					onFocusOnCourse={focusOnCourse}
					onToggleCompleted={toggleCompleted}
					onToggleInProgress={toggleInProgress}
				/>
			{:else if canvasView === 'planner' && !(onlyEligibleNext && expandedEligibleList)}
				<div class="board-viewport">
					{#if SemesterPlannerComponent}
						<SemesterPlannerComponent
							bind:semesters={roadmapSemesters}
							program={activeProgram}
							{completedCourses}
							{inProgressCourses}
							targetCourses={activeRoadmapTargets}
							courseMap={bootstrapCourseMap}
							{customPrereqs}
							{atlasOverrides}
							completedCredits={flowchart?.progress.credits_completed ?? 0}
							inProgressCredits={flowchart?.progress.credits_in_progress ?? 0}
							{apiPath}
							onInspectCourse={(code: string) => inspectCourse(code)}
							onPersist={persistState}
						/>
					{:else}
						<div class="lazy-view-loading">Loading 4-Year Roadmap Planner…</div>
					{/if}
				</div>
			{:else if canvasView === 'dual' && !(onlyEligibleNext && expandedEligibleList)}
				<div class="board-viewport">
					{#if DualProgramPanelComponent}
						<DualProgramPanelComponent
							primaryProgram={activeProgram}
							allMajors={bootstrap?.programs ?? []}
							bind:secondarySelection
							{completedCourses}
							{inProgressCourses}
							plannedCourses={roadmapPlannedCourses}
							{apiPath}
							onInspectCourse={(code: string) => inspectCourse(code)}
							onSendToRoadmap={sendCoursesToRoadmap}
							onSwitchPrimaryMajor={handleProgramChange}
							onPersist={persistState}
						/>
					{:else}
						<div class="lazy-view-loading">Loading Dual Major, Minors &amp; Supplemental Studies…</div>
					{/if}
				</div>
			{:else if canvasView === 'audit' && !(onlyEligibleNext && expandedEligibleList)}
				<DegreeAuditPanel
					{degreeAudit}
					{activeProgram}
					{flowchart}
					{completedCourses}
					{inProgressCourses}
					{parsingTranscript}
					{transcriptError}
					{auditPrimaryProgram}
					{auditRemainingCourses}
					{auditInProgressTerms}
					{filteredAuditSections}
					bind:auditStatusFilter
					bind:auditSearch
					bind:auditHideComplete
					bind:auditDragOver
					onTriggerUpload={() => transcriptFileInput?.click()}
					onTranscriptDrop={handleTranscriptDrop}
					onFlowchartRemaining={flowchartRemainingAudit}
					onSendRemainingToRoadmap={sendCoursesToRoadmap}
					onClearAudit={clearDegreeAudit}
					onInspectCourse={(code) => inspectCourse(code)}
					onFocusOnSection={focusOnSection}
				/>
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
			<CourseDetailDrawer
				{inspectedCourse}
				{bootstrap}
				{flowchart}
				{activeProgram}
				{selectedProgram}
				{selectedTrack}
				{drawerUnlockTrack}
				{completedCourses}
				{inProgressCourses}
				{customPrereqs}
				{atlasOverrides}
				{atlasImportMessage}
				{inspectedProvenance}
				{inspectedUnlocks}
				{loadingDetail}
				{roadmapSemesters}
				bind:newPrereqCode
				bind:newPrereqKind
				bind:newPrereqCoreq
				onClose={() => (inspectedCourse = null)}
				onInspectCourse={(code, tk) => inspectCourse(code, tk)}
				onToggleCompleted={toggleCompleted}
				onToggleInProgress={toggleInProgress}
				onFocusOnCourse={focusOnCourse}
				onAddToCustomPlan={(code) => {
					addCustomCourse(code);
					mode = 'custom';
				}}
				onAddToRoadmapSemester={addCourseToRoadmapSemester}
				onCopyAtlasExportScript={copyAtlasExportScript}
				onTriggerAtlasImport={() => atlasFileInput?.click()}
				onClearAtlasOverrides={() => {
					atlasOverrides = {};
					atlasImportMessage = 'Cleared local Atlas stats.';
					persistState();
				}}
				onAddCustomPrereqLink={addCustomPrereqLink}
				onRemoveCustomPrereqLink={removeCustomPrereqLink}
			/>
		{/if}
	</div>

	{#if shareModalOpen && ShareSyncModalComponent}
		<ShareSyncModalComponent
			bind:open={shareModalOpen}
			currentPlan={currentShareablePlan}
			{apiPath}
			onImportCloudPlan={(plan: ShareablePlanPayload) => {
				sharedPreviewMeta = null;
				savedLocalBackup = null;
				applyShareablePlanPayload(plan);
				persistState();
			}}
		/>
	{/if}
</div>
