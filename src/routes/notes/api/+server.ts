import type { RequestHandler } from '@sveltejs/kit';
import {
	extractFrontmatterMeta,
	inferCourseFromPath,
	isAllowedClassNotePath,
	normalizeNotePath
} from '../../../lib/notes/organization.ts';
import { requireOwner, resolveAuth } from '../../../lib/server/auth.ts';
import {
	API_CORS_HEADERS,
	getDriveBucket,
	getNotesDb,
	randomHex,
	sha256Hex
} from '../../../lib/server/cf.ts';

export const trailingSlash = 'ignore';

function makeEditId(): string {
	return `edit_${Date.now()}_${randomHex(4)}`;
}

function makeUploadId(): string {
	return `nup_${Date.now()}_${randomHex(4)}`;
}

function parseTagsJson(raw: unknown): string[] {
	if (Array.isArray(raw)) {
		return raw.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean);
	}
	if (typeof raw === 'string' && raw.trim()) {
		try {
			const parsed = JSON.parse(raw);
			if (Array.isArray(parsed)) {
				return parsed.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean);
			}
		} catch {
			return [];
		}
	}
	return [];
}

const CORS_HEADERS = API_CORS_HEADERS;

function jsonResponse(data: unknown, status = 200, cacheControl = 'no-store'): Response {
	return new Response(JSON.stringify(data), {
		status,
		headers: {
			'Content-Type': 'application/json',
			'Cache-Control': cacheControl,
			...CORS_HEADERS
		}
	});
}


async function getMetaMap(db: D1Database): Promise<Record<string, string>> {
	const res = await db
		.prepare('SELECT key, value FROM notes_meta')
		.all<{ key: string; value: string }>();
	const map: Record<string, string> = {};
	for (const r of res.results || []) map[r.key] = r.value;
	return map;
}

async function setMetaKey(db: D1Database, key: string, value: string, now: number): Promise<void> {
	await db
		.prepare(
			`INSERT INTO notes_meta (key, value, updated_at) VALUES (?, ?, ?)
			 ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
		)
		.bind(key, value, now)
		.run();
}

// ---- Vault manifest cache ----
// The laptop's vault sync asks for the manifest (and prunes) every ~36 s. Each call used to read
// every row of notes and note_assets (~530 rows), which alone used most of the free 5M rows/day.
// Every write to notes/note_assets bumps notes_meta.vault_version, and the manifest is cached
// in the colo's Cache API under that version, so an unchanged vault costs a 1-row read.
const MUTATING_ACTIONS = new Set([
	'upsert_note',
	'web_save_note',
	'web_move_note',
	'web_delete_note',
	'upsert_asset',
	'delete_note'
	// 'prune' bumps the version itself, only when it actually deletes something.
]);

async function getVaultVersion(db: D1Database): Promise<string> {
	const row = await db
		.prepare("SELECT value FROM notes_meta WHERE key = 'vault_version'")
		.first<{ value: string }>();
	return row?.value || '0';
}

type VaultManifest = { notes: Record<string, string>; assets: Record<string, string> };

function manifestCache(): Cache | null {
	const c = (globalThis as { caches?: { default?: Cache } }).caches;
	return c?.default ?? null;
}

async function getVaultManifest(db: D1Database): Promise<VaultManifest> {
	const version = await getVaultVersion(db);
	const cache = manifestCache();
	const key = `https://notes-manifest.internal/v/${encodeURIComponent(version)}`;
	if (cache && version !== '0') {
		const hit = await cache.match(key).catch(() => undefined);
		if (hit) return (await hit.json()) as VaultManifest;
	}
	const [notesRes, assetsRes] = await Promise.all([
		db.prepare('SELECT path, sha256 FROM notes').all<{ path: string; sha256: string }>(),
		db.prepare('SELECT path, sha256 FROM note_assets').all<{ path: string; sha256: string }>()
	]);
	const manifest: VaultManifest = { notes: {}, assets: {} };
	for (const r of notesRes.results || []) manifest.notes[r.path] = r.sha256;
	for (const r of assetsRes.results || []) manifest.assets[r.path] = r.sha256;
	if (cache && version !== '0') {
		await cache
			.put(
				key,
				new Response(JSON.stringify(manifest), {
					headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=86400' }
				})
			)
			.catch(() => {});
	}
	return manifest;
}

async function countPendingEdits(db: D1Database): Promise<number> {
	const row = await db
		.prepare("SELECT COUNT(*) AS cnt FROM note_edits WHERE status = 'pending'")
		.first<{ cnt: number }>();
	return Number(row?.cnt || 0);
}

async function countPendingUploads(db: D1Database): Promise<number> {
	const row = await db
		.prepare("SELECT COUNT(*) AS cnt FROM note_uploads WHERE status = 'queued'")
		.first<{ cnt: number }>();
	return Number(row?.cnt || 0);
}

function base64ToUint8Array(b64: string): Uint8Array<ArrayBuffer> {
	const bin = atob(b64);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) {
		out[i] = bin.charCodeAt(i);
	}
	return out;
}

function sanitizeClassPath(rawPath: string): string {
	const clean = rawPath.replace(/^\/+/, '').replace(/\.\.+/g, '');
	if (clean.startsWith('classes/')) {
		return clean.slice('classes/'.length);
	}
	return clean;
}

export const OPTIONS: RequestHandler = async () => {
	return new Response(null, { status: 204, headers: CORS_HEADERS });
};

/**
 * PUBLIC READ-ONLY CLASS NOTES + OWNER-AUTHENTICATED VAULT SYNC & HANDWRITTEN NOTE INBOX.
 */
export const GET: RequestHandler = async ({ url, request, platform }) => {
	const db = getNotesDb(platform);
	if (!db) {
		return jsonResponse({ ok: false, error: 'NOTES_DB binding not available' }, 500);
	}

	const action = url.searchParams.get('action') || 'tree';

	if (action === 'tree') {
		const [notesRes, meta, pendingCount, pendingUploads, auth] = await Promise.all([
			db
				.prepare(
					'SELECT path, course, title, sha256, size_bytes, updated_at, doc_date, tags_json FROM notes ORDER BY course ASC, path ASC'
				)
				.all<{
					path: string;
					course: string;
					title: string;
					sha256: string;
					size_bytes: number;
					updated_at: number;
					doc_date?: string;
					tags_json?: string;
				}>(),
			getMetaMap(db),
			countPendingEdits(db),
			countPendingUploads(db),
			resolveAuth(request, platform)
		]);
		const notes = (notesRes.results || [])
			.filter((r) => isAllowedClassNotePath(r.path, r.course))
			.map((r) => ({
				path: r.path,
				course: r.course,
				title: r.title,
				sha256: r.sha256,
				size_bytes: r.size_bytes,
				updated_at: r.updated_at,
				doc_date: r.doc_date || '',
				tags: parseTagsJson(r.tags_json)
			}));
		return jsonResponse({
			ok: true,
			role: auth?.isOwner ? 'owner' : 'read-only',
			is_owner: Boolean(auth?.isOwner),
			user: auth?.isOwner ? auth.user : null,
			notes,
			sync_status: {
				last_vault_sync_at: Number(meta.last_vault_sync_at || 0),
				last_vault_hostname: meta.last_vault_hostname || '',
				last_git_sync_at: Number(meta.last_git_sync_at || 0),
				last_git_commit: meta.last_git_commit || '',
				pending_edits_count: pendingCount,
				pending_uploads_count: pendingUploads
			}
		});
	}

	if (action === 'manifest') {
		const [manifest, pendingCount, pendingUploads] = await Promise.all([
			getVaultManifest(db),
			countPendingEdits(db),
			countPendingUploads(db)
		]);
		return jsonResponse({
			ok: true,
			notes: manifest.notes,
			assets: manifest.assets,
			pending_edits_count: pendingCount,
			pending_uploads_count: pendingUploads
		});
	}

	if (action === 'pending_edits') {
		const guard = await requireOwner(request, platform);
		if (!guard.ok) return guard.response;
		const res = await db
			.prepare("SELECT * FROM note_edits WHERE status = 'pending' ORDER BY created_at ASC LIMIT 50")
			.all();
		return jsonResponse({ ok: true, edits: res.results || [] });
	}

	if (action === 'recent_edits') {
		const guard = await requireOwner(request, platform);
		if (!guard.ok) return guard.response;
		const [editsRes, meta, pendingCount, pendingUploads] = await Promise.all([
			db
				.prepare(
					'SELECT id, op, path, old_path, course, title, status, detail, created_at, applied_at FROM note_edits ORDER BY created_at DESC LIMIT 25'
				)
				.all(),
			getMetaMap(db),
			countPendingEdits(db),
			countPendingUploads(db)
		]);
		return jsonResponse({
			ok: true,
			edits: editsRes.results || [],
			sync_status: {
				last_vault_sync_at: Number(meta.last_vault_sync_at || 0),
				last_vault_hostname: meta.last_vault_hostname || '',
				last_git_sync_at: Number(meta.last_git_sync_at || 0),
				last_git_commit: meta.last_git_commit || '',
				pending_edits_count: pendingCount,
				pending_uploads_count: pendingUploads
			}
		});
	}

	// ---- Merged Handwritten Note Upload Inbox reads ----
	if (action === 'uploads') {
		const guard = await requireOwner(request, platform);
		if (!guard.ok) return guard.response;
		const res = await db
			.prepare('SELECT * FROM note_uploads ORDER BY created_at DESC LIMIT 30')
			.all<Record<string, unknown>>();
		const uploads = (res.results || []).map((r) => ({
			id: r.id,
			filename: r.filename,
			mime_type: r.mime_type,
			course_hint: r.course_hint,
			auto_route: r.auto_route,
			note_text: r.note_text,
			has_voice: Boolean(r.voice_r2_key),
			size_bytes: r.size_bytes,
			status: r.status,
			routed_to: r.routed_to,
			badge: r.badge,
			summary: r.summary,
			created_at: r.created_at,
			synced_at: r.synced_at
		}));
		return jsonResponse({ ok: true, uploads });
	}

	if (action === 'pending_uploads') {
		const guard = await requireOwner(request, platform);
		if (!guard.ok) return guard.response;
		const res = await db
			.prepare("SELECT * FROM note_uploads WHERE status = 'queued' ORDER BY created_at ASC LIMIT 20")
			.all<Record<string, unknown>>();
		const pending = (res.results || []).map((r) => ({
			id: r.id,
			filename: r.filename,
			mime_type: r.mime_type,
			course_hint: r.course_hint,
			auto_route: r.auto_route,
			note_text: r.note_text,
			has_voice: Boolean(r.voice_r2_key),
			size_bytes: r.size_bytes,
			status: r.status,
			created_at: r.created_at
		}));
		return jsonResponse({ ok: true, pending });
	}

	if (action === 'download_upload') {
		const guard = await requireOwner(request, platform);
		if (!guard.ok) return guard.response;
		const bucket = getDriveBucket(platform);
		if (!bucket) return jsonResponse({ ok: false, error: 'DRIVE_BUCKET R2 binding not available' }, 500);

		const id = (url.searchParams.get('id') || '').trim();
		const part = url.searchParams.get('part') === 'voice' ? 'voice' : 'file';
		const row = await db
			.prepare('SELECT * FROM note_uploads WHERE id = ?')
			.bind(id)
			.first<{ filename: string; mime_type: string; r2_key: string; voice_r2_key: string }>();
		if (!row) return jsonResponse({ ok: false, error: 'Note upload not found' }, 404);

		const r2Key = part === 'voice' ? row.voice_r2_key : row.r2_key;
		if (!r2Key) return jsonResponse({ ok: false, error: 'Requested upload blob not present' }, 404);

		const obj = await bucket.get(r2Key);
		if (!obj) return jsonResponse({ ok: false, error: 'Blob not found in R2 storage' }, 404);

		const contentType =
			part === 'voice'
				? obj.httpMetadata?.contentType || 'audio/webm'
				: row.mime_type || obj.httpMetadata?.contentType || 'application/octet-stream';
		const fname = part === 'voice' ? `${id}_voice.webm` : row.filename;
		return new Response(obj.body, {
			status: 200,
			headers: {
				'Content-Type': contentType,
				'Content-Disposition': `inline; filename="${encodeURIComponent(fname)}"`,
				'Cache-Control': 'private, max-age=3600',
				...CORS_HEADERS
			}
		});
	}

	if (action === 'note') {
		const reqPath = sanitizeClassPath(url.searchParams.get('path') || '');
		if (!reqPath || !isAllowedClassNotePath(reqPath)) {
			return jsonResponse({ ok: false, error: 'Note not found' }, 404);
		}
		const note = await db
			.prepare('SELECT * FROM notes WHERE path = ?')
			.bind(reqPath)
			.first<Record<string, unknown>>();
		if (!note || !isAllowedClassNotePath(String(note.path || ''), String(note.course || ''))) {
			return jsonResponse({ ok: false, error: `Note not found: ${reqPath}` }, 404);
		}
		return jsonResponse({
			ok: true,
			role: 'read-only',
			note: {
				...note,
				doc_date: String(note.doc_date || ''),
				tags: parseTagsJson(note.tags_json)
			}
		});
	}

	if (action === 'search' || action === 'ask_ai') {
		const q = (url.searchParams.get('q') || '').trim();
		const courseParam = (url.searchParams.get('course') || 'all').trim().toLowerCase();
		const contextPath = (url.searchParams.get('context_path') || '').trim();
		const contextSection = (url.searchParams.get('context_section') || '').trim();
		if (!q) {
			return jsonResponse({ ok: true, hits: [], answer_markdown: '' });
		}

		const STOPWORDS = new Set([
			'the', 'and', 'for', 'that', 'this', 'with', 'from', 'explain', 'derive', 'calculate',
			'what', 'how', 'why', 'when', 'where', 'show', 'find', 'using', 'into', 'over', 'between'
		]);
		const qLow = q.toLowerCase();
		const rawTokens = (qLow.match(/[a-z0-9_+-]{2,}/g) || []).filter((t) => !STOPWORDS.has(t));
		const expandedTokens = new Set<string>(rawTokens);
		if (qLow.includes('hong') || qLow.includes('mandel') || qLow.includes('hom')) {
			['hong', 'mandel', 'coincidence', 'splitter', 'bunching'].forEach((t) => expandedTokens.add(t));
		}
		if (qLow.includes('gauss')) {
			['gauss', 'flux', 'enclosed', 'cylindrical', 'coaxial', 'electric'].forEach((t) => expandedTokens.add(t));
		}
		if (qLow.includes('kirchhoff') || qLow.includes('rc')) {
			['kirchhoff', 'junction', 'loop', 'circuit', 'capacitor', 'resistor'].forEach((t) => expandedTokens.add(t));
		}
		if (qLow.includes('confidence') || qLow.includes('interval') || qLow.includes('variance')) {
			['confidence', 'interval', 'variance', 'chi', 'pivotal', 'student'].forEach((t) => expandedTokens.add(t));
		}
		if (qLow.includes('kennedy') || qLow.includes('helstrom') || qLow.includes('dolinar')) {
			['kennedy', 'helstrom', 'dolinar', 'receiver', 'bpsk', 'coherent'].forEach((t) => expandedTokens.add(t));
		}
		if (qLow.includes('mle') || qLow.includes('likelihood')) {
			['maximum', 'likelihood', 'estimator', 'fisher', 'unbiased'].forEach((t) => expandedTokens.add(t));
		}
		const tokens = Array.from(expandedTokens);

		const courseCodeMap: Record<string, string> = {
			quantum: 'EECS 498',
			physics: 'PHYSICS 240',
			stats: 'STATS 412',
			german: 'GERMAN 375',
			eecs280: 'EECS 280'
		};

		let targetCourse: string | null =
			courseParam && courseParam !== 'all' ? courseParam : null;
		if (!targetCourse) {
			if (/\b(498|quantum|photon|fock|squeez|homodyne|mandel|kennedy|helstrom|splitter|cavity)\b/.test(qLow)) {
				targetCourse = 'quantum';
			} else if (/\b(240|physics|gauss|coulomb|dipole|capacit|kirchhoff|faraday|ampere|biot|savart|induct|coaxial)\b/.test(qLow)) {
				targetCourse = 'physics';
			} else if (/\b(412|stats|confidence|chi-square|estimator|likelihood|mle|cramer|hypothesis|variance|t-test|anova)\b/.test(qLow)) {
				targetCourse = 'stats';
			} else if (/\b(375|german|hartmann|augsburg|gregorius)\b/.test(qLow)) {
				targetCourse = 'german';
			}
		}

		const allRes = await db
			.prepare('SELECT path, course, title, content, updated_at FROM notes')
			.all<{ path: string; course: string; title: string; content: string; updated_at: number }>();
		const rows = (allRes.results || []).filter((r) => isAllowedClassNotePath(r.path, r.course));

		if (action === 'search') {
			const scoredNotes: Array<{
				path: string;
				course: string;
				title: string;
				snippet: string;
				updated_at: number;
				score: number;
			}> = [];
			for (const row of rows) {
				if (targetCourse && courseParam !== 'all' && row.course !== targetCourse) continue;
				const tLow = row.title.toLowerCase();
				const cLow = row.content.toLowerCase();
				let sc = 0;
				if (tLow.includes(qLow)) sc += 12;
				if (cLow.includes(qLow)) sc += 6;
				for (const tok of tokens) {
					if (tLow.includes(tok)) sc += 3;
					if (cLow.includes(tok)) sc += 1;
				}
				if (sc <= 0) continue;
				const firstTok = tokens.find((tk) => cLow.includes(tk)) || qLow;
				const idx = cLow.indexOf(firstTok);
				let snippet = '';
				if (idx !== -1) {
					const start = Math.max(0, idx - 60);
					const end = Math.min(row.content.length, idx + 150);
					snippet = (start > 0 ? '...' : '') + row.content.slice(start, end).replace(/\n+/g, ' ') + '...';
				} else {
					snippet = row.content.slice(0, 160).replace(/\n+/g, ' ') + '...';
				}
				scoredNotes.push({
					path: row.path,
					course: row.course,
					title: row.title,
					snippet,
					updated_at: row.updated_at,
					score: sc
				});
			}
			scoredNotes.sort((a, b) => b.score - a.score);
			return jsonResponse({ ok: true, hits: scoredNotes.slice(0, 20) });
		}

		// action === 'ask_ai': Full 1-Hop Topic Hub + Section-Level Hybrid RAG + Math Synthesis
		const routedTopics: Array<{
			course: string;
			course_code: string;
			slug: string;
			path: string;
			wikilink: string;
			summary: string;
			core_equations: string[];
			score: number;
		}> = [];

		const sectionHits: Array<{
			score: number;
			course: string;
			course_code: string;
			path: string;
			title: string;
			section_title: string;
			wikilink: string;
			excerpts: string[];
			formulas: string[];
			snippet: string;
			updated_at: number;
		}> = [];

		for (const row of rows) {
			if (
				row.path === 'INDEX.md' ||
				row.path === 'Home.md' ||
				row.path === 'AGENTS.md' ||
				row.path.startsWith('Auto Suite/')
			) {
				continue;
			}
			if (targetCourse && row.course !== targetCourse) continue;
			const cCode = courseCodeMap[row.course] || row.course.toUpperCase();

			// Check if this is a 1-Hop Topic Hub (`<course>/topics/<Slug>.md`)
			if (row.path.includes('/topics/')) {
				const slug = row.path.split('/').pop()?.replace(/\.md$/i, '') || row.title;
				const sumMatch = row.content.match(/^summary:\s*["']?(.+?)["']?\s*$/m);
				const summary = sumMatch ? sumMatch[1] : row.title;
				const eqSectionMatch = row.content.match(/##\s+1\.\s+Core Equations[^\n]*\n([\s\S]*?)(?=\n##\s+|\n---\s*\n|$)/i);
				const coreEqs: string[] = [];
				if (eqSectionMatch) {
					for (const ln of eqSectionMatch[1].split('\n')) {
						const trimLn = ln.trim();
						if (trimLn.startsWith('- ')) {
							coreEqs.push(trimLn.slice(2).trim());
						}
					}
				}
				const hay = `${slug} ${row.title} ${summary} ${coreEqs.join(' ')}`.toLowerCase();
				let sc = 0;
				for (const tok of tokens) {
					if (slug.toLowerCase().includes(tok)) sc += 4;
					if (hay.includes(tok)) sc += 2;
				}
				if (sc > 0) {
					const noExt = row.path.replace(/\.md$/i, '');
					routedTopics.push({
						course: row.course,
						course_code: cCode,
						slug,
						path: row.path,
						wikilink: `[[${noExt}|${slug}]]`,
						summary,
						core_equations: coreEqs.slice(0, 3),
						score: sc
					});
				}
				continue;
			}

			// Split note into ## sections (excluding verbatim transcripts and auto-nav)
			const cleanContent = row.content
				.replace(/<!--\s*AUTO-NAV:START\s*-->[\s\S]*?<!--\s*AUTO-NAV:END\s*-->/g, '')
				.replace(/>\s*\[!quote\][\s\S]*?(?=\n[^>]|\n$)/g, '');

			const parts = cleanContent.split(/\n##\s+/);
			for (let i = 1; i < parts.length; i++) {
				const sec = parts[i];
				const nl = sec.indexOf('\n');
				const heading = (nl >= 0 ? sec.slice(0, nl) : sec).trim();
				const hLow = heading.toLowerCase();
				if (
					hLow.includes('table of contents') ||
					hLow.includes('connected class notes') ||
					hLow.includes('deep links to specific') ||
					hLow.includes('related topic modules')
				) {
					continue;
				}
				const body = (nl >= 0 ? sec.slice(nl + 1) : '').trim();
				if (!body) continue;

				const combLow = `${row.title} ${heading} ${body}`.toLowerCase();
				let sc = 0;
				for (const tok of tokens) {
					if (hLow.includes(tok)) sc += 3.5;
					if (row.title.toLowerCase().includes(tok)) sc += 2.0;
					if (combLow.includes(tok)) sc += 1.2;
				}
				if (contextPath && row.path === contextPath) {
					sc = sc > 0 ? sc * 1.85 + 4.0 : 2.5;
					if (contextSection && hLow.includes(contextSection.toLowerCase())) {
						sc += 8.0;
					}
				}
				if (row.path.includes('/homework/')) sc *= 1.12;
				if (sc <= 0) continue;

				const formulas: string[] = [];
				const fRe = /\$\$([\s\S]+?)\$\$/g;
				let m: RegExpExecArray | null;
				while ((m = fRe.exec(body)) !== null && formulas.length < 3) {
					const fStr = m[1].replace(/\s+/g, ' ').trim();
					if (fStr && fStr.length < 260) formulas.push(fStr);
				}

				const excerpts: string[] = [];
				let inMath = false;
				let inCode = false;
				for (const rLn of body.split('\n')) {
					let ln = rLn.trim();
					if (!ln) continue;
					if (ln.startsWith('```')) {
						inCode = !inCode;
						continue;
					}
					if (inCode) continue;
					if (ln.startsWith('$$')) {
						if (ln.endsWith('$$') && ln.length > 4) continue;
						inMath = !inMath;
						continue;
					}
					if (inMath) continue;
					if (ln.startsWith('![') || ln.startsWith('>') || ln.startsWith('---') || ln.startsWith('|') || ln.startsWith('<!--')) {
						continue;
					}
					ln = ln.replace(/^(?:[-*+]\s+|\d+\.\s+|#{1,6}\s+)+/, '').trim();
					if (
						!ln ||
						ln.startsWith('**Slide Type**') ||
						ln.startsWith('**Key Formulas') ||
						ln.startsWith('**Source Photo**') ||
						ln.startsWith('**Course**') ||
						ln.startsWith('**Note Hint**') ||
						ln.startsWith('**Problem Statement PDF**') ||
						ln.startsWith('**Related Course Notes') ||
						ln.endsWith(':')
					) {
						continue;
					}
					excerpts.push(ln);
					if (excerpts.length >= 3) break;
				}

				const noExt = row.path.replace(/\.md$/i, '');
				const displayH = heading
					.replace(/\$[^$]+\$/g, (mStr) => mStr.replace(/\|/g, '\\vert '))
					.replace(/[\[\]|#^]/g, '')
					.trim();
				const cleanH = heading.replace(/[\[\]|#^$]/g, '').trim();
				const stem = row.path.split('/').pop()?.replace(/\.md$/i, '') || row.title;

				sectionHits.push({
					score: sc,
					course: row.course,
					course_code: cCode,
					path: row.path,
					title: `${stem} — ${displayH}`,
					section_title: displayH,
					wikilink: `[[${noExt}#${cleanH}|${stem} — ${displayH}]]`,
					excerpts,
					formulas,
					snippet: excerpts.join(' ') || body.replace(/\n+/g, ' ').slice(0, 220),
					updated_at: row.updated_at
				});
			}
		}

		routedTopics.sort((a, b) => b.score - a.score);
		sectionHits.sort((a, b) => b.score - a.score);
		const maxSc = sectionHits.length > 0 ? sectionHits[0].score : 1;
		const topHits = sectionHits.slice(0, 5).map((h, i) => ({
			...h,
			rank: i + 1,
			score: Number((h.score / maxSc).toFixed(3))
		}));

		const primaryCode =
			routedTopics[0]?.course_code || topHits[0]?.course_code || (targetCourse ? courseCodeMap[targetCourse] : '');
		const lines: string[] = [
			`### ${primaryCode ? `[${primaryCode}] ` : ''}Local Vault AI Synthesis: ${q}`,
			''
		];

		if (contextPath) {
			const ctxStem = contextPath.split('/').pop()?.replace(/\.md$/i, '') || contextPath;
			const ctxNoExt = contextPath.replace(/\.md$/i, '');
			const ctxWl = contextSection
				? `[[${ctxNoExt}#${contextSection.replace(/[\[\]|#^$]/g, '').trim()}|${ctxStem} — ${contextSection}]]`
				: `[[${ctxNoExt}|${ctxStem}]]`;
			lines.push(`- **Active Class Material Context**: ${ctxWl}`, '');
		}

		if (routedTopics.length > 0) {
			const tm = routedTopics[0];
			lines.push('#### 1. 1-Hop Topic Hub & Core Principles');
			lines.push(`- **Primary Topic Module**: ${tm.wikilink} (\`${tm.course_code}\`)`);
			lines.push(`- **Concept Scope**: ${tm.summary}`);
			if (routedTopics.length > 1) {
				lines.push(
					`- **Related Topic Modules**: ${routedTopics
						.slice(1, 3)
						.map((t) => t.wikilink)
						.join(' · ')}`
				);
			}
			if (tm.core_equations.length > 0) {
				lines.push('', '**Canonical Topic Equations**:');
				for (const eq of tm.core_equations) {
					lines.push(`- ${eq}`);
				}
			}
			lines.push('');
		}

		if (topHits.length > 0) {
			lines.push('#### 2. Key Derivations, Slides & Worked Solutions from Vault', '');
			const seenFormulas = new Set<string>();
			topHits.slice(0, 4).forEach((h, idx) => {
				lines.push(`**${idx + 1}. \`${h.course_code}\` — ${h.wikilink}** (Score: \`${h.score.toFixed(3)}\`)`);
				for (const ex of h.excerpts.slice(0, 3)) {
					lines.push(`- ${ex}`);
				}
				for (const fStr of h.formulas.slice(0, 2)) {
					const normF = fStr.replace(/\s+/g, '');
					if (!seenFormulas.has(normF)) {
						seenFormulas.add(normF);
						lines.push('$$', fStr, '$$');
					}
				}
				lines.push('');
			});
		} else {
			lines.push('No matching sections were found in the vault for this query.');
		}

		return jsonResponse({
			ok: true,
			query: q,
			course_filter: targetCourse || 'all',
			routed_topics: routedTopics.slice(0, 3),
			answer_markdown: lines.join('\n').trim(),
			hits: topHits
		});
	}

	if (action === 'asset') {
		const reqPath = sanitizeClassPath(url.searchParams.get('path') || '');
		if (!reqPath) {
			return jsonResponse({ ok: false, error: 'Missing asset path' }, 400);
		}
		const meta = await db
			.prepare('SELECT path, mime_type, sha256, r2_key FROM note_assets WHERE path = ?')
			.bind(reqPath)
			.first<{ path: string; mime_type: string; sha256: string; r2_key: string }>();
		if (!meta) {
			return jsonResponse({ ok: false, error: `Asset not found: ${reqPath}` }, 404);
		}
		const bucket = getDriveBucket(platform);
		if (!bucket) {
			return jsonResponse({ ok: false, error: 'DRIVE_BUCKET R2 binding not available' }, 500);
		}
		const obj = await bucket.get(meta.r2_key);
		if (!obj) {
			return jsonResponse({ ok: false, error: `Asset blob missing: ${reqPath}` }, 404);
		}
		return new Response(obj.body, {
			status: 200,
			headers: {
				'Content-Type': meta.mime_type || 'image/webp',
				'Cache-Control': 'public, max-age=86400, immutable',
				ETag: `"${meta.sha256}"`,
				...CORS_HEADERS
			}
		});
	}

	return jsonResponse({ ok: false, error: `Unknown GET action: ${action}` }, 400);
};

/**
 * PUBLISHER, WEB WRITE-BACK & HANDWRITTEN NOTE UPLOAD INBOX:
 * Protected by unified Owner auth (Google/GitHub session, Paired Device, NOTES_SYNC_KEY, or pk_ token).
 */
export const POST: RequestHandler = async ({ request, platform }) => {
	const db = getNotesDb(platform);
	if (!db) {
		return jsonResponse({ ok: false, error: 'NOTES_DB binding not available' }, 500);
	}

	const guard = await requireOwner(request, platform);
	if (!guard.ok) return guard.response;

	const now = Date.now();
	const contentType = (request.headers.get('content-type') || '').toLowerCase();

	// Support multipart/form-data or raw binary upload directly to Note Upload Inbox (from iOS Shortcuts or /notes UI)
	if (contentType.includes('multipart/form-data')) {
		const bucket = getDriveBucket(platform);
		if (!bucket) return jsonResponse({ ok: false, error: 'DRIVE_BUCKET R2 binding not available' }, 500);
		const form = await request.formData();
		const file = form.get('file');
		if (!(file instanceof File)) {
			return jsonResponse({ ok: false, error: 'Missing file in form data' }, 400);
		}
		const voice = form.get('voice');
		const courseHint = String(form.get('course_hint') || 'auto');
		const autoRoute = String(form.get('auto_route') ?? '1') === '0' ? 0 : 1;
		const noteText = String(form.get('note_text') || '');
		const id = makeUploadId();
		const filename = file.name || `note_${now}.jpg`;
		const mimeType = file.type || 'image/jpeg';
		const r2Key = `note-uploads/${id}/file`;

		const buf = await file.arrayBuffer();
		await bucket.put(r2Key, buf, { httpMetadata: { contentType: mimeType } });

		let voiceR2Key = '';
		if (voice instanceof File && voice.size > 0) {
			voiceR2Key = `note-uploads/${id}/voice`;
			await bucket.put(voiceR2Key, await voice.arrayBuffer(), {
				httpMetadata: { contentType: voice.type || 'audio/webm' }
			});
		}

		await db
			.prepare(
				`INSERT INTO note_uploads
				 (id, filename, mime_type, r2_key, voice_r2_key, course_hint, auto_route, note_text, size_bytes, status, created_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?)`
			)
			.bind(id, filename, mimeType, r2Key, voiceR2Key, courseHint, autoRoute, noteText, buf.byteLength, now)
			.run();

		return jsonResponse({
			ok: true,
			id,
			filename,
			size_bytes: buf.byteLength,
			has_voice: Boolean(voiceR2Key),
			status: 'queued'
		});
	}

	if (!contentType.includes('application/json')) {
		const bucket = getDriveBucket(platform);
		if (!bucket) return jsonResponse({ ok: false, error: 'DRIVE_BUCKET R2 binding not available' }, 500);
		const rawFname = request.headers.get('x-filename') || `note_${now}.jpg`;
		const filename = decodeURIComponent(rawFname);
		const courseHint = request.headers.get('x-course') || 'auto';
		const autoRoute = request.headers.get('x-auto-route') === '0' ? 0 : 1;
		const noteText = decodeURIComponent(request.headers.get('x-note-text') || '');
		const mimeType = contentType.split(';')[0].trim() || 'image/jpeg';
		const id = makeUploadId();
		const r2Key = `note-uploads/${id}/file`;
		const buf = await request.arrayBuffer();
		await bucket.put(r2Key, buf, { httpMetadata: { contentType: mimeType } });

		await db
			.prepare(
				`INSERT INTO note_uploads
				 (id, filename, mime_type, r2_key, voice_r2_key, course_hint, auto_route, note_text, size_bytes, status, created_at)
				 VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, 'queued', ?)`
			)
			.bind(id, filename, mimeType, r2Key, courseHint, autoRoute, noteText, buf.byteLength, now)
			.run();

		return jsonResponse({ ok: true, id, filename, size_bytes: buf.byteLength, status: 'queued' });
	}

	const body = (await request.json()) as Record<string, any>;
	const action = String(body.action || '');
	if (MUTATING_ACTIONS.has(action)) {
		// Bumped before the write: a reader that sees the new version may recompute early, never late.
		await setMetaKey(db, 'vault_version', `${now}-${Math.random().toString(36).slice(2, 8)}`, now);
	}

	if (action === 'verify_key') {
		const [meta, pendingCount, pendingUploads] = await Promise.all([
			getMetaMap(db),
			countPendingEdits(db),
			countPendingUploads(db)
		]);
		return jsonResponse({
			ok: true,
			role: 'owner',
			user: guard.auth.user,
			sync_status: {
				last_vault_sync_at: Number(meta.last_vault_sync_at || 0),
				last_vault_hostname: meta.last_vault_hostname || '',
				last_git_sync_at: Number(meta.last_git_sync_at || 0),
				last_git_commit: meta.last_git_commit || '',
				pending_edits_count: pendingCount,
				pending_uploads_count: pendingUploads
			}
		});
	}

	// ---- Merged Handwritten Note Upload Inbox mutations ----
	if (action === 'upload_note') {
		const bucket = getDriveBucket(platform);
		if (!bucket) return jsonResponse({ ok: false, error: 'DRIVE_BUCKET R2 binding not available' }, 500);
		const filename = String(body.filename || `note_${now}.jpg`);
		const mimeType = String(body.mime_type || 'image/jpeg');
		const courseHint = String(body.course_hint || 'auto');
		const autoRoute = body.auto_route === false || body.auto_route === 0 ? 0 : 1;
		const noteText = String(body.note_text || '');
		let b64 = String(body.data_b64 || '');
		const commaIdx = b64.indexOf(',');
		if (b64.startsWith('data:') && commaIdx !== -1) b64 = b64.slice(commaIdx + 1);
		if (!b64) return jsonResponse({ ok: false, error: 'Missing file data' }, 400);

		const bytes = base64ToUint8Array(b64);
		const id = makeUploadId();
		const r2Key = `note-uploads/${id}/file`;
		await bucket.put(r2Key, bytes, { httpMetadata: { contentType: mimeType } });

		let voiceR2Key = '';
		let voiceB64 = String(body.voice_b64 || '');
		if (voiceB64) {
			const vc = voiceB64.indexOf(',');
			if (voiceB64.startsWith('data:') && vc !== -1) voiceB64 = voiceB64.slice(vc + 1);
			const vBytes = base64ToUint8Array(voiceB64);
			voiceR2Key = `note-uploads/${id}/voice`;
			await bucket.put(voiceR2Key, vBytes, {
				httpMetadata: { contentType: String(body.voice_mime || 'audio/webm') }
			});
		}

		await db
			.prepare(
				`INSERT INTO note_uploads
				 (id, filename, mime_type, r2_key, voice_r2_key, course_hint, auto_route, note_text, size_bytes, status, created_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?)`
			)
			.bind(id, filename, mimeType, r2Key, voiceR2Key, courseHint, autoRoute, noteText, bytes.byteLength, now)
			.run();

		return jsonResponse({
			ok: true,
			id,
			filename,
			size_bytes: bytes.byteLength,
			has_voice: Boolean(voiceR2Key),
			status: 'queued'
		});
	}

	if (action === 'ack_upload') {
		const id = String(body.id || '').trim();
		const status = String(body.status || 'synced').trim();
		const routedTo = String(body.routed_to || '');
		const badge = String(body.badge || '');
		const summary = String(body.summary || '');
		if (!id) return jsonResponse({ ok: false, error: 'Missing upload id' }, 400);
		await db
			.prepare(
				`UPDATE note_uploads
				 SET status = ?, synced_at = ?,
				     routed_to = COALESCE(NULLIF(?, ''), routed_to),
				     badge = COALESCE(NULLIF(?, ''), badge),
				     summary = COALESCE(NULLIF(?, ''), summary)
				 WHERE id = ?`
			)
			.bind(status, now, routedTo, badge, summary, id)
			.run();
		return jsonResponse({ ok: true, id, status });
	}

	if (action === 'delete_upload') {
		const id = String(body.id || '').trim();
		const row = await db
			.prepare('SELECT r2_key, voice_r2_key FROM note_uploads WHERE id = ?')
			.bind(id)
			.first<{ r2_key: string; voice_r2_key: string }>();
		const bucket = getDriveBucket(platform);
		if (bucket && row) {
			if (row.r2_key) await bucket.delete(row.r2_key).catch(() => {});
			if (row.voice_r2_key) await bucket.delete(row.voice_r2_key).catch(() => {});
		}
		await db.prepare('DELETE FROM note_uploads WHERE id = ?').bind(id).run();
		return jsonResponse({ ok: true, deleted: id });
	}

	if (action === 'upsert_note') {
		const path = normalizeNotePath(String(body.path || ''));
		if (!path) {
			return jsonResponse({ ok: false, error: 'Invalid markdown note path' }, 400);
		}
		const content = String(body.content || '');
		const stem = path.split('/').pop()?.replace(/\.md$/i, '') || 'Untitled';
		const fm = extractFrontmatterMeta(content, stem);
		const course = String(body.course || inferCourseFromPath(path));
		const title = String(body.title || fm.title || stem);
		const sha256 = String(body.sha256 || (await sha256Hex(content)));
		const sizeBytes = Number(body.size_bytes || new TextEncoder().encode(content).byteLength);
		const docDate = String(body.doc_date || fm.date || '');
		const tags = Array.isArray(body.tags) ? parseTagsJson(body.tags) : fm.tags;
		const tagsJson = JSON.stringify(tags);

		await db
			.prepare(
				`INSERT INTO notes (path, course, title, content, sha256, size_bytes, updated_at, doc_date, tags_json)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
				 ON CONFLICT(path) DO UPDATE SET
				   course = excluded.course,
				   title = excluded.title,
				   content = excluded.content,
				   sha256 = excluded.sha256,
				   size_bytes = excluded.size_bytes,
				   updated_at = excluded.updated_at,
				   doc_date = excluded.doc_date,
				   tags_json = excluded.tags_json`
			)
			.bind(path, course, title, content, sha256, sizeBytes, now, docDate, tagsJson)
			.run();

		return jsonResponse({ ok: true, path, sha256, doc_date: docDate, tags });
	}

	if (action === 'web_save_note') {
		const path = normalizeNotePath(String(body.path || ''));
		if (!path) {
			return jsonResponse({ ok: false, error: 'Invalid markdown note path (must end in .md)' }, 400);
		}
		const content = String(body.content ?? '');
		if (!content.trim()) {
			return jsonResponse({ ok: false, error: 'Note content cannot be empty' }, 400);
		}
		const stem = path.split('/').pop()?.replace(/\.md$/i, '') || 'Untitled';
		const fm = extractFrontmatterMeta(content, stem);
		const course = String(body.course || inferCourseFromPath(path));
		const title = String(body.title || fm.title || stem);
		const newSha = await sha256Hex(content);
		const sizeBytes = new TextEncoder().encode(content).byteLength;
		const baseSha = String(body.base_sha256 || '');
		const docDate = fm.date || '';
		const tagsJson = JSON.stringify(fm.tags);
		const editId = makeEditId();

		await db.batch([
			db
				.prepare(
					`INSERT INTO notes (path, course, title, content, sha256, size_bytes, updated_at, doc_date, tags_json)
					 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
					 ON CONFLICT(path) DO UPDATE SET
					   course = excluded.course,
					   title = excluded.title,
					   content = excluded.content,
					   sha256 = excluded.sha256,
					   size_bytes = excluded.size_bytes,
					   updated_at = excluded.updated_at,
					   doc_date = excluded.doc_date,
					   tags_json = excluded.tags_json`
				)
				.bind(path, course, title, content, newSha, sizeBytes, now, docDate, tagsJson),
			db
				.prepare(
					`INSERT INTO note_edits (id, op, path, old_path, course, title, content, base_sha256, new_sha256, status, detail, created_at, applied_at)
					 VALUES (?, 'upsert', ?, '', ?, ?, ?, ?, ?, 'pending', '', ?, 0)`
				)
				.bind(editId, path, course, title, content, baseSha, newSha, now)
		]);

		const pendingCount = await countPendingEdits(db);
		return jsonResponse({
			ok: true,
			edit_id: editId,
			pending_edits_count: pendingCount,
			note: {
				path,
				course,
				title,
				content,
				sha256: newSha,
				size_bytes: sizeBytes,
				updated_at: now,
				doc_date: docDate,
				tags: fm.tags
			}
		});
	}

	if (action === 'web_move_note') {
		const oldPath = normalizeNotePath(String(body.old_path || ''));
		const newPath = normalizeNotePath(String(body.new_path || ''));
		if (!oldPath || !newPath) {
			return jsonResponse({ ok: false, error: 'Valid old_path and new_path (.md) are required' }, 400);
		}
		if (oldPath === newPath) {
			return jsonResponse({ ok: false, error: 'Destination path is unchanged' }, 400);
		}
		const existing = await db
			.prepare('SELECT * FROM notes WHERE path = ?')
			.bind(oldPath)
			.first<Record<string, unknown>>();
		if (!existing) {
			return jsonResponse({ ok: false, error: `Source note not found: ${oldPath}` }, 404);
		}
		const collision = await db
			.prepare('SELECT path FROM notes WHERE path = ?')
			.bind(newPath)
			.first<{ path: string }>();
		if (collision && !body.overwrite) {
			return jsonResponse({ ok: false, error: `A note already exists at ${newPath}` }, 409);
		}

		const content = typeof body.content === 'string' ? body.content : String(existing.content || '');
		const stem = newPath.split('/').pop()?.replace(/\.md$/i, '') || 'Untitled';
		const fm = extractFrontmatterMeta(content, stem);
		const course = inferCourseFromPath(newPath);
		const title = String(body.title || fm.title || stem);
		const newSha = await sha256Hex(content);
		const sizeBytes = new TextEncoder().encode(content).byteLength;
		const baseSha = String(existing.sha256 || '');
		const docDate = fm.date || String(existing.doc_date || '');
		const tagsJson = JSON.stringify(fm.tags);
		const editId = makeEditId();

		await db.batch([
			db.prepare('DELETE FROM notes WHERE path = ?').bind(oldPath),
			db
				.prepare(
					`INSERT INTO notes (path, course, title, content, sha256, size_bytes, updated_at, doc_date, tags_json)
					 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
					 ON CONFLICT(path) DO UPDATE SET
					   course = excluded.course,
					   title = excluded.title,
					   content = excluded.content,
					   sha256 = excluded.sha256,
					   size_bytes = excluded.size_bytes,
					   updated_at = excluded.updated_at,
					   doc_date = excluded.doc_date,
					   tags_json = excluded.tags_json`
				)
				.bind(newPath, course, title, content, newSha, sizeBytes, now, docDate, tagsJson),
			db
				.prepare(
					`INSERT INTO note_edits (id, op, path, old_path, course, title, content, base_sha256, new_sha256, status, detail, created_at, applied_at)
					 VALUES (?, 'move', ?, ?, ?, ?, ?, ?, ?, 'pending', '', ?, 0)`
				)
				.bind(editId, newPath, oldPath, course, title, content, baseSha, newSha, now)
		]);

		const pendingCount = await countPendingEdits(db);
		return jsonResponse({
			ok: true,
			edit_id: editId,
			old_path: oldPath,
			path: newPath,
			pending_edits_count: pendingCount,
			note: {
				path: newPath,
				course,
				title,
				content,
				sha256: newSha,
				size_bytes: sizeBytes,
				updated_at: now,
				doc_date: docDate,
				tags: fm.tags
			}
		});
	}

	if (action === 'web_delete_note') {
		const path = normalizeNotePath(String(body.path || ''));
		if (!path) {
			return jsonResponse({ ok: false, error: 'Invalid note path' }, 400);
		}
		const existing = await db
			.prepare('SELECT course, title, sha256 FROM notes WHERE path = ?')
			.bind(path)
			.first<{ course: string; title: string; sha256: string }>();
		const editId = makeEditId();

		await db.batch([
			db.prepare('DELETE FROM notes WHERE path = ?').bind(path),
			db
				.prepare(
					`INSERT INTO note_edits (id, op, path, old_path, course, title, content, base_sha256, new_sha256, status, detail, created_at, applied_at)
					 VALUES (?, 'delete', ?, '', ?, ?, '', ?, '', 'pending', '', ?, 0)`
				)
				.bind(
					editId,
					path,
					existing?.course || inferCourseFromPath(path),
					existing?.title || path,
					existing?.sha256 || '',
					now
				)
		]);

		const pendingCount = await countPendingEdits(db);
		return jsonResponse({ ok: true, edit_id: editId, deleted: path, pending_edits_count: pendingCount });
	}

	if (action === 'ack_edit') {
		const id = String(body.id || '').trim();
		const status = String(body.status || 'applied').trim();
		const detail = String(body.detail || '').slice(0, 500);
		if (!id || !['applied', 'conflict', 'failed'].includes(status)) {
			return jsonResponse({ ok: false, error: 'Valid id and status (applied|conflict|failed) required' }, 400);
		}
		await db
			.prepare('UPDATE note_edits SET status = ?, detail = ?, applied_at = ? WHERE id = ?')
			.bind(status, detail, now, id)
			.run();
		return jsonResponse({ ok: true, id, status });
	}

	if (action === 'sync_heartbeat') {
		// Called every ~36 s. Each upsert is a row written (free plan: 100k/day), so only write
		// values that changed, and refresh last_vault_sync_at at most once a minute.
		const meta = await getMetaMap(db);
		const wanted: Record<string, string> = {};
		if (now - Number(meta.last_vault_sync_at || 0) >= 60_000) wanted.last_vault_sync_at = String(now);
		if (typeof body.hostname === 'string' && body.hostname.trim()) {
			wanted.last_vault_hostname = body.hostname.trim().slice(0, 80);
		}
		if (body.last_git_sync_at) {
			wanted.last_git_sync_at = String(Number(body.last_git_sync_at) || 0);
		}
		if (typeof body.last_git_commit === 'string' && body.last_git_commit.trim()) {
			wanted.last_git_commit = body.last_git_commit.trim().slice(0, 40);
		}
		for (const [key, value] of Object.entries(wanted)) {
			if (meta[key] !== value) await setMetaKey(db, key, value, now);
		}
		return jsonResponse({ ok: true, last_vault_sync_at: Number(wanted.last_vault_sync_at || meta.last_vault_sync_at || now) });
	}

	if (action === 'upsert_asset') {
		const bucket = getDriveBucket(platform);
		if (!bucket) return jsonResponse({ ok: false, error: 'DRIVE_BUCKET R2 binding not available' }, 500);
		const path = sanitizeClassPath(String(body.path || ''));
		const mimeType = String(body.mime_type || 'image/webp');
		const sha256 = String(body.sha256 || '');
		let b64 = String(body.data_b64 || '');
		const commaIdx = b64.indexOf(',');
		if (b64.startsWith('data:') && commaIdx !== -1) {
			b64 = b64.slice(commaIdx + 1);
		}
		if (!path || !b64) {
			return jsonResponse({ ok: false, error: 'Missing asset path or data_b64' }, 400);
		}
		const bytes = base64ToUint8Array(b64);
		const r2Key = `notes-assets/${path}`;
		await bucket.put(r2Key, bytes, { httpMetadata: { contentType: mimeType } });

		await db
			.prepare(
				`INSERT INTO note_assets (path, mime_type, sha256, size_bytes, r2_key, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?)
				 ON CONFLICT(path) DO UPDATE SET
				   mime_type = excluded.mime_type,
				   sha256 = excluded.sha256,
				   size_bytes = excluded.size_bytes,
				   r2_key = excluded.r2_key,
				   updated_at = excluded.updated_at`
			)
			.bind(path, mimeType, sha256, bytes.byteLength, r2Key, now)
			.run();

		return jsonResponse({ ok: true, path, size_bytes: bytes.byteLength, sha256 });
	}

	if (action === 'delete_note') {
		const path = sanitizeClassPath(String(body.path || ''));
		await db.prepare('DELETE FROM notes WHERE path = ?').bind(path).run();
		return jsonResponse({ ok: true, deleted: path });
	}

	if (action === 'prune') {
		// Called every sync cycle. Compare against the cached manifest, so an unchanged vault
		// costs a few rows, and only touch the tables when something really has to go.
		const validNotePaths = new Set<string>(body.valid_notes || []);
		const validAssetPaths = new Set<string>(body.valid_assets || []);
		const pendingRes = await db
			.prepare("SELECT path FROM note_edits WHERE status = 'pending'")
			.all<{ path: string }>();
		for (const p of pendingRes.results || []) {
			validNotePaths.add(p.path);
		}
		const manifest = await getVaultManifest(db);
		const goneNotes = Object.keys(manifest.notes).filter((path) => !validNotePaths.has(path));
		const pruneAssets = body.prune_assets !== false && Array.isArray(body.valid_assets);
		const goneAssets = pruneAssets ? Object.keys(manifest.assets).filter((path) => !validAssetPaths.has(path)) : [];
		if (goneNotes.length || goneAssets.length) {
			await setMetaKey(db, 'vault_version', `${now}-${Math.random().toString(36).slice(2, 8)}`, now);
		}
		for (const path of goneNotes) {
			await db.prepare('DELETE FROM notes WHERE path = ?').bind(path).run();
		}
		if (goneAssets.length) {
			const bucket = getDriveBucket(platform);
			for (const path of goneAssets) {
				const row = await db
					.prepare('SELECT r2_key FROM note_assets WHERE path = ?')
					.bind(path)
					.first<{ r2_key: string }>();
				if (bucket && row?.r2_key) await bucket.delete(row.r2_key).catch(() => {});
				await db.prepare('DELETE FROM note_assets WHERE path = ?').bind(path).run();
			}
		}
		return jsonResponse({ ok: true, pruned_notes: goneNotes.length, pruned_assets: goneAssets.length });
	}

	return jsonResponse({ ok: false, error: `Unknown POST action: ${action}` }, 400);
};
