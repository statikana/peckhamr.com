import catalogData from './catalog.json' with { type: 'json' };
import type {
	BootstrapResponse,
	CatalogBundle,
	CategoryProgress,
	CourseData,
	CourseProgress,
	DegreeProgressReport,
	FlowchartDirection,
	FlowchartRequest,
	FlowchartResponse,
	GraphEdge,
	GraphJson,
	GraphJunctionNode,
	GraphNode,
	GraphSubgraph,
	PrereqExpr
} from './types.ts';

export const BUNDLE = catalogData as unknown as CatalogBundle;

const CODE_RE = /^\s*([A-Za-z]+)\s*-?\s*(\d{3}[A-Za-z]?)\s*$/;

export function normalizeCourseCode(code: string): string {
	const m = CODE_RE.exec(code);
	if (!m) return code.trim().toUpperCase().replace(/\s+/g, ' ');
	return `${m[1].toUpperCase()} ${m[2].toUpperCase()}`;
}

export function sanitizeNodeId(code: string): string {
	return code.trim().replace(/[^A-Za-z0-9_]/g, '_');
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
	preferredScope: Set<string> | null
): PrereqExpr | null {
	if (!expr || !preferredScope) return expr;
	if (expr.type === 'course') return expr;
	if (expr.type === 'and') {
		const children = expr.children
			.map((ch) => narrowPreferredOr(ch, preferredScope))
			.filter((x): x is PrereqExpr => x !== null);
		if (children.length === 0) return null;
		return children.length === 1 ? children[0] : { type: 'and', children };
	}
	const children = expr.children
		.map((ch) => narrowPreferredOr(ch, preferredScope))
		.filter((x): x is PrereqExpr => x !== null);
	if (children.length >= 4) {
		const pref = children.filter((ch) => isSubset(referencedCourses(ch), preferredScope));
		if (pref.length > 0) {
			return pref.length === 1 ? pref[0] : { type: 'or', children: pref };
		}
	}
	if (children.length === 0) return null;
	return children.length === 1 ? children[0] : { type: 'or', children };
}

function getCourse(bundle: CatalogBundle, code: string): CourseData {
	const norm = normalizeCourseCode(code);
	const found = bundle.courses[norm];
	if (found) return found;
	return {
		code: norm,
		title: '',
		credits: '',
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

export function evaluateProgress(
	completedList: string[],
	inProgressList: string[] = [],
	targetCodes?: Set<string>,
	bundle: CatalogBundle = BUNDLE
): DegreeProgressReport {
	const completed = new Set(completedList.map(normalizeCourseCode).filter(Boolean));
	const inProgress = new Set(
		inProgressList
			.map(normalizeCourseCode)
			.filter((c) => Boolean(c) && !completed.has(c))
	);

	const evalSet = new Set<string>([...completed, ...inProgress]);
	for (const cat of bundle.categories) {
		for (const c of cat.courses) evalSet.add(c);
	}
	if (targetCodes) {
		for (const c of targetCodes) evalSet.add(c);
	}

	const courses: Record<string, CourseProgress> = {};
	for (const code of [...evalSet].sort()) {
		if (completed.has(code)) {
			courses[code] = { code, status: 'completed', missing_enforced: '', needed_coreqs: [] };
			continue;
		}
		if (inProgress.has(code)) {
			courses[code] = { code, status: 'in_progress', missing_enforced: '', needed_coreqs: [] };
			continue;
		}
		const rec = getCourse(bundle, code);
		const res = evalExpr(rec.enforced, completed, inProgress);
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
		(acc, c) => acc + parseCreditNum(getCourse(bundle, c).credits),
		0
	);
	const creditsInProgress = [...inProgress].reduce(
		(acc, c) => acc + parseCreditNum(getCourse(bundle, c).credits),
		0
	);

	const mdeSet = new Set(bundle.mde_courses);
	const mdeCompleted = [...mdeSet].filter((c) => completed.has(c)).sort();

	const categories: CategoryProgress[] = bundle.categories.map((cat) => {
		const done = cat.courses.filter((c) => completed.has(c)).sort();
		const prog = cat.courses.filter((c) => inProgress.has(c)).sort();
		const doneCr = done.reduce((acc, c) => acc + parseCreditNum(getCourse(bundle, c).credits), 0);
		let targetNote = '';
		if (cat.key === 'core_electives') {
			targetNote = `${Math.min(done.length, 2)}/2 required (8 cr)`;
		} else if (cat.key === 'senior_design') {
			const has400 = completed.has('EECS 400') || completed.has('EECS 496');
			const hasTc = completed.has('TCHNCLCM 496');
			targetNote = `MDE ${mdeCompleted.length}/1 · EECS 400 ${has400 ? '✓' : '○'} · TC 496 ${hasTc ? '✓' : '○'}`;
		}
		return {
			key: cat.key,
			label: cat.label,
			completed_courses: done,
			in_progress_courses: prog,
			total_courses: cat.courses.length,
			completed_credits: doneCr,
			target_note: targetNote
		};
	});

	const coreElCat = bundle.categories.find((c) => c.key === 'core_electives');
	const coreElDone = coreElCat
		? coreElCat.courses.filter((c) => completed.has(c)).length
		: 0;
	const seniorDesignReady =
		mdeCompleted.length >= 1 &&
		(completed.has('EECS 400') || completed.has('EECS 496')) &&
		completed.has('TCHNCLCM 496');

	return {
		completed: [...completed].sort(),
		in_progress: [...inProgress].sort(),
		credits_completed: creditsCompleted,
		credits_in_progress: creditsInProgress,
		total_degree_credits: bundle.program.total_credits,
		core_electives_completed: coreElDone,
		core_electives_required: 2,
		mde_completed: mdeCompleted,
		senior_design_ready: seniorDesignReady,
		categories,
		courses
	};
}

export function getBootstrap(bundle: CatalogBundle = BUNDLE): BootstrapResponse {
	const courses = Object.values(bundle.courses)
		.filter((c) => Boolean(c.title || c.category_key))
		.sort((a, b) => a.code.localeCompare(b.code))
		.map((c) => ({
			code: c.code,
			title: c.title,
			credits: c.credits,
			category_key: c.category_key,
			style_class: c.style_class,
			is_mde: c.is_mde,
			offered_terms: c.offered_terms
		}));

	return {
		program: bundle.program,
		terms: bundle.terms,
		categories: bundle.categories,
		mde_courses: bundle.mde_courses,
		tracks: bundle.tracks,
		sync_meta: bundle.sync_meta,
		courses
	};
}

export function searchCourses(
	params: { q?: string; subject?: string; offered?: string; category?: string; limit?: number },
	bundle: CatalogBundle = BUNDLE
): CourseData[] {
	const qNorm = (params.q ?? '').trim().toLowerCase();
	const qCompact = qNorm.replace(/\s+/g, '');
	const subjNorm = (params.subject ?? '').trim().toUpperCase();
	const offNorm = (params.offered ?? '').trim().toUpperCase();
	const catNorm = (params.category ?? '').trim().toLowerCase();
	const limit = params.limit ?? 60;

	const scored: Array<[number, string, CourseData]> = [];
	for (const rec of Object.values(bundle.courses)) {
		if (subjNorm && !rec.code.startsWith(`${subjNorm} `)) continue;
		if (offNorm && !rec.offered_terms.some((t) => t.toUpperCase() === offNorm)) continue;
		if (catNorm) {
			if (catNorm === 'mde') {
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
			else if (codeL.startsWith(qNorm) || codeCompact.startsWith(qCompact)) rank = 1;
			else if (titleL.includes(qNorm)) rank = 2;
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

export function getCourseDetail(code: string, bundle: CatalogBundle = BUNDLE): CourseData | null {
	const norm = normalizeCourseCode(code);
	return bundle.courses[norm] ?? null;
}

// Fast deterministic hash matching junction IDs cleanly (FNV-1a 32-bit hex)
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
			'classDef otherCourse fill:#2d2a2e,stroke:#727072,color:#e2e1de,stroke-width:1.5px',
			'classDef targetCourse fill:#4c1d2b,stroke:#ff6188,color:#fcfcfa,stroke-width:3px',
			'classDef completedCourse fill:#1b3b24,stroke:#a9dc76,color:#fcfcfa,stroke-width:2.5px',
			'classDef inProgressCourse fill:#1d3448,stroke:#78dce8,color:#fcfcfa,stroke-width:2.5px',
			'classDef eligibleCourse fill:#443716,stroke:#ffd866,color:#fcfcfa,stroke-width:2.5px',
			'classDef lockedCourse fill:#221f22,stroke:#524e53,color:#939293,stroke-width:1px,stroke-dasharray: 4 2',
			'classDef orNode fill:#312e32,stroke:#939293,color:#fcfcfa,stroke-width:1.5px',
			'classDef andNode fill:#3a373b,stroke:#ab9df2,color:#fcfcfa,stroke-width:1.5px'
		];
	}
	return [
		'classDef coeCore fill:#e8f1fa,stroke:#177996,color:#1a365d,stroke-width:1.5px',
		'classDef ceCore fill:#fef3c7,stroke:#d45c1e,color:#78350f,stroke-width:1.5px',
		'classDef coreElective fill:#dcfce7,stroke:#218859,color:#14532d,stroke-width:1.5px',
		'classDef upperCe fill:#ede9fe,stroke:#6851a8,color:#4c1d95,stroke-width:1.5px',
		'classDef mde fill:#fce7f3,stroke:#e14775,color:#831843,stroke-width:2.5px',
		'classDef otherCourse fill:#f3edea,stroke:#72696a,color:#2d2a2e,stroke-width:1.5px',
		'classDef targetCourse fill:#fee2e2,stroke:#e14775,color:#7f1d1d,stroke-width:3px',
		'classDef completedCourse fill:#bbf7d0,stroke:#218859,color:#14532d,stroke-width:2.5px',
		'classDef inProgressCourse fill:#dbeafe,stroke:#177996,color:#1e3a8a,stroke-width:2.5px',
		'classDef eligibleCourse fill:#fef08a,stroke:#b57600,color:#713f12,stroke-width:2.5px',
		'classDef lockedCourse fill:#f3edea,stroke:#c7bcb6,color:#72696a,stroke-width:1px,stroke-dasharray: 4 2',
		'classDef orNode fill:#eae2de,stroke:#72696a,color:#2d2a2e,stroke-width:1.5px',
		'classDef andNode fill:#ded5d0,stroke:#403c41,color:#2d2a2e,stroke-width:1.5px'
	];
}

export function buildFlowchart(
	req: FlowchartRequest,
	bundle: CatalogBundle = BUNDLE
): FlowchartResponse {
	const includeAdvisory = req.include_advisory ?? true;
	const includeUnlocks = req.include_unlocks ?? false;
	const direction: FlowchartDirection = req.direction ?? 'TD';
	const includeLegend = req.include_legend ?? true;
	const highlightProgress = req.highlight_progress ?? true;
	const theme = req.theme ?? 'light';
	const maxDepth = req.max_depth ?? null;

	let title = `${bundle.program.name} — Full Course & Prerequisite Flowchart`;
	let seeds: string[] = [];
	let targetCourses = new Set<string>();
	let groupByCategory = req.group_by_category ?? true;
	let preferredScope: Set<string> | null = null;

	if (req.mode === 'full') {
		const all = new Set<string>();
		for (const cat of bundle.categories) {
			for (const c of cat.courses) all.add(c);
		}
		seeds = [...all];
		groupByCategory = true;
	} else if (req.mode === 'track') {
		const key = (req.track ?? '').trim().toLowerCase();
		const trk = bundle.tracks.find((t) => t.key === key);
		if (!trk) {
			throw new Error(`Unknown track "${req.track ?? ''}"`);
		}
		title = `${bundle.program.name} — ${trk.label}`;
		seeds = [...trk.courses];
		preferredScope = new Set(seeds);
		groupByCategory = true;
	} else if (req.mode === 'course') {
		if (!req.course) throw new Error('Missing course code');
		const norm = normalizeCourseCode(req.course);
		if (!bundle.courses[norm]) throw new Error(`Course "${norm}" not found`);
		title = `${norm}${includeUnlocks ? ' (Prerequisites & Unlocks)' : ' — Prerequisite Path'}`;
		seeds = [norm];
		targetCourses = new Set([norm]);
		groupByCategory = false;
	} else if (req.mode === 'custom') {
		const rawList = (req.courses ?? []).map(normalizeCourseCode).filter(Boolean);
		if (rawList.length === 0) throw new Error('Select at least one course');
		const missing = rawList.filter((c) => !bundle.courses[c]);
		if (missing.length > 0) throw new Error(`Course(s) not found: ${missing.join(', ')}`);
		seeds = [...new Set(rawList)];
		targetCourses = new Set(seeds);
		preferredScope = targetCourses;
		const preview = seeds.slice(0, 4).join(', ') + (seeds.length > 4 ? '…' : '');
		title = `Custom Course Plan — ${preview}`;
	}

	// BFS backward expansion across prerequisites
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

		const rec = getCourse(bundle, cur);
		const enf = narrowPreferredOr(rec.enforced, preferredScope);
		const adv = includeAdvisory ? narrowPreferredOr(rec.advisory, preferredScope) : null;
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

	// Optional forward unlock expansion for course / custom modes
	if (includeUnlocks && (req.mode === 'course' || req.mode === 'custom')) {
		for (const seed of [...seeds].sort()) {
			const rec = getCourse(bundle, seed);
			for (const ucode of rec.unlocks) {
				if (!visited.has(ucode)) {
					visited.add(ucode);
					const urec = getCourse(bundle, ucode);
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

	const completed = req.completed ?? [];
	const inProgress = req.in_progress ?? [];
	const hasProgress = completed.length > 0 || inProgress.length > 0;
	const fullProgress = evaluateProgress(completed, inProgress, visited, bundle);
	const overlay = hasProgress && highlightProgress ? fullProgress.courses : null;

	// Build Mermaid + JSON graph simultaneously so IDs match 100%
	const sortedCodes = [...visited].sort();
	const lines: string[] = [`%% ${title}`, `flowchart ${direction}`];
	const subgraphs: GraphSubgraph[] = [];
	const nodes: GraphNode[] = [];

	const styleClassFor = (c: CourseData, prog: CourseProgress | undefined): string => {
		if (overlay && prog) {
			if (prog.status === 'completed') return 'completedCourse';
			if (prog.status === 'in_progress') return 'inProgressCourse';
			if (targetCourses.has(c.code)) return 'targetCourse';
			if (prog.status === 'eligible' || prog.status === 'eligible_with_coreq') {
				return 'eligibleCourse';
			}
			return 'lockedCourse';
		}
		if (targetCourses.has(c.code)) return 'targetCourse';
		return c.style_class;
	};

	const formatLabel = (c: CourseData, prog: CourseProgress | undefined): string => {
		let prefix = '';
		if (overlay && prog) {
			if (prog.status === 'completed') prefix = '✓ ';
			else if (prog.status === 'in_progress') prefix = '◔ ';
			else if (prog.status === 'eligible' || prog.status === 'eligible_with_coreq') {
				prefix = '▶ ';
			}
		}
		const header = `<b>${prefix}${escapeLabel(c.code)}</b>${c.is_mde ? ' ★ MDE' : ''}`;
		const parts = [header];
		if (c.title) parts.push(escapeLabel(truncateTitle(c.title)));
		const meta: string[] = [];
		if (c.credits) meta.push(`${escapeLabel(c.credits)} cr`);
		if (c.offered_terms.length > 0) meta.push(c.offered_terms.map(escapeLabel).join(' · '));
		if (meta.length > 0) parts.push(meta.join(' · '));
		return parts.join('<br/>');
	};

	if (groupByCategory) {
		const placed = new Set<string>();
		for (const cat of bundle.categories) {
			const catCodes = sortedCodes.filter((code) => getCourse(bundle, code).category_key === cat.key);
			if (catCodes.length === 0) continue;
			lines.push(`    subgraph ${cat.key}["${escapeLabel(cat.label)}"]`);
			for (const code of catCodes) {
				const c = getCourse(bundle, code);
				const nid = sanitizeNodeId(code);
				const prog = overlay?.[code];
				lines.push(`        ${nid}["${formatLabel(c, prog)}"]:::${styleClassFor(c, prog)}`);
				placed.add(code);
			}
			lines.push('    end');
			subgraphs.push({ id: cat.key, label: cat.label, node_ids: catCodes.map(sanitizeNodeId) });
		}
		const remaining = sortedCodes.filter((code) => !placed.has(code));
		if (remaining.length > 0) {
			lines.push('    subgraph external["Additional / External Prerequisites"]');
			for (const code of remaining) {
				const c = getCourse(bundle, code);
				const nid = sanitizeNodeId(code);
				const prog = overlay?.[code];
				lines.push(`        ${nid}["${formatLabel(c, prog)}"]:::${styleClassFor(c, prog)}`);
			}
			lines.push('    end');
			subgraphs.push({
				id: 'external',
				label: 'Additional / External Prerequisites',
				node_ids: remaining.map(sanitizeNodeId)
			});
		}
	} else {
		for (const code of sortedCodes) {
			const c = getCourse(bundle, code);
			const nid = sanitizeNodeId(code);
			const prog = overlay?.[code];
			lines.push(`    ${nid}["${formatLabel(c, prog)}"]:::${styleClassFor(c, prog)}`);
		}
	}

	for (const code of sortedCodes) {
		const c = getCourse(bundle, code);
		const prog = fullProgress.courses[code];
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
			status: prog ? prog.status : null,
			missing_enforced: prog ? prog.missing_enforced : '',
			needed_coreqs: prog ? prog.needed_coreqs : []
		});
	}

	// Junctions & edges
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
					junctionDefs.set(andId, `    ${andId}(["AND"]):::andNode`);
					junctionNodes.set(andId, { id: andId, kind: 'and', label: 'AND', style_class: 'andNode' });
					for (const ch of expr.children) materialize(ch, andId, advisory, true);
				}
				addEdge(andId, dstId, advisory, false);
			}
			return;
		}
		const orId = `OR_${shortHash(`OR:${advisory ? 1 : 0}:${exprSignature(expr)}`)}`;
		if (!junctionDefs.has(orId)) {
			junctionDefs.set(orId, `    ${orId}{{"OR"}}:::orNode`);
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

	if (junctionDefs.size > 0) {
		lines.push('', '    %% OR / AND choice junctions');
		for (const jid of [...junctionDefs.keys()].sort()) {
			lines.push(junctionDefs.get(jid)!);
			nodes.push(junctionNodes.get(jid)!);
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
				'        LEG_A["CoE Core"]:::coeCore',
				'        LEG_B["CE Program Core"]:::ceCore',
				'        LEG_C["Core Elective"]:::coreElective',
				'        LEG_D["Upper-Level CE"]:::upperCe',
				'        LEG_E["★ MDE Capstone"]:::mde',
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
	for (const code of sortedCodes) {
		if (fullProgress.courses[code]) {
			filteredCoursesProgress[code] = fullProgress.courses[code];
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
		}
	};
}
