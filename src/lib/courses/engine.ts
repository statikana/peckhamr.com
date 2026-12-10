import {
	loadCatalogIndex,
	loadCatalogSlice,
	loadProgramsPayload,
	loadSubjectShard,
	subjectOfCode,
	type AssetsBindingLike
} from './loader.ts';
import type {
	AtlasStats,
	BootstrapResponse,
	CatalogBundle,
	CategoryProgress,
	CompactCourseIndexEntry,
	CourseData,
	CourseNecessity,
	CourseProgress,
	CourseProvenance,
	CourseReason,
	CourseUnlocksBreakdown,
	CustomPrereqLink,
	DegreeProgressReport,
	EligibleNextCourse,
	FlowchartDirection,
	FlowchartRequest,
	FlowchartResponse,
	GraphEdge,
	GraphJson,
	GraphJunctionNode,
	GraphNode,
	GraphSubgraph,
	ImportanceFactor,
	ImportanceScore,
	ImportanceTier,
	PrereqExpr,
	ProgramDefinition,
	RequirementRule,
	RuleProgress,
	TrackSummary,
	UnlockEntry
} from './types.ts';

const CODE_RE = /^\s*([A-Za-z]+)\s*-?\s*(\d{3}[A-Za-z]?)\s*$/;

export function normalizeCourseCode(code: string): string {
	const m = CODE_RE.exec(code);
	if (!m) return code.trim().toUpperCase().replace(/\s+/g, ' ');
	return `${m[1].toUpperCase()} ${m[2].toUpperCase()}`;
}

export function sanitizeNodeId(code: string): string {
	return code.trim().replace(/[^A-Za-z0-9_]/g, '_');
}

export function getPrograms(bundle: CatalogBundle): ProgramDefinition[] {
	if (bundle.programs && bundle.programs.length > 0) {
		return bundle.programs;
	}
	return [
		{
			key: bundle.program.key ?? 'ce',
			name: bundle.program.name,
			school: bundle.program.school ?? 'College of Engineering',
			institution: bundle.program.institution,
			total_credits: bundle.program.total_credits,
			capstone_badge: bundle.program.capstone_badge ?? '★ MDE',
			categories: bundle.categories,
			mde_courses: bundle.mde_courses,
			tracks: bundle.tracks,
			requirement_rules: bundle.requirement_rules ?? []
		}
	];
}

export function resolveProgram(
	programKey: string | null | undefined,
	bundle: CatalogBundle
): ProgramDefinition {
	const list = getPrograms(bundle);
	if (!programKey) {
		const defKey = bundle.default_program ?? 'ce';
		return list.find((p) => p.key === defKey) ?? list[0];
	}
	const key = programKey.trim().toLowerCase();
	const found = list.find((p) => p.key === key);
	if (!found) {
		throw new Error(`Unknown program "${programKey}"`);
	}
	return found;
}

/**
 * Lightweight parser for UMich Atlas / Catalog prerequisite strings (e.g.
 * "[(EECS 203 or MATH 465) and EECS 280; (C or better)]") so user-imported
 * Atlas #course-props-data for non-CoE subjects hydrates into live graph edges.
 */
export function parsePrereqRawToExpr(raw: string): PrereqExpr | null {
	if (!raw || /^\s*(none|no\s+prerequisites?)\s*\.?\s*$/i.test(raw)) return null;
	let text = raw
		.replace(/\[/g, '(')
		.replace(/\]/g, ')')
		.replace(/\b(no\s+credit\s+granted|not\s+open\s+to|fewer\s+than\s+two|minimum\s+grade|no\s+op\/f|enrollment\s+in)[^;.)]*/gi, ' ')
		.replace(/\b(preceded\s+or\s+accompanied\s+by|accompanied\s+by|co-?req(?:uisite)?)\s*:?/gi, ' COREQ ')
		.replace(/\bor(\d{3})\b/gi, 'or $1');

	// Tokenize into LPAREN, RPAREN, AND, OR, COREQ, COURSE
	type Tok = { kind: 'lp' | 'rp' | 'and' | 'or' | 'coreq' | 'course'; val: string };
	const tokens: Tok[] = [];
	let lastSubj = '';
	const re = /(\(|\)|;|,|\band\b|\bor\b|\bCOREQ\b|\b([A-Z]{2,8})\s*-?\s*(\d{3}[A-Z]?)\b|\b(\d{3}[A-Z]?)\b)/gi;
	let m: RegExpExecArray | null;
	while ((m = re.exec(text)) !== null) {
		const full = m[0];
		const low = full.toLowerCase();
		if (full === '(') tokens.push({ kind: 'lp', val: '(' });
		else if (full === ')') tokens.push({ kind: 'rp', val: ')' });
		else if (low === 'and' || full === ';' || full === ',') tokens.push({ kind: 'and', val: 'AND' });
		else if (low === 'or') tokens.push({ kind: 'or', val: 'OR' });
		else if (low === 'coreq') tokens.push({ kind: 'coreq', val: 'COREQ' });
		else if (m[2] && m[3]) {
			const subj = m[2].toUpperCase();
			if (!['AND', 'OR', 'FOR', 'THE', 'WITH', 'FROM', 'COREQ'].includes(subj)) {
				lastSubj = subj;
				tokens.push({ kind: 'course', val: `${subj} ${m[3].toUpperCase()}` });
			}
		} else if (m[4] && lastSubj) {
			tokens.push({ kind: 'course', val: `${lastSubj} ${m[4].toUpperCase()}` });
		}
	}

	if (!tokens.some((t) => t.kind === 'course')) return null;

	let idx = 0;
	let coreqActive = false;

	const parseOr = (): PrereqExpr | null => {
		const parts: PrereqExpr[] = [];
		const first = parseAnd();
		if (first) parts.push(first);
		while (idx < tokens.length && tokens[idx].kind === 'or') {
			idx++;
			const next = parseAnd();
			if (next) parts.push(next);
		}
		if (parts.length === 0) return null;
		return parts.length === 1 ? parts[0] : { type: 'or', children: parts };
	};

	const parseAnd = (): PrereqExpr | null => {
		const parts: PrereqExpr[] = [];
		const first = parseAtom();
		if (first) parts.push(first);
		while (idx < tokens.length && tokens[idx].kind === 'and') {
			idx++;
			if (idx < tokens.length && (tokens[idx].kind === 'or' || tokens[idx].kind === 'rp')) {
				break;
			}
			const next = parseAtom();
			if (next) parts.push(next);
		}
		if (parts.length === 0) return null;
		return parts.length === 1 ? parts[0] : { type: 'and', children: parts };
	};

	const parseAtom = (): PrereqExpr | null => {
		let localCoreq = coreqActive;
		while (idx < tokens.length && (tokens[idx].kind === 'coreq' || tokens[idx].kind === 'and')) {
			if (tokens[idx].kind === 'coreq') localCoreq = true;
			idx++;
		}
		if (idx >= tokens.length) return null;
		const tok = tokens[idx];
		if (tok.kind === 'lp') {
			idx++;
			const prev = coreqActive;
			coreqActive = localCoreq;
			const inner = parseOr();
			coreqActive = prev;
			if (idx < tokens.length && tokens[idx].kind === 'rp') idx++;
			return inner;
		}
		if (tok.kind === 'course') {
			idx++;
			return { type: 'course', code: tok.val, coreq: localCoreq };
		}
		return null;
	};

	return parseOr();
}

function projectCourseForProgram(
	raw: CourseData,
	prog: ProgramDefinition,
	customLinks?: CustomPrereqLink[],
	atlasOverride?: AtlasStats | null
): CourseData {
	const cat = prog.categories.find((c) => c.courses.includes(raw.code)) ?? null;
	const isMde = prog.mde_courses.includes(raw.code);
	let styleClass = 'otherCourse';
	if (isMde) styleClass = 'mde';
	else if (cat) styleClass = cat.style_class;

	let title = raw.title;
	let credits = raw.credits;
	let description = raw.description;
	let enforcedRaw = raw.enforced_raw;
	let advisoryRaw = raw.advisory_raw;
	let enforced = raw.enforced;
	let advisory = raw.advisory;
	let enforcedText = raw.enforced_text;
	let advisoryText = raw.advisory_text;

	if (atlasOverride) {
		if (!title && atlasOverride.title) title = atlasOverride.title;
		if (!credits && atlasOverride.credits) credits = atlasOverride.credits;
		if (!description && atlasOverride.description) description = atlasOverride.description;
		if (!enforced && atlasOverride.enforced_raw) {
			enforcedRaw = atlasOverride.enforced_raw;
			enforced = parsePrereqRawToExpr(atlasOverride.enforced_raw);
			enforcedText = formatExprHuman(enforced);
		}
		if (!advisory && atlasOverride.advisory_raw) {
			advisoryRaw = atlasOverride.advisory_raw;
			advisory = parsePrereqRawToExpr(atlasOverride.advisory_raw);
			advisoryText = formatExprHuman(advisory);
		}
	}

	if (customLinks && customLinks.length > 0) {
		const extraEnf: PrereqExpr[] = customLinks
			.filter((l) => l.kind === 'enforced')
			.map((l) => ({ type: 'course', code: normalizeCourseCode(l.code), coreq: Boolean(l.coreq) }));
		const extraAdv: PrereqExpr[] = customLinks
			.filter((l) => l.kind === 'advisory')
			.map((l) => ({ type: 'course', code: normalizeCourseCode(l.code), coreq: Boolean(l.coreq) }));

		if (extraEnf.length > 0) {
			enforced = combineAnd(enforced, extraEnf);
			enforcedText = formatExprHuman(enforced);
		}
		if (extraAdv.length > 0) {
			advisory = combineAnd(advisory, extraAdv);
			advisoryText = formatExprHuman(advisory);
		}
	}

	return {
		...raw,
		title,
		credits,
		description,
		enforced_raw: enforcedRaw,
		advisory_raw: advisoryRaw,
		category_key: cat ? cat.key : null,
		category_label: cat ? cat.label : null,
		style_class: styleClass,
		is_mde: isMde,
		enforced,
		advisory,
		enforced_text: enforcedText,
		advisory_text: advisoryText
	};
}

function combineAnd(base: PrereqExpr | null, extras: PrereqExpr[]): PrereqExpr | null {
	const items: PrereqExpr[] = [];
	if (base) {
		if (base.type === 'and') items.push(...base.children);
		else items.push(base);
	}
	for (const ex of extras) {
		items.push(ex);
	}
	if (items.length === 0) return null;
	return items.length === 1 ? items[0] : { type: 'and', children: items };
}

function formatExprHuman(expr: PrereqExpr | null): string {
	if (!expr) return '';
	if (expr.type === 'course') {
		return expr.coreq ? `${expr.code} (co-req)` : expr.code;
	}
	if (expr.type === 'and') {
		return expr.children
			.map((c) => (c.type === 'or' ? `(${formatExprHuman(c)})` : formatExprHuman(c)))
			.join(' AND ');
	}
	return expr.children
		.map((c) => (c.type === 'and' ? `(${formatExprHuman(c)})` : formatExprHuman(c)))
		.join(' OR ');
}

function referencedCourses(expr: PrereqExpr | null, out = new Set<string>()): Set<string> {
	if (!expr) return out;
	if (expr.type === 'course') {
		out.add(expr.code);
		return out;
	}
	for (const ch of expr.children) {
		referencedCourses(ch, out);
	}
	return out;
}

function isSubset(subset: Set<string>, superset: Set<string>): boolean {
	for (const item of subset) {
		if (!superset.has(item)) return false;
	}
	return true;
}

function narrowPreferredOr(
	expr: PrereqExpr | null,
	preferredScope: Set<string> | null,
	majorScope: Set<string> | null = null,
	userActiveSet: Set<string> | null = null
): PrereqExpr | null {
	if (!expr || (!preferredScope && !majorScope)) return expr;
	if (expr.type === 'course') return expr;
	if (expr.type === 'and') {
		const children = expr.children
			.map((ch) => narrowPreferredOr(ch, preferredScope, majorScope, userActiveSet))
			.filter((x): x is PrereqExpr => x !== null);
		if (children.length === 0) return null;
		return children.length === 1 ? children[0] : { type: 'and', children };
	}
	let children = expr.children
		.map((ch) => narrowPreferredOr(ch, preferredScope, majorScope, userActiveSet))
		.filter((x): x is PrereqExpr => x !== null);
	if (majorScope && majorScope.size > 0 && children.length >= 2) {
		const inMajorOrTaken = children.filter((ch) => {
			const refs = referencedCourses(ch);
			return (
				isSubset(refs, majorScope) ||
				(userActiveSet !== null && userActiveSet.size > 0 && isSubset(refs, userActiveSet))
			);
		});
		if (inMajorOrTaken.length > 0 && inMajorOrTaken.length < children.length) {
			children = inMajorOrTaken;
		}
	}
	if (preferredScope && children.length >= 4) {
		const pref = children.filter((ch) => isSubset(referencedCourses(ch), preferredScope));
		if (pref.length > 0) {
			children = pref;
		}
	}
	if (children.length === 0) return null;
	return children.length === 1 ? children[0] : { type: 'or', children };
}

function getCourse(
	bundle: CatalogBundle,
	prog: ProgramDefinition,
	code: string,
	customPrereqs?: Record<string, CustomPrereqLink[]>,
	atlasOverrides?: Record<string, AtlasStats>
): CourseData {
	const norm = normalizeCourseCode(code);
	const base = bundle.courses[norm] ?? {
		code: norm,
		title: '',
		credits: '',
		school: '',
		description: '',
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
	return projectCourseForProgram(base, prog, customPrereqs?.[norm], atlasOverrides?.[norm]);
}

function parseCreditNum(credits: string): number {
	if (!credits) return 0;
	const n = parseFloat(credits.split('-')[0].trim());
	return Number.isFinite(n) ? n : 0;
}

interface EvalResult {
	strictOk: boolean;
	coreqOk: boolean;
	neededCoreqs: string[];
	missing: string;
}

function evalExpr(
	expr: PrereqExpr | null,
	completed: Set<string>,
	inProgress: Set<string>
): EvalResult {
	if (!expr) {
		return { strictOk: true, coreqOk: true, neededCoreqs: [], missing: '' };
	}
	if (expr.type === 'course') {
		if (completed.has(expr.code)) {
			return { strictOk: true, coreqOk: true, neededCoreqs: [], missing: '' };
		}
		if (expr.coreq) {
			if (inProgress.has(expr.code)) {
				return { strictOk: true, coreqOk: true, neededCoreqs: [], missing: '' };
			}
			return {
				strictOk: false,
				coreqOk: true,
				neededCoreqs: [expr.code],
				missing: `${expr.code} (co-req)`
			};
		}
		return { strictOk: false, coreqOk: false, neededCoreqs: [], missing: expr.code };
	}
	if (expr.type === 'and') {
		let strictOk = true;
		let coreqOk = true;
		const needed: string[] = [];
		const missingParts: string[] = [];
		for (const ch of expr.children) {
			const res = evalExpr(ch, completed, inProgress);
			strictOk = strictOk && res.strictOk;
			coreqOk = coreqOk && res.coreqOk;
			for (const c of res.neededCoreqs) {
				if (!needed.includes(c)) needed.push(c);
			}
			if (!res.strictOk && res.missing) {
				missingParts.push(ch.type === 'or' ? `(${res.missing})` : res.missing);
			}
		}
		return { strictOk, coreqOk, neededCoreqs: needed, missing: missingParts.join(' AND ') };
	}
	const results = expr.children.map((ch) => evalExpr(ch, completed, inProgress));
	if (results.some((r) => r.strictOk)) {
		return { strictOk: true, coreqOk: true, neededCoreqs: [], missing: '' };
	}
	const coreqBranches = results.filter((r) => r.coreqOk);
	if (coreqBranches.length > 0) {
		coreqBranches.sort((a, b) => a.neededCoreqs.length - b.neededCoreqs.length);
		const best = coreqBranches[0];
		return {
			strictOk: false,
			coreqOk: true,
			neededCoreqs: best.neededCoreqs,
			missing: best.missing
		};
	}
	return {
		strictOk: false,
		coreqOk: false,
		neededCoreqs: [],
		missing: results
			.map((r) => r.missing)
			.filter(Boolean)
			.join(' OR ')
	};
}

function expandWithCrossListings(codes: Set<string>, bundle: CatalogBundle): Set<string> {
	const expanded = new Set<string>(codes);
	for (const c of codes) {
		const rec = bundle.courses[c];
		if (rec?.cross_listed) {
			for (const peer of rec.cross_listed) {
				expanded.add(normalizeCourseCode(peer));
			}
		}
	}
	return expanded;
}

function dedupeCrossListed(
	candidates: string[],
	directSet: Set<string>,
	bundle: CatalogBundle
): string[] {
	// Prefer courses directly taken by the student before cross-listed aliases
	const ordered = [...candidates].sort((a, b) => {
		const da = directSet.has(a) ? 0 : 1;
		const db = directSet.has(b) ? 0 : 1;
		return da !== db ? da - db : a.localeCompare(b);
	});
	const kept: string[] = [];
	const covered = new Set<string>();
	for (const code of ordered) {
		if (covered.has(code)) continue;
		kept.push(code);
		covered.add(code);
		const rec = bundle.courses[code];
		if (rec?.cross_listed) {
			for (const peer of rec.cross_listed) {
				covered.add(normalizeCourseCode(peer));
			}
		}
	}
	return kept.sort();
}

export function evaluateProgress(
	completedList: string[],
	inProgressList: string[] = [],
	targetCodes: Set<string> | undefined,
	programKey: string | null | undefined,
	customPrereqs: Record<string, CustomPrereqLink[]> | undefined,
	bundle: CatalogBundle,
	atlasOverrides?: Record<string, AtlasStats>
): DegreeProgressReport {
	const prog = resolveProgram(programKey, bundle);
	const completed = new Set(completedList.map(normalizeCourseCode).filter(Boolean));
	const inProgress = new Set(
		inProgressList.map(normalizeCourseCode).filter((c) => Boolean(c) && !completed.has(c))
	);
	const effectiveCompleted = expandWithCrossListings(completed, bundle);
	const effectiveInProgress = new Set(
		[...expandWithCrossListings(inProgress, bundle)].filter((c) => !effectiveCompleted.has(c))
	);

	const evalSet = new Set<string>([...completed, ...inProgress]);
	for (const cat of prog.categories) {
		for (const c of cat.courses) evalSet.add(c);
	}
	if (targetCodes) {
		for (const c of targetCodes) evalSet.add(c);
	}

	const courses: Record<string, CourseProgress> = {};
	for (const code of [...evalSet].sort()) {
		if (effectiveCompleted.has(code)) {
			courses[code] = { code, status: 'completed', missing_enforced: '', needed_coreqs: [] };
			continue;
		}
		if (effectiveInProgress.has(code)) {
			courses[code] = { code, status: 'in_progress', missing_enforced: '', needed_coreqs: [] };
			continue;
		}
		const rec = getCourse(bundle, prog, code, customPrereqs, atlasOverrides);
		const res = evalExpr(rec.enforced, effectiveCompleted, effectiveInProgress);
		if (res.strictOk) {
			courses[code] = { code, status: 'eligible', missing_enforced: '', needed_coreqs: [] };
		} else if (res.coreqOk) {
			courses[code] = {
				code,
				status: 'eligible_with_coreq',
				missing_enforced: res.missing,
				needed_coreqs: res.neededCoreqs
			};
		} else {
			courses[code] = {
				code,
				status: 'locked',
				missing_enforced: res.missing,
				needed_coreqs: res.neededCoreqs
			};
		}
	}

	const creditsCompleted = [...completed].reduce(
		(acc, c) => acc + parseCreditNum(getCourse(bundle, prog, c, customPrereqs, atlasOverrides).credits),
		0
	);
	const creditsInProgress = [...inProgress].reduce(
		(acc, c) => acc + parseCreditNum(getCourse(bundle, prog, c, customPrereqs, atlasOverrides).credits),
		0
	);

	const mdeSet = new Set(prog.mde_courses);
	const mdeCompleted = dedupeCrossListed(
		[...mdeSet].filter((c) => effectiveCompleted.has(c)),
		completed,
		bundle
	);

	const categories: CategoryProgress[] = prog.categories.map((cat) => {
		const done = dedupeCrossListed(
			cat.courses.filter((c) => effectiveCompleted.has(c)),
			completed,
			bundle
		);
		const inProg = dedupeCrossListed(
			cat.courses.filter((c) => effectiveInProgress.has(c)),
			inProgress,
			bundle
		);
		const doneCr = done.reduce(
			(acc, c) => acc + parseCreditNum(getCourse(bundle, prog, c, customPrereqs, atlasOverrides).credits),
			0
		);
		let targetNote = '';
		if (cat.courses.includes('EECS 400') && cat.courses.includes('TCHNCLCM 496')) {
			const has400 = effectiveCompleted.has('EECS 400') || effectiveCompleted.has('EECS 496');
			const hasTc = effectiveCompleted.has('TCHNCLCM 496');
			targetNote = `MDE ${mdeCompleted.length}/1 · EECS 400 ${has400 ? '✓' : '○'} · TC 496 ${hasTc ? '✓' : '○'}`;
		} else if (cat.courses.includes('EECS 295') && cat.courses.includes('TCHNCLCM 497')) {
			const hasProf = effectiveCompleted.has('EECS 295') || effectiveCompleted.has('EECS 496');
			const hasTc = effectiveCompleted.has('TCHNCLCM 497');
			targetNote = `MDE ${mdeCompleted.length}/1 · EECS 295 ${hasProf ? '✓' : '○'} · TC 497 ${hasTc ? '✓' : '○'}`;
		} else if (typeof cat.required_courses === 'number') {
			targetNote = `${Math.min(done.length, cat.required_courses)}/${cat.required_courses} required`;
		} else if (typeof cat.required_credits === 'number') {
			targetNote = `${doneCr}/${cat.required_credits} cr`;
		} else {
			targetNote = `${done.length}/${cat.courses.length}`;
		}
		return {
			key: cat.key,
			label: cat.label,
			completed_courses: done,
			in_progress_courses: inProg,
			total_courses: cat.courses.length,
			completed_credits: doneCr,
			target_note: targetNote
		};
	});

	const coreElCat = prog.categories.find((c) => c.key === 'core_electives');
	const coreElDone = coreElCat
		? dedupeCrossListed(
				coreElCat.courses.filter((c) => effectiveCompleted.has(c)),
				completed,
				bundle
			).length
		: 0;
	const coreElReq = coreElCat?.required_courses ?? 2;
	const hasEecs400 = prog.categories.some((c) => c.courses.includes('EECS 400'));
	const hasEecs295 = prog.categories.some(
		(c) => c.courses.includes('EECS 295') && c.courses.includes('TCHNCLCM 497')
	);
	const seniorDesignReady = hasEecs400
		? mdeCompleted.length >= 1 &&
			(effectiveCompleted.has('EECS 400') || effectiveCompleted.has('EECS 496')) &&
			effectiveCompleted.has('TCHNCLCM 496')
		: hasEecs295
			? mdeCompleted.length >= 1 &&
				(effectiveCompleted.has('EECS 295') || effectiveCompleted.has('EECS 496')) &&
				effectiveCompleted.has('TCHNCLCM 497')
			: prog.mde_courses.length > 0 && mdeCompleted.length >= 1;

	const ruleProgress: RuleProgress[] = evaluateRuleProgress(
		prog,
		effectiveCompleted,
		effectiveInProgress,
		bundle,
		completed,
		inProgress
	);

	return {
		completed: [...completed].sort(),
		in_progress: [...inProgress].sort(),
		credits_completed: creditsCompleted,
		credits_in_progress: creditsInProgress,
		total_degree_credits: prog.total_credits,
		core_electives_completed: coreElDone,
		core_electives_required: coreElReq,
		mde_completed: mdeCompleted,
		senior_design_ready: seniorDesignReady,
		categories,
		rule_progress: ruleProgress,
		courses
	};
}

function getProgramRules(prog: ProgramDefinition): RequirementRule[] {
	if (prog.requirement_rules && prog.requirement_rules.length > 0) {
		return prog.requirement_rules;
	}
	return prog.categories.map((cat) => ({
		id: `cat_${cat.key}`,
		label: cat.label,
		kind:
			typeof cat.required_courses === 'number'
				? 'choose_n'
				: typeof cat.required_credits === 'number'
					? 'min_credits'
					: 'required_all',
		courses: cat.courses,
		required_count: cat.required_courses ?? null,
		required_credits: cat.required_credits ?? null,
		note: cat.label
	}));
}

function evaluateRuleProgress(
	prog: ProgramDefinition,
	completed: Set<string>,
	inProgress: Set<string>,
	bundle: CatalogBundle,
	directCompleted: Set<string> = completed,
	directInProgress: Set<string> = inProgress
): RuleProgress[] {
	const rules = getProgramRules(prog);
	return rules.map((rule) => {
		const done = dedupeCrossListed(
			rule.courses.filter((c) => completed.has(c)),
			directCompleted,
			bundle
		);
		const ip = dedupeCrossListed(
			rule.courses.filter((c) => inProgress.has(c)),
			directInProgress,
			bundle
		);
		const doneCr = done.reduce(
			(acc, c) => acc + parseCreditNum(getCourse(bundle, prog, c).credits),
			0
		);
		const ipCr = ip.reduce(
			(acc, c) => acc + parseCreditNum(getCourse(bundle, prog, c).credits),
			0
		);
		const projCr = doneCr + ipCr;
		const reqCount = rule.required_count ?? null;
		const reqCr = rule.required_credits ?? null;

		let satisfiedNow = false;
		let satisfiedProjected = false;
		let statusText = '';

		if (rule.kind === 'required_all') {
			const total = rule.courses.length;
			satisfiedNow = total > 0 && done.length >= total;
			satisfiedProjected = total > 0 && done.length + ip.length >= total;
			if (satisfiedNow) {
				statusText = `✓ ${done.length}/${total}`;
			} else if (ip.length > 0) {
				statusText = `${done.length}/${total} (+${ip.length} ◔)`;
			} else {
				statusText = `${done.length}/${total}`;
			}
		} else if (rule.kind === 'choose_n' || rule.kind === 'capstone') {
			const target = reqCount ?? 1;
			satisfiedNow = done.length >= target;
			satisfiedProjected = done.length + ip.length >= target;
			if (satisfiedNow) {
				const tag = target === 1 ? ` (${done[0]})` : '';
				statusText = `✓ ${Math.min(done.length, target)}/${target}${tag}`;
			} else if (satisfiedProjected) {
				const tag = target === 1 && ip.length > 0 ? ` (${ip[0]} ◔)` : ` (+${ip.length} ◔)`;
				statusText = `✓ ${target}/${target}${tag}`;
			} else if (ip.length > 0) {
				statusText = `${done.length}/${target} (+${ip.length} ◔)`;
			} else {
				statusText = `${done.length}/${target}${reqCr ? ` · ${reqCr} cr` : ''}`;
			}
		} else {
			const targetCr = reqCr ?? 0;
			satisfiedNow = targetCr > 0 && doneCr >= targetCr;
			satisfiedProjected = targetCr > 0 && projCr >= targetCr;
			if (satisfiedNow) {
				statusText = `✓ ${doneCr}/${targetCr} cr`;
			} else if (ipCr > 0) {
				statusText = `${doneCr}/${targetCr} cr (+${ipCr} ◔)`;
			} else {
				statusText = `${doneCr}/${targetCr} cr`;
			}
		}

		return {
			id: rule.id,
			label: rule.label,
			kind: rule.kind,
			completed_courses: done,
			in_progress_courses: ip,
			completed_credits: doneCr,
			projected_credits: projCr,
			required_count: reqCount,
			required_credits: reqCr,
			satisfied_now: satisfiedNow,
			satisfied_projected: satisfiedProjected,
			status_text: statusText
		};
	});
}

type DownstreamRole = 'enforced_required' | 'enforced_or_unsatisfied' | 'enforced_or_satisfied';

interface RoleAnalysis {
	role: DownstreamRole;
	coreq: boolean;
	satisfiedBy: string[];
}

function extractSatisfiedCourses(expr: PrereqExpr, done: Set<string>, out = new Set<string>()): Set<string> {
	if (expr.type === 'course') {
		if (done.has(expr.code)) out.add(expr.code);
		return out;
	}
	if (expr.type === 'and') {
		if (evalExpr(expr, done, new Set()).strictOk) {
			for (const ch of expr.children) extractSatisfiedCourses(ch, done, out);
		}
		return out;
	}
	for (const ch of expr.children) {
		if (evalExpr(ch, done, new Set()).strictOk) {
			extractSatisfiedCourses(ch, done, out);
		}
	}
	return out;
}

function analyzePrereqRole(
	expr: PrereqExpr | null,
	targetCode: string,
	projectedDone: Set<string>
): RoleAnalysis | null {
	if (!expr) return null;
	if (expr.type === 'course') {
		if (expr.code === targetCode) {
			return { role: 'enforced_required', coreq: expr.coreq, satisfiedBy: [] };
		}
		return null;
	}
	if (expr.type === 'and') {
		const rank = (r: DownstreamRole) =>
			r === 'enforced_required' ? 0 : r === 'enforced_or_unsatisfied' ? 1 : 2;
		let best: RoleAnalysis | null = null;
		for (const ch of expr.children) {
			const res = analyzePrereqRole(ch, targetCode, projectedDone);
			if (!res) continue;
			if (!best || rank(res.role) < rank(best.role)) {
				best = res;
			}
		}
		return best;
	}
	// OR node: check if any branch uses targetCode
	const matchingBranches: RoleAnalysis[] = [];
	const otherBranches: PrereqExpr[] = [];
	for (const ch of expr.children) {
		const res = analyzePrereqRole(ch, targetCode, projectedDone);
		if (res) matchingBranches.push(res);
		else otherBranches.push(ch);
	}
	if (matchingBranches.length === 0) return null;
	const coreq = matchingBranches.every((m) => m.coreq);
	const satCourses = new Set<string>();
	for (const other of otherBranches) {
		if (evalExpr(other, projectedDone, new Set()).strictOk) {
			extractSatisfiedCourses(other, projectedDone, satCourses);
		}
	}
	if (satCourses.size > 0) {
		return {
			role: 'enforced_or_satisfied',
			coreq,
			satisfiedBy: [...satCourses].sort()
		};
	}
	return { role: 'enforced_or_unsatisfied', coreq, satisfiedBy: [] };
}

const NECESSITY_ORDER: Record<CourseNecessity, number> = {
	strictly_required: 0,
	prereq_for_track: 1,
	requirement_pool: 2,
	senior_design_concurrent: 3,
	slot_satisfied: 4,
	advisory_only: 5
};

function necessityLabel(n: CourseNecessity, mode: FlowchartRequest['mode']): string {
	switch (n) {
		case 'strictly_required':
			return 'Strictly Required';
		case 'prereq_for_track':
			return mode === 'track' ? 'Needed for Track' : 'Required Prerequisite';
		case 'requirement_pool':
			return 'Fills Requirement';
		case 'senior_design_concurrent':
			return 'Senior Design Block';
		case 'slot_satisfied':
			return 'Slot Already Satisfied';
		case 'advisory_only':
			return 'Advisory / Optional';
	}
}

function collectUnsatisfiedRefs(
	expr: PrereqExpr | null,
	projectedDone: Set<string>,
	out = new Set<string>()
): Set<string> {
	if (!expr) return out;
	if (evalExpr(expr, projectedDone, new Set()).strictOk) {
		return out;
	}
	if (expr.type === 'course') {
		out.add(expr.code);
		return out;
	}
	for (const ch of expr.children) {
		collectUnsatisfiedRefs(ch, projectedDone, out);
	}
	return out;
}

function computeNeededPrereqChain(
	seeds: string[],
	fullEnforcedMap: Map<string, PrereqExpr | null>,
	projectedDone: Set<string>
): Set<string> {
	const needed = new Set<string>();
	const queue: string[] = [];
	for (const s of seeds) {
		if (!projectedDone.has(s)) {
			needed.add(s);
			queue.push(s);
		}
	}
	while (queue.length > 0) {
		const cur = queue.shift()!;
		const enf = fullEnforcedMap.get(cur) ?? null;
		const refs = collectUnsatisfiedRefs(enf, projectedDone);
		for (const r of refs) {
			if (!projectedDone.has(r) && !needed.has(r)) {
				needed.add(r);
				queue.push(r);
			}
		}
	}
	return needed;
}

interface ProvenanceContext {
	prog: ProgramDefinition;
	bundle: CatalogBundle;
	mode: FlowchartRequest['mode'];
	activeTrack: TrackSummary | null;
	targetCourses: Set<string>;
	visited: Set<string>;
	neededChain: Set<string>;
	majorCourseSet: Set<string>;
	enforcedDependentsByCourse: Map<string, string[]>;
	fullEnforcedMap: Map<string, PrereqExpr | null>;
	fullAdvisoryMap: Map<string, PrereqExpr | null>;
	completedSet: Set<string>;
	inProgressSet: Set<string>;
	projectedSet: Set<string>;
	eligibleNextSet: Set<string>;
	projectedProgress: DegreeProgressReport;
	ruleProgressMap: Map<string, RuleProgress>;
	customPrereqs?: Record<string, CustomPrereqLink[]>;
	atlasOverrides?: Record<string, AtlasStats>;
}

function resolveAtlasStats(
	code: string,
	rec: CourseData,
	overrides?: Record<string, AtlasStats>
): AtlasStats | null {
	const base = rec.atlas_stats ?? null;
	const ov = overrides?.[code] ?? null;
	if (!base && !ov) return null;
	return {
		...(base ?? {}),
		...(ov ?? {}),
		major_take_pct: {
			...(base?.major_take_pct ?? {}),
			...(ov?.major_take_pct ?? {})
		}
	};
}

interface DependentEdge {
	code: string;
	coreq: boolean;
}

interface DependentsIndex {
	enforced: Map<string, DependentEdge[]>;
	advisory: Map<string, DependentEdge[]>;
}

function collectCourseRefsWithCoreq(
	expr: PrereqExpr | null,
	out = new Map<string, boolean>()
): Map<string, boolean> {
	if (!expr) return out;
	if (expr.type === 'course') {
		const prev = out.get(expr.code);
		// If referenced both strictly and as coreq, non-coreq takes precedence
		out.set(expr.code, prev === undefined ? expr.coreq : prev && expr.coreq);
		return out;
	}
	for (const ch of expr.children) {
		collectCourseRefsWithCoreq(ch, out);
	}
	return out;
}

function buildDependentsIndex(
	bundle: CatalogBundle,
	customPrereqs?: Record<string, CustomPrereqLink[]>,
	atlasOverrides?: Record<string, AtlasStats>
): DependentsIndex {
	const enfMap = new Map<string, Map<string, boolean>>();
	const advMap = new Map<string, Map<string, boolean>>();

	const addEdge = (
		targetMap: Map<string, Map<string, boolean>>,
		src: string,
		dst: string,
		coreq: boolean
	) => {
		if (src === dst) return;
		let inner = targetMap.get(src);
		if (!inner) {
			inner = new Map<string, boolean>();
			targetMap.set(src, inner);
		}
		const prev = inner.get(dst);
		inner.set(dst, prev === undefined ? coreq : prev && coreq);
	};

	for (const rec of Object.values(bundle.courses)) {
		const ao = atlasOverrides?.[rec.code];
		const enf = rec.enforced ?? (ao?.enforced_raw ? parsePrereqRawToExpr(ao.enforced_raw) : null);
		const adv = rec.advisory ?? (ao?.advisory_raw ? parsePrereqRawToExpr(ao.advisory_raw) : null);
		for (const [src, coreq] of collectCourseRefsWithCoreq(enf).entries()) {
			addEdge(enfMap, src, rec.code, coreq);
		}
		for (const [src, coreq] of collectCourseRefsWithCoreq(adv).entries()) {
			addEdge(advMap, src, rec.code, coreq);
		}
		const extra = customPrereqs?.[rec.code];
		if (extra) {
			for (const l of extra) {
				const src = normalizeCourseCode(l.code);
				if (l.kind === 'enforced') addEdge(enfMap, src, rec.code, Boolean(l.coreq));
				else addEdge(advMap, src, rec.code, Boolean(l.coreq));
			}
		}
	}

	const finalize = (m: Map<string, Map<string, boolean>>): Map<string, DependentEdge[]> => {
		const out = new Map<string, DependentEdge[]>();
		for (const [src, dsts] of m.entries()) {
			out.set(
				src,
				[...dsts.entries()]
					.sort((a, b) => a[0].localeCompare(b[0]))
					.map(([code, coreq]) => ({ code, coreq }))
			);
		}
		return out;
	};

	return { enforced: finalize(enfMap), advisory: finalize(advMap) };
}

function getMajorCourseSet(prog: ProgramDefinition): Set<string> {
	const set = new Set<string>();
	for (const cat of prog.categories) {
		for (const c of cat.courses) set.add(c);
	}
	for (const rule of getProgramRules(prog)) {
		for (const c of rule.courses) set.add(c);
	}
	for (const trk of prog.tracks) {
		for (const c of trk.courses) set.add(c);
	}
	return set;
}

function computeCourseUnlocksBreakdown(params: {
	code: string;
	prog: ProgramDefinition;
	track: TrackSummary | null;
	customScope?: Set<string> | null;
	customScopeLabel?: string | null;
	majorCourseSet: Set<string>;
	depsIndex: DependentsIndex;
	bundle: CatalogBundle;
	progressMap?: Record<string, CourseProgress>;
}): CourseUnlocksBreakdown {
	const {
		code,
		track,
		customScope,
		customScopeLabel,
		majorCourseSet,
		depsIndex,
		bundle,
		progressMap
	} = params;

	const trackSet =
		customScope && customScope.size > 0
			? customScope
			: new Set<string>(track ? track.courses : []);
	const trackKey = customScope && customScope.size > 0 ? '__custom__' : (track?.key ?? null);
	const trackLabel =
		customScope && customScope.size > 0
			? (customScopeLabel ?? 'Custom Plan')
			: (track?.label ?? null);

	const enfDirect = depsIndex.enforced.get(code) ?? [];
	const advDirect = depsIndex.advisory.get(code) ?? [];
	const directAll = new Map<string, { kind: 'enforced' | 'advisory'; coreq: boolean }>();
	for (const e of enfDirect) directAll.set(e.code, { kind: 'enforced', coreq: e.coreq });
	for (const a of advDirect) {
		if (!directAll.has(a.code)) directAll.set(a.code, { kind: 'advisory', coreq: a.coreq });
	}

	const makeEntry = (
		dst: string,
		kind: 'enforced' | 'advisory',
		coreq: boolean,
		depth: number,
		via?: string[]
	): UnlockEntry => ({
		code: dst,
		title: bundle.courses[dst]?.title ?? '',
		kind,
		coreq,
		depth,
		via,
		status: progressMap?.[dst]?.status ?? null
	});

	const inTrackDirect: UnlockEntry[] = [];
	const inMajorDirect: UnlockEntry[] = [];
	const otherDirect: string[] = [];

	for (const [dst, meta] of [...directAll.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
		if (trackSet.has(dst)) {
			inTrackDirect.push(makeEntry(dst, meta.kind, meta.coreq, 1));
		} else if (majorCourseSet.has(dst)) {
			inMajorDirect.push(makeEntry(dst, meta.kind, meta.coreq, 1));
		} else {
			otherDirect.push(dst);
		}
	}

	// Transitive enforced unlocks into the selected track (depth 2..4)
	const inTrackDirectSet = new Set(inTrackDirect.map((e) => e.code));
	const inTrackTransitive: UnlockEntry[] = [];
	if (trackSet.size > 0 && enfDirect.length > 0) {
		const visitedBfs = new Set<string>([code]);
		const queue: Array<{ cur: string; depth: number; via: string[] }> = [];
		const orderedEnfDirect = [...enfDirect].sort((a, b) =>
			a.coreq !== b.coreq ? (a.coreq ? 1 : -1) : a.code.localeCompare(b.code)
		);
		for (const e of orderedEnfDirect) {
			if (!visitedBfs.has(e.code)) {
				visitedBfs.add(e.code);
				queue.push({ cur: e.code, depth: 1, via: [e.code] });
			}
		}
		while (queue.length > 0) {
			const { cur, depth, via } = queue.shift()!;
			if (depth >= 4) continue;
			for (const nxt of depsIndex.enforced.get(cur) ?? []) {
				if (visitedBfs.has(nxt.code)) continue;
				visitedBfs.add(nxt.code);
				if (trackSet.has(nxt.code) && !inTrackDirectSet.has(nxt.code)) {
					inTrackTransitive.push(makeEntry(nxt.code, 'enforced', nxt.coreq, depth + 1, via));
				}
				queue.push({ cur: nxt.code, depth: depth + 1, via: [...via, nxt.code] });
			}
		}
		inTrackTransitive.sort((a, b) =>
			a.depth !== b.depth ? a.depth - b.depth : a.code.localeCompare(b.code)
		);
	}

	return {
		track_key: trackKey,
		track_label: trackLabel,
		in_track_direct: inTrackDirect,
		in_track_transitive: inTrackTransitive,
		in_major_direct: inMajorDirect,
		other_direct: otherDirect
	};
}

function buildEnforcedDependentsIndex(
	depsIndex: DependentsIndex
): Map<string, string[]> {
	const out = new Map<string, string[]>();
	for (const [src, edges] of depsIndex.enforced.entries()) {
		out.set(src, edges.map((e) => e.code));
	}
	return out;
}

function importanceTierFor(score: number): { tier: ImportanceTier; label: string } {
	if (score >= 75) return { tier: 'essential', label: 'Essential' };
	if (score >= 55) return { tier: 'high', label: 'High Impact' };
	if (score >= 35) return { tier: 'moderate', label: 'Moderate' };
	return { tier: 'low', label: 'Niche / Optional' };
}

function formatCourseTag(code: string, inProgressSet: Set<string>): string {
	return inProgressSet.has(code) ? `${code} (in progress)` : code;
}

function computeCourseProvenance(code: string, ctx: ProvenanceContext): CourseProvenance {
	const {
		prog,
		bundle,
		mode,
		activeTrack,
		targetCourses,
		visited,
		neededChain,
		majorCourseSet,
		enforcedDependentsByCourse,
		fullEnforcedMap,
		fullAdvisoryMap,
		completedSet,
		inProgressSet,
		projectedSet,
		eligibleNextSet,
		projectedProgress,
		ruleProgressMap,
		customPrereqs,
		atlasOverrides
	} = ctx;

	const rec = getCourse(bundle, prog, code, customPrereqs);
	const rules = getProgramRules(prog);
	const reasons: CourseReason[] = [];

	let hasUnsatisfiedRequiredAll = false;
	let hasSeniorDesignCompanion = false;
	let hasUnsatisfiedPool = false;
	let hasSatisfiedPool = false;
	let inActiveTrackOrTarget = false;

	// 1. Degree Requirement Rules matching this course
	for (const rule of rules) {
		if (!rule.courses.includes(code)) continue;
		const rp = ruleProgressMap.get(rule.id);
		const doneList = rp?.completed_courses ?? [];
		const ipList = rp?.in_progress_courses ?? [];
		const projList = [...doneList, ...ipList];
		const projTags = projList.map((c) => formatCourseTag(c, inProgressSet));
		const minGradeText = rule.min_grade ? `Min grade ${rule.min_grade}` : '';

		if (rule.kind === 'required_all') {
			const isCompanion = Boolean(rule.concurrent_with && rule.concurrent_with.length > 0);
			const thisSatisfied = projectedSet.has(code);
			if (isCompanion) {
				hasSeniorDesignCompanion = true;
			} else if (!thisSatisfied) {
				hasUnsatisfiedRequiredAll = true;
			}
			const detailText = thisSatisfied
				? `${rule.label} — ${completedSet.has(code) ? 'completed' : 'in progress'}.`
				: rule.note
					? `${rule.label}: ${rule.note}`
					: `${rule.label} — strictly required for ${prog.name}.`;
			reasons.push({
				kind: 'required',
				badge: isCompanion
					? 'Required · Senior Design'
					: thisSatisfied
						? 'Strictly Required · ✓'
						: 'Strictly Required',
				detail: detailText,
				satisfied: thisSatisfied,
				satisfied_by: thisSatisfied ? [formatCourseTag(code, inProgressSet)] : undefined,
				min_grade: rule.min_grade || undefined
			});

			if (isCompanion && rule.concurrent_with) {
				const anyCapstoneDone = rule.concurrent_with.some((c) => projectedSet.has(c));
				const eligibleCapstones = rule.concurrent_with.filter((c) => eligibleNextSet.has(c));
				let concDetail = `Must be taken concurrently with your capstone (${rule.concurrent_with.join(', ')}).`;
				if (!anyCapstoneDone && eligibleCapstones.length === 0) {
					concDetail +=
						' Note: No companion capstone is eligible yet next semester — wait until your capstone semester to take this concurrently.';
				} else if (eligibleCapstones.length > 0) {
					concDetail += ` Eligible capstone options next semester: ${eligibleCapstones.join(', ')}.`;
				}
				reasons.push({
					kind: 'policy',
					badge: 'Concurrent Capstone',
					detail: concDetail
				});
			}
		} else if (rule.kind === 'choose_n' || rule.kind === 'capstone') {
			const reqCount = rule.required_count ?? 1;
			const projCount = projList.length;
			const sat = projCount >= reqCount;
			if (sat) hasSatisfiedPool = true;
			else hasUnsatisfiedPool = true;

			const countLabel =
				rule.kind === 'capstone'
					? `Capstone (${Math.min(projCount, reqCount)}/${reqCount})`
					: `Choose ${reqCount} of ${rule.courses.length}`;
			const badge = sat ? `${countLabel} · ✓ Satisfied` : `${countLabel} · ${projCount}/${reqCount}`;

			let detail = '';
			if (sat && !projectedSet.has(code)) {
				detail = `${rule.label} is already satisfied (${projCount}/${reqCount}) by ${projTags.join(', ')}. You do not need ${code} to fulfill this slot.`;
			} else if (sat) {
				detail = `${rule.label} (${projCount}/${reqCount} satisfied by ${projTags.join(', ')}).`;
			} else {
				const crHint = rule.required_credits ? ` (${rule.required_credits} cr)` : '';
				detail = `${rule.label}: ${projCount}/${reqCount} done${crHint}. ${rule.note ?? ''}`.trim();
			}

			reasons.push({
				kind: rule.kind === 'capstone' ? 'capstone' : 'choose_n',
				badge,
				detail,
				satisfied: sat,
				satisfied_by: projTags.length > 0 ? projTags : undefined,
				min_grade: rule.min_grade || undefined,
				rollover_note: rule.rollover_note || undefined
			});

			if (rule.concurrent_with && rule.concurrent_with.length > 0) {
				reasons.push({
					kind: 'policy',
					badge: 'Concurrent Companions',
					detail: `Must be taken concurrently with ${rule.concurrent_with.join(' + ')}.`
				});
			}
		} else {
			// min_credits
			const reqCr = rule.required_credits ?? 0;
			const projCr = rp?.projected_credits ?? 0;
			const sat = reqCr > 0 && projCr >= reqCr;
			if (sat) hasSatisfiedPool = true;
			else hasUnsatisfiedPool = true;

			const badge = sat
				? `${reqCr} cr Pool · ✓ Met`
				: `Requires ${reqCr} cr (${projCr}/${reqCr} cr)`;
			let detail = '';
			if (sat && !projectedSet.has(code)) {
				detail = `${rule.label} (${projCr}/${reqCr} cr projected) is already met by ${projTags.join(', ')}.`;
			} else {
				const doneNote = projTags.length > 0 ? ` Current/in-progress: ${projTags.join(', ')}.` : '';
				detail = `${rule.label} (${projCr}/${reqCr} cr projected). ${rule.note ?? ''}${doneNote}`.trim();
			}

			reasons.push({
				kind: 'min_credits',
				badge,
				detail,
				satisfied: sat,
				satisfied_by: projTags.length > 0 ? projTags : undefined,
				min_grade: rule.min_grade || undefined,
				rollover_note: rule.rollover_note || undefined
			});
		}

		void minGradeText;
	}

	// 2. Track / Custom Plan / Target Role
	if (mode === 'track' && activeTrack && activeTrack.courses.includes(code)) {
		inActiveTrackOrTarget = true;
		const trackNote = activeTrack.course_notes?.[code];
		reasons.push({
			kind: 'track',
			badge: activeTrack.label.replace(/\s+Track$/i, ''),
			detail: trackNote
				? `${activeTrack.label}: ${trackNote}`
				: `Part of the ${activeTrack.label} recommended course list.`
		});
	} else if (mode === 'custom' && targetCourses.has(code)) {
		inActiveTrackOrTarget = true;
		reasons.push({
			kind: 'track',
			badge: 'Custom Plan',
			detail: 'Explicitly selected as a target course in your Custom Plan.'
		});
	} else if (mode === 'course' && targetCourses.has(code)) {
		inActiveTrackOrTarget = true;
		reasons.push({
			kind: 'track',
			badge: 'Target Course',
			detail: 'Selected focus course.'
		});
	} else if (mode === 'full') {
		const matchingTracks = prog.tracks
			.filter((t) => t.courses.includes(code))
			.map((t) => t.label.replace(/\s+Track$/i, ''));
		if (matchingTracks.length > 0 && matchingTracks.length <= 4) {
			reasons.push({
				kind: 'track',
				badge: `Tracks (${matchingTracks.length})`,
				detail: `Featured in: ${matchingTracks.join(', ')}.`
			});
		}
	}

	// 3. Downstream Prerequisite Provenance across the full pre-trim active graph
	const reqDownstream: string[] = [];
	const orUnsatDownstream: string[] = [];
	const orSatDownstream: Array<{ dst: string; satisfiedBy: string[] }> = [];
	const optionalBranchDownstream: string[] = [];
	const advDownstream: string[] = [];

	const strictlyRequiredRemaining = new Set<string>();
	for (const rule of rules) {
		if (rule.kind === 'required_all' && (!rule.concurrent_with || rule.concurrent_with.length === 0)) {
			for (const c of rule.courses) {
				if (!projectedSet.has(c)) strictlyRequiredRemaining.add(c);
			}
		}
	}

	for (const dst of [...visited].sort()) {
		if (dst === code) continue;
		if (projectedSet.has(dst)) continue; // Already done or in progress; no longer needs unlocking
		const enf = fullEnforcedMap.get(dst) ?? null;
		const role = analyzePrereqRole(enf, code, projectedSet);
		if (role) {
			const label = role.coreq ? `${dst} (co-req)` : dst;
			const isNeededDst = neededChain.has(dst) || strictlyRequiredRemaining.has(dst);
			if (!isNeededDst) {
				// Skip dead OR-branches into non-needed courses (e.g. EECS 281 -> EECS 201 already satisfied by EECS 280)
				if (role.role !== 'enforced_or_satisfied') {
					optionalBranchDownstream.push(label);
				}
			} else if (role.role === 'enforced_required') {
				reqDownstream.push(label);
			} else if (role.role === 'enforced_or_unsatisfied') {
				orUnsatDownstream.push(label);
			} else {
				orSatDownstream.push({ dst: label, satisfiedBy: role.satisfiedBy });
			}
			continue;
		}
		const adv = fullAdvisoryMap.get(dst) ?? null;
		if (adv && referencedCourses(adv).has(code) && (neededChain.has(dst) || strictlyRequiredRemaining.has(dst))) {
			advDownstream.push(dst);
		}
	}

	const scopeContext =
		mode === 'track' && activeTrack
			? ` in ${activeTrack.label}`
			: mode === 'custom'
				? ' in your Custom Plan'
				: '';

	if (reqDownstream.length > 0) {
		reasons.push({
			kind: 'prereq_for',
			badge: `Unlocks ${reqDownstream.length}`,
			detail: `Enforced prerequisite for ${reqDownstream.join(', ')}${scopeContext}.`,
			satisfied: false
		});
	}
	if (orUnsatDownstream.length > 0) {
		reasons.push({
			kind: 'prereq_for',
			badge: 'Prereq Option',
			detail: `One of the enforced prerequisite options (OR) for ${orUnsatDownstream.join(', ')}${scopeContext} — none of the alternatives are satisfied yet.`,
			satisfied: false
		});
	}
	if (orSatDownstream.length > 0) {
		const parts = orSatDownstream.map(
			(item) =>
				`${item.dst} (already satisfied by ${item.satisfiedBy
					.map((c) => formatCourseTag(c, inProgressSet))
					.join(', ')})`
		);
		reasons.push({
			kind: 'prereq_for',
			badge: 'OR Prereq · ✓ Satisfied',
			detail: `Alternative enforced prerequisite option for ${parts.join('; ')}.`,
			satisfied: true
		});
	}
	if (optionalBranchDownstream.length > 0 && !inActiveTrackOrTarget && !hasUnsatisfiedRequiredAll) {
		reasons.push({
			kind: 'prereq_for',
			badge: 'Alt Branch · ✓ Not Needed',
			detail: `Prerequisite only for ${optionalBranchDownstream.join(', ')} (which is an already-satisfied alternative path — not needed for your current plan).`,
			satisfied: true
		});
	}
	if (advDownstream.length > 0) {
		reasons.push({
			kind: 'advisory_for',
			badge: 'Advisory Prereq Only',
			detail: `Advisory-only (recommended, not enforced) prerequisite for ${advDownstream.join(', ')}${scopeContext}.`,
			satisfied: false
		});
	}

	// 4. Course-level constraints: co-reqs, missing advisory prereqs, standing, term availability
	const projInfo = projectedProgress.courses[code];
	if (projInfo?.status === 'eligible_with_coreq' && projInfo.needed_coreqs.length > 0) {
		reasons.push({
			kind: 'policy',
			badge: 'Co-req Required',
			detail: `Eligible only if taken concurrently with: ${projInfo.needed_coreqs.join(', ')}.`
		});
	}
	const effectiveAdvisory = fullAdvisoryMap.has(code) ? fullAdvisoryMap.get(code) ?? null : rec.advisory;
	if (effectiveAdvisory) {
		const advEval = evalExpr(effectiveAdvisory, projectedSet, new Set());
		if (!advEval.strictOk && advEval.missing) {
			reasons.push({
				kind: 'advisory_missing',
				badge: 'Advisory Not Done',
				detail: `Recommended (not enforced) prerequisite not yet completed: ${advEval.missing}.`
			});
		}
	}
	if (rec.standing_note) {
		reasons.push({
			kind: 'policy',
			badge: 'Standing',
			detail: `Requires ${rec.standing_note}.`
		});
	}
	const allTerms = bundle.terms.map((t) => t.badge);
	if (allTerms.length > 1 && rec.offered_terms.length === 1) {
		const onlyTerm = rec.offered_terms[0];
		const missingTerms = allTerms.filter((t) => t !== onlyTerm);
		reasons.push({
			kind: 'policy',
			badge: `${onlyTerm} Only`,
			detail: `Offered in ${onlyTerm} only (not listed in ${missingTerms.join(', ')}).`
		});
	} else if (allTerms.length > 0 && rec.offered_terms.length === 0) {
		reasons.push({
			kind: 'policy',
			badge: 'Check Schedule',
			detail: `Not listed in synced UMich terms (${allTerms.join(', ')}) — verify offering term.`
		});
	}

	// Fallback if course wasn't matched by any rule, track, or downstream course
	if (reasons.length === 0) {
		reasons.push({
			kind: 'policy',
			badge: 'Catalog Course',
			detail: `Included in the current view (not a required course for ${prog.name}).`
		});
	}

	// 5. Determine overall actionable Necessity tier
	const hasUnsatisfiedEnforcedDownstream =
		reqDownstream.length > 0 || orUnsatDownstream.length > 0;
	const hasSatisfiedOrDownstream =
		orSatDownstream.length > 0 || optionalBranchDownstream.length > 0;

	let necessity: CourseNecessity;
	if (hasSeniorDesignCompanion) {
		necessity = 'senior_design_concurrent';
	} else if (hasUnsatisfiedRequiredAll) {
		necessity = 'strictly_required';
	} else if (hasUnsatisfiedEnforcedDownstream) {
		necessity = 'prereq_for_track';
	} else if (hasUnsatisfiedPool) {
		necessity = 'requirement_pool';
	} else if (hasSatisfiedPool || hasSatisfiedOrDownstream) {
		necessity = 'slot_satisfied';
	} else if (inActiveTrackOrTarget) {
		necessity = 'requirement_pool';
	} else {
		necessity = 'advisory_only';
	}

	// 6. Importance Score (0-100) for all NOT strictly required courses
	let importance: ImportanceScore | null = null;
	if (necessity !== 'strictly_required' && necessity !== 'senior_design_concurrent') {
		const factors: ImportanceFactor[] = [];

		// Factor A: Downstream Unlocks & Dependents (0-35 pts)
		const allEnfDeps = enforcedDependentsByCourse.get(code) ?? [];
		const majorEnfDeps = allEnfDeps.filter((d) => majorCourseSet.has(d) && !projectedSet.has(d));
		const trackEnfCount = reqDownstream.length + orUnsatDownstream.length;
		const trackPts = Math.min(15, trackEnfCount * 9 + Math.min(5, advDownstream.length * 4));
		let majorPts = 0;
		if (majorEnfDeps.length > 0) {
			majorPts = Math.min(
				20,
				Math.round((20 * Math.log1p(majorEnfDeps.length)) / Math.log1p(10))
			);
		} else if (allEnfDeps.length > 0) {
			majorPts = Math.min(4, Math.round(Math.log1p(allEnfDeps.length) * 1.8));
		}
		const unlockPts = Math.min(35, trackPts + majorPts);
		let unlockDetail = '';
		if (majorEnfDeps.length > 0) {
			const preview = majorEnfDeps.slice(0, 4).join(', ') + (majorEnfDeps.length > 4 ? '…' : '');
			unlockDetail = `Enforced prereq for ${majorEnfDeps.length} remaining ${prog.key.toUpperCase()} course${majorEnfDeps.length === 1 ? '' : 's'} (${preview})`;
		} else if (trackEnfCount > 0) {
			unlockDetail = `Unlocks ${trackEnfCount} course${trackEnfCount === 1 ? '' : 's'} in current plan`;
		} else if (advDownstream.length > 0) {
			unlockDetail = `Advisory-only prereq for ${advDownstream.join(', ')}`;
		} else if (allEnfDeps.length > 0) {
			unlockDetail = `0 remaining ${prog.key.toUpperCase()} dependents (${allEnfDeps.length} catalog-wide)`;
		} else {
			unlockDetail = '0 downstream dependents (terminal / one-off elective)';
		}
		factors.push({
			label: 'Dependents & Unlocks',
			points: unlockPts,
			max_points: 35,
			detail: unlockDetail
		});

		// Factor B: Degree Requirement Leverage (0-25 pts)
		const matchingRules = rules.filter((r) => r.courses.includes(code));
		const unsatCapstone = matchingRules.some(
			(r) => r.kind === 'capstone' && !ruleProgressMap.get(r.id)?.satisfied_projected
		);
		const unsatChoose = matchingRules.find(
			(r) => r.kind === 'choose_n' && !ruleProgressMap.get(r.id)?.satisfied_projected
		);
		const unsatCredits = matchingRules.find(
			(r) => r.kind === 'min_credits' && !ruleProgressMap.get(r.id)?.satisfied_projected
		);
		let reqPts = 0;
		let reqDetail = 'Not part of a major degree requirement pool';
		if (unsatCapstone) {
			reqPts = unsatCredits ? 23 : 18;
			reqDetail = unsatCredits
				? 'Satisfies Capstone / MDE requirement + Upper-Level credit pool'
				: 'Satisfies mandatory Capstone / MDE requirement';
		} else if (unsatChoose) {
			reqPts = unsatChoose.rollover_note ? 22 : 18;
			reqDetail = `Fills unsatisfied "${unsatChoose.label}" core requirement${unsatChoose.rollover_note ? ' (with rollover)' : ''}`;
		} else if (unsatCredits) {
			const isFlex = /flex|general/i.test(unsatCredits.label);
			reqPts = isFlex ? 9 : 13;
			reqDetail = `Counts toward unsatisfied "${unsatCredits.label}" credit pool`;
		} else if (hasSatisfiedPool) {
			reqPts = 2;
			reqDetail = 'Requirement slot already satisfied (surplus/rollover credit only)';
		}
		factors.push({
			label: 'Degree Requirement',
			points: reqPts,
			max_points: 25,
			detail: reqDetail
		});

		// Factor C: Track & Cross-Track Centrality (0-20 pts)
		const tracksWithCourse = prog.tracks.filter((t) => t.courses.includes(code));
		const activeTrackPts = inActiveTrackOrTarget ? 10 : 0;
		const breadthDenom = Math.max(1, Math.min(4, prog.tracks.length));
		const breadthPts = Math.min(10, Math.round((10 * tracksWithCourse.length) / breadthDenom));
		const trackCentralityPts = Math.min(20, activeTrackPts + breadthPts);
		let centralityDetail = '';
		if (inActiveTrackOrTarget && tracksWithCourse.length > 1) {
			centralityDetail = `In active plan + featured in ${tracksWithCourse.length} of ${prog.tracks.length} ${prog.key.toUpperCase()} tracks`;
		} else if (inActiveTrackOrTarget) {
			centralityDetail =
				mode === 'track' && activeTrack
					? `Featured specifically in ${activeTrack.label}`
					: 'Directly in your selected plan';
		} else if (tracksWithCourse.length > 0) {
			centralityDetail = `Featured in ${tracksWithCourse.length} of ${prog.tracks.length} ${prog.key.toUpperCase()} tracks`;
		} else {
			centralityDetail = 'Not featured in any major track (standalone elective)';
		}
		factors.push({
			label: 'Track Centrality',
			points: trackCentralityPts,
			max_points: 20,
			detail: centralityDetail
		});

		// Factor D: Adoption & Demand (UMich Atlas % of Major if imported, else official SoC enrollment scale) (0-20 pts)
		const atlas = resolveAtlasStats(code, rec, atlasOverrides);
		const majorTakePct = atlas?.major_take_pct?.[prog.key];
		let demandPts = 0;
		let demandDetail = '';
		if (typeof majorTakePct === 'number' && Number.isFinite(majorTakePct)) {
			demandPts = Math.round((20 * Math.min(100, Math.max(0, majorTakePct))) / 100);
			demandDetail = `Taken by ${majorTakePct}% of ${prog.key.toUpperCase()} students (UMich Atlas)`;
		} else {
			const cap = rec.enrollment_capacity ?? 0;
			const wait = rec.wait_total ?? 0;
			const capPts =
				cap > 0 ? Math.min(16, Math.round((16 * Math.log1p(cap)) / Math.log1p(500))) : 0;
			const termPts = rec.offered_terms.length >= 2 ? 3 : rec.offered_terms.length === 1 ? 1 : 0;
			const waitPts = wait > 0 ? 1 : 0;
			demandPts = Math.min(20, capPts + termPts + waitPts);
			if (cap > 0) {
				const termsStr =
					rec.offered_terms.length > 0 ? ` · ${rec.offered_terms.join(' & ')}` : '';
				const waitStr = wait > 0 ? ` · ${wait} waitlisted` : '';
				demandDetail = `${cap} seats/term (UMich SoC)${termsStr}${waitStr}`;
			} else if (rec.offered_terms.length > 0) {
				demandDetail = `Offered ${rec.offered_terms.join(' & ')} (UMich SoC)`;
			} else {
				demandDetail = 'Not offered in synced terms';
			}
		}
		factors.push({
			label: typeof majorTakePct === 'number' ? 'Major Adoption (Atlas)' : 'Enrollment & Demand',
			points: demandPts,
			max_points: 20,
			detail: demandDetail
		});

		const rawScore = factors.reduce((acc, f) => acc + f.points, 0);
		let finalScore = Math.min(100, Math.max(0, rawScore));
		if (necessity === 'slot_satisfied') {
			finalScore = Math.min(34, Math.round(finalScore * 0.4));
		} else if (necessity === 'advisory_only') {
			finalScore = Math.min(30, finalScore);
		}
		const { tier, label: tierLabel } = importanceTierFor(finalScore);
		const summary =
			necessity === 'slot_satisfied'
				? `Capped (slot already satisfied) · ${unlockDetail}`
				: `${tierLabel} for ${mode === 'track' && activeTrack ? activeTrack.label : prog.name}`;

		importance = {
			score: finalScore,
			tier,
			tier_label: tierLabel,
			summary,
			factors
		};
	}

	return {
		necessity,
		necessity_label: necessityLabel(necessity, mode),
		reasons,
		importance
	};
}

export function getBootstrap(
	programKey: string | null | undefined,
	bundle: CatalogBundle
): BootstrapResponse {
	const programs = getPrograms(bundle);
	const prog = resolveProgram(programKey, bundle);
	const subjectSet = new Set<string>();

	const courses = Object.values(bundle.courses)
		.map((c) => projectCourseForProgram(c, prog))
		.filter((c) => Boolean(c.title || c.category_key))
		.sort((a, b) => a.code.localeCompare(b.code))
		.map((c) => {
			const subj = c.code.split(' ')[0];
			if (subj) subjectSet.add(subj);
			return {
				code: c.code,
				title: c.title,
				credits: c.credits,
				school: c.school ?? '',
				category_key: c.category_key,
				style_class: c.style_class,
				is_mde: c.is_mde,
				offered_terms: c.offered_terms
			};
		});

	return {
		default_program: bundle.default_program ?? programs[0].key,
		programs,
		program: prog,
		terms: bundle.terms,
		schools: [],
		subjects: [...subjectSet].sort(),
		total_courses: courses.length,
		categories: prog.categories,
		mde_courses: prog.mde_courses,
		tracks: prog.tracks,
		sync_meta: bundle.sync_meta,
		courses
	};
}

export function searchCourses(
	params: {
		program?: string | null;
		q?: string;
		school?: string;
		subject?: string;
		offered?: string;
		category?: string;
		limit?: number;
	},
	bundle: CatalogBundle
): CourseData[] {
	const prog = resolveProgram(params.program, bundle);
	const qNorm = (params.q ?? '').trim().toLowerCase();
	const qCompact = qNorm.replace(/\s+/g, '');
	const schoolNorm = (params.school ?? '').trim().toUpperCase();
	const subjNorm = (params.subject ?? '').trim().toUpperCase();
	const offNorm = (params.offered ?? '').trim().toUpperCase();
	const catNorm = (params.category ?? '').trim().toLowerCase();
	const limit = params.limit ?? 60;

	const scored: Array<[number, string, CourseData]> = [];
	for (const raw of Object.values(bundle.courses)) {
		const rec = projectCourseForProgram(raw, prog);
		if (schoolNorm && (rec.school ?? '').toUpperCase() !== schoolNorm) continue;
		if (subjNorm && !rec.code.startsWith(`${subjNorm} `)) continue;
		if (offNorm && !rec.offered_terms.some((t) => t.toUpperCase() === offNorm)) continue;
		if (catNorm) {
			if (catNorm === 'mde' || catNorm === 'capstone') {
				if (!rec.is_mde) continue;
			} else if ((rec.category_key ?? '').toLowerCase() !== catNorm) {
				continue;
			}
		}

		let rank = 3;
		if (qNorm) {
			const codeL = rec.code.toLowerCase();
			const codeCompact = codeL.replace(/\s+/g, '');
			const titleL = rec.title.toLowerCase();
			if (codeL === qNorm || codeCompact === qCompact) rank = 0;
			else if (
				codeL.startsWith(qNorm) ||
				codeCompact.startsWith(qCompact) ||
				codeL.includes(qNorm) ||
				codeCompact.includes(qCompact)
			) {
				rank = 1;
			} else if (titleL.includes(qNorm)) rank = 2;
			else if (rec.description.toLowerCase().includes(qNorm)) rank = 3;
			else continue;
		} else {
			rank = rec.category_key ? 0 : 1;
		}
		scored.push([rank, rec.code, rec]);
	}

	scored.sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1].localeCompare(b[1])));
	return scored.slice(0, limit).map((x) => x[2]);
}

export function getCourseDetail(
	code: string,
	programKey: string | null | undefined,
	bundle: CatalogBundle,
	trackKey?: string | null,
	atlasOverrides?: Record<string, AtlasStats>
): CourseData | null {
	const prog = resolveProgram(programKey, bundle);
	const norm = normalizeCourseCode(code);
	const raw = bundle.courses[norm];
	if (!raw) return null;
	const projected = projectCourseForProgram(raw, prog, undefined, atlasOverrides?.[norm]);
	const refTrack =
		(trackKey ? prog.tracks.find((t) => t.key === trackKey.trim().toLowerCase()) : null) ??
		prog.tracks[0] ??
		null;
	const depsIndex = buildDependentsIndex(bundle, undefined, atlasOverrides);
	const majorCourseSet = getMajorCourseSet(prog);
	return {
		...projected,
		unlocks_breakdown: computeCourseUnlocksBreakdown({
			code: norm,
			prog,
			track: refTrack,
			majorCourseSet,
			depsIndex,
			bundle
		})
	};
}

function shortHash(input: string): string {
	let h = 0x811c9dc5;
	for (let i = 0; i < input.length; i++) {
		h ^= input.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return (h >>> 0).toString(16).padStart(8, '0');
}

function exprSignature(expr: PrereqExpr): string {
	if (expr.type === 'course') return `C:${expr.code}:${expr.coreq ? 1 : 0}`;
	const inner = expr.children.map(exprSignature).sort().join(',');
	return `${expr.type.toUpperCase()}(${inner})`;
}

function escapeLabel(text: string): string {
	return text
		.replace(/"/g, '&quot;')
		.replace(/\[/g, '(')
		.replace(/\]/g, ')')
		.replace(/\{/g, '(')
		.replace(/\}/g, ')')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;');
}

function truncateTitle(title: string, maxLen = 32): string {
	return title.length <= maxLen ? title : `${title.slice(0, maxLen - 1).trimEnd()}…`;
}

function classDefsForTheme(theme: 'light' | 'dark'): string[] {
	if (theme === 'dark') {
		return [
			'classDef coeCore fill:#1f3347,stroke:#78dce8,color:#fcfcfa,stroke-width:1.5px',
			'classDef ceCore fill:#3d3018,stroke:#ffd866,color:#fcfcfa,stroke-width:1.5px',
			'classDef coreElective fill:#1d3826,stroke:#a9dc76,color:#fcfcfa,stroke-width:1.5px',
			'classDef upperCe fill:#2d2544,stroke:#ab9df2,color:#fcfcfa,stroke-width:1.5px',
			'classDef mde fill:#421c2c,stroke:#ff6188,color:#fcfcfa,stroke-width:2.5px',
			'classDef otherCourse fill:#2a2232,stroke:#7f7488,color:#dcd2e4,stroke-width:1.5px',
			'classDef targetCourse fill:#4c1d2b,stroke:#ff6188,color:#fcfcfa,stroke-width:3px',
			'classDef completedCourse fill:#1b3b24,stroke:#a9dc76,color:#fcfcfa,stroke-width:2.5px',
			'classDef inProgressCourse fill:#1d3448,stroke:#78dce8,color:#fcfcfa,stroke-width:2.5px',
			'classDef eligibleCourse fill:#443716,stroke:#ffd866,color:#fcfcfa,stroke-width:2.5px',
			'classDef lockedCourse fill:#15111a,stroke:#4d4157,color:#a497ad,stroke-width:1px,stroke-dasharray: 4 2',
			'classDef orNode fill:#2a2232,stroke:#a497ad,color:#f7eefc,stroke-width:1.5px',
			'classDef andNode fill:#392f42,stroke:#b49cff,color:#f7eefc,stroke-width:1.5px'
		];
	}
	return [
		'classDef coeCore fill:#e8f1fa,stroke:#177996,color:#1a365d,stroke-width:1.5px',
		'classDef ceCore fill:#fef3c7,stroke:#d45c1e,color:#78350f,stroke-width:1.5px',
		'classDef coreElective fill:#dcfce7,stroke:#218859,color:#14532d,stroke-width:1.5px',
		'classDef upperCe fill:#ede9fe,stroke:#6851a8,color:#4c1d95,stroke-width:1.5px',
		'classDef mde fill:#fce7f3,stroke:#e14775,color:#831843,stroke-width:2.5px',
		'classDef otherCourse fill:#ffffff,stroke:#8a7f91,color:#2a2233,stroke-width:1.5px',
		'classDef targetCourse fill:#fee2e2,stroke:#e14775,color:#7f1d1d,stroke-width:3px',
		'classDef completedCourse fill:#bbf7d0,stroke:#218859,color:#14532d,stroke-width:2.5px',
		'classDef inProgressCourse fill:#dbeafe,stroke:#177996,color:#1e3a8a,stroke-width:2.5px',
		'classDef eligibleCourse fill:#fef08a,stroke:#b57600,color:#713f12,stroke-width:2.5px',
		'classDef lockedCourse fill:#f7eeeb,stroke:#dccbd4,color:#7f7486,stroke-width:1px,stroke-dasharray: 4 2',
		'classDef orNode fill:#f7eeeb,stroke:#8a7f91,color:#2a2233,stroke-width:1.5px',
		'classDef andNode fill:#ece4ff,stroke:#4a4052,color:#2a2233,stroke-width:1.5px'
	];
}

export function buildFlowchart(
	req: FlowchartRequest,
	bundle: CatalogBundle
): FlowchartResponse {
	const prog = resolveProgram(req.program, bundle);
	const customPrereqs = req.custom_prereqs;
	const normalizedAtlasOverrides: Record<string, AtlasStats> | undefined = req.atlas_overrides
		? Object.fromEntries(
				Object.entries(req.atlas_overrides).map(([k, v]) => [normalizeCourseCode(k), v])
			)
		: undefined;
	const includeAdvisory = req.include_advisory ?? true;
	const includeUnlocks = req.include_unlocks ?? false;
	const direction: FlowchartDirection = req.direction ?? 'TD';
	const includeLegend = req.include_legend ?? true;
	const highlightProgress = req.highlight_progress ?? true;
	const theme = req.theme ?? 'light';
	const maxDepth = req.max_depth ?? null;

	let title = `${prog.name} — Full Course & Prerequisite Flowchart`;
	let seeds: string[] = [];
	let targetCourses = new Set<string>();
	let groupByCategory = req.group_by_category ?? true;
	let preferredScope: Set<string> | null = null;
	let activeTrack: TrackSummary | null = null;

	if (req.mode === 'full') {
		const all = new Set<string>();
		for (const cat of prog.categories) {
			for (const c of cat.courses) all.add(c);
		}
		seeds = [...all];
		groupByCategory = true;
	} else if (req.mode === 'track') {
		const key = (req.track ?? '').trim().toLowerCase();
		const trk = prog.tracks.find((t) => t.key === key) ?? prog.tracks[0];
		if (!trk) {
			throw new Error(`No tracks defined for program "${prog.key}"`);
		}
		activeTrack = trk;
		title = `${prog.name} — ${trk.label}`;
		seeds = [...trk.courses];
		preferredScope = new Set(seeds);
		groupByCategory = true;
	} else if (req.mode === 'course') {
		if (!req.course) throw new Error('Missing course code');
		const norm = normalizeCourseCode(req.course);
		if (!bundle.courses[norm] && !customPrereqs?.[norm] && !normalizedAtlasOverrides?.[norm]) {
			throw new Error(`Course "${norm}" not found`);
		}
		title = `${norm}${includeUnlocks ? ' (Prerequisites & Unlocks)' : ' — Prerequisite Path'}`;
		seeds = [norm];
		targetCourses = new Set([norm]);
		groupByCategory = false;
	} else if (req.mode === 'custom') {
		const rawList = (req.courses ?? []).map(normalizeCourseCode).filter(Boolean);
		if (rawList.length === 0) throw new Error('Select at least one course');
		seeds = [...new Set(rawList)];
		targetCourses = new Set(seeds);
		preferredScope = targetCourses;
		const preview = seeds.slice(0, 4).join(', ') + (seeds.length > 4 ? '…' : '');
		title = req.custom_title?.trim()
			? `${req.custom_title.trim()} (${seeds.length} courses)`
			: `Custom Course Plan — ${preview}`;
	}

	const completed = req.completed ?? [];
	const inProgress = req.in_progress ?? [];
	const userActiveSet = new Set(
		[...completed, ...inProgress].map(normalizeCourseCode).filter(Boolean)
	);
	const majorCourseSet = getMajorCourseSet(prog);
	const majorScope =
		req.mode !== 'course' && majorCourseSet.size > 0 ? majorCourseSet : null;

	const visited = new Set<string>();
	const enforcedMap = new Map<string, PrereqExpr | null>();
	const advisoryMap = new Map<string, PrereqExpr | null>();
	const queue: Array<[string, number]> = [...seeds].sort().map((c) => [c, 0]);

	while (queue.length > 0) {
		const [cur, depth] = queue.shift()!;
		if (visited.has(cur)) continue;
		visited.add(cur);

		if (maxDepth !== null && depth >= maxDepth) {
			enforcedMap.set(cur, null);
			advisoryMap.set(cur, null);
			continue;
		}

		const rec = getCourse(bundle, prog, cur, customPrereqs, normalizedAtlasOverrides);
		const enf = narrowPreferredOr(rec.enforced, preferredScope, majorScope, userActiveSet);
		const adv = includeAdvisory
			? narrowPreferredOr(rec.advisory, preferredScope, majorScope, userActiveSet)
			: null;
		enforcedMap.set(cur, enf);
		advisoryMap.set(cur, adv);

		const nextRefs = new Set<string>();
		referencedCourses(enf, nextRefs);
		referencedCourses(adv, nextRefs);
		for (const nextCode of [...nextRefs].sort()) {
			if (!visited.has(nextCode)) {
				queue.push([nextCode, depth + 1]);
			}
		}
	}

	if (includeUnlocks && (req.mode === 'course' || req.mode === 'custom')) {
		for (const seed of [...seeds].sort()) {
			const rec = getCourse(bundle, prog, seed, customPrereqs, normalizedAtlasOverrides);
			for (const ucode of rec.unlocks) {
				if (!visited.has(ucode)) {
					visited.add(ucode);
					const urec = getCourse(bundle, prog, ucode, customPrereqs, normalizedAtlasOverrides);
					const enf = urec.enforced;
					const adv = includeAdvisory ? urec.advisory : null;
					enforcedMap.set(ucode, enf);
					advisoryMap.set(ucode, adv);
					const refs = new Set<string>();
					referencedCourses(enf, refs);
					referencedCourses(adv, refs);
					for (const r of refs) {
						if (!visited.has(r)) {
							visited.add(r);
							enforcedMap.set(r, null);
							advisoryMap.set(r, null);
						}
					}
				}
			}
		}
	}

	const hasProgress = completed.length > 0 || inProgress.length > 0;
	const assumeInProgressPass = req.assume_in_progress_pass ?? false;
	const onlyEligibleNext = req.only_eligible_next ?? false;
	const nextTerm = (req.next_term ?? '').trim().toUpperCase();

	const evalTargets = new Set<string>(visited);
	for (const rule of getProgramRules(prog)) {
		for (const c of rule.courses) evalTargets.add(c);
	}

	const fullProgress = evaluateProgress(
		completed,
		inProgress,
		evalTargets,
		prog.key,
		customPrereqs,
		bundle,
		normalizedAtlasOverrides
	);

	// Next-semester projection: assume all current in-progress classes are passed
	const projectedCompletedList = [...new Set([...completed, ...inProgress])];
	const projectedProgress = evaluateProgress(
		projectedCompletedList,
		[],
		evalTargets,
		prog.key,
		customPrereqs,
		bundle,
		normalizedAtlasOverrides
	);

	const ruleProgressMap = new Map<string, RuleProgress>();
	for (const rp of fullProgress.rule_progress ?? []) {
		ruleProgressMap.set(rp.id, rp);
	}

	const completedSet = expandWithCrossListings(new Set(fullProgress.completed), bundle);
	const inProgressSet = new Set(
		[...expandWithCrossListings(new Set(fullProgress.in_progress), bundle)].filter(
			(c) => !completedSet.has(c)
		)
	);
	const projectedSet = expandWithCrossListings(new Set(projectedProgress.completed), bundle);

	// Build candidate set for "Eligible Next Semester":
	// In track/full mode, ALWAYS include unsatisfied mandatory major requirements
	// (required_all core + unsatisfied choose_n pools such as CE's 2-of-4 Core Electives)
	// so no student can miss a major-required course or Core Elective just because a track
	// focuses on specific upper-level electives.
	const eligibleCandidates = new Set<string>(visited);
	if (req.mode === 'track' || req.mode === 'full') {
		const trackCourseSet = new Set(activeTrack?.courses ?? []);
		for (const rule of getProgramRules(prog)) {
			const rp = ruleProgressMap.get(rule.id);
			if (rule.kind === 'required_all') {
				for (const c of rule.courses) {
					if (!projectedSet.has(c)) eligibleCandidates.add(c);
				}
			} else if (rule.kind === 'choose_n' && !rp?.satisfied_projected) {
				for (const c of rule.courses) {
					if (!projectedSet.has(c)) eligibleCandidates.add(c);
				}
			} else if (
				rule.kind === 'capstone' &&
				!rp?.satisfied_projected &&
				req.mode === 'track' &&
				!rule.courses.some((c) => trackCourseSet.has(c))
			) {
				for (const c of rule.courses) {
					if (!projectedSet.has(c)) eligibleCandidates.add(c);
				}
			}
		}
	}

	// Ensure any major-requirement candidates pulled in for next-semester eligibility
	// have their prerequisite expressions loaded before we snapshot fullEnforcedMap.
	for (const code of eligibleCandidates) {
		if (!enforcedMap.has(code)) {
			const rec = getCourse(bundle, prog, code, customPrereqs, normalizedAtlasOverrides);
			enforcedMap.set(
				code,
				narrowPreferredOr(rec.enforced, preferredScope, majorScope, userActiveSet)
			);
			advisoryMap.set(
				code,
				includeAdvisory
					? narrowPreferredOr(rec.advisory, preferredScope, majorScope, userActiveSet)
					: null
			);
		}
	}

	// Snapshot the full pre-trim prerequisite maps so course reasons always reflect
	// downstream unlock relationships even when onlyEligibleNext trims locked nodes.
	const fullEnforcedMap = new Map(enforcedMap);
	const fullAdvisoryMap = new Map(advisoryMap);

	const eligibleNextRaw: Array<{ rec: CourseData; status: 'eligible' | 'eligible_with_coreq'; neededCoreqs: string[] }> = [];
	const eligibleNextSet = new Set<string>();
	for (const code of [...eligibleCandidates].sort()) {
		if (projectedSet.has(code)) continue;
		const proj = projectedProgress.courses[code];
		if (!proj || (proj.status !== 'eligible' && proj.status !== 'eligible_with_coreq')) {
			continue;
		}
		const rec = getCourse(bundle, prog, code, customPrereqs, normalizedAtlasOverrides);
		if (
			nextTerm &&
			!rec.offered_terms.some((t) => t.toUpperCase() === nextTerm)
		) {
			continue;
		}
		eligibleNextSet.add(code);
		eligibleNextRaw.push({ rec, status: proj.status, neededCoreqs: proj.needed_coreqs });
	}

	const neededChain = computeNeededPrereqChain(seeds, fullEnforcedMap, projectedSet);

	const depsIndex = buildDependentsIndex(bundle, customPrereqs, normalizedAtlasOverrides);
	const enforcedDependentsByCourse = buildEnforcedDependentsIndex(depsIndex);
	let refTrack: TrackSummary | null = activeTrack;
	if (!refTrack && req.track) {
		const rk = req.track.trim().toLowerCase();
		refTrack = prog.tracks.find((t) => t.key === rk) ?? null;
	}
	if (!refTrack && prog.tracks.length > 0) {
		refTrack = prog.tracks[0];
	}
	const customUnlockScope = req.mode === 'custom' && targetCourses.size > 0 ? targetCourses : null;
	const customUnlockLabel =
		req.mode === 'custom' ? (req.custom_title?.trim() || 'Custom Plan') : null;

	const provenanceCtx: ProvenanceContext = {
		prog,
		bundle,
		mode: req.mode,
		activeTrack,
		targetCourses,
		visited,
		neededChain,
		majorCourseSet,
		enforcedDependentsByCourse,
		fullEnforcedMap,
		fullAdvisoryMap,
		completedSet,
		inProgressSet,
		projectedSet,
		eligibleNextSet,
		projectedProgress,
		ruleProgressMap,
		customPrereqs,
		atlasOverrides: normalizedAtlasOverrides
	};

	const reasonCodes = new Set<string>(visited);
	for (const rule of getProgramRules(prog)) {
		for (const c of rule.courses) reasonCodes.add(c);
	}
	const courseReasons: Record<string, CourseProvenance> = {};
	for (const code of [...reasonCodes].sort()) {
		const prov = computeCourseProvenance(code, provenanceCtx);
		prov.unlocks_breakdown = computeCourseUnlocksBreakdown({
			code,
			prog,
			track: refTrack,
			customScope: customUnlockScope,
			customScopeLabel: customUnlockLabel,
			majorCourseSet,
			depsIndex,
			bundle,
			progressMap: fullProgress.courses
		});
		courseReasons[code] = prov;
	}

	const trackSeedSet = new Set<string>(activeTrack ? activeTrack.courses : targetCourses);
	const eligibleNextCourses: EligibleNextCourse[] = eligibleNextRaw
		.map(({ rec, status, neededCoreqs }) => {
			const prov = courseReasons[rec.code] ?? computeCourseProvenance(rec.code, provenanceCtx);
			const ub =
				prov.unlocks_breakdown ??
				computeCourseUnlocksBreakdown({
					code: rec.code,
					prog,
					track: refTrack,
					customScope: customUnlockScope,
					customScopeLabel: customUnlockLabel,
					majorCourseSet,
					depsIndex,
					bundle,
					progressMap: fullProgress.courses
				});
			const atlas = resolveAtlasStats(rec.code, rec, normalizedAtlasOverrides);
			return {
				code: rec.code,
				title: rec.title,
				credits: rec.credits,
				category_key: rec.category_key,
				category_label: rec.category_label,
				is_mde: rec.is_mde,
				offered_terms: rec.offered_terms,
				cross_listed: rec.cross_listed,
				standing_note: rec.standing_note,
				enrollment_capacity: rec.enrollment_capacity ?? 0,
				enrollment_total: rec.enrollment_total ?? 0,
				wait_total: rec.wait_total ?? 0,
				atlas_stats: atlas,
				status,
				needed_coreqs: neededCoreqs,
				necessity: prov.necessity,
				necessity_label: prov.necessity_label,
				reasons: prov.reasons,
				importance: prov.importance ?? null,
				unlocks_in_track: {
					track_label: ub.track_label,
					direct: ub.in_track_direct,
					transitive: ub.in_track_transitive
				}
			};
		})
		.sort((a, b) => {
			const rDiff = NECESSITY_ORDER[a.necessity] - NECESSITY_ORDER[b.necessity];
			if (rDiff !== 0) return rDiff;
			const impA = a.importance?.score ?? -1;
			const impB = b.importance?.score ?? -1;
			if (impA !== impB) return impB - impA;
			const aInTrack = trackSeedSet.has(a.code) ? 0 : 1;
			const bInTrack = trackSeedSet.has(b.code) ? 0 : 1;
			if (aInTrack !== bInTrack) return aInTrack - bInTrack;
			return a.code.localeCompare(b.code);
		});

	// Build display progress map: when assumeInProgressPass or onlyEligibleNext is enabled,
	// evaluate remaining courses assuming current in-progress classes pass (so unlocked classes
	// highlight as ▶ eligible) while keeping completed (✓) and in-progress (◔) visually distinct!
	const displayProgressMap: Record<string, CourseProgress> = { ...fullProgress.courses };
	if (assumeInProgressPass || onlyEligibleNext) {
		for (const [code, proj] of Object.entries(projectedProgress.courses)) {
			if (completedSet.has(code) || inProgressSet.has(code)) continue;
			displayProgressMap[code] = proj;
		}
	}

	// When "Eligible Next Semester" filter is enabled, trim the graph to the eligible
	// next-semester courses + their direct prerequisite context (completed, in-progress,
	// or needed co-reqs) so the diagram stays focused and actionable.
	let displayCodes = [...visited].sort();
	if (onlyEligibleNext) {
		const kept = new Set<string>(eligibleNextSet);
		for (const code of eligibleNextSet) {
			const refs = new Set<string>();
			referencedCourses(enforcedMap.get(code) ?? null, refs);
			if (includeAdvisory) {
				referencedCourses(advisoryMap.get(code) ?? null, refs);
			}
			for (const ref of refs) {
				if (completedSet.has(ref) || inProgressSet.has(ref) || eligibleNextSet.has(ref)) {
					kept.add(ref);
				}
			}
		}
		// Keep prerequisite edges ONLY for the eligible-next target courses (avoid cluttering
		// with internal chains among already-completed classes)
		for (const code of kept) {
			if (!eligibleNextSet.has(code)) {
				enforcedMap.set(code, null);
				advisoryMap.set(code, null);
			} else {
				// Prune any branch referencing courses outside `kept`
				enforcedMap.set(code, filterExprToAllowed(enforcedMap.get(code) ?? null, kept));
				advisoryMap.set(code, filterExprToAllowed(advisoryMap.get(code) ?? null, kept));
			}
		}
		displayCodes = [...kept].sort();
		const termTag = nextTerm ? ` (${nextTerm})` : '';
		title = `${title} — Eligible Next Semester${termTag}`;
	}

	const overlay =
		(hasProgress || assumeInProgressPass || onlyEligibleNext) && highlightProgress
			? displayProgressMap
			: null;

	const sortedCodes = displayCodes;
	const lines: string[] = [`%% ${title}`, `flowchart ${direction}`];
	const subgraphs: GraphSubgraph[] = [];
	const nodes: GraphNode[] = [];

	const styleClassFor = (c: CourseData, p: CourseProgress | undefined): string => {
		if (overlay && p) {
			if (p.status === 'completed') return 'completedCourse';
			if (p.status === 'in_progress') return 'inProgressCourse';
			if (targetCourses.has(c.code)) return 'targetCourse';
			if (p.status === 'eligible' || p.status === 'eligible_with_coreq') {
				return 'eligibleCourse';
			}
			return 'lockedCourse';
		}
		if (targetCourses.has(c.code)) return 'targetCourse';
		return c.style_class;
	};

	const formatLabel = (c: CourseData, p: CourseProgress | undefined): string => {
		let prefix = '';
		if (overlay && p) {
			if (p.status === 'completed') prefix = '✓ ';
			else if (p.status === 'in_progress') prefix = '◔ ';
			else if (p.status === 'eligible' || p.status === 'eligible_with_coreq') {
				prefix = '▶ ';
			}
		}
		const badge = c.is_mde ? ` ${escapeLabel(prog.capstone_badge)}` : '';
		const header = `<b>${prefix}${escapeLabel(c.code)}</b>${badge}`;
		const parts = [header];
		if (c.title) parts.push(escapeLabel(truncateTitle(c.title)));
		const meta: string[] = [];
		if (c.credits) meta.push(`${escapeLabel(c.credits)} cr`);
		if (c.offered_terms.length > 0) meta.push(c.offered_terms.map(escapeLabel).join(' · '));
		if (meta.length > 0) parts.push(meta.join(' · '));
		return parts.join('<br/>');
	};

	// Materialize edges & OR/AND junctions first so junctions can be placed
	// inside the closest category subgraph region instead of floating outside.
	const junctionDefs = new Map<string, string>();
	const junctionNodes = new Map<string, GraphJunctionNode>();
	const edgeLines: string[] = [];
	const seenEdgeLines = new Set<string>();
	const edges: GraphEdge[] = [];

	const addEdge = (srcId: string, dstId: string, advisory: boolean, coreq: boolean) => {
		const arrow = advisory
			? coreq
				? '-.->|adv co-req|'
				: '-.->'
			: coreq
				? '-->|co-req|'
				: '-->';
		const line = `    ${srcId} ${arrow} ${dstId}`;
		if (!seenEdgeLines.has(line)) {
			seenEdgeLines.add(line);
			edgeLines.push(line);
			const kind = advisory ? 'advisory' : 'enforced';
			edges.push({
				id: `${srcId}__${dstId}__${kind}${coreq ? '_coreq' : ''}`,
				source: srcId,
				target: dstId,
				kind,
				coreq
			});
		}
	};

	const materialize = (expr: PrereqExpr, dstId: string, advisory: boolean, topLevel: boolean) => {
		if (expr.type === 'course') {
			addEdge(sanitizeNodeId(expr.code), dstId, advisory, expr.coreq);
			return;
		}
		if (expr.type === 'and') {
			if (topLevel) {
				for (const ch of expr.children) materialize(ch, dstId, advisory, true);
			} else {
				const andId = `AND_${shortHash(`AND:${advisory ? 1 : 0}:${exprSignature(expr)}`)}`;
				if (!junctionDefs.has(andId)) {
					junctionDefs.set(andId, `${andId}(["AND"]):::andNode`);
					junctionNodes.set(andId, { id: andId, kind: 'and', label: 'AND', style_class: 'andNode' });
					for (const ch of expr.children) materialize(ch, andId, advisory, true);
				}
				addEdge(andId, dstId, advisory, false);
			}
			return;
		}
		const orId = `OR_${shortHash(`OR:${advisory ? 1 : 0}:${exprSignature(expr)}`)}`;
		if (!junctionDefs.has(orId)) {
			junctionDefs.set(orId, `${orId}{{"OR"}}:::orNode`);
			junctionNodes.set(orId, { id: orId, kind: 'or', label: 'OR', style_class: 'orNode' });
			for (const ch of expr.children) materialize(ch, orId, advisory, false);
		}
		addEdge(orId, dstId, advisory, false);
	};

	for (const code of sortedCodes) {
		const dstId = sanitizeNodeId(code);
		const enf = enforcedMap.get(code);
		if (enf) materialize(enf, dstId, false, true);
		const adv = advisoryMap.get(code);
		if (adv) materialize(adv, dstId, true, true);
	}

	const placedJunctions = new Set<string>();

	if (groupByCategory) {
		const courseSubgraph = new Map<string, string>();
		const regionBuckets: Array<{ id: string; label: string; codes: string[] }> = [];
		const placed = new Set<string>();
		for (const cat of prog.categories) {
			const catCodes = sortedCodes.filter(
				(code) =>
					getCourse(bundle, prog, code, customPrereqs, normalizedAtlasOverrides).category_key ===
					cat.key
			);
			if (catCodes.length === 0) continue;
			regionBuckets.push({ id: cat.key, label: cat.label, codes: catCodes });
			for (const code of catCodes) {
				placed.add(code);
				courseSubgraph.set(sanitizeNodeId(code), cat.key);
			}
		}
		const remaining = sortedCodes.filter((code) => !placed.has(code));
		if (remaining.length > 0) {
			regionBuckets.push({
				id: 'external',
				label: 'Additional / External Courses',
				codes: remaining
			});
			for (const code of remaining) {
				courseSubgraph.set(sanitizeNodeId(code), 'external');
			}
		}

		// Assign OR / AND junctions to the region closest to their connected classes
		const nodeRegion = new Map<string, string>(courseSubgraph);
		const incomingByNode = new Map<string, string[]>();
		const outgoingByNode = new Map<string, string[]>();
		for (const e of edges) {
			const inc = incomingByNode.get(e.target) ?? [];
			inc.push(e.source);
			incomingByNode.set(e.target, inc);
			const out = outgoingByNode.get(e.source) ?? [];
			out.push(e.target);
			outgoingByNode.set(e.source, out);
		}

		const sortedJunctionIds = [...junctionDefs.keys()].sort();
		for (let pass = 0; pass < 4; pass++) {
			let changed = false;
			const allowMajority = pass === 3;
			for (const jid of sortedJunctionIds) {
				if (nodeRegion.has(jid)) continue;
				const srcRegs = new Set<string>();
				for (const s of incomingByNode.get(jid) ?? []) {
					const r = nodeRegion.get(s);
					if (r) srcRegs.add(r);
				}
				const dstRegs = new Set<string>();
				for (const d of outgoingByNode.get(jid) ?? []) {
					const r = nodeRegion.get(d);
					if (r) dstRegs.add(r);
				}

				let chosen: string | null = null;
				if (srcRegs.size === 1 && dstRegs.size === 1 && [...srcRegs][0] === [...dstRegs][0]) {
					chosen = [...srcRegs][0];
				} else if (srcRegs.size === 1) {
					chosen = [...srcRegs][0];
				} else if (dstRegs.size === 1) {
					chosen = [...dstRegs][0];
				} else if (allowMajority) {
					const scores = new Map<string, number>();
					for (const s of incomingByNode.get(jid) ?? []) {
						const r = nodeRegion.get(s);
						if (r) scores.set(r, (scores.get(r) ?? 0) + 1);
					}
					for (const d of outgoingByNode.get(jid) ?? []) {
						const r = nodeRegion.get(d);
						if (r) scores.set(r, (scores.get(r) ?? 0) + 1.1);
					}
					let bestScore = -1;
					for (const [r, sc] of [...scores.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
						if (sc > bestScore) {
							bestScore = sc;
							chosen = r;
						}
					}
				}
				if (chosen) {
					nodeRegion.set(jid, chosen);
					changed = true;
				}
			}
			if (!changed && pass < 2) pass = 2;
		}

		const junctionsByRegion = new Map<string, string[]>();
		for (const jid of sortedJunctionIds) {
			const reg = nodeRegion.get(jid);
			if (reg) {
				const list = junctionsByRegion.get(reg) ?? [];
				list.push(jid);
				junctionsByRegion.set(reg, list);
				placedJunctions.add(jid);
			}
		}

		for (const bucket of regionBuckets) {
			lines.push(`    subgraph ${bucket.id}["${escapeLabel(bucket.label)}"]`);
			for (const code of bucket.codes) {
				const c = getCourse(bundle, prog, code, customPrereqs, normalizedAtlasOverrides);
				const nid = sanitizeNodeId(code);
				const p = overlay?.[code];
				lines.push(`        ${nid}["${formatLabel(c, p)}"]:::${styleClassFor(c, p)}`);
			}
			const regJunctions = junctionsByRegion.get(bucket.id) ?? [];
			for (const jid of regJunctions) {
				lines.push(`        ${junctionDefs.get(jid)!}`);
			}
			lines.push('    end');
			subgraphs.push({
				id: bucket.id,
				label: bucket.label,
				node_ids: [...bucket.codes.map(sanitizeNodeId), ...regJunctions]
			});
		}
	} else {
		for (const code of sortedCodes) {
			const c = getCourse(bundle, prog, code, customPrereqs, normalizedAtlasOverrides);
			const nid = sanitizeNodeId(code);
			const p = overlay?.[code];
			lines.push(`    ${nid}["${formatLabel(c, p)}"]:::${styleClassFor(c, p)}`);
		}
	}

	for (const code of sortedCodes) {
		const c = getCourse(bundle, prog, code, customPrereqs, normalizedAtlasOverrides);
		const p = fullProgress.courses[code];
		nodes.push({
			id: sanitizeNodeId(code),
			kind: 'course',
			code: c.code,
			title: c.title,
			credits: c.credits,
			category_key: c.category_key,
			category_label: c.category_label,
			style_class: styleClassFor(c, overlay?.[code]),
			is_mde: c.is_mde,
			is_target: targetCourses.has(c.code),
			offered_terms: c.offered_terms,
			standing_note: c.standing_note,
			status: p ? p.status : null,
			missing_enforced: p ? p.missing_enforced : '',
			needed_coreqs: p ? p.needed_coreqs : []
		});
	}

	const unplacedJunctions = [...junctionDefs.keys()].sort().filter((jid) => !placedJunctions.has(jid));
	for (const jid of [...junctionDefs.keys()].sort()) {
		nodes.push(junctionNodes.get(jid)!);
	}
	if (unplacedJunctions.length > 0) {
		lines.push('', '    %% OR / AND choice junctions');
		for (const jid of unplacedJunctions) {
			lines.push(`    ${junctionDefs.get(jid)!}`);
		}
	}

	if (edgeLines.length > 0) {
		lines.push('', '    %% Prerequisite edges (solid = enforced, dashed = advisory)');
		lines.push(...edgeLines);
	}

	if (includeLegend) {
		lines.push('', '    subgraph legend["Legend"]');
		if (overlay) {
			lines.push(
				'        LEG_DONE["✓ Completed"]:::completedCourse',
				'        LEG_IP["◔ In Progress"]:::inProgressCourse',
				'        LEG_ELIG["▶ Eligible Now"]:::eligibleCourse',
				'        LEG_LOCK["Locked"]:::lockedCourse',
				'        LEG_OR{{"OR"}}:::orNode',
				'        LEG_DONE -->|Enforced| LEG_ELIG',
				'        LEG_ELIG -.->|Advisory| LEG_LOCK',
				'        LEG_IP -->|co-req| LEG_OR --> LEG_LOCK'
			);
		} else {
			lines.push(
				'        LEG_A["Foundations"]:::coeCore',
				'        LEG_B["Program Core"]:::ceCore',
				'        LEG_C["Core Elective"]:::coreElective',
				'        LEG_D["Upper-Level"]:::upperCe',
				`        LEG_E["${escapeLabel(prog.capstone_badge)} Capstone"]:::mde`,
				'        LEG_OR{{"OR"}}:::orNode',
				'        LEG_A -->|Enforced| LEG_B',
				'        LEG_B -.->|Advisory| LEG_C',
				'        LEG_C -->|co-req| LEG_D',
				'        LEG_D --> LEG_OR --> LEG_E'
			);
		}
		if (targetCourses.size > 0) {
			lines.push('        LEG_T["Selected Course"]:::targetCourse');
		}
		lines.push('    end');
	}

	lines.push('');
	for (const cdef of classDefsForTheme(theme)) {
		lines.push(`    ${cdef}`);
	}

	const filteredCoursesProgress: Record<string, CourseProgress> = {};
	const progressOutCodes = new Set<string>(sortedCodes);
	for (const rule of getProgramRules(prog)) {
		for (const c of rule.courses) progressOutCodes.add(c);
	}
	for (const code of progressOutCodes) {
		if (displayProgressMap[code]) {
			filteredCoursesProgress[code] = displayProgressMap[code];
		}
	}

	const graph: GraphJson = {
		title,
		direction,
		target_courses: [...targetCourses].sort(),
		subgraphs,
		nodes,
		edges
	};

	return {
		title,
		mermaid: `${lines.join('\n')}\n`,
		graph,
		progress: {
			...fullProgress,
			courses: filteredCoursesProgress
		},
		eligible_next: eligibleNextCourses,
		course_reasons: courseReasons
	};
}

function filterExprToAllowed(expr: PrereqExpr | null, allowed: Set<string>): PrereqExpr | null {
	if (!expr) return null;
	if (expr.type === 'course') {
		return allowed.has(expr.code) ? expr : null;
	}
	const kept = expr.children
		.map((ch) => filterExprToAllowed(ch, allowed))
		.filter((x): x is PrereqExpr => x !== null);
	if (kept.length === 0) return null;
	if (kept.length === 1) return kept[0];
	return { type: expr.type, children: kept };
}

function projectCompactEntry(entry: CompactCourseIndexEntry, prog: ProgramDefinition): CourseData {
	const cat = prog.categories.find((c) => c.courses.includes(entry.c)) ?? null;
	const isMde = prog.mde_courses.includes(entry.c);
	let styleClass = 'otherCourse';
	if (isMde) styleClass = 'mde';
	else if (cat) styleClass = cat.style_class;
	return {
		code: entry.c,
		title: entry.t,
		credits: entry.cr,
		school: entry.sc,
		description: '',
		category_key: cat ? cat.key : null,
		category_label: cat ? cat.label : null,
		style_class: styleClass,
		is_mde: isMde,
		offered_terms: entry.tm,
		standing_note: '',
		enforced_raw: '',
		advisory_raw: '',
		enforced: null,
		advisory: null,
		enforced_text: '',
		advisory_text: '',
		unlocks: [],
		enrollment_capacity: entry.cap ?? 0,
		enrollment_total: 0,
		wait_total: 0
	};
}

export function searchIndexCourses(
	params: {
		q?: string;
		school?: string;
		subject?: string;
		offered?: string;
		category?: string;
		limit?: number;
	},
	index: CompactCourseIndexEntry[],
	prog: ProgramDefinition
): CompactCourseIndexEntry[] {
	const qNorm = (params.q ?? '').trim().toLowerCase();
	const qCompact = qNorm.replace(/\s+/g, '');
	const schoolNorm = (params.school ?? '').trim().toUpperCase();
	const subjNorm = (params.subject ?? '').trim().toUpperCase();
	const offNorm = (params.offered ?? '').trim().toUpperCase();
	const catNorm = (params.category ?? '').trim().toLowerCase();
	const limit = params.limit ?? 60;

	const mdeSet = new Set(prog.mde_courses);
	const catByCode = new Map<string, string>();
	for (const cat of prog.categories) {
		for (const c of cat.courses) {
			if (!catByCode.has(c)) catByCode.set(c, cat.key);
		}
	}

	const scored: Array<[number, string, CompactCourseIndexEntry]> = [];
	for (const entry of index) {
		if (schoolNorm && entry.sc.toUpperCase() !== schoolNorm) continue;
		if (subjNorm && !entry.c.startsWith(`${subjNorm} `)) continue;
		if (offNorm && !entry.tm.some((t) => t.toUpperCase() === offNorm)) continue;
		if (catNorm) {
			if (catNorm === 'mde' || catNorm === 'capstone') {
				if (!mdeSet.has(entry.c)) continue;
			} else if ((catByCode.get(entry.c) ?? '').toLowerCase() !== catNorm) {
				continue;
			}
		}

		let rank = 3;
		if (qNorm) {
			const codeL = entry.c.toLowerCase();
			const codeCompact = codeL.replace(/\s+/g, '');
			const titleL = entry.t.toLowerCase();
			if (codeL === qNorm || codeCompact === qCompact) rank = 0;
			else if (
				codeL.startsWith(qNorm) ||
				codeCompact.startsWith(qCompact) ||
				codeL.includes(qNorm) ||
				codeCompact.includes(qCompact)
			) {
				rank = 1;
			} else if (titleL.includes(qNorm)) {
				rank = 2;
			} else {
				continue;
			}
		} else {
			rank = catByCode.has(entry.c) ? 0 : entry.p ? 1 : 2;
		}
		scored.push([rank, entry.c, entry]);
	}

	scored.sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1].localeCompare(b[1])));
	return scored.slice(0, limit).map((x) => x[2]);
}

export async function getBootstrapAsync(
	programKey?: string | null,
	assets?: AssetsBindingLike | null
): Promise<BootstrapResponse> {
	const [progs, index] = await Promise.all([
		loadProgramsPayload(assets),
		loadCatalogIndex(assets)
	]);
	const list = progs.programs;
	let prog: ProgramDefinition;
	if (!programKey) {
		prog = list.find((p) => p.key === progs.default_program) ?? list[0];
	} else {
		const key = programKey.trim().toLowerCase();
		const found = list.find((p) => p.key === key);
		if (!found) {
			throw new Error(`Unknown program "${programKey}"`);
		}
		prog = found;
	}

	const activeSubjects = new Set<string>();
	const activeCodes = new Set<string>();
	for (const cat of prog.categories) {
		for (const c of cat.courses) {
			activeCodes.add(c);
			activeSubjects.add(subjectOfCode(c));
		}
	}
	for (const r of prog.requirement_rules ?? []) {
		for (const c of r.courses) {
			activeCodes.add(c);
			activeSubjects.add(subjectOfCode(c));
		}
	}
	for (const t of prog.tracks) {
		for (const c of t.courses) {
			activeCodes.add(c);
			activeSubjects.add(subjectOfCode(c));
		}
	}

	const subjectSet = new Set<string>();
	const catByCode = new Map<string, { key: string; style_class: string }>();
	for (const cat of prog.categories) {
		for (const c of cat.courses) {
			if (!catByCode.has(c)) catByCode.set(c, { key: cat.key, style_class: cat.style_class });
		}
	}
	const mdeSet = new Set(prog.mde_courses);

	const courses: BootstrapResponse['courses'] = [];
	for (const entry of index) {
		const subj = subjectOfCode(entry.c);
		if (subj) subjectSet.add(subj);
		if (!activeCodes.has(entry.c) && !activeSubjects.has(subj)) continue;
		const cat = catByCode.get(entry.c) ?? null;
		const isMde = mdeSet.has(entry.c);
		courses.push({
			code: entry.c,
			title: entry.t,
			credits: entry.cr,
			school: entry.sc,
			category_key: cat ? cat.key : null,
			style_class: isMde ? 'mde' : (cat ? cat.style_class : 'otherCourse'),
			is_mde: isMde,
			offered_terms: entry.tm
		});
	}

	return {
		default_program: progs.default_program,
		programs: progs.programs,
		program: prog,
		terms: progs.terms,
		schools: progs.schools,
		subjects: [...subjectSet].sort(),
		total_courses: index.length,
		categories: prog.categories,
		mde_courses: prog.mde_courses,
		tracks: prog.tracks,
		sync_meta: progs.sync_meta,
		courses
	};
}

export async function searchCoursesAsync(
	params: {
		program?: string | null;
		q?: string;
		school?: string;
		subject?: string;
		offered?: string;
		category?: string;
		limit?: number;
	},
	assets?: AssetsBindingLike | null
): Promise<CourseData[]> {
	const [progs, index] = await Promise.all([
		loadProgramsPayload(assets),
		loadCatalogIndex(assets)
	]);
	const list = progs.programs;
	const prog = params.program
		? (list.find((p) => p.key === params.program!.trim().toLowerCase()) ?? list[0])
		: (list.find((p) => p.key === progs.default_program) ?? list[0]);

	const hits = searchIndexCourses(params, index, prog);
	const distinctSubjects = [...new Set(hits.map((h) => subjectOfCode(h.c)))];

	// Hydrate full shard metadata when the result set spans a modest number of subjects
	if (distinctSubjects.length > 0 && distinctSubjects.length <= 12) {
		const shards = await Promise.all(distinctSubjects.map((s) => loadSubjectShard(s, assets)));
		const merged: Record<string, CourseData> = {};
		for (const shard of shards) {
			Object.assign(merged, shard);
		}
		return hits.map((h) =>
			merged[h.c] ? projectCourseForProgram(merged[h.c], prog) : projectCompactEntry(h, prog)
		);
	}

	return hits.map((h) => projectCompactEntry(h, prog));
}

export async function getCourseDetailAsync(
	code: string,
	programKey?: string | null,
	trackKey?: string | null,
	assets?: AssetsBindingLike | null,
	atlasOverrides?: Record<string, AtlasStats>
): Promise<CourseData | null> {
	const norm = normalizeCourseCode(code);
	const bundle = await loadCatalogSlice({
		programKey,
		seedCodes: [norm],
		assets
	});
	return getCourseDetail(norm, programKey, bundle, trackKey, atlasOverrides);
}

export async function buildFlowchartAsync(
	req: FlowchartRequest,
	assets?: AssetsBindingLike | null
): Promise<FlowchartResponse> {
	const seedCodes: string[] = [];
	if (req.course) seedCodes.push(normalizeCourseCode(req.course));
	if (req.courses) {
		for (const c of req.courses) seedCodes.push(normalizeCourseCode(c));
	}
	if (req.completed) {
		for (const c of req.completed) seedCodes.push(normalizeCourseCode(c));
	}
	if (req.in_progress) {
		for (const c of req.in_progress) seedCodes.push(normalizeCourseCode(c));
	}
	if (req.atlas_overrides) {
		for (const [k, v] of Object.entries(req.atlas_overrides)) {
			seedCodes.push(normalizeCourseCode(k));
			if (v.enforced_raw) {
				for (const ref of referencedCourses(parsePrereqRawToExpr(v.enforced_raw))) {
					seedCodes.push(ref);
				}
			}
			if (v.advisory_raw) {
				for (const ref of referencedCourses(parsePrereqRawToExpr(v.advisory_raw))) {
					seedCodes.push(ref);
				}
			}
		}
	}

	const bundle = await loadCatalogSlice({
		programKey: req.program,
		seedCodes,
		customPrereqs: req.custom_prereqs,
		assets
	});
	return buildFlowchart(req, bundle);
}

export async function evaluateProgressAsync(
	completedList: string[],
	inProgressList: string[] = [],
	targetCodes?: Set<string>,
	programKey?: string | null,
	customPrereqs?: Record<string, CustomPrereqLink[]>,
	assets?: AssetsBindingLike | null,
	atlasOverrides?: Record<string, AtlasStats>
): Promise<DegreeProgressReport> {
	const seedCodes = [
		...completedList,
		...inProgressList,
		...(targetCodes ? [...targetCodes] : [])
	].map(normalizeCourseCode);
	const bundle = await loadCatalogSlice({
		programKey,
		seedCodes,
		customPrereqs,
		assets
	});
	return evaluateProgress(
		completedList,
		inProgressList,
		targetCodes,
		programKey,
		customPrereqs,
		bundle,
		atlasOverrides
	);
}
