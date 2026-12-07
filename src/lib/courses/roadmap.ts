import { loadCatalogSlice, type AssetsBindingLike } from './loader.ts';
import { parseNominalCredits } from './dualProgram.ts';
import type {
	AtlasStats,
	CourseData,
	CustomPrereqLink,
	PrereqExpr,
	ProgramDefinition,
	RoadmapIssue,
	RoadmapSemester,
	RoadmapSemesterSummary,
	RoadmapValidationReport,
	SemesterSeason
} from './types.ts';

function normalizeCode(code: string): string {
	return code.trim().toUpperCase().replace(/\s+/g, ' ');
}

const SEASON_LABELS: Record<SemesterSeason, string> = {
	FA: 'Fall',
	WN: 'Winter',
	SP: 'Spring',
	SU: 'Summer'
};

const SEASON_ORDER: Record<SemesterSeason, number> = {
	WN: 1,
	SP: 2,
	SU: 3,
	FA: 4
};

export function formatTermLabel(season: SemesterSeason, year: number): string {
	return `${SEASON_LABELS[season]} ${year}`;
}

export function makeTermId(season: SemesterSeason, year: number): string {
	return `${season}${String(year).slice(-2)}`;
}

export function parseTermId(id: string): { season: SemesterSeason; year: number; label: string } {
	const m = /^(FA|WN|SP|SU)(\d{2,4})$/i.exec(id.trim());
	if (!m) {
		return { season: 'FA', year: 2026, label: id.trim() || 'Fall 2026' };
	}
	const season = m[1].toUpperCase() as SemesterSeason;
	const rawYear = Number(m[2]);
	const year = rawYear < 100 ? 2000 + rawYear : rawYear;
	return { season, year, label: formatTermLabel(season, year) };
}

export function compareTerms(a: Pick<RoadmapSemester, 'season' | 'year'>, b: Pick<RoadmapSemester, 'season' | 'year'>): number {
	if (a.year !== b.year) return a.year - b.year;
	return SEASON_ORDER[a.season] - SEASON_ORDER[b.season];
}

export function createDefaultSemesters(startSeason: SemesterSeason = 'FA', startYear = 2026, count = 6): RoadmapSemester[] {
	const out: RoadmapSemester[] = [];
	let season: SemesterSeason = startSeason === 'SP' || startSeason === 'SU' ? 'FA' : startSeason;
	let year = startYear;
	for (let i = 0; i < count; i++) {
		out.push({
			id: makeTermId(season, year),
			label: formatTermLabel(season, year),
			season,
			year,
			courses: []
		});
		if (season === 'FA') {
			season = 'WN';
			year += 1;
		} else {
			season = 'FA';
		}
	}
	return out;
}

export function createNextSemester(existing: RoadmapSemester[], includeSummer = false): RoadmapSemester {
	if (existing.length === 0) return createDefaultSemesters('FA', 2026, 1)[0];
	const last = existing[existing.length - 1];
	let nextSeason: SemesterSeason;
	let nextYear = last.year;
	if (last.season === 'FA') {
		nextSeason = 'WN';
		nextYear = last.year + 1;
	} else if (last.season === 'WN') {
		nextSeason = includeSummer ? 'SP' : 'FA';
	} else if (last.season === 'SP') {
		nextSeason = includeSummer ? 'SU' : 'FA';
	} else {
		nextSeason = 'FA';
	}
	return {
		id: makeTermId(nextSeason, nextYear),
		label: formatTermLabel(nextSeason, nextYear),
		season: nextSeason,
		year: nextYear,
		courses: []
	};
}

// ---------------------------------------------------------------------------
// Verified U-M Term Cadence, Non-Concurrency & Sequential Capstone Rules
// ---------------------------------------------------------------------------

/** Verified Fall-only / Winter-only bottleneck courses from primary U-M program guides & bulletins */
const VERIFIED_SEASON_ONLY: Record<string, 'FA' | 'WN'> = {
	'EECS 411': 'FA',
	'EECS 413': 'FA',
	'SI 485': 'FA',
	'SI 487': 'FA',
	'SI 495': 'WN',
	'SI 497': 'WN',
	'NERS 491': 'FA',
	'NERS 492': 'WN',
	'MATSCIE 330': 'FA',
	'MATSCIE 350': 'FA',
	'MATSCIE 481': 'FA',
	'MATSCIE 242': 'WN',
	'MATSCIE 335': 'WN',
	'MATSCIE 482': 'WN',
	'NAVARCH 470': 'FA',
	'NAVARCH 475': 'WN',
	'CEE 402': 'WN',
	'MATH 520': 'FA',
	'MATH 523': 'FA',
	'MATH 521': 'WN'
};

/** Verified 2-semester sequential capstone chains (Part 1 must be strictly before Part 2) */
const SEQUENTIAL_CAPSTONE_PAIRS: Array<{ first: string; second: string; note: string }> = [
	{ first: 'SI 485', second: 'SI 495', note: 'BSI Information Analysis Capstone is a Fall → Winter sequence.' },
	{ first: 'SI 487', second: 'SI 497', note: 'BSI UX Design Capstone is a Fall → Winter sequence.' },
	{ first: 'NERS 491', second: 'NERS 492', note: 'NERS Senior Design is a two-term Fall (491) → Winter (492) sequence.' },
	{ first: 'MATSCIE 481', second: 'MATSCIE 482', note: 'MSE Senior Design is a Fall (481) → Winter (482) sequence.' },
	{ first: 'NAVARCH 470', second: 'NAVARCH 475', note: 'NA&ME Marine Design is a Fall (470) → Winter (475) sequence.' },
	{ first: 'CHE 488', second: 'CHE 489', note: 'ChE Process Design requires CHE 488 before CHE 489.' },
	{ first: 'BIOMEDE 451', second: 'BIOMEDE 452', note: 'BME Biomedical Design II (452) requires BIOMEDE 451 first.' }
];

/** ME design/lab courses that officially CANNOT be taken concurrently in the same semester */
const ME_NON_CONCURRENT_SET = new Set([
	'MECHENG 250',
	'MECHENG 350',
	'MECHENG 395',
	'MECHENG 495',
	'MECHENG 450',
	'MECHENG 455'
]);

function expandWithCrossListings(
	codes: Iterable<string>,
	courses: Record<string, CourseData>
): Set<string> {
	const out = new Set<string>();
	for (const raw of codes) {
		const c = normalizeCode(raw);
		if (!c) continue;
		out.add(c);
		const rec = courses[c];
		if (rec?.cross_listed) {
			for (const xl of rec.cross_listed) out.add(normalizeCode(xl));
		}
	}
	return out;
}

function evalPrereqExpr(
	expr: PrereqExpr | null | undefined,
	strictPrior: Set<string>,
	withSameTerm: Set<string>
): { ok: boolean; missing: string[] } {
	if (!expr) return { ok: true, missing: [] };
	if (expr.type === 'course') {
		const code = normalizeCode(expr.code);
		const pool = expr.coreq ? withSameTerm : strictPrior;
		return pool.has(code) ? { ok: true, missing: [] } : { ok: false, missing: [code] };
	}
	if (expr.type === 'and') {
		const missing: string[] = [];
		let ok = true;
		for (const ch of expr.children) {
			const res = evalPrereqExpr(ch, strictPrior, withSameTerm);
			if (!res.ok) {
				ok = false;
				missing.push(...res.missing);
			}
		}
		return { ok, missing: [...new Set(missing)] };
	}
	// OR
	let bestMissing: string[] | null = null;
	for (const ch of expr.children) {
		const res = evalPrereqExpr(ch, strictPrior, withSameTerm);
		if (res.ok) return { ok: true, missing: [] };
		if (!bestMissing || res.missing.length < bestMissing.length) {
			bestMissing = res.missing;
		}
	}
	return { ok: false, missing: bestMissing ?? [] };
}

function collectExprCourseCodes(expr: PrereqExpr | null | undefined, out: Set<string>): void {
	if (!expr) return;
	if (expr.type === 'course') {
		out.add(normalizeCode(expr.code));
		return;
	}
	for (const ch of expr.children) collectExprCourseCodes(ch, out);
}

function detectCourseCadence(code: string, rec?: CourseData): 'FA' | 'WN' | null {
	const verified = VERIFIED_SEASON_ONLY[code];
	if (verified) return verified;
	if (!rec) return null;

	const cadenceText = (rec.offering_cadence ?? '').toLowerCase();
	if (cadenceText.includes('fall only') || cadenceText === 'fall') return 'FA';
	if (cadenceText.includes('winter only') || cadenceText === 'winter') return 'WN';

	const hist = [...(rec.historical_terms ?? []), ...(rec.offered_terms ?? [])];
	if (hist.length >= 2) {
		const hasFa = hist.some((t) => /^FA/i.test(t));
		const hasWn = hist.some((t) => /^WN/i.test(t));
		if (hasFa && !hasWn) return 'FA';
		if (hasWn && !hasFa) return 'WN';
	}
	return null;
}

export function validateRoadmap(params: {
	semesters: RoadmapSemester[];
	courses: Record<string, CourseData>;
	completed: string[];
	inProgress?: string[];
	program?: ProgramDefinition | null;
	targetCourses?: string[];
	customPrereqs?: Record<string, CustomPrereqLink[]>;
	atlasOverrides?: Record<string, AtlasStats>;
}): RoadmapValidationReport {
	const { courses, program, customPrereqs = {}, atlasOverrides = {} } = params;
	const completedSet = expandWithCrossListings(params.completed, courses);
	const inProgressSet = expandWithCrossListings(params.inProgress ?? [], courses);

	const issues: RoadmapIssue[] = [];
	const seenAcrossTerms = new Map<string, string>(); // course -> first semester id
	const semesterIndexByCourse = new Map<string, number>();

	// Pre-index all courses across semesters
	const normalizedSemesters = params.semesters.map((s) => ({
		...s,
		courses: [...new Set(s.courses.map(normalizeCode).filter(Boolean))]
	}));

	normalizedSemesters.forEach((sem, idx) => {
		for (const code of sem.courses) {
			if (!semesterIndexByCourse.has(code)) {
				semesterIndexByCourse.set(code, idx);
			}
			const rec = courses[code];
			if (rec?.cross_listed) {
				for (const xl of rec.cross_listed) {
					const normXl = normalizeCode(xl);
					if (!semesterIndexByCourse.has(normXl)) {
						semesterIndexByCourse.set(normXl, idx);
					}
				}
			}
		}
	});

	// Build unlock map among planned courses for bottleneck detection
	const plannedSet = new Set<string>(normalizedSemesters.flatMap((s) => s.courses));
	const plannedDependents = new Map<string, Set<string>>();
	for (const c of plannedSet) {
		const deps = new Set<string>();
		collectExprCourseCodes(courses[c]?.enforced, deps);
		for (const link of customPrereqs[c] ?? []) {
			if (link.kind === 'enforced') deps.add(normalizeCode(link.code));
		}
		for (const d of deps) {
			if (!plannedSet.has(d)) continue;
			if (!plannedDependents.has(d)) plannedDependents.set(d, new Set());
			plannedDependents.get(d)!.add(c);
		}
	}

	function transitiveUnlockCount(code: string): number {
		const visited = new Set<string>();
		const stack = [...(plannedDependents.get(code) ?? [])];
		while (stack.length > 0) {
			const next = stack.pop()!;
			if (visited.has(next)) continue;
			visited.add(next);
			for (const dep of plannedDependents.get(next) ?? []) {
				if (!visited.has(dep)) stack.push(dep);
			}
		}
		return visited.size;
	}

	const runningPrior = new Set<string>([...completedSet, ...inProgressSet]);
	const summaries: RoadmapSemesterSummary[] = [];
	let totalPlannedCredits = 0;

	for (let idx = 0; idx < normalizedSemesters.length; idx++) {
		const sem = normalizedSemesters[idx];
		const semIssues: RoadmapIssue[] = [];
		const sameTermExpanded = expandWithCrossListings(sem.courses, courses);
		const priorPlusSame = new Set<string>([...runningPrior, ...sameTermExpanded]);

		let semCredits = 0;
		const workloads: number[] = [];
		const heavyCourses: string[] = [];
		const bottlenecks: string[] = [];

		for (const code of sem.courses) {
			const rec = courses[code];
			semCredits += parseNominalCredits(rec?.credits);

			// Workload from Atlas
			const atlas = atlasOverrides[code] ?? rec?.atlas_stats;
			if (atlas?.workload_pct != null && Number.isFinite(atlas.workload_pct)) {
				workloads.push(atlas.workload_pct);
				if (atlas.workload_pct >= 50) heavyCourses.push(code);
			}

			// Bottleneck check (unlocks >= 2 later planned courses)
			if (transitiveUnlockCount(code) >= 2) {
				bottlenecks.push(code);
			}

			// 1. Already completed check
			if (completedSet.has(code)) {
				semIssues.push({
					severity: 'warning',
					kind: 'already_completed',
					semester_id: sem.id,
					course: code,
					message: `${code} is already marked Completed in your progress.`
				});
			}

			// 2. Duplicate across semesters check
			const prevSem = seenAcrossTerms.get(code);
			if (prevSem && prevSem !== sem.id) {
				semIssues.push({
					severity: 'error',
					kind: 'duplicate_course',
					semester_id: sem.id,
					course: code,
					message: `${code} is scheduled in both ${prevSem} and ${sem.id}.`
				});
			} else {
				seenAcrossTerms.set(code, sem.id);
			}

			// 3. Enforced prerequisite order check
			const prereqEval = evalPrereqExpr(rec?.enforced, runningPrior, priorPlusSame);
			if (!prereqEval.ok) {
				// Filter out missing prereqs that are in the SAME term when strict prereq was required
				const sameTermViolations = prereqEval.missing.filter((m) => sameTermExpanded.has(m));
				const missingLabel = prereqEval.missing.slice(0, 4).join(', ');
				semIssues.push({
					severity: 'error',
					kind: 'prereq_order',
					semester_id: sem.id,
					course: code,
					related_courses: prereqEval.missing,
					message:
						sameTermViolations.length > 0
							? `${code} requires ${sameTermViolations.join(', ')} in a strictly earlier semester (not concurrently).`
							: `${code} is missing enforced prerequisite(s) before ${sem.label}: ${missingLabel}.`
				});
			}

			// Custom enforced prereqs
			for (const link of customPrereqs[code] ?? []) {
				if (link.kind !== 'enforced') continue;
				const reqCode = normalizeCode(link.code);
				const pool = link.coreq ? priorPlusSame : runningPrior;
				if (!pool.has(reqCode)) {
					semIssues.push({
						severity: 'error',
						kind: 'prereq_order',
						semester_id: sem.id,
						course: code,
						related_courses: [reqCode],
						message: `${code} requires custom prerequisite ${reqCode} ${link.coreq ? '(same or earlier term)' : 'in an earlier term'}.`
					});
				}
			}

			// 4. Term cadence check (FA vs WN)
			if (sem.season === 'FA' || sem.season === 'WN') {
				const onlySeason = detectCourseCadence(code, rec);
				if (onlySeason && onlySeason !== sem.season) {
					semIssues.push({
						severity: 'warning',
						kind: 'cadence_mismatch',
						semester_id: sem.id,
						course: code,
						message: `${code} is historically offered in ${SEASON_LABELS[onlySeason]} only, but is planned for ${sem.label}.`
					});
				}
			}

			// 5. ROB 450 strict prior TCHNCLCM 350 rule
			if (code === 'ROB 450' && !runningPrior.has('TCHNCLCM 350')) {
				semIssues.push({
					severity: 'error',
					kind: 'non_concurrency',
					semester_id: sem.id,
					course: 'ROB 450',
					related_courses: ['TCHNCLCM 350'],
					message: 'ROB 450 requires TCHNCLCM 350 to be completed in a strictly earlier semester (cannot be taken concurrently).'
				});
			}
		}

		// 6. ME Design/Lab non-concurrency rule
		const meLabsInTerm = sem.courses.filter((c) => ME_NON_CONCURRENT_SET.has(c));
		if (meLabsInTerm.length >= 2) {
			semIssues.push({
				severity: 'error',
				kind: 'non_concurrency',
				semester_id: sem.id,
				related_courses: meLabsInTerm,
				message: `MECHENG policy prohibits taking ${meLabsInTerm.join(' and ')} in the same semester.`
			});
		}

		// 7. Credit overload / underload check
		totalPlannedCredits += semCredits;
		const isShortTerm = sem.season === 'SP' || sem.season === 'SU';
		if (sem.courses.length > 0) {
			if (!isShortTerm && semCredits > 18) {
				semIssues.push({
					severity: 'warning',
					kind: 'credit_overload',
					semester_id: sem.id,
					message: `${sem.label} has ${semCredits} credits (>18 credits triggers CoE/LSA overload tuition & requires advisor approval).`
				});
			} else if (isShortTerm && semCredits > 9) {
				semIssues.push({
					severity: 'warning',
					kind: 'credit_overload',
					semester_id: sem.id,
					message: `${sem.label} has ${semCredits} credits (>9 credits in a half-term Spring/Summer session is an overload).`
				});
			} else if (!isShortTerm && semCredits < 12 && idx < normalizedSemesters.length - 1) {
				semIssues.push({
					severity: 'info',
					kind: 'credit_underload',
					semester_id: sem.id,
					message: `${sem.label} has ${semCredits} credits (<12 credits is below full-time status for financial aid/housing).`
				});
			}
		}

		// 8. Atlas workload warning
		const avgWorkload =
			workloads.length > 0
				? Math.round(workloads.reduce((a, b) => a + b, 0) / workloads.length)
				: null;
		if ((avgWorkload !== null && avgWorkload >= 65) || heavyCourses.length >= 3) {
			semIssues.push({
				severity: 'warning',
				kind: 'high_workload',
				semester_id: sem.id,
				related_courses: heavyCourses,
				message: `High Atlas workload in ${sem.label}${avgWorkload !== null ? ` (avg ${avgWorkload}%)` : ''}${heavyCourses.length >= 3 ? ` — ${heavyCourses.length} heavy courses (${heavyCourses.join(', ')})` : ''}.`
			});
		}

		issues.push(...semIssues);
		summaries.push({
			id: sem.id,
			label: sem.label,
			season: sem.season,
			year: sem.year,
			courses: sem.courses,
			total_credits: semCredits,
			avg_workload_pct: avgWorkload,
			bottleneck_courses: bottlenecks,
			issues: semIssues
		});

		// Advance running prior courses for next semester
		for (const c of sameTermExpanded) runningPrior.add(c);
	}

	// -------------------------------------------------------------------------
	// Cross-Semester Global Checks: Sequential Capstones & Senior Design Blocks
	// -------------------------------------------------------------------------

	// Sequential 2-term capstone chains
	for (const chain of SEQUENTIAL_CAPSTONE_PAIRS) {
		const idx1 = semesterIndexByCourse.get(chain.first);
		const idx2 = semesterIndexByCourse.get(chain.second);
		const done1 = completedSet.has(chain.first) || inProgressSet.has(chain.first);
		if (idx2 !== undefined && !done1) {
			if (idx1 === undefined) {
				issues.push({
					severity: 'error',
					kind: 'sequential_capstone',
					semester_id: normalizedSemesters[idx2].id,
					course: chain.second,
					related_courses: [chain.first, chain.second],
					message: `${chain.second} requires ${chain.first} in an earlier semester. ${chain.note}`
				});
			} else if (idx1 >= idx2) {
				issues.push({
					severity: 'error',
					kind: 'sequential_capstone',
					semester_id: normalizedSemesters[idx2].id,
					course: chain.second,
					related_courses: [chain.first, chain.second],
					message: `${chain.first} (${normalizedSemesters[idx1].label}) must be taken strictly before ${chain.second} (${normalizedSemesters[idx2].label}). ${chain.note}`
				});
			}
		}
	}

	// Senior Design Concurrency (CE/EE: EECS 400 + TCHNCLCM 496 + MDE same semester; CS/DS-Eng: TCHNCLCM 497 >= Capstone)
	if (program && (program.key === 'ce' || program.key === 'ee')) {
		const mdeSet = new Set((program.mde_courses ?? []).map(normalizeCode));
		const idx400 = semesterIndexByCourse.get('EECS 400');
		const idx496 = semesterIndexByCourse.get('TCHNCLCM 496');
		const plannedMde = [...plannedSet].find((c) => mdeSet.has(c) && c !== 'EECS 400');
		const idxMde = plannedMde ? semesterIndexByCourse.get(plannedMde) : undefined;

		if (idx400 !== undefined && idx496 !== undefined && idx400 !== idx496) {
			issues.push({
				severity: 'error',
				kind: 'senior_design_concurrency',
				semester_id: normalizedSemesters[idx496].id,
				related_courses: ['EECS 400', 'TCHNCLCM 496'],
				message: `For ${program.name}, EECS 400 (${normalizedSemesters[idx400].label}) and TCHNCLCM 496 (${normalizedSemesters[idx496].label}) must be taken concurrently in the same semester as your MDE capstone.`
			});
		}
		if (idxMde !== undefined && idx496 !== undefined && idxMde !== idx496) {
			issues.push({
				severity: 'error',
				kind: 'senior_design_concurrency',
				semester_id: normalizedSemesters[idx496].id,
				related_courses: [plannedMde!, 'TCHNCLCM 496'],
				message: `TCHNCLCM 496 (${normalizedSemesters[idx496].label}) must be taken concurrently in the same semester as your MDE course ${plannedMde} (${normalizedSemesters[idxMde].label}).`
			});
		}
		if (idxMde !== undefined && idx400 !== undefined && idxMde !== idx400) {
			issues.push({
				severity: 'warning',
				kind: 'senior_design_concurrency',
				semester_id: normalizedSemesters[idx400].id,
				related_courses: [plannedMde!, 'EECS 400'],
				message: `EECS 400 (${normalizedSemesters[idx400].label}) is normally taken concurrently with your MDE capstone ${plannedMde} (${normalizedSemesters[idxMde].label}).`
			});
		}
	} else if (program && (program.key === 'cs_eng' || program.key === 'ds_eng')) {
		const idx497 = semesterIndexByCourse.get('TCHNCLCM 497');
		const capSet = new Set((program.mde_courses ?? []).map(normalizeCode));
		const plannedCap = [...plannedSet].find((c) => capSet.has(c));
		const idxCap = plannedCap ? semesterIndexByCourse.get(plannedCap) : undefined;
		if (idx497 !== undefined && idxCap !== undefined && idx497 < idxCap) {
			issues.push({
				severity: 'error',
				kind: 'senior_design_concurrency',
				semester_id: normalizedSemesters[idx497].id,
				related_courses: ['TCHNCLCM 497', plannedCap!],
				message: `TCHNCLCM 497 (${normalizedSemesters[idx497].label}) cannot be taken before your Major Design Experience capstone ${plannedCap} (${normalizedSemesters[idxCap].label}); take concurrently or after.`
			});
		}
	}

	// Unplanned target courses
	const allCovered = new Set<string>([...completedSet, ...inProgressSet, ...expandWithCrossListings(plannedSet, courses)]);
	const unplannedTargets = (params.targetCourses ?? [])
		.map(normalizeCode)
		.filter((c) => c && !allCovered.has(c));

	const errorCount = issues.filter((i) => i.severity === 'error').length;
	const warningCount = issues.filter((i) => i.severity === 'warning').length;

	return {
		semesters: summaries,
		issues,
		error_count: errorCount,
		warning_count: warningCount,
		total_planned_credits: totalPlannedCredits,
		unique_planned_courses: [...plannedSet],
		unplanned_target_courses: [...new Set(unplannedTargets)]
	};
}

/**
 * Automatically populates remaining target courses (and their missing required prerequisites)
 * across semesters in topological prerequisite order, respecting Fall/Winter cadence,
 * MECHENG non-concurrency, and CE/EE concurrent senior-design blocks.
 */
export function autoBuildRoadmap(params: {
	targetCourses: string[];
	courses: Record<string, CourseData>;
	completed: string[];
	inProgress?: string[];
	program?: ProgramDefinition | null;
	startSeason?: SemesterSeason;
	startYear?: number;
	maxCreditsPerTerm?: number;
	maxSemesters?: number;
}): RoadmapSemester[] {
	const {
		courses,
		program,
		startSeason = 'FA',
		startYear = 2026,
		maxCreditsPerTerm = 16,
		maxSemesters = 8
	} = params;

	const doneExp = expandWithCrossListings(
		[...params.completed, ...(params.inProgress ?? [])],
		courses
	);

	// 1. Expand target courses to include missing mandatory single-path prerequisites
	const toSchedule = new Set<string>();
	const queue = params.targetCourses.map(normalizeCode).filter((c) => c && !doneExp.has(c));

	function collectMandatoryPrereqs(expr: PrereqExpr | null | undefined, out: string[]): void {
		if (!expr) return;
		if (expr.type === 'course') {
			out.push(normalizeCode(expr.code));
			return;
		}
		if (expr.type === 'and') {
			for (const ch of expr.children) collectMandatoryPrereqs(ch, out);
			return;
		}
		// OR: if already satisfied by doneExp or already in toSchedule, skip; otherwise pick first catalog course in same dept/program
		const anySatisfied = expr.children.some((ch) => {
			if (ch.type === 'course') {
				const code = normalizeCode(ch.code);
				return doneExp.has(code) || toSchedule.has(code);
			}
			return false;
		});
		if (anySatisfied) return;
		const firstCourse = expr.children.find((ch) => ch.type === 'course' && courses[normalizeCode(ch.code)]);
		if (firstCourse && firstCourse.type === 'course') {
			out.push(normalizeCode(firstCourse.code));
		}
	}

	while (queue.length > 0) {
		const code = queue.shift()!;
		if (doneExp.has(code) || toSchedule.has(code)) continue;
		toSchedule.add(code);
		const rec = courses[code];
		const reqs: string[] = [];
		collectMandatoryPrereqs(rec?.enforced, reqs);
		for (const r of reqs) {
			if (!doneExp.has(r) && !toSchedule.has(r)) queue.push(r);
		}
	}

	// Build semesters greedily by prerequisite satisfaction + unlock priority + cadence
	const semesters = createDefaultSemesters(startSeason, startYear, maxSemesters);
	const remaining = new Set<string>(toSchedule);
	const runningDone = new Set<string>(doneExp);

	// Compute simple unlock counts for sorting (bottlenecks first!)
	const unlockScore = new Map<string, number>();
	for (const c of remaining) {
		let count = 0;
		for (const other of remaining) {
			if (other === c) continue;
			const deps = new Set<string>();
			collectExprCourseCodes(courses[other]?.enforced, deps);
			if (deps.has(c)) count++;
		}
		unlockScore.set(c, count);
	}

	const mdeSet = new Set((program?.mde_courses ?? []).map(normalizeCode));

	for (let semIdx = 0; semIdx < semesters.length && remaining.size > 0; semIdx++) {
		const sem = semesters[semIdx];
		let semCredits = 0;
		const pickedThisTerm: string[] = [];

		// Iterate up to 3 passes per term to allow co-requisites to schedule together
		for (let pass = 0; pass < 3; pass++) {
			const sameTermExp = expandWithCrossListings(pickedThisTerm, courses);
			const withSame = new Set<string>([...runningDone, ...sameTermExp]);

			const candidates = [...remaining].filter((code) => {
				const rec = courses[code];
				// Defer EECS 400 / TCHNCLCM 496 until MDE capstone is ready (or last term)
				if (
					(program?.key === 'ce' || program?.key === 'ee') &&
					(code === 'EECS 400' || code === 'TCHNCLCM 496')
				) {
					const hasRemainingMde = [...remaining].some((r) => mdeSet.has(r) && r !== 'EECS 400');
					const hasMdeThisTerm = pickedThisTerm.some((r) => mdeSet.has(r) && r !== 'EECS 400');
					if (hasRemainingMde && !hasMdeThisTerm) return false;
				}
				// Defer TCHNCLCM 497 until CS/DS capstone is done or in same term
				if (
					(program?.key === 'cs_eng' || program?.key === 'ds_eng') &&
					code === 'TCHNCLCM 497'
				) {
					const hasRemainingCap = [...remaining].some((r) => mdeSet.has(r));
					const hasCapThisTerm = pickedThisTerm.some((r) => mdeSet.has(r));
					if (hasRemainingCap && !hasCapThisTerm) return false;
				}
				// Cadence check
				const onlySeason = detectCourseCadence(code, rec);
				if (onlySeason && onlySeason !== sem.season) return false;
				// ROB 450 strict prior TCHNCLCM 350
				if (code === 'ROB 450' && !runningDone.has('TCHNCLCM 350')) return false;
				// MECHENG non-concurrency
				if (
					ME_NON_CONCURRENT_SET.has(code) &&
					pickedThisTerm.some((p) => ME_NON_CONCURRENT_SET.has(p))
				) {
					return false;
				}
				// Prereq check
				return evalPrereqExpr(rec?.enforced, runningDone, withSame).ok;
			});

			// Sort: bottlenecks first, then lower course numbers, then non-capstones before capstones
			candidates.sort((a, b) => {
				const aCap = mdeSet.has(a) ? 1 : 0;
				const bCap = mdeSet.has(b) ? 1 : 0;
				if (aCap !== bCap) return aCap - bCap;
				const uDiff = (unlockScore.get(b) ?? 0) - (unlockScore.get(a) ?? 0);
				if (uDiff !== 0) return uDiff;
				const numA = Number(a.match(/\d+/)?.[0] ?? 500);
				const numB = Number(b.match(/\d+/)?.[0] ?? 500);
				if (numA !== numB) return numA - numB;
				return a.localeCompare(b);
			});

			let addedAny = false;
			for (const code of candidates) {
				if (!remaining.has(code)) continue;
				const cr = parseNominalCredits(courses[code]?.credits);
				// Always allow EECS 400 (1 cr) & TCHNCLCM 496 (2 cr) to pair with MDE in the same term
				const isSeniorPair = code === 'EECS 400' || code === 'TCHNCLCM 496' || code === 'TCHNCLCM 497';
				if (!isSeniorPair && semCredits + cr > maxCreditsPerTerm && pickedThisTerm.length > 0) {
					continue;
				}
				pickedThisTerm.push(code);
				remaining.delete(code);
				semCredits += cr;
				addedAny = true;
			}
			if (!addedAny) break;
		}

		sem.courses = pickedThisTerm;
		for (const c of expandWithCrossListings(pickedThisTerm, courses)) {
			runningDone.add(c);
		}
	}

	// Place any leftover unschedulable courses (e.g. external missing prereqs) into the final non-empty or next term
	if (remaining.size > 0) {
		const overflow = createNextSemester(semesters);
		overflow.courses = [...remaining].sort();
		semesters.push(overflow);
	}

	// Trim trailing empty semesters beyond 4 baseline semesters
	while (semesters.length > 4 && semesters[semesters.length - 1].courses.length === 0) {
		semesters.pop();
	}

	return semesters;
}

export async function validateRoadmapAsync(params: {
	programKey?: string | null;
	semesters: RoadmapSemester[];
	completed: string[];
	inProgress?: string[];
	targetCourses?: string[];
	customPrereqs?: Record<string, CustomPrereqLink[]>;
	atlasOverrides?: Record<string, AtlasStats>;
	assets?: AssetsBindingLike | null;
}): Promise<RoadmapValidationReport> {
	const seedCodes = [
		...params.completed,
		...(params.inProgress ?? []),
		...(params.targetCourses ?? []),
		...params.semesters.flatMap((s) => s.courses)
	];
	const slice = await loadCatalogSlice({
		programKey: params.programKey,
		seedCodes,
		customPrereqs: params.customPrereqs,
		assets: params.assets
	});
	const activeProg =
		slice.programs?.find((p) => p.key === (params.programKey ?? slice.default_program)?.toLowerCase()) ??
		null;
	return validateRoadmap({
		semesters: params.semesters,
		courses: slice.courses,
		completed: params.completed,
		inProgress: params.inProgress,
		program: activeProg,
		targetCourses: params.targetCourses,
		customPrereqs: params.customPrereqs,
		atlasOverrides: params.atlasOverrides
	});
}

export async function autoBuildRoadmapAsync(params: {
	programKey?: string | null;
	targetCourses: string[];
	completed: string[];
	inProgress?: string[];
	startSeason?: SemesterSeason;
	startYear?: number;
	maxCreditsPerTerm?: number;
	assets?: AssetsBindingLike | null;
}): Promise<{ semesters: RoadmapSemester[]; report: RoadmapValidationReport }> {
	const seedCodes = [
		...params.completed,
		...(params.inProgress ?? []),
		...params.targetCourses
	];
	const slice = await loadCatalogSlice({
		programKey: params.programKey,
		seedCodes,
		assets: params.assets
	});
	const activeProg =
		slice.programs?.find((p) => p.key === (params.programKey ?? slice.default_program)?.toLowerCase()) ??
		null;
	const semesters = autoBuildRoadmap({
		targetCourses: params.targetCourses,
		courses: slice.courses,
		completed: params.completed,
		inProgress: params.inProgress,
		program: activeProg,
		startSeason: params.startSeason,
		startYear: params.startYear,
		maxCreditsPerTerm: params.maxCreditsPerTerm
	});
	const report = validateRoadmap({
		semesters,
		courses: slice.courses,
		completed: params.completed,
		inProgress: params.inProgress,
		program: activeProg,
		targetCourses: params.targetCourses
	});
	return { semesters, report };
}
