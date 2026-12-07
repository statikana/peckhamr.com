import { loadCatalogSlice, loadProgramsPayload, type AssetsBindingLike } from './loader.ts';
import { parseNominalCredits } from './dualProgram.ts';
import type { CourseData, PrereqExpr, ProgramDefinition } from './types.ts';

function normalizeCode(code: string): string {
	return code.trim().toUpperCase().replace(/\s+/g, ' ');
}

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

export interface CriticalPathNode {
	code: string;
	title: string;
	credits: string;
	offered_terms: string[];
	offering_cadence?: string;
	in_progress: boolean;
}

export interface CriticalPathReport {
	min_semesters_remaining: number;
	critical_chain: CriticalPathNode[];
	all_remaining_count: number;
	top_bottlenecks: Array<{ code: string; title: string; unlocks_count: number }>;
}

/**
 * Computes the longest enforced prerequisite chain (critical path in minimum semesters)
 * among remaining target courses, taking OR alternatives optimistically (shortest remaining branch)
 * and respecting completed, in-progress, and cross-listed courses.
 */
export function computeCriticalPath(params: {
	targetCourses: string[];
	courses: Record<string, CourseData>;
	completed: string[];
	inProgress?: string[];
}): CriticalPathReport {
	const { courses } = params;
	const completedExp = expandWithCrossListings(params.completed, courses);
	const inProgressExp = expandWithCrossListings(params.inProgress ?? [], courses);

	const targets = [...new Set(params.targetCourses.map(normalizeCode).filter(Boolean))].filter(
		(c) => !completedExp.has(c)
	);

	// Memoized DAG longest-chain length (in terms) to complete course `code`
	const memo = new Map<string, string[]>();
	const visiting = new Set<string>();

	function bestPrereqChainForExpr(expr: PrereqExpr | null | undefined): string[] {
		if (!expr) return [];
		if (expr.type === 'course') {
			const c = normalizeCode(expr.code);
			if (completedExp.has(c)) return [];
			if (inProgressExp.has(c)) return [c];
			// Co-reqs can be taken in the same semester, so they don't strictly add a separate term unless they have deeper prereqs
			const sub = longestChainEndingAt(c);
			return expr.coreq ? sub.slice(0, Math.max(0, sub.length - 1)) : sub;
		}
		if (expr.type === 'and') {
			let longest: string[] = [];
			for (const ch of expr.children) {
				const cand = bestPrereqChainForExpr(ch);
				if (cand.length > longest.length) longest = cand;
			}
			return longest;
		}
		// OR: student only needs the shortest unsatisfied branch (or empty if any branch is already satisfied!)
		let shortest: string[] | null = null;
		for (const ch of expr.children) {
			const cand = bestPrereqChainForExpr(ch);
			if (cand.length === 0) return [];
			if (shortest === null || cand.length < shortest.length) {
				shortest = cand;
			}
		}
		return shortest ?? [];
	}

	function longestChainEndingAt(code: string): string[] {
		const norm = normalizeCode(code);
		if (completedExp.has(norm)) return [];
		if (inProgressExp.has(norm)) return [norm];
		const cached = memo.get(norm);
		if (cached) return cached;
		if (visiting.has(norm)) return [norm]; // Cycle guard

		visiting.add(norm);
		const rec = courses[norm];
		const prefix = bestPrereqChainForExpr(rec?.enforced);
		visiting.delete(norm);

		const chain = prefix.includes(norm) ? prefix : [...prefix, norm];
		memo.set(norm, chain);
		return chain;
	}

	let bestChain: string[] = [];
	const remainingGraphCodes = new Set<string>();

	for (const t of targets) {
		const chain = longestChainEndingAt(t);
		for (const c of chain) remainingGraphCodes.add(c);
		if (chain.length > bestChain.length) {
			bestChain = chain;
		}
	}

	// Count downstream unlocks among remaining courses to surface top bottlenecks
	const dependents = new Map<string, Set<string>>();
	function collectCodes(expr: PrereqExpr | null | undefined, out: Set<string>) {
		if (!expr) return;
		if (expr.type === 'course') {
			out.add(normalizeCode(expr.code));
			return;
		}
		for (const ch of expr.children) collectCodes(ch, out);
	}
	for (const c of remainingGraphCodes) {
		const deps = new Set<string>();
		collectCodes(courses[c]?.enforced, deps);
		for (const d of deps) {
			if (!remainingGraphCodes.has(d) || d === c) continue;
			if (!dependents.has(d)) dependents.set(d, new Set());
			dependents.get(d)!.add(c);
		}
	}

	const topBottlenecks = [...remainingGraphCodes]
		.filter((c) => !inProgressExp.has(c))
		.map((c) => {
			const seen = new Set<string>();
			const stack = [...(dependents.get(c) ?? [])];
			while (stack.length > 0) {
				const x = stack.pop()!;
				if (seen.has(x)) continue;
				seen.add(x);
				for (const nxt of dependents.get(x) ?? []) {
					if (!seen.has(nxt)) stack.push(nxt);
				}
			}
			return {
				code: c,
				title: courses[c]?.title ?? '',
				unlocks_count: seen.size
			};
		})
		.filter((b) => b.unlocks_count > 0)
		.sort((a, b) => b.unlocks_count - a.unlocks_count || a.code.localeCompare(b.code))
		.slice(0, 6);

	// Exclude currently in-progress term from *future* semesters needed if it's the first node
	const futureTerms = bestChain.filter((c) => !inProgressExp.has(c)).length;

	return {
		min_semesters_remaining: futureTerms,
		critical_chain: bestChain.map((c) => ({
			code: c,
			title: courses[c]?.title ?? '',
			credits: courses[c]?.credits ?? '4',
			offered_terms: courses[c]?.offered_terms ?? [],
			offering_cadence: courses[c]?.offering_cadence,
			in_progress: inProgressExp.has(c)
		})),
		all_remaining_count: targets.filter((c) => !inProgressExp.has(c)).length,
		top_bottlenecks: topBottlenecks
	};
}

export interface WhatIfMajorSummary {
	key: string;
	name: string;
	school: string;
	total_credits: number;
	rules_satisfied: number;
	rules_total: number;
	completion_pct: number;
	matched_courses: string[];
	matched_credits: number;
	missing_core_courses: string[];
	track_count: number;
}

/**
 * Evaluates a student's completed & in-progress coursework against ALL 22 UMich degree majors
 * in one fast pass ("What-If Major Switcher").
 */
export async function evaluateWhatIfMajorsAsync(params: {
	completed: string[];
	inProgress?: string[];
	assets?: AssetsBindingLike | null;
}): Promise<WhatIfMajorSummary[]> {
	const progsPayload = await loadProgramsPayload(params.assets);
	const degreeMajors: ProgramDefinition[] = progsPayload.programs.filter((p) => p.key !== 'custom');

	const seedCodes = [...params.completed, ...(params.inProgress ?? [])];
	const slice = await loadCatalogSlice({
		programKey: degreeMajors[0]?.key,
		seedCodes,
		assets: params.assets
	});

	const activeExp = expandWithCrossListings(
		[...params.completed, ...(params.inProgress ?? [])],
		slice.courses
	);

	const results: WhatIfMajorSummary[] = [];

	for (const prog of degreeMajors) {
		const rules = prog.requirement_rules ?? [];
		const matchedSet = new Set<string>();
		const missingCore: string[] = [];
		let rulesSat = 0;
		let weightedUnitsDone = 0;
		let weightedUnitsTotal = 0;

		for (const rule of rules) {
			const matchedInRule = rule.courses.filter((c) => activeExp.has(normalizeCode(c)));
			for (const m of matchedInRule) matchedSet.add(normalizeCode(m));

			let reqUnits = 1;
			let doneUnits = 0;
			if (rule.kind === 'required_all') {
				reqUnits = Math.max(1, rule.courses.length);
				doneUnits = matchedInRule.length;
				for (const c of rule.courses) {
					const norm = normalizeCode(c);
					if (!activeExp.has(norm)) missingCore.push(norm);
				}
			} else if (rule.kind === 'choose_n' || rule.kind === 'capstone') {
				reqUnits = Math.max(1, rule.required_count ?? 1);
				doneUnits = Math.min(reqUnits, matchedInRule.length);
			} else if (rule.kind === 'min_credits') {
				const crTarget = Math.max(3, rule.required_credits ?? 3);
				const crDone = matchedInRule.reduce(
					(acc, c) => acc + parseNominalCredits(slice.courses[normalizeCode(c)]?.credits),
					0
				);
				reqUnits = Math.max(1, Math.round(crTarget / 3));
				doneUnits = Math.min(reqUnits, Math.round(crDone / 3));
			}

			if (doneUnits >= reqUnits) rulesSat++;
			weightedUnitsDone += doneUnits;
			weightedUnitsTotal += reqUnits;
		}

		// Also count matched courses in categories (like CoE Common Core MATH/PHYSICS/CHEM/ENGR)
		for (const cat of prog.categories ?? []) {
			for (const c of cat.courses) {
				const norm = normalizeCode(c);
				if (activeExp.has(norm)) matchedSet.add(norm);
			}
		}

		const matchedCourses = [...matchedSet].sort();
		const matchedCredits = matchedCourses.reduce(
			(acc, c) => acc + parseNominalCredits(slice.courses[c]?.credits),
			0
		);
		const completionPct =
			weightedUnitsTotal > 0
				? Math.min(100, Math.round((weightedUnitsDone / weightedUnitsTotal) * 100))
				: 0;

		results.push({
			key: prog.key,
			name: prog.name,
			school: prog.school,
			total_credits: prog.total_credits,
			rules_satisfied: rulesSat,
			rules_total: rules.length,
			completion_pct: completionPct,
			matched_courses: matchedCourses,
			matched_credits: matchedCredits,
			missing_core_courses: [...new Set(missingCore)].slice(0, 8),
			track_count: prog.tracks.length
		});
	}

	results.sort(
		(a, b) =>
			b.completion_pct - a.completion_pct ||
			b.matched_credits - a.matched_credits ||
			a.name.localeCompare(b.name)
	);
	return results;
}

export async function computeCriticalPathAsync(params: {
	programKey?: string | null;
	targetCourses: string[];
	completed: string[];
	inProgress?: string[];
	assets?: AssetsBindingLike | null;
}): Promise<CriticalPathReport> {
	const slice = await loadCatalogSlice({
		programKey: params.programKey,
		seedCodes: [...params.completed, ...(params.inProgress ?? []), ...params.targetCourses],
		assets: params.assets
	});
	return computeCriticalPath({
		targetCourses: params.targetCourses,
		courses: slice.courses,
		completed: params.completed,
		inProgress: params.inProgress
	});
}
