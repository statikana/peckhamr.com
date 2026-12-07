import { loadCatalogSlice, loadMinorsPayload, loadProgramsPayload, subjectOfCode, type AssetsBindingLike } from './loader.ts';
import type {
	CourseData,
	DualPolicyNotice,
	DualProgramEvaluation,
	MinorsPayload,
	ProgramDefinition,
	RequirementRule,
	RuleProgress,
	SecondaryProgramDefinition
} from './types.ts';

function normalizeCode(code: string): string {
	return code.trim().toUpperCase().replace(/\s+/g, ' ');
}

export function parseNominalCredits(creditsText: string | undefined | null): number {
	if (!creditsText) return 3;
	const nums = [...creditsText.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
	if (nums.length === 0) return 3;
	// For variable credit ranges like "1-4" or "3-4", use the typical/upper bound capped reasonably
	if (nums.length >= 2) {
		return Math.min(nums[nums.length - 1], 4);
	}
	return nums[0];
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
			for (const xl of rec.cross_listed) {
				out.add(normalizeCode(xl));
			}
		}
	}
	return out;
}

function canonicalCreditKey(code: string, courses: Record<string, CourseData>): string {
	const norm = normalizeCode(code);
	const rec = courses[norm];
	if (!rec?.cross_listed?.length) return norm;
	const group = [norm, ...rec.cross_listed.map(normalizeCode)].sort();
	return group[0];
}

function collectProgramRuleCourses(prog: ProgramDefinition): Set<string> {
	const out = new Set<string>();
	for (const r of prog.requirement_rules ?? []) {
		for (const c of r.courses) out.add(normalizeCode(c));
	}
	for (const cat of prog.categories ?? []) {
		// Exclude generic electives buckets if the program has explicit rules
		if ((prog.requirement_rules?.length ?? 0) > 0 && /general_elec|flex_tech/i.test(cat.key)) {
			continue;
		}
		for (const c of cat.courses) out.add(normalizeCode(c));
	}
	return out;
}

function collectSecondaryRuleCourses(sec: SecondaryProgramDefinition): Set<string> {
	const out = new Set<string>();
	for (const r of sec.requirement_rules ?? []) {
		for (const c of r.courses) out.add(normalizeCode(c));
	}
	return out;
}

function evaluateRules(
	rules: RequirementRule[],
	completedExp: Set<string>,
	inProgressExp: Set<string>,
	plannedExp: Set<string>,
	courses: Record<string, CourseData>
): RuleProgress[] {
	const allProjected = new Set<string>([...completedExp, ...inProgressExp, ...plannedExp]);
	return rules.map((rule) => {
		const seenComp = new Set<string>();
		const seenIp = new Set<string>();
		const seenProj = new Set<string>();
		const compList: string[] = [];
		const ipList: string[] = [];
		let compCr = 0;
		let projCr = 0;

		for (const rawCode of rule.courses) {
			const code = normalizeCode(rawCode);
			const key = canonicalCreditKey(code, courses);
			const cr = parseNominalCredits(courses[code]?.credits);
			if (completedExp.has(code)) {
				if (!seenComp.has(key)) {
					seenComp.add(key);
					compList.push(code);
					compCr += cr;
				}
				if (!seenProj.has(key)) {
					seenProj.add(key);
					projCr += cr;
				}
			} else if (inProgressExp.has(code)) {
				if (!seenIp.has(key)) {
					seenIp.add(key);
					ipList.push(code);
				}
				if (!seenProj.has(key)) {
					seenProj.add(key);
					projCr += cr;
				}
			} else if (allProjected.has(code)) {
				if (!seenProj.has(key)) {
					seenProj.add(key);
					projCr += cr;
				}
			}
		}

		let satNow = false;
		let satProj = false;
		let statusText = '';
		const reqCount = rule.required_count ?? null;
		const reqCredits = rule.required_credits ?? null;

		if (rule.kind === 'required_all') {
			const target = rule.courses.length;
			satNow = compList.length >= target;
			satProj = seenProj.size >= target;
			statusText = `${compList.length}/${target} done${ipList.length ? ` (+${ipList.length} IP)` : ''}`;
		} else if (rule.kind === 'choose_n' || rule.kind === 'capstone') {
			const target = reqCount ?? 1;
			satNow = compList.length >= target;
			satProj = seenProj.size >= target;
			statusText = `${compList.length}/${target} courses${ipList.length ? ` (+${ipList.length} IP)` : ''}`;
		} else if (rule.kind === 'min_credits') {
			const target = reqCredits ?? 3;
			satNow = compCr >= target;
			satProj = projCr >= target;
			statusText = `${compCr}/${target} cr${projCr > compCr ? ` (${projCr} cr planned/IP)` : ''}`;
		}

		return {
			id: rule.id,
			label: rule.label,
			kind: rule.kind,
			completed_courses: compList,
			in_progress_courses: ipList,
			completed_credits: compCr,
			projected_credits: projCr,
			required_count: reqCount,
			required_credits: reqCredits,
			satisfied_now: satNow,
			satisfied_projected: satProj,
			status_text: statusText
		};
	});
}

function isLsaSchool(school: string): boolean {
	return /\bLSA\b|Literature, Science/i.test(school);
}

function isCoeSchool(school: string): boolean {
	return /\bCoE\b|Engineering/i.test(school);
}

/**
 * Pure synchronous evaluator given loaded primary ProgramDefinition, secondary program (Major OR Minor/Supplemental),
 * and catalog course map.
 */
export function evaluateDualProgram(params: {
	primary: ProgramDefinition;
	secondaryMajor?: ProgramDefinition | null;
	secondaryCredential?: SecondaryProgramDefinition | null;
	courses: Record<string, CourseData>;
	completed: string[];
	inProgress?: string[];
	planned?: string[];
}): DualProgramEvaluation {
	const { primary, secondaryMajor, secondaryCredential, courses } = params;
	if (!secondaryMajor && !secondaryCredential) {
		throw new Error('Must provide either secondaryMajor or secondaryCredential');
	}

	const completed = [...new Set(params.completed.map(normalizeCode).filter(Boolean))];
	const inProgress = [...new Set((params.inProgress ?? []).map(normalizeCode).filter(Boolean))];
	const planned = [...new Set((params.planned ?? []).map(normalizeCode).filter(Boolean))];

	const completedExp = expandWithCrossListings(completed, courses);
	const inProgressExp = expandWithCrossListings(inProgress, courses);
	const plannedExp = expandWithCrossListings(planned, courses);
	const activeStudentCourses = new Set<string>([...completed, ...inProgress, ...planned]);
	const activeStudentExp = new Set<string>([...completedExp, ...inProgressExp, ...plannedExp]);

	const primaryCourses = collectProgramRuleCourses(primary);
	const primaryExpanded = expandWithCrossListings(primaryCourses, courses);

	const secondaryType: 'major' | 'minor' | 'supplemental_studies' = secondaryMajor
		? 'major'
		: secondaryCredential!.kind;
	const secondaryKey = secondaryMajor ? secondaryMajor.key : secondaryCredential!.key;
	const secondaryName = secondaryMajor ? secondaryMajor.name : secondaryCredential!.name;
	const secondarySchool = secondaryMajor ? secondaryMajor.school : secondaryCredential!.school;
	const secondaryMinCredits = secondaryMajor
		? secondaryMajor.total_credits
		: secondaryCredential!.min_credits;
	const secondaryRulesDef: RequirementRule[] = secondaryMajor
		? (secondaryMajor.requirement_rules ?? [])
		: secondaryCredential!.requirement_rules;
	const secondaryPrereqs = secondaryCredential?.prerequisites ?? [];
	const secondaryCourses = secondaryMajor
		? collectProgramRuleCourses(secondaryMajor)
		: collectSecondaryRuleCourses(secondaryCredential!);

	const ruleProgress = evaluateRules(
		secondaryRulesDef,
		completedExp,
		inProgressExp,
		plannedExp,
		courses
	);

	// Overlapping courses between primary requirements and secondary requirements
	const overlappingCourses: string[] = [];
	const seenOverlap = new Set<string>();
	for (const sc of secondaryCourses) {
		if (primaryExpanded.has(sc)) {
			const key = canonicalCreditKey(sc, courses);
			if (!seenOverlap.has(key)) {
				seenOverlap.add(key);
				overlappingCourses.push(sc);
			}
		}
	}
	overlappingCourses.sort();

	// Active shared courses (courses student has taken / is taking / plans to take that overlap)
	const activeSharedCourses: string[] = [];
	const seenActiveShared = new Set<string>();
	for (const sc of overlappingCourses) {
		if (activeStudentExp.has(sc)) {
			const key = canonicalCreditKey(sc, courses);
			if (!seenActiveShared.has(key)) {
				seenActiveShared.add(key);
				activeSharedCourses.push(sc);
			}
		}
	}

	// Shared prerequisites
	const sharedPrerequisites: string[] = [];
	for (const p of secondaryPrereqs.map(normalizeCode)) {
		if (primaryExpanded.has(p)) {
			sharedPrerequisites.push(p);
		}
	}

	// Credits earned / IP / planned toward secondary program (deduped by cross-listing)
	let compCredits = 0;
	let ipCredits = 0;
	let planCredits = 0;
	const countedKeys = new Set<string>();
	for (const sc of secondaryCourses) {
		const key = canonicalCreditKey(sc, courses);
		if (countedKeys.has(key)) continue;
		const cr = parseNominalCredits(courses[sc]?.credits);
		if (completedExp.has(sc)) {
			countedKeys.add(key);
			compCredits += cr;
		} else if (inProgressExp.has(sc)) {
			countedKeys.add(key);
			ipCredits += cr;
		} else if (plannedExp.has(sc)) {
			countedKeys.add(key);
			planCredits += cr;
		}
	}

	// Additional courses still needed specifically for unsatisfied secondary rules
	const additionalNeeded: string[] = [];
	const seenAdditional = new Set<string>();
	for (let i = 0; i < secondaryRulesDef.length; i++) {
		const rule = secondaryRulesDef[i];
		const rp = ruleProgress[i];
		if (rp.satisfied_projected) continue;

		if (rule.kind === 'required_all') {
			for (const raw of rule.courses) {
				const c = normalizeCode(raw);
				if (!activeStudentExp.has(c) && !seenAdditional.has(canonicalCreditKey(c, courses))) {
					seenAdditional.add(canonicalCreditKey(c, courses));
					additionalNeeded.push(c);
				}
			}
		} else {
			// Recommend the minimum remaining slots, prioritizing courses NOT already taken
			const neededSlots =
				rule.kind === 'min_credits'
					? Math.max(1, Math.ceil(((rule.required_credits ?? 3) - rp.projected_credits) / 3))
					: Math.max(1, (rule.required_count ?? 1) - (rp.completed_courses.length + rp.in_progress_courses.length));
			let picked = 0;
			for (const raw of rule.courses) {
				if (picked >= neededSlots) break;
				const c = normalizeCode(raw);
				const key = canonicalCreditKey(c, courses);
				if (!activeStudentExp.has(c) && !seenAdditional.has(key)) {
					seenAdditional.add(key);
					additionalNeeded.push(c);
					picked++;
				}
			}
		}
	}

	const estimatedExtraCredits = additionalNeeded.reduce(
		(acc, c) => acc + parseNominalCredits(courses[c]?.credits),
		0
	);

	// -------------------------------------------------------------------------
	// Official U-M Double-Counting & Eligibility Policy Checks
	// -------------------------------------------------------------------------
	const policies: DualPolicyNotice[] = [];
	let maxSharedAllowed: number | null = secondaryCredential?.max_shared_with_major ?? null;

	// 1. Same major check
	if (secondaryMajor && primary.key === secondaryMajor.key) {
		policies.push({
			severity: 'error',
			code: 'same_major',
			title: 'Duplicate Primary & Secondary Major',
			detail: 'Select a different second major, minor, or supplemental studies program to analyze overlap and double-counting rules.'
		});
	}

	// 2. Explicit U-M prohibited combinations
	if (secondaryCredential && secondaryCredential.excluded_majors.includes(primary.key)) {
		policies.push({
			severity: 'error',
			code: 'prohibited_minor',
			title: `${secondaryName} is not open to ${primary.name} majors`,
			detail: `Per official U-M policy (${secondaryCredential.official_source}), students majoring in ${primary.name} cannot declare the ${secondaryName}.`
		});
	}

	if (secondaryMajor) {
		const pair = [primary.key, secondaryMajor.key].sort().join('+');
		if (pair === 'cs_eng+ds_eng' || pair === 'cs_lsa+ds_lsa' || pair === 'cs_eng+ds_lsa' || pair === 'cs_lsa+ds_eng') {
			policies.push({
				severity: 'error',
				code: 'prohibited_cs_ds_dual',
				title: 'CS & Data Science Dual Major Prohibited',
				detail: 'Per U-M CSE & Statistics policy, students may not declare a dual major in Computer Science and Data Science due to excessive curriculum overlap.'
			});
		} else if (pair === 'cs_eng+cs_lsa' || pair === 'ds_eng+ds_lsa') {
			policies.push({
				severity: 'error',
				code: 'prohibited_same_discipline_cross_college',
				title: 'Same Discipline Across CoE & LSA Not Permitted',
				detail: 'You cannot earn both the Engineering (B.S.E.) and LSA (B.S.) degrees in the same discipline.'
			});
		} else if (pair === 'ce+cs_eng' || pair === 'ce+cs_lsa') {
			policies.push({
				severity: 'warning',
				code: 'ce_cs_high_overlap',
				title: 'High Overlap Between CE and CS',
				detail: 'CoE requires at least 14 distinct non-overlapping credits (142 total credits minimum) for a dual B.S.E. Check ECE & CSE advising for CE + CS dual degree restrictions on shared EECS core/electives.'
			});
		}

		// Dual degree credit rules
		if (isCoeSchool(primary.school) && isCoeSchool(secondaryMajor.school) && primary.key !== secondaryMajor.key) {
			policies.push({
				severity: 'info',
				code: 'coe_dual_bse',
				title: 'CoE Dual B.S.E. Policy (>=142 Credits)',
				detail: 'Earning two B.S.E. degrees within the College of Engineering requires completing all requirements for both majors plus at least 14 additional credits beyond 128 (minimum 142 credits total).'
			});
		} else if (primary.school !== secondaryMajor.school) {
			policies.push({
				severity: 'info',
				code: 'mddp_dual_degree',
				title: 'Multiple Dependent Degree Program (MDDP)',
				detail: `Combining ${primary.school} (${primary.name}) with ${secondaryMajor.school} (${secondaryMajor.name}) requires an MDDP dual-degree petition across both schools (typically >=150 total credits, distinct capstone/distribution rules).`
			});
		} else if (isLsaSchool(primary.school) && isLsaSchool(secondaryMajor.school) && primary.key !== secondaryMajor.key) {
			policies.push({
				severity: 'info',
				code: 'lsa_double_major',
				title: 'LSA Double Major Overlap Policy',
				detail: 'LSA allows double majors within 120 credits, but at least 14–20 credits of upper-level coursework in each major typically must remain distinct from the other major.'
			});
		}
	}

	// 3. Double-counting cap checks for Minors & CoE Supplemental Studies
	if (secondaryCredential) {
		// LSA Math minor exemption for CoE home unit
		if (secondaryCredential.key === 'math_minor' && isCoeSchool(primary.school)) {
			maxSharedAllowed = null;
			policies.push({
				severity: 'info',
				code: 'math_minor_coe_overlap',
				title: 'CoE Home-Unit Overlap Exception for Math Minor',
				detail: 'LSA Math states its 1-course major/minor overlap cap applies to LSA home-unit students; CoE students can overlap CoE math requirements (e.g., MATH 215/216/214) toward the Math minor, subject to CoE technical elective rules and >=9 in-residence U-M Math credits.'
			});
		} else if (secondaryCredential.kind === 'supplemental_studies') {
			maxSharedAllowed = 1;
			if (activeSharedCourses.length > 1) {
				policies.push({
					severity: 'warning',
					code: 'supp_double_count_exceeded',
					title: `CoE Supplemental Studies Overlap Cap Exceeded (${activeSharedCourses.length}/1)`,
					detail: `CoE policy permits at most 1 course to be shared between departmental major requirements and a Supplemental Studies program. Currently overlapping: ${activeSharedCourses.join(', ')}.`,
					affected_courses: activeSharedCourses
				});
			} else {
				policies.push({
					severity: 'info',
					code: 'supp_double_count_rule',
					title: 'CoE Supplemental Studies Rules (Max 1 Shared with Major, 0 with Minor)',
					detail: 'At most 1 course may double-count with major requirements, 0 courses may double-count with an academic minor, and AP/Pass-Fail credits cannot fulfill Supplemental Studies.'
				});
			}
		} else if (maxSharedAllowed !== null) {
			if (activeSharedCourses.length > maxSharedAllowed) {
				policies.push({
					severity: 'warning',
					code: 'minor_double_count_exceeded',
					title: `Minor Double-Counting Cap Exceeded (${activeSharedCourses.length}/${maxSharedAllowed})`,
					detail: `Standard U-M / LSA policy allows at most ${maxSharedAllowed} course to double-count between major requirements and the ${secondaryName}. Overlapping active courses: ${activeSharedCourses.join(', ')}. Plan replacement elective(s) for one of the credentials.`,
					affected_courses: activeSharedCourses
				});
			} else if (overlappingCourses.length > maxSharedAllowed) {
				policies.push({
					severity: 'info',
					code: 'minor_double_count_budget',
					title: `Double-Counting Cap: Max ${maxSharedAllowed} Shared Course`,
					detail: `${overlappingCourses.length} catalog courses appear in both programs (${overlappingCourses.slice(0, 6).join(', ')}${overlappingCourses.length > 6 ? '...' : ''}), but at most ${maxSharedAllowed} may count toward both major & minor requirements.`
				});
			}
		}

		// Program-specific verified rules
		if (secondaryCredential.key === 'ai_smart_cities_minor') {
			const restricted = ['CEE 375', 'CEE 450', 'CEE 567'].filter(
				(c) => activeStudentExp.has(c) && primaryExpanded.has(c)
			);
			if (restricted.length > 1) {
				policies.push({
					severity: 'warning',
					code: 'aisc_restricted_overlap',
					title: 'AI & Smart Cities Double-Count Restriction',
					detail: `At most 1 of CEE 375, CEE 450, and CEE 567 may count toward both your major and this minor (currently sharing: ${restricted.join(', ')}).`,
					affected_courses: restricted
				});
			}
		}

		if (secondaryCredential.key === 'fphss_supp') {
			let sphCredits = 0;
			let totalFphssCredits = 0;
			const seenFphss = new Set<string>();
			for (const sc of secondaryCourses) {
				if (!activeStudentExp.has(sc)) continue;
				const key = canonicalCreditKey(sc, courses);
				if (seenFphss.has(key)) continue;
				seenFphss.add(key);
				const cr = parseNominalCredits(courses[sc]?.credits);
				totalFphssCredits += cr;
				const subj = subjectOfCode(sc);
				if (subj === 'PUBHLTH' || subj === 'BIOSTAT') sphCredits += cr;
			}
			if (totalFphssCredits >= 7 && sphCredits < 7) {
				policies.push({
					severity: 'warning',
					code: 'fphss_sph_credit_min',
					title: `FPHSS Requires >=7 SPH Credits (Currently ${sphCredits} cr)`,
					detail: 'At least 7 of the 10 FPHSS credits must be School of Public Health (PUBHLTH / BIOSTAT) courses; at most 3 credits may be outside SPH.'
				});
			}
		}

		if (secondaryCredential.key === 'math_minor') {
			const areas: Array<{ label: string; courses: string[] }> = [
				{ label: 'Multivariable Calculus', courses: ['MATH 205', 'MATH 215', 'MATH 285'] },
				{ label: 'Linear Algebra', courses: ['MATH 214', 'MATH 217', 'MATH 417', 'MATH 419'] },
				{ label: 'Differential Equations', courses: ['MATH 216', 'MATH 286', 'MATH 316'] }
			];
			for (const area of areas) {
				const takenInArea = area.courses.filter((c) => activeStudentCourses.has(c));
				if (takenInArea.length > 1) {
					policies.push({
						severity: 'warning',
						code: 'math_minor_area_limit',
						title: `Math Minor Area Limit (${area.label})`,
						detail: `Only 1 course from ${area.label} may count toward the Math minor (you have ${takenInArea.join(' & ')}).`,
						affected_courses: takenInArea
					});
				}
			}
		}

		if (secondaryCredential.key === 'business_minor' && !activeStudentExp.has('ECON 101')) {
			policies.push({
				severity: 'info',
				code: 'business_minor_econ101',
				title: 'Co-Requisite Reminder: ECON 101',
				detail: 'The Ross Minor in Business requires ECON 101 (Microeconomics) to be completed by graduation.'
			});
		}
	}

	return {
		primary_key: primary.key,
		primary_name: primary.name,
		secondary_type: secondaryType,
		secondary_key: secondaryKey,
		secondary_name: secondaryName,
		secondary_school: secondarySchool,
		secondary_min_credits: secondaryMinCredits,
		secondary_completed_credits: compCredits,
		secondary_in_progress_credits: ipCredits,
		secondary_planned_credits: planCredits,
		secondary_rules: ruleProgress,
		overlapping_courses: overlappingCourses,
		active_shared_courses: activeSharedCourses,
		shared_prerequisites: sharedPrerequisites,
		additional_courses_needed: additionalNeeded,
		estimated_extra_credits: estimatedExtraCredits,
		max_shared_allowed: maxSharedAllowed,
		policies
	};
}

export async function getSecondaryCatalogAsync(
	assets?: AssetsBindingLike | null
): Promise<MinorsPayload> {
	return loadMinorsPayload(assets);
}

export async function evaluateDualProgramAsync(params: {
	primaryKey: string;
	secondaryType: 'major' | 'minor' | 'supplemental_studies';
	secondaryKey: string;
	completed: string[];
	inProgress?: string[];
	planned?: string[];
	assets?: AssetsBindingLike | null;
}): Promise<DualProgramEvaluation> {
	const [progsPayload, minorsPayload] = await Promise.all([
		loadProgramsPayload(params.assets),
		loadMinorsPayload(params.assets)
	]);
	const primary =
		progsPayload.programs.find((p) => p.key === params.primaryKey.toLowerCase()) ??
		progsPayload.programs[0];

	let secondaryMajor: ProgramDefinition | null = null;
	let secondaryCredential: SecondaryProgramDefinition | null = null;
	const seedCodes: string[] = [...params.completed, ...(params.inProgress ?? []), ...(params.planned ?? [])];

	if (params.secondaryType === 'major') {
		secondaryMajor =
			progsPayload.programs.find((p) => p.key === params.secondaryKey.toLowerCase()) ?? null;
		if (!secondaryMajor) throw new Error(`Unknown secondary major "${params.secondaryKey}"`);
		for (const r of secondaryMajor.requirement_rules ?? []) seedCodes.push(...r.courses);
		for (const cat of secondaryMajor.categories ?? []) seedCodes.push(...cat.courses);
	} else {
		secondaryCredential =
			minorsPayload.programs.find((m) => m.key === params.secondaryKey.toLowerCase()) ?? null;
		if (!secondaryCredential) {
			throw new Error(`Unknown secondary program "${params.secondaryKey}"`);
		}
		seedCodes.push(...secondaryCredential.prerequisites);
		for (const r of secondaryCredential.requirement_rules) seedCodes.push(...r.courses);
	}

	const slice = await loadCatalogSlice({
		programKey: primary.key,
		seedCodes,
		assets: params.assets
	});

	return evaluateDualProgram({
		primary,
		secondaryMajor,
		secondaryCredential,
		courses: slice.courses,
		completed: params.completed,
		inProgress: params.inProgress,
		planned: params.planned
	});
}
