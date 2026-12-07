#!/usr/bin/env node
/**
 * Reproducible UMich Semester Catalog Sync & Curriculum Integrity Validator (Workstream 1.4).
 *
 * Usage:
 *   node scripts/sync-umich-catalog.mjs --validate [--strict]
 *   node scripts/sync-umich-catalog.mjs --sync --input path/to/terms-dump.json [--terms FA26,WN27] [--dry-run]
 *   node scripts/sync-umich-catalog.mjs --sync --terms FA26,WN27 --live [--dry-run]
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'static/courses-data');
const SUBJECTS_DIR = path.join(DATA_DIR, 'subjects');

const VALID_TRACK_KINDS = new Set([
	'mandatory_concentration',
	'official_concentration',
	'official_submajor',
	'official_pathway',
	'official_track',
	'suggested_focus'
]);

function subjectOfCode(code) {
	const trimmed = String(code || '').trim().toUpperCase();
	const idx = trimmed.indexOf(' ');
	if (idx > 0) return trimmed.slice(0, idx);
	const m = /^([A-Z]+)\d/.exec(trimmed);
	return m ? m[1] : trimmed;
}

function collectExprCodes(expr, out) {
	if (!expr || typeof expr !== 'object') return;
	if (expr.type === 'course') {
		if (expr.code) out.add(String(expr.code).trim().toUpperCase());
		return;
	}
	if (Array.isArray(expr.children)) {
		for (const ch of expr.children) collectExprCodes(ch, out);
	}
}

async function readJson(filePath) {
	return JSON.parse(await fs.readFile(filePath, 'utf8'));
}

async function loadAllShards() {
	const entries = await fs.readdir(SUBJECTS_DIR);
	const shards = new Map();
	const allCourses = new Map();
	for (const file of entries) {
		if (!file.endsWith('.json')) continue;
		const slug = file.replace(/\.json$/, '');
		const data = await readJson(path.join(SUBJECTS_DIR, file));
		shards.set(slug, data);
		for (const [code, rec] of Object.entries(data)) {
			allCourses.set(code, { slug, rec });
		}
	}
	return { shards, allCourses };
}

async function runValidate({ strict = false } = {}) {
	const errors = [];
	const warnings = [];

	const programsPayload = await readJson(path.join(DATA_DIR, 'programs.json'));
	const minorsPayload = await readJson(path.join(DATA_DIR, 'minors.json'));
	const indexList = await readJson(path.join(DATA_DIR, 'index.json'));
	const { shards, allCourses } = await loadAllShards();

	const indexMap = new Map(indexList.map((e) => [e.c, e]));

	// 1. Validate index.json <-> subject shards symmetry
	for (const entry of indexList) {
		if (!allCourses.has(entry.c)) {
			errors.push(`index.json references "${entry.c}" which is missing from subject shards`);
		}
	}
	for (const [code] of allCourses) {
		if (!indexMap.has(code)) {
			errors.push(`Subject shard contains "${code}" which is missing from index.json`);
		}
	}

	// 2. Validate all 22 degree programs + Custom Explorer
	const programKeys = new Set();
	let totalTracks = 0;
	let totalRules = 0;
	const unofferedCore = new Set();

	for (const prog of programsPayload.programs || []) {
		if (programKeys.has(prog.key)) {
			errors.push(`Duplicate program key "${prog.key}" in programs.json`);
		}
		programKeys.add(prog.key);

		for (const cat of prog.categories || []) {
			for (const code of cat.courses || []) {
				if (!indexMap.has(code)) {
					errors.push(`Program "${prog.key}" category "${cat.key}" references missing course "${code}"`);
				}
			}
		}

		for (const code of prog.mde_courses || []) {
			if (!indexMap.has(code)) {
				errors.push(`Program "${prog.key}" mde_courses references missing course "${code}"`);
			}
		}

		for (const rule of prog.requirement_rules || []) {
			totalRules++;
			for (const code of rule.courses || []) {
				if (!indexMap.has(code)) {
					errors.push(`Program "${prog.key}" rule "${rule.id}" references missing course "${code}"`);
				} else if (rule.kind === 'required_all') {
					const rec = allCourses.get(code)?.rec;
					if (rec && (!rec.offered_terms || rec.offered_terms.length === 0)) {
						unofferedCore.add(`${prog.key}: ${code}`);
					}
				}
			}
		}

		const trackKeys = new Set();
		for (const track of prog.tracks || []) {
			totalTracks++;
			if (trackKeys.has(track.key)) {
				errors.push(`Program "${prog.key}" has duplicate track key "${track.key}"`);
			}
			trackKeys.add(track.key);

			if (!track.track_kind || !VALID_TRACK_KINDS.has(track.track_kind)) {
				errors.push(`Program "${prog.key}" track "${track.key}" has invalid or missing track_kind: "${track.track_kind}"`);
			}
			if (!track.official_note || !String(track.official_note).trim()) {
				warnings.push(`Program "${prog.key}" track "${track.key}" is missing official_note`);
			}

			const trackCourseSet = new Set(track.courses || []);
			for (const code of track.courses || []) {
				if (!indexMap.has(code)) {
					errors.push(`Program "${prog.key}" track "${track.key}" references missing course "${code}"`);
				}
			}
			for (const noteCode of Object.keys(track.course_notes || {})) {
				if (!trackCourseSet.has(noteCode)) {
					errors.push(`Program "${prog.key}" track "${track.key}" has orphan course_notes entry "${noteCode}"`);
				}
			}
		}
	}

	// 3. Validate minors.json (Minors + CoE Supplemental Studies)
	const minorKeys = new Set();
	for (const sec of minorsPayload.programs || []) {
		if (minorKeys.has(sec.key)) {
			errors.push(`Duplicate secondary program key "${sec.key}" in minors.json`);
		}
		minorKeys.add(sec.key);

		for (const ex of sec.excluded_majors || []) {
			if (!programKeys.has(ex)) {
				errors.push(`Secondary program "${sec.key}" excluded_majors references unknown program key "${ex}"`);
			}
		}
		for (const code of sec.prerequisites || []) {
			if (!indexMap.has(code)) {
				errors.push(`Secondary program "${sec.key}" prerequisite references missing course "${code}"`);
			}
		}
		for (const rule of sec.requirement_rules || []) {
			for (const code of rule.courses || []) {
				if (!indexMap.has(code)) {
					errors.push(`Secondary program "${sec.key}" rule "${rule.id}" references missing course "${code}"`);
				}
			}
		}
	}

	// 4. Validate cross-listing symmetry & prerequisite AST sanity across active program subjects
	let crossListAsymmetry = 0;
	let brokenAstRefs = 0;
	for (const [code, { rec }] of allCourses) {
		if (Array.isArray(rec.cross_listed)) {
			for (const xl of rec.cross_listed) {
				const peer = allCourses.get(xl)?.rec;
				if (peer && Array.isArray(peer.cross_listed) && !peer.cross_listed.includes(code)) {
					crossListAsymmetry++;
				}
			}
		}
		const refs = new Set();
		collectExprCodes(rec.enforced, refs);
		for (const ref of refs) {
			if (!/^[A-Z][A-Z0-9&]{1,10}\s+\d{3}[A-Z]?$/.test(ref)) {
				brokenAstRefs++;
			}
		}
	}
	if (crossListAsymmetry > 0) {
		warnings.push(`${crossListAsymmetry} cross-listed course link(s) are asymmetric across shards`);
	}
	if (brokenAstRefs > 0) {
		warnings.push(`${brokenAstRefs} enforced prerequisite AST node(s) have non-standard course code syntax`);
	}
	if (unofferedCore.size > 0) {
		warnings.push(
			`${unofferedCore.size} required_all core course(s) currently have no active offered_terms (${[...unofferedCore].slice(0, 8).join(', ')}${unofferedCore.size > 8 ? '...' : ''})`
		);
	}

	console.log('=== UMich Courses Catalog Integrity Report ===');
	console.log(`Programs: ${programsPayload.programs.length} (${totalTracks} tracks, ${totalRules} requirement rules)`);
	console.log(`Minors & Supplemental Studies: ${(minorsPayload.programs || []).length}`);
	console.log(`Subject Shards: ${shards.size} (${allCourses.size} courses in shards, ${indexList.length} in index.json)`);
	console.log(`Errors: ${errors.length} | Warnings: ${warnings.length}`);

	if (warnings.length > 0) {
		console.log('\nWarnings:');
		for (const w of warnings) console.log(`  - [WARN] ${w}`);
	}
	if (errors.length > 0) {
		console.error('\nErrors:');
		for (const e of errors) console.error(`  - [ERR] ${e}`);
		process.exitCode = 1;
		return;
	}
	if (strict && warnings.length > 0) {
		console.error('\nStrict mode enabled: failing due to warnings.');
		process.exitCode = 1;
		return;
	}
	console.log('\nCatalog validation PASSED.');
}

/**
 * Applies a normalized semester dump JSON of shape:
 * {
 *   "terms": [{ "term_code": "2610", "descr": "Fall 2026", "short_descr": "FA 2026", "badge": "FA26" }],
 *   "courses": {
 *     "EECS 281": {
 *       "offered_terms": ["FA26", "WN27"],
 *       "enrollment_capacity": 900,
 *       "enrollment_total": 845,
 *       "wait_total": 12,
 *       "cross_listed": []
 *     }
 *   }
 * }
 */
async function runSync({ inputPath, termsArg, dryRun = false }) {
	if (!inputPath) {
		console.error(
			'Sync mode requires --input <path/to/semester-dump.json> containing normalized UMich Schedule of Classes term offerings.\n' +
				'Example: node scripts/sync-umich-catalog.mjs --sync --input ./terms-fa26-wn27.json --dry-run'
		);
		process.exitCode = 1;
		return;
	}

	const dump = await readJson(path.resolve(inputPath));
	const incomingCourses = dump.courses || {};
	const { shards, allCourses } = await loadAllShards();
	const programsPayload = await readJson(path.join(DATA_DIR, 'programs.json'));
	const indexList = await readJson(path.join(DATA_DIR, 'index.json'));

	const changedSubjects = new Set();
	const updatedOfferings = [];
	const newlyUnoffered = [];
	const newlyOffered = [];

	for (const [rawCode, patch] of Object.entries(incomingCourses)) {
		const code = rawCode.trim().toUpperCase().replace(/\s+/g, ' ');
		const entry = allCourses.get(code);
		if (!entry) continue;
		const rec = entry.rec;
		const prevTerms = JSON.stringify(rec.offered_terms || []);
		const nextTerms = Array.isArray(patch.offered_terms)
			? [...new Set(patch.offered_terms.map((t) => String(t).trim().toUpperCase()))]
			: rec.offered_terms || [];

		if (prevTerms !== JSON.stringify(nextTerms)) {
			if ((rec.offered_terms || []).length > 0 && nextTerms.length === 0) {
				newlyUnoffered.push(code);
			} else if ((rec.offered_terms || []).length === 0 && nextTerms.length > 0) {
				newlyOffered.push(code);
			}
			rec.offered_terms = nextTerms;
			const hist = new Set([...(rec.historical_terms || []), ...nextTerms]);
			rec.historical_terms = [...hist].sort();
			updatedOfferings.push(code);
			changedSubjects.add(entry.slug);
		}

		for (const numField of ['enrollment_capacity', 'enrollment_total', 'wait_total', 'lecture_sections']) {
			if (typeof patch[numField] === 'number' && Number.isFinite(patch[numField]) && rec[numField] !== patch[numField]) {
				rec[numField] = patch[numField];
				changedSubjects.add(entry.slug);
			}
		}

		if (Array.isArray(patch.cross_listed)) {
			const merged = [...new Set([...(rec.cross_listed || []), ...patch.cross_listed.map((c) => String(c).trim().toUpperCase())])].filter((c) => c !== code);
			if (JSON.stringify(merged) !== JSON.stringify(rec.cross_listed || [])) {
				rec.cross_listed = merged;
				changedSubjects.add(entry.slug);
			}
		}
	}

	// Rebuild index.json entries from updated shards
	const nextIndex = indexList.map((row) => {
		const rec = allCourses.get(row.c)?.rec;
		if (!rec) return row;
		return {
			...row,
			tm: rec.offered_terms || [],
			cap: typeof rec.enrollment_capacity === 'number' ? rec.enrollment_capacity : row.cap,
			p: rec.enforced || rec.advisory ? 1 : 0
		};
	});

	console.log('=== UMich Catalog Sync Drift Report ===');
	console.log(`Source: ${inputPath}${termsArg ? ` (terms filter: ${termsArg})` : ''}`);
	console.log(`Subject shards modified: ${changedSubjects.size}`);
	console.log(`Courses with changed offerings: ${updatedOfferings.length}`);
	console.log(`Newly offered: ${newlyOffered.length} | Newly unoffered: ${newlyUnoffered.length}`);
	if (newlyUnoffered.length > 0) {
		console.log(`  Newly unoffered sample: ${newlyUnoffered.slice(0, 15).join(', ')}`);
	}

	if (dryRun) {
		console.log('\nDry run complete (no files written).');
		return;
	}

	for (const slug of changedSubjects) {
		await fs.writeFile(
			path.join(SUBJECTS_DIR, `${slug}.json`),
			JSON.stringify(shards.get(slug), null, 2) + '\n',
			'utf8'
		);
	}
	await fs.writeFile(path.join(DATA_DIR, 'index.json'), JSON.stringify(nextIndex) + '\n', 'utf8');

	if (Array.isArray(dump.terms) && dump.terms.length > 0) {
		programsPayload.terms = dump.terms;
	}
	programsPayload.sync_meta = {
		...(programsPayload.sync_meta || {}),
		last_synced_at: new Date().toISOString(),
		sync_source: path.basename(inputPath)
	};
	await fs.writeFile(
		path.join(DATA_DIR, 'programs.json'),
		JSON.stringify(programsPayload, null, 2) + '\n',
		'utf8'
	);

	console.log('\nCatalog files updated. Running post-sync integrity validation...');
	await runValidate();
}

async function main() {
	const args = process.argv.slice(2);
	const isSync = args.includes('--sync');
	const isStrict = args.includes('--strict');
	const dryRun = args.includes('--dry-run');
	const inputIdx = args.indexOf('--input');
	const inputPath = inputIdx >= 0 ? args[inputIdx + 1] : null;
	const termsIdx = args.indexOf('--terms');
	const termsArg = termsIdx >= 0 ? args[termsIdx + 1] : null;

	if (isSync) {
		await runSync({ inputPath, termsArg, dryRun });
	} else {
		await runValidate({ strict: isStrict });
	}
}

main().catch((err) => {
	console.error(err);
	process.exitCode = 1;
});
