import type { CustomPrereqLink, FlowchartMode, ShareablePlanPayload } from './types.ts';

const VALID_MODES = new Set<FlowchartMode>(['full', 'track', 'course', 'custom']);
const COURSE_CODE_RE = /^[A-Z][A-Z0-9&]{1,10}\s+\d{3}[A-Z]?$/;

function normalizeCode(raw: string): string {
	return raw.trim().toUpperCase().replace(/\s+/g, ' ');
}

function sanitizeCodeList(list: unknown, maxLen = 250): string[] {
	if (!Array.isArray(list)) return [];
	const out: string[] = [];
	const seen = new Set<string>();
	for (const item of list) {
		if (typeof item !== 'string') continue;
		const norm = normalizeCode(item);
		if (!norm || norm.length > 24 || !COURSE_CODE_RE.test(norm) || seen.has(norm)) continue;
		seen.add(norm);
		out.push(norm);
		if (out.length >= maxLen) break;
	}
	return out;
}

function sanitizeCustomPrereqs(raw: unknown): Record<string, CustomPrereqLink[]> | undefined {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
	const out: Record<string, CustomPrereqLink[]> = {};
	let count = 0;
	for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
		const dst = normalizeCode(k);
		if (!COURSE_CODE_RE.test(dst) || !Array.isArray(v)) continue;
		const links: CustomPrereqLink[] = [];
		for (const item of v) {
			if (!item || typeof item !== 'object') continue;
			const src = normalizeCode(String((item as Record<string, unknown>).code ?? ''));
			if (!COURSE_CODE_RE.test(src)) continue;
			const kind = (item as Record<string, unknown>).kind === 'advisory' ? 'advisory' : 'enforced';
			const coreq = Boolean((item as Record<string, unknown>).coreq);
			links.push(coreq ? { code: src, kind, coreq: true } : { code: src, kind });
		}
		if (links.length > 0) {
			out[dst] = links.slice(0, 20);
			count++;
			if (count >= 100) break;
		}
	}
	return count > 0 ? out : undefined;
}

/**
 * Strips any unknown/PII fields and normalizes a plan payload for URL sharing or optional cloud sync.
 */
export function sanitizeShareablePlan(raw: unknown): ShareablePlanPayload | null {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
	const obj = raw as Record<string, unknown>;
	const program =
		typeof obj.program === 'string' && /^[a-z0-9_-]{1,32}$/i.test(obj.program.trim())
			? obj.program.trim().toLowerCase()
			: 'ce';
	const mode: FlowchartMode =
		typeof obj.mode === 'string' && VALID_MODES.has(obj.mode as FlowchartMode)
			? (obj.mode as FlowchartMode)
			: 'track';

	const payload: ShareablePlanPayload = {
		v: 1,
		program,
		mode,
		completed: sanitizeCodeList(obj.completed),
		in_progress: sanitizeCodeList(obj.in_progress)
	};

	if (typeof obj.title === 'string' && obj.title.trim()) {
		payload.title = obj.title.trim().slice(0, 80);
	}
	if (typeof obj.track === 'string' && /^[a-z0-9_-]{1,64}$/i.test(obj.track.trim())) {
		payload.track = obj.track.trim();
	}
	if (typeof obj.course === 'string') {
		const normCourse = normalizeCode(obj.course);
		if (COURSE_CODE_RE.test(normCourse)) payload.course = normCourse;
	}
	if (obj.secondary && typeof obj.secondary === 'object' && !Array.isArray(obj.secondary)) {
		const sec = obj.secondary as Record<string, unknown>;
		const stype =
			sec.type === 'major' || sec.type === 'minor' || sec.type === 'supplemental_studies'
				? sec.type
				: null;
		const skey =
			typeof sec.key === 'string' && /^[a-z0-9_-]{1,64}$/i.test(sec.key.trim())
				? sec.key.trim().toLowerCase()
				: null;
		if (stype && skey) {
			payload.secondary = { type: stype, key: skey };
		}
	}

	const customCourses = sanitizeCodeList(obj.custom_courses, 100);
	if (customCourses.length > 0) payload.custom_courses = customCourses;
	if (typeof obj.custom_title === 'string' && obj.custom_title.trim()) {
		payload.custom_title = obj.custom_title.trim().slice(0, 80);
	}
	const cp = sanitizeCustomPrereqs(obj.custom_prereqs);
	if (cp) payload.custom_prereqs = cp;

	if (Array.isArray(obj.roadmap)) {
		const roadmap: Array<{ id: string; label?: string; courses: string[] }> = [];
		for (const item of obj.roadmap.slice(0, 16)) {
			if (!item || typeof item !== 'object') continue;
			const r = item as Record<string, unknown>;
			const id = typeof r.id === 'string' ? r.id.trim().toUpperCase().slice(0, 12) : '';
			if (!id) continue;
			const entry: { id: string; label?: string; courses: string[] } = {
				id,
				courses: sanitizeCodeList(r.courses, 15)
			};
			if (typeof r.label === 'string' && r.label.trim()) {
				entry.label = r.label.trim().slice(0, 32);
			}
			roadmap.push(entry);
		}
		if (roadmap.length > 0) payload.roadmap = roadmap;
	}

	return payload;
}

function bytesToBase64Url(bytes: Uint8Array): string {
	let bin = '';
	for (let i = 0; i < bytes.length; i++) {
		bin += String.fromCharCode(bytes[i]);
	}
	return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(str: string): Uint8Array {
	const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
	const bin = atob(padded);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) {
		out[i] = bin.charCodeAt(i);
	}
	return out;
}

async function deflateRaw(bytes: Uint8Array): Promise<Uint8Array | null> {
	if (typeof CompressionStream === 'undefined') return null;
	try {
		const cs = new CompressionStream('deflate-raw');
		const writer = cs.writable.getWriter();
		await writer.write(new Uint8Array(bytes));
		await writer.close();
		const buf = await new Response(cs.readable).arrayBuffer();
		return new Uint8Array(buf);
	} catch {
		return null;
	}
}

async function inflateRaw(bytes: Uint8Array): Promise<Uint8Array | null> {
	if (typeof DecompressionStream === 'undefined') return null;
	try {
		const ds = new DecompressionStream('deflate-raw');
		const writer = ds.writable.getWriter();
		await writer.write(new Uint8Array(bytes));
		await writer.close();
		const buf = await new Response(ds.readable).arrayBuffer();
		return new Uint8Array(buf);
	} catch {
		return null;
	}
}

/**
 * Synchronous compact base64url encoder (works everywhere without async).
 */
export function encodeShareablePlanSync(plan: ShareablePlanPayload): string {
	const clean = sanitizeShareablePlan(plan);
	if (!clean) throw new Error('Invalid shareable plan');
	const bytes = new TextEncoder().encode(JSON.stringify(clean));
	return `u.${bytesToBase64Url(bytes)}`;
}

/**
 * Async compressed encoder (uses native deflate-raw when smaller, falls back to uncompressed `u.`).
 */
export async function encodeShareablePlan(plan: ShareablePlanPayload): Promise<string> {
	const clean = sanitizeShareablePlan(plan);
	if (!clean) throw new Error('Invalid shareable plan');
	const raw = new TextEncoder().encode(JSON.stringify(clean));
	const compressed = await deflateRaw(raw);
	if (compressed && compressed.length < raw.length) {
		return `z.${bytesToBase64Url(compressed)}`;
	}
	return `u.${bytesToBase64Url(raw)}`;
}

/**
 * Decodes both compressed (`z.`) and uncompressed (`u.`) share tokens safely.
 */
export async function decodeShareablePlan(token: string): Promise<ShareablePlanPayload | null> {
	const trimmed = token.trim();
	if (!trimmed || trimmed.length > 16000) return null;
	try {
		if (trimmed.startsWith('z.')) {
			const compressed = base64UrlToBytes(trimmed.slice(2));
			const raw = await inflateRaw(compressed);
			if (!raw) return null;
			return sanitizeShareablePlan(JSON.parse(new TextDecoder().decode(raw)));
		}
		const b64 = trimmed.startsWith('u.') ? trimmed.slice(2) : trimmed;
		const raw = base64UrlToBytes(b64);
		return sanitizeShareablePlan(JSON.parse(new TextDecoder().decode(raw)));
	} catch {
		return null;
	}
}

export function extractPlanTokenFromHash(hash: string): string | null {
	const clean = hash.replace(/^#/, '');
	if (!clean) return null;
	const params = new URLSearchParams(clean);
	const token = params.get('plan');
	return token && token.trim() ? token.trim() : null;
}

export function buildStatelessShareUrl(originAndPath: string, token: string): string {
	const base = originAndPath.split('#')[0].split('?')[0];
	return `${base}#plan=${encodeURIComponent(token)}`;
}
