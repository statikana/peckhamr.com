import type {
	CatalogBundle,
	CompactCourseIndexEntry,
	CourseData,
	CustomPrereqLink,
	MinorsPayload,
	PrereqExpr,
	ProgramDefinition,
	ShardedProgramsPayload
} from './types.ts';

export interface AssetsBindingLike {
	fetch(input: any, init?: any): Promise<Response>;
}

let cfAssetsBinding: AssetsBindingLike | null | undefined = undefined;

async function getCloudflareAssetsBinding(): Promise<AssetsBindingLike | null> {
	if (cfAssetsBinding !== undefined) return cfAssetsBinding;
	try {
		const mod = (await import('cloudflare:workers')) as unknown as {
			env?: { ASSETS?: AssetsBindingLike };
		};
		cfAssetsBinding = mod?.env?.ASSETS ?? null;
	} catch {
		cfAssetsBinding = null;
	}
	return cfAssetsBinding;
}

const DATA_PREFIX = '/courses-data';

let programsCache: ShardedProgramsPayload | null = null;
let minorsCache: MinorsPayload | null = null;
let indexCache: CompactCourseIndexEntry[] | null = null;
const subjectCache = new Map<string, Record<string, CourseData>>();

function safeSubjectSlug(subject: string): string {
	return subject
		.trim()
		.toUpperCase()
		.replace(/[^A-Z0-9_-]/g, '') || 'OTHER';
}

export function subjectOfCode(code: string): string {
	const trimmed = code.trim().toUpperCase();
	const idx = trimmed.indexOf(' ');
	if (idx > 0) return trimmed.slice(0, idx);
	const m = /^([A-Z]+)\d/.exec(trimmed);
	return m ? m[1] : trimmed;
}

async function readStaticJson<T>(
	relPath: string,
	assets?: AssetsBindingLike | null
): Promise<T | null> {
	// 1. Cloudflare Workers Static Assets binding (via explicit param OR cloudflare:workers env.ASSETS)
	const resolvedAssets = assets ?? (await getCloudflareAssetsBinding());
	if (resolvedAssets && typeof resolvedAssets.fetch === 'function') {
		try {
			const res = await resolvedAssets.fetch(
				new Request(`https://assets.local${DATA_PREFIX}/${relPath}`)
			);
			if (res.ok) {
				return (await res.json()) as T;
			}
			if (res.status === 404) return null;
		} catch {
			// Fall through to filesystem fallback in local dev/tests
		}
	}

	// 2. Node.js filesystem fallback (local Vite dev & `node --test`)
	try {
		const fs = await import('node:fs/promises');
		const path = await import('node:path');
		const url = await import('node:url');
		const dir = path.dirname(url.fileURLToPath(import.meta.url));
		const staticPath = path.resolve(dir, '../../../static/courses-data', relPath);
		const raw = await fs.readFile(staticPath, 'utf-8');
		return JSON.parse(raw) as T;
	} catch {
		return null;
	}
}

export async function loadProgramsPayload(
	assets?: AssetsBindingLike | null
): Promise<ShardedProgramsPayload> {
	if (programsCache) return programsCache;
	const data = await readStaticJson<ShardedProgramsPayload>('programs.json', assets);
	if (!data) {
		throw new Error('Failed to load sharded courses-data/programs.json');
	}
	programsCache = data;
	return data;
}

export async function loadMinorsPayload(
	assets?: AssetsBindingLike | null
): Promise<MinorsPayload> {
	if (minorsCache) return minorsCache;
	const data = await readStaticJson<MinorsPayload>('minors.json', assets);
	if (!data) {
		return { schema_version: 1, programs: [] };
	}
	minorsCache = data;
	return data;
}

export async function loadCatalogIndex(
	assets?: AssetsBindingLike | null
): Promise<CompactCourseIndexEntry[]> {
	if (indexCache) return indexCache;
	const data = await readStaticJson<CompactCourseIndexEntry[]>('index.json', assets);
	if (!data) {
		throw new Error('Failed to load sharded courses-data/index.json');
	}
	indexCache = data;
	return data;
}

export async function loadSubjectShard(
	subject: string,
	assets?: AssetsBindingLike | null
): Promise<Record<string, CourseData>> {
	const slug = safeSubjectSlug(subject);
	const cached = subjectCache.get(slug);
	if (cached) return cached;
	const data = await readStaticJson<Record<string, CourseData>>(`subjects/${slug}.json`, assets);
	const resolved = data ?? {};
	subjectCache.set(slug, resolved);
	return resolved;
}

function collectExprCodes(expr: PrereqExpr | null, out: Set<string>): void {
	if (!expr) return;
	if (expr.type === 'course') {
		out.add(expr.code);
		return;
	}
	for (const ch of expr.children) collectExprCodes(ch, out);
}

/**
 * Load only the subject shards needed for a given program + seed courses + transitive
 * prerequisite chains of those active courses, assembling a lightweight CatalogBundle in <2ms.
 */
export async function loadCatalogSlice(params: {
	programKey?: string | null;
	seedCodes?: string[];
	customPrereqs?: Record<string, CustomPrereqLink[]>;
	assets?: AssetsBindingLike | null;
}): Promise<CatalogBundle> {
	const { programKey, seedCodes = [], customPrereqs, assets } = params;
	const progs = await loadProgramsPayload(assets);
	const key = (programKey ?? progs.default_program).trim().toLowerCase();
	const activeProg: ProgramDefinition =
		progs.programs.find((p) => p.key === key) ?? progs.programs[0];

	const pendingCodes = new Set<string>();
	const addCode = (c: string) => {
		if (c) pendingCodes.add(c.trim().toUpperCase());
	};

	// Include all courses referenced by the active major + caller seeds + custom prereqs
	for (const cat of activeProg.categories) {
		for (const c of cat.courses) addCode(c);
	}
	for (const r of activeProg.requirement_rules ?? []) {
		for (const c of r.courses) addCode(c);
	}
	for (const t of activeProg.tracks) {
		for (const c of t.courses) addCode(c);
	}
	for (const c of seedCodes) addCode(c);
	if (customPrereqs) {
		for (const [dst, links] of Object.entries(customPrereqs)) {
			addCode(dst);
			for (const l of links) addCode(l.code);
		}
	}

	const loadedSubjects = new Set<string>();
	const expandedCodes = new Set<string>();
	const courses: Record<string, CourseData> = {};

	// Iteratively load ONLY subject shards referenced by the active courses' prereq chains
	// (avoids pulling dozens of unrelated grad subjects and hitting Workers subrequest limits)
	for (let round = 0; round < 5 && pendingCodes.size > 0; round++) {
		const subjectsToFetch = new Set<string>();
		for (const code of pendingCodes) {
			const subj = subjectOfCode(code);
			if (subj && !loadedSubjects.has(subj)) {
				subjectsToFetch.add(subj);
			}
		}

		if (subjectsToFetch.size > 0) {
			const batch = [...subjectsToFetch];
			const shards = await Promise.all(batch.map((s) => loadSubjectShard(s, assets)));
			for (let i = 0; i < batch.length; i++) {
				loadedSubjects.add(batch[i]);
				const shard = shards[i];
				for (const [code, rec] of Object.entries(shard)) {
					courses[code] = rec;
				}
			}
		}

		const nextPending = new Set<string>();
		for (const code of pendingCodes) {
			if (expandedCodes.has(code)) continue;
			expandedCodes.add(code);
			const rec = courses[code];
			if (!rec) continue;
			collectExprCodes(rec.enforced, nextPending);
			collectExprCodes(rec.advisory, nextPending);
		}
		pendingCodes.clear();
		for (const c of nextPending) {
			if (!expandedCodes.has(c)) pendingCodes.add(c);
		}
	}

	return {
		schema_version: progs.schema_version,
		default_program: progs.default_program,
		programs: progs.programs,
		program: {
			key: activeProg.key,
			name: activeProg.name,
			school: activeProg.school,
			institution: activeProg.institution,
			total_credits: activeProg.total_credits,
			capstone_badge: activeProg.capstone_badge
		},
		sync_meta: progs.sync_meta,
		terms: progs.terms,
		categories: activeProg.categories,
		mde_courses: activeProg.mde_courses,
		tracks: activeProg.tracks,
		requirement_rules: activeProg.requirement_rules ?? [],
		courses
	};
}

export function clearLoaderCache(): void {
	programsCache = null;
	minorsCache = null;
	indexCache = null;
	subjectCache.clear();
}
