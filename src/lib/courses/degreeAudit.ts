import { normalizeCourseCode } from './engine.ts';
import {
	detectProgramFromText,
	groupItemsIntoLines,
	LSA_INTRO_CS_PROGRAMS,
	PASSING_GRADES,
	UMICH_EXAM_EQUIVALENTS,
	type MappedEquivalent,
	type ParsedTranscript,
	type ParsedTranscriptCourse,
	type PositionedTextItem
} from './transcript.ts';

export type AuditStatus = 'complete' | 'in_progress' | 'not_complete' | 'info';

export interface AuditCourseEntry {
	term: string;
	code: string;
	title: string;
	subtitle?: string;
	credits: number;
	grade: string;
	inProgress: boolean;
	isTransfer: boolean;
	isDepartmentalX: boolean;
	directedNote?: string;
	mappedTo?: string;
}

export interface AuditRequirementRow {
	id: string;
	label: string;
	status: AuditStatus;
	valueText?: string;
	courses: AuditCourseEntry[];
	notes: string[];
	referencedCourses: string[];
	isNotUsedRow: boolean;
}

export interface AuditRequirementGroup {
	id: string;
	title: string;
	status: AuditStatus;
	metaLine?: string;
	rows: AuditRequirementRow[];
}

export interface AuditSection {
	id: string;
	title: string;
	metaLine?: string;
	groups: AuditRequirementGroup[];
}

export interface AuditProgramRow {
	program: string;
	requirementTerm?: string;
	expectedGradTerm?: string;
	checkoutStatus?: string;
}

export interface ParsedDegreeAudit {
	studentName: string | null;
	uniqname: string | null;
	generatedOn: string | null;
	ctp: number | null;
	inProgressCredits: number | null;
	gpa: number | null;
	majorGpa: number | null;
	totalRequiredCredits: number | null;
	totalCountedCredits: number | null;
	residencyCredits: number | null;
	residencyRequired: number | null;
	upperTechResidencyCredits: number | null;
	upperTechResidencyRequired: number | null;
	programs: AuditProgramRow[];
	expectedGradTerm: string | null;
	requirementTerm: string | null;
	sections: AuditSection[];
	inProgressByTerm: Record<string, string[]>;
	summaryCounts: {
		complete: number;
		in_progress: number;
		not_complete: number;
		total: number;
	};
}

export interface PdfRowBox {
	yBottom: number;
	yTop: number;
	splitX: number;
}

export interface PdfStatusIcon {
	name: string;
	x: number;
	y: number;
	w: number;
	h: number;
}

export interface PdfPageLayoutData {
	pageNumber: number;
	width: number;
	height: number;
	items: PositionedTextItem[];
	rowBoxes: PdfRowBox[];
	icons: PdfStatusIcon[];
}

export interface PdfOpsConstants {
	save: number;
	restore: number;
	transform: number;
	paintImageXObject: number;
	paintInlineImageXObject: number;
	constructPath: number;
	fill: number;
}

export interface PdfOperatorListLike {
	fnArray: number[];
	argsArray: unknown[];
}

function mulCtm(m1: number[], m2: number[]): number[] {
	return [
		m1[0] * m2[0] + m1[2] * m2[1],
		m1[1] * m2[0] + m1[3] * m2[1],
		m1[0] * m2[2] + m1[2] * m2[3],
		m1[1] * m2[2] + m1[3] * m2[3],
		m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
		m1[1] * m2[4] + m1[3] * m2[5] + m1[5]
	];
}

/**
 * Extracts table row vertical bounds (`rowBoxes`) and status icons (`icons`)
 * directly from a pdfjs page operator list without needing canvas rendering.
 */
export function extractAuditGeometryFromOperatorList(
	ops: PdfOperatorListLike,
	OPS: PdfOpsConstants
): { rowBoxes: PdfRowBox[]; icons: PdfStatusIcon[] } {
	let ctm = [1, 0, 0, 1, 0, 0];
	const stack: number[][] = [];
	const rowBoxes: PdfRowBox[] = [];
	const icons: PdfStatusIcon[] = [];

	for (let i = 0; i < ops.fnArray.length; i++) {
		const fn = ops.fnArray[i];
		const args = ops.argsArray[i] as unknown[];

		if (fn === OPS.save) {
			stack.push([...ctm]);
		} else if (fn === OPS.restore) {
			ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
		} else if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) {
			ctm = mulCtm(ctm, args as number[]);
		} else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject) {
			const x = ctm[4];
			const y = ctm[5];
			const w = Math.abs(ctm[0]);
			const h = Math.abs(ctm[3]);
			// Capture small status icons (both Page 1 legend and left status column)
			if (w >= 5 && w <= 18 && h >= 5 && h <= 18) {
				const name = typeof args?.[0] === 'string' ? args[0] : `inline_${i}`;
				icons.push({ name, x, y, w, h });
			}
		} else if (fn === OPS.constructPath && Array.isArray(args) && args.length >= 3) {
			const paintOp = args[0];
			const minMax = args[2] as ArrayLike<number> | null | undefined;
			if (paintOp === OPS.fill && minMax && minMax.length >= 4) {
				const minX = minMax[0];
				const minY = minMax[1];
				const maxX = minMax[2];
				const maxY = minMax[3];
				// Middle vertical column divider (x ~ 314.2..314.7) spans the exact [yBottom, yTop] of each row
				if (minX >= 250 && maxX <= 360 && maxX - minX < 2.5 && maxY - minY > 8) {
					const splitX = (minX + maxX) / 2;
					// Deduplicate overlapping borders within 1pt
					const dup = rowBoxes.some(
						(rb) => Math.abs(rb.yBottom - minY) < 1 && Math.abs(rb.yTop - maxY) < 1
					);
					if (!dup) {
						rowBoxes.push({ yBottom: minY, yTop: maxY, splitX });
					}
				}
			}
		}
	}

	return { rowBoxes, icons };
}

const AUDIT_COURSE_RE =
	/^(FA|WN|SP|SU|SS)\s+(\d{4})\s+([A-Z]{2,12})\s+(\d{3}[A-Z]?)\s+(.+?)\s+(\d+\.\d{2})(?:\s+(A[+-]?|B[+-]?|C[+-]?|D[+-]?|E|F|P|CR|NC|S|U|W|I|NR|T|ED|VI|\*))?$/;

const STANDALONE_VALUE_RE = /^\d+(?:\.\d{2,3})?$/;
const GROUP_STATUS_RE = /^(Complete|In Progress|Not Complete)\s*:\s*(.*)$/i;
const META_LINE_RE = /^(Credits|Courses|Units|GPA)\s*:\s*(.+)$/i;
const NOT_USED_ROW_RE = /Not Used for Graduation Requirement/i;
const GENERAL_ELECTIVES_RE = /^General Electives\b/i;

const NON_SUBJECT_WORDS = new Set([
	'OPTION',
	'AT',
	'LEVEL',
	'UNITS',
	'UNIT',
	'MIN',
	'MINIMUM',
	'CREDITS',
	'CREDIT',
	'GRADE',
	'THE',
	'AND',
	'FOR',
	'WITH',
	'FROM',
	'SELECT',
	'ONE',
	'TWO',
	'THREE',
	'FOUR',
	'TOTAL',
	'NOTE',
	'ONLY',
	'OF',
	'IN',
	'OR',
	'GPA',
	'CTP',
	'UM',
	'AA',
	'COE',
	'LSA',
	'HU',
	'LAC',
	'LACS',
	'PCDC',
	'FYWR',
	'MDE',
	'BSE',
	'BS',
	'BA',
	'BSI',
	'BBA',
	'NFC',
	'REP',
	'ENG',
	'CSE',
	'EE',
	'CE',
	'CS',
	'DS',
	'PES',
	'ULEEE',
	'ULEEES',
	'FA',
	'WN',
	'SP',
	'SU',
	'SS',
	'MAY',
	'MUST',
	'ARE',
	'BY',
	'TO',
	'AS',
	'IF',
	'NOT',
	'USED'
]);

export function isDegreeAuditText(text: string): boolean {
	if (/Degree Audit Checklist/i.test(text)) return true;
	if (/Degree Checkout Status/i.test(text) && /Requirement Term/i.test(text)) return true;
	if (/COMMON REQUIREMENTS/i.test(text) && /INTELLECTUAL BREADTH/i.test(text)) return true;
	return false;
}

/**
 * Extracts UMich course codes explicitly referenced in an audit requirement label,
 * including shorthand lists like "EECS 281, 351, 312, 373" or "OPTION 1: CHEM 125, 126, & 130",
 * without falsely matching credit counts or level numbers ("300 level", "128 req'd").
 */
export function extractReferencedCourses(label: string): string[] {
	const results: string[] = [];
	const seen = new Set<string>();
	const add = (subj: string, num: string) => {
		const code = normalizeCourseCode(`${subj} ${num}`);
		if (!seen.has(code)) {
			seen.add(code);
			results.push(code);
		}
	};

	// Match a subject + 3-digit course number, optionally followed by shorthand numbers sharing the same subject
	// Supports commas, Oxford commas (", &", ", or", ", and"), "&", "or", and "and"
	const re =
		/\b([A-Z]{2,10})\s+(\d{3}[A-Z]?)(?!\d)((?:\s*(?:,\s*(?:&|\bor\b|\band\b)|,|&|\bor\b|\band\b)\s*(?:\d{3}[A-Z]?)(?!\d))*)/g;
	let m: RegExpExecArray | null;
	while ((m = re.exec(label)) !== null) {
		const subj = m[1].toUpperCase();
		if (NON_SUBJECT_WORDS.has(subj)) continue;
		add(subj, m[2]);
		if (m[3]) {
			const tailRe = /\b(\d{3}[A-Z]?)(?!\d)/g;
			let tm: RegExpExecArray | null;
			while ((tm = tailRe.exec(m[3])) !== null) {
				add(subj, tm[1]);
			}
		}
	}

	return results;
}

/**
 * If a requirement row represents a single canonical course requirement (possibly
 * satisfied by a directed transfer credit, FYWR course, or exam equivalent), returns
 * that canonical catalog course code.
 */
function extractCanonicalTargetCourse(label: string): string | null {
	const clean = label.trim();
	if (/^ENGR\s+100\s+or\s+FYWR\b/i.test(clean)) return 'ENGR 100';
	if (/^ENGR\s+101\b.*(?:151|alternate|equivalent)/i.test(clean)) return 'ENGR 101';
	if (/^(?:OPTION|Select|Core Electives|Upper Level|Minimum|Flexible|General)/i.test(clean)) {
		return null;
	}
	const m = /^([A-Z]{2,10})\s+(\d{3}[A-Z]?)(?:\s+or\s+equivalent\b|\s*\.|\s*$)/i.exec(clean);
	if (!m) return null;
	const subj = m[1].toUpperCase();
	if (NON_SUBJECT_WORDS.has(subj)) return null;
	const refs = extractReferencedCourses(clean);
	if (refs.length !== 1) return null;
	return refs[0];
}

function parseGroupStatus(raw: string): AuditStatus {
	const low = raw.trim().toLowerCase();
	if (low === 'complete') return 'complete';
	if (low === 'in progress') return 'in_progress';
	if (low === 'not complete') return 'not_complete';
	return 'info';
}

function isAllCapsSectionHeader(line: string): boolean {
	const trimmed = line.trim();
	if (trimmed.length < 4) return false;
	if (!/[A-Z]{3,}/.test(trimmed)) return false;
	if (/^(Complete|In Progress|Not Complete)\s*:/i.test(trimmed)) return false;
	if (/^(Credits|Courses|Units|GPA|CTP|UMID|For|Page)\b/i.test(trimmed)) return false;
	return /^[A-Z0-9][A-Z0-9\s,&/\-()]+$/.test(trimmed);
}

function groupIntoYRows(
	items: PositionedTextItem[],
	tolerance = 2.5
): Array<{ y: number; cells: PositionedTextItem[]; text: string }> {
	if (items.length === 0) return [];
	const sorted = [...items].sort((a, b) =>
		Math.abs(b.y - a.y) > tolerance ? b.y - a.y : a.x - b.x
	);
	const rows: Array<{ y: number; cells: PositionedTextItem[] }> = [];
	for (const item of sorted) {
		const trimmed = item.str.trim();
		if (!trimmed) continue;
		const last = rows[rows.length - 1];
		if (last && Math.abs(last.y - item.y) <= tolerance) {
			last.cells.push(item);
		} else {
			rows.push({ y: item.y, cells: [item] });
		}
	}
	return rows.map((r) => {
		const ordered = [...r.cells].sort((a, b) => a.x - b.x);
		return {
			y: r.y,
			cells: ordered,
			text: ordered
				.map((c) => c.str.trim())
				.join(' ')
				.replace(/\s+/g, ' ')
				.trim()
		};
	});
}

function parseRightCellLines(lines: string[]): {
	valueText?: string;
	courses: AuditCourseEntry[];
	notes: string[];
} {
	let valueText: string | undefined;
	const courses: AuditCourseEntry[] = [];
	const notes: string[] = [];

	for (const rawLine of lines) {
		const line = rawLine.trim().replace(/\s+/g, ' ');
		if (!line) continue;

		if (STANDALONE_VALUE_RE.test(line)) {
			if (!valueText) valueText = line;
			continue;
		}

		const cm = AUDIT_COURSE_RE.exec(line);
		if (cm) {
			const term = `${cm[1].toUpperCase()} ${cm[2]}`;
			const subject = cm[3].toUpperCase();
			const number = cm[4].toUpperCase();
			const title = cm[5].trim();
			const credits = parseFloat(cm[6]);
			const grade = cm[7] ? cm[7].toUpperCase() : '*';
			const code = normalizeCourseCode(`${subject} ${number}`);
			courses.push({
				term,
				code,
				title,
				credits,
				grade,
				inProgress: grade === '*',
				isTransfer: grade === 'T',
				isDepartmentalX: /X$/.test(number)
			});
			continue;
		}

		const prev = courses[courses.length - 1];
		if (/has been directed to this line/i.test(line)) {
			if (prev) prev.directedNote = line;
			notes.push(line);
			continue;
		}

		// Topic subtitle lines under a course, e.g. "(Quantum Photonics)" or wrapped "(Solar Energy SelfPwr" + "Wireless)"
		if (prev) {
			if (line.startsWith('(')) {
				prev.subtitle = line;
				continue;
			}
			if (prev.subtitle && prev.subtitle.startsWith('(') && !prev.subtitle.endsWith(')')) {
				prev.subtitle = `${prev.subtitle} ${line}`;
				continue;
			}
		}

		notes.push(line);
	}

	// Clean surrounding parentheses from topic subtitles
	for (const c of courses) {
		if (c.subtitle) {
			c.subtitle = c.subtitle.replace(/^\(/, '').replace(/\)$/, '').trim();
		}
	}

	return { valueText, courses, notes };
}

function classifyStatusIcon(
	icon: PdfStatusIcon,
	legendNameMap: Map<string, AuditStatus>,
	learnedDims: Array<{ w: number; h: number; status: AuditStatus }>
): AuditStatus {
	const byName = legendNameMap.get(icon.name);
	if (byName) return byName;

	// Match closest learned row icon dimensions from Page 1 (within 0.6pt)
	let bestStatus: AuditStatus | null = null;
	let bestDist = Infinity;
	for (const d of learnedDims) {
		const dist = Math.hypot(d.w - icon.w, d.h - icon.h);
		if (dist < bestDist) {
			bestDist = dist;
			bestStatus = d.status;
		}
	}
	if (bestStatus && bestDist <= 0.8) {
		return bestStatus;
	}

	// UMich SAA_STD_DS icon dimensions:
	//   In Progress (yellow circle P): ~11.9 x 9.7
	//   Complete (green check circle): ~9.7 x 8.2
	//   Not Complete (red diamond):    ~9.6 x 9.7
	if (icon.w >= 10.8) return 'in_progress';
	if (icon.h < 9.0) return 'complete';
	return 'not_complete';
}

function parseHeaderMetadata(headerLines: string[]): {
	studentName: string | null;
	uniqname: string | null;
	generatedOn: string | null;
	ctp: number | null;
	inProgressCredits: number | null;
	gpa: number | null;
} {
	let studentName: string | null = null;
	let uniqname: string | null = null;
	let generatedOn: string | null = null;
	let ctp: number | null = null;
	let inProgressCredits: number | null = null;
	let gpa: number | null = null;

	for (const line of headerLines) {
		const forMatch = /\bFor:\s*(.+?)\s+Generated On:\s*(\S+)/i.exec(line);
		if (forMatch) {
			studentName = forMatch[1].trim();
			generatedOn = forMatch[2].trim();
		}
		const uniqMatch = /\bUniqname:\s*([A-Za-z0-9_-]+)/i.exec(line);
		if (uniqMatch) {
			uniqname = uniqMatch[1].trim().toUpperCase();
		}
		const ctpMatch = /\bCTP\s*:\s*(\d+(?:\.\d+)?)/i.exec(line);
		if (ctpMatch) {
			ctp = parseFloat(ctpMatch[1]);
		}
		const ipMatch = /\bIn Progress\s*:\s*(\d+(?:\.\d+)?)/i.exec(line);
		if (ipMatch) {
			inProgressCredits = parseFloat(ipMatch[1]);
		}
		const gpaMatch = /\bGPA\s*:\s*(\d+(?:\.\d+)?)/i.exec(line);
		if (gpaMatch) {
			gpa = parseFloat(gpaMatch[1]);
		}
	}

	return { studentName, uniqname, generatedOn, ctp, inProgressCredits, gpa };
}

function parseProgramTable(
	items: PositionedTextItem[],
	tableTopY: number,
	tableBottomY: number
): AuditProgramRow[] {
	const band = items.filter((it) => it.y < tableTopY - 1.5 && it.y > tableBottomY + 2);
	const yRows = groupIntoYRows(band, 2.5);
	const programs: AuditProgramRow[] = [];

	for (const row of yRows) {
		const progText = row.cells
			.filter((c) => c.x < 230)
			.map((c) => c.str.trim())
			.join(' ')
			.trim();
		const reqTerm = row.cells
			.filter((c) => c.x >= 230 && c.x < 325)
			.map((c) => c.str.trim())
			.join(' ')
			.trim();
		const gradTerm = row.cells
			.filter((c) => c.x >= 325 && c.x < 410)
			.map((c) => c.str.trim())
			.join(' ')
			.trim();
		const status = row.cells
			.filter((c) => c.x >= 410)
			.map((c) => c.str.trim())
			.join(' ')
			.trim();

		if (!progText) continue;
		if (/^Program$/i.test(progText)) continue;
		programs.push({
			program: progText,
			requirementTerm: reqTerm || undefined,
			expectedGradTerm: gradTerm || undefined,
			checkoutStatus: status || undefined
		});
	}

	return programs;
}

function finalizeAuditResult(params: {
	studentName: string | null;
	uniqname: string | null;
	generatedOn: string | null;
	ctp: number | null;
	inProgressCredits: number | null;
	gpa: number | null;
	programs: AuditProgramRow[];
	sections: AuditSection[];
	knownCatalogCodes?: ReadonlySet<string>;
	activeProgramKey?: string | null;
}): ParsedTranscript {
	const {
		studentName,
		uniqname,
		generatedOn,
		ctp,
		inProgressCredits,
		gpa,
		programs,
		sections,
		knownCatalogCodes,
		activeProgramKey
	} = params;

	// Detect program from Page 1 program rows FIRST (avoids template footnotes like "[CS BSE]" on CE audits)
	let detectedProgram: string | null = null;
	let detectedProgramLabel: string | null = null;
	for (const pr of programs) {
		const hit = detectProgramFromText(pr.program);
		if (hit) {
			detectedProgram = hit.key;
			detectedProgramLabel = hit.label;
			break;
		}
	}
	if (!detectedProgram) {
		for (const sec of sections) {
			const hit = detectProgramFromText(sec.title);
			if (hit) {
				detectedProgram = hit.key;
				detectedProgramLabel = hit.label;
				break;
			}
		}
	}

	const requirementTerm =
		programs.find((p) => p.requirementTerm)?.requirementTerm ?? null;
	const expectedGradTerm =
		programs.find((p) => p.expectedGradTerm)?.expectedGradTerm ?? null;

	const effectiveProgram = detectedProgram ?? activeProgramKey ?? 'ce';

	// Extract audit-level metrics & aggregate courses for the flowchart engine
	let majorGpa: number | null = null;
	let totalRequiredCredits: number | null = null;
	let totalCountedCredits: number | null = null;
	let residencyCredits: number | null = null;
	let residencyRequired: number | null = null;
	let upperTechResidencyCredits: number | null = null;
	let upperTechResidencyRequired: number | null = null;

	const completedSet = new Set<string>();
	const inProgressSet = new Set<string>();
	const mappedEquivalents: MappedEquivalent[] = [];
	const mappedPairSeen = new Set<string>();
	const mappedSources = new Set<string>();
	const entries: ParsedTranscriptCourse[] = [];
	const ignored: ParsedTranscriptCourse[] = [];
	const entrySeen = new Set<string>();
	const inProgressByTermSets = new Map<string, Set<string>>();

	let completeRows = 0;
	let inProgressRows = 0;
	let notCompleteRows = 0;

	const recordMapping = (from: string, to: string) => {
		const key = `${from}->${to}`;
		if (!mappedPairSeen.has(key)) {
			mappedPairSeen.add(key);
			mappedEquivalents.push({ from, to });
		}
		mappedSources.add(from);
	};

	for (const sec of sections) {
		for (const grp of sec.groups) {
			for (const row of grp.rows) {
				if (row.status === 'complete') completeRows++;
				else if (row.status === 'in_progress') inProgressRows++;
				else if (row.status === 'not_complete') notCompleteRows++;

				// Extract key credit/residency/GPA summary figures
				const valNum = row.valueText ? parseFloat(row.valueText) : NaN;
				if (Number.isFinite(valNum)) {
					const totalReqMatch = /\b(\d+)\s+req'd\b/i.exec(row.label);
					if (totalReqMatch) {
						totalRequiredCredits = parseInt(totalReqMatch[1], 10);
						totalCountedCredits = valNum;
					} else if (/(\d+)\s+credits\s+from\s+the\s+Ann\s+Arbor\s+Campus/i.test(row.label)) {
						const rm = /(\d+)\s+credits\s+from\s+the\s+Ann\s+Arbor\s+Campus/i.exec(row.label);
						if (rm) residencyRequired = parseInt(rm[1], 10);
						residencyCredits = valNum;
					} else if (/(\d+)\s+units\s+300\s+or\s+higher/i.test(row.label)) {
						const um = /(\d+)\s+units\s+300\s+or\s+higher/i.exec(row.label);
						if (um) upperTechResidencyRequired = parseInt(um[1], 10);
						upperTechResidencyCredits = valNum;
					} else if (/^Major\s+GPA\b/i.test(row.label)) {
						majorGpa = valNum;
					}
				}

				const canonicalTarget = extractCanonicalTargetCourse(row.label);
				const allowDirectedMapping =
					canonicalTarget !== null &&
					!row.isNotUsedRow &&
					row.courses.length === 1;

				for (const course of row.courses) {
					const entryKey = `${course.term}|${course.code}|${course.grade}|${row.isNotUsedRow ? 'nu' : 'ok'}`;

					if (row.isNotUsedRow) {
						if (!entrySeen.has(entryKey)) {
							entrySeen.add(entryKey);
							const ignoredEntry: ParsedTranscriptCourse = {
								code: course.code,
								title: course.title,
								term: course.term,
								grade: course.grade,
								hours: course.credits,
								ctp: 0,
								status: 'ignored',
								isTransfer: course.isTransfer
							};
							entries.push(ignoredEntry);
							ignored.push(ignoredEntry);
						}
						continue;
					}

					const isPassing =
						!course.inProgress && PASSING_GRADES.has(course.grade) && course.credits > 0;
					const isInProgress = course.inProgress;

					// Check if this course is directed or satisfies a single-course requirement slot
					let effectiveTarget: string | null = null;
					if (allowDirectedMapping && canonicalTarget && course.code !== canonicalTarget) {
						const isExamEquiv = UMICH_EXAM_EQUIVALENTS[course.code] === canonicalTarget;
						const labelAllowsSub = /\bor\s+(?:equivalent|FYWR|alternate)\b/i.test(row.label);
						if (
							course.isDepartmentalX ||
							Boolean(course.directedNote) ||
							isExamEquiv ||
							labelAllowsSub
						) {
							if (!knownCatalogCodes || knownCatalogCodes.has(canonicalTarget)) {
								effectiveTarget = canonicalTarget;
							}
						}
					}

					// Fall back to standard UMich AP/Exam equivalency map (e.g. STATS 180 -> STATS 250)
					if (!effectiveTarget && !course.isDepartmentalX) {
						let examTarget = UMICH_EXAM_EQUIVALENTS[course.code];
						if (examTarget) {
							if (course.code === 'EECS 180' && LSA_INTRO_CS_PROGRAMS.has(effectiveProgram)) {
								examTarget = 'EECS 183';
							}
							if (!knownCatalogCodes || knownCatalogCodes.has(examTarget)) {
								effectiveTarget = examTarget;
							}
						}
					}

					if (effectiveTarget && (isPassing || isInProgress)) {
						course.mappedTo = effectiveTarget;
						recordMapping(course.code, effectiveTarget);
					}

					const targetCode = effectiveTarget ?? course.code;

					// Unmapped departmental placeholders (e.g. ENGCMPTC 101X, HISTORY 101X) stay in the
					// audit checklist view & CTP count, but are skipped from catalog flowchart codes.
					if (!effectiveTarget && course.isDepartmentalX) {
						if (!entrySeen.has(entryKey)) {
							entrySeen.add(entryKey);
							const ignoredEntry: ParsedTranscriptCourse = {
								code: course.code,
								title: course.title,
								term: course.term,
								grade: course.grade,
								hours: course.credits,
								ctp: isPassing ? course.credits : 0,
								status: 'ignored',
								isTransfer: course.isTransfer
							};
							entries.push(ignoredEntry);
							ignored.push(ignoredEntry);
						}
						continue;
					}

					let status: ParsedTranscriptCourse['status'] = 'ignored';
					if (isPassing) {
						status = 'completed';
						completedSet.add(targetCode);
						inProgressSet.delete(targetCode);
					} else if (isInProgress) {
						status = 'in_progress';
						if (!completedSet.has(targetCode)) {
							inProgressSet.add(targetCode);
						}
						if (course.term) {
							let set = inProgressByTermSets.get(course.term);
							if (!set) {
								set = new Set<string>();
								inProgressByTermSets.set(course.term, set);
							}
							set.add(targetCode);
						}
					}

					if (!entrySeen.has(entryKey)) {
						entrySeen.add(entryKey);
						const rec: ParsedTranscriptCourse = {
							code: course.code,
							title: course.title,
							term: course.term,
							grade: course.grade,
							hours: course.credits,
							ctp: isPassing ? course.credits : 0,
							status,
							isTransfer: course.isTransfer
						};
						entries.push(rec);
						if (status === 'ignored') {
							ignored.push(rec);
						}
					}
				}
			}
		}
	}

	// Ensure raw source codes that were mapped to a canonical equivalent aren't also duplicated
	for (const src of mappedSources) {
		if (completedSet.has(src)) completedSet.delete(src);
		if (inProgressSet.has(src)) inProgressSet.delete(src);
	}

	// Sort in-progress terms chronologically (e.g. FA 2026 before WN 2027)
	const termRank = (t: string): number => {
		const m = /^(WN|SP|SU|SS|FA)\s+(\d{4})$/i.exec(t);
		if (!m) return 999999;
		const year = parseInt(m[2], 10);
		const order: Record<string, number> = { WN: 1, SP: 2, SS: 3, SU: 4, FA: 5 };
		return year * 10 + (order[m[1].toUpperCase()] ?? 9);
	};
	const inProgressByTerm: Record<string, string[]> = {};
	for (const term of [...inProgressByTermSets.keys()].sort((a, b) => termRank(a) - termRank(b))) {
		inProgressByTerm[term] = [...inProgressByTermSets.get(term)!].sort();
	}

	const audit: ParsedDegreeAudit = {
		studentName,
		uniqname,
		generatedOn,
		ctp,
		inProgressCredits,
		gpa,
		majorGpa,
		totalRequiredCredits,
		totalCountedCredits,
		residencyCredits,
		residencyRequired,
		upperTechResidencyCredits,
		upperTechResidencyRequired,
		programs,
		expectedGradTerm,
		requirementTerm,
		sections,
		inProgressByTerm,
		summaryCounts: {
			complete: completeRows,
			in_progress: inProgressRows,
			not_complete: notCompleteRows,
			total: completeRows + inProgressRows + notCompleteRows
		}
	};

	return {
		documentType: 'degree_audit',
		completed: [...completedSet].sort(),
		inProgress: [...inProgressSet].sort(),
		ignored,
		entries,
		mappedEquivalents,
		detectedProgram,
		detectedProgramLabel,
		degreeAudit: audit
	};
}

/**
 * Parses a UMich Degree Audit Checklist PDF (SAA_STD_DS.pdf / AuditChecklist_*.pdf)
 * using exact PDF text positions, vector row borders, and status icon geometry.
 */
export function parseUmichDegreeAuditPages(
	pages: PdfPageLayoutData[],
	knownCatalogCodes?: ReadonlySet<string>,
	activeProgramKey?: string | null
): ParsedTranscript {
	if (pages.length === 0) {
		return parseUmichDegreeAuditText([], knownCatalogCodes, activeProgramKey);
	}

	const hasAnyRowBoxes = pages.some((p) => p.rowBoxes.length > 0);
	if (!hasAnyRowBoxes) {
		const fallbackLines = pages.flatMap((p) => groupItemsIntoLines(p.items));
		return parseUmichDegreeAuditText(fallbackLines, knownCatalogCodes, activeProgramKey);
	}

	// 1. Parse Page 1 header, program table, and status icon legend
	const p1 = pages[0];
	const p1Rows = groupIntoYRows(p1.items, 2.5);
	const legendRow = p1Rows.find(
		(r) => /- Complete/i.test(r.text) && /- Not Complete/i.test(r.text)
	);
	const progHeaderRow = p1Rows.find(
		(r) => /\bProgram\b/i.test(r.text) && /\bRequirement Term\b/i.test(r.text)
	);
	const p1BodyTopY = legendRow ? legendRow.y - 4 : 612;

	const headerLines = p1Rows
		.filter((r) => r.y >= (progHeaderRow ? progHeaderRow.y : p1BodyTopY))
		.map((r) => r.text);
	const meta = parseHeaderMetadata(headerLines);

	const programs =
		progHeaderRow && legendRow
			? parseProgramTable(p1.items, progHeaderRow.y, legendRow.y)
			: [];

	// Map Page 1 legend icon XObject names -> AuditStatus
	const legendNameMap = new Map<string, AuditStatus>();
	const learnedDims: Array<{ w: number; h: number; status: AuditStatus }> = [];
	if (legendRow) {
		const completeCell = legendRow.cells.find((c) => /- Complete/i.test(c.str));
		const notCompleteCell = legendRow.cells.find((c) => /- Not Complete/i.test(c.str));
		const inProgressCell = legendRow.cells.find((c) => /- In Progress/i.test(c.str));
		const legendIcons = p1.icons.filter((ic) => Math.abs(ic.y - legendRow.y) <= 8);

		const nearestLeft = (targetX: number | undefined): PdfStatusIcon | null => {
			if (targetX === undefined) return null;
			let best: PdfStatusIcon | null = null;
			let bestDx = Infinity;
			for (const ic of legendIcons) {
				const dx = targetX - ic.x;
				if (dx >= 0 && dx < 30 && dx < bestDx) {
					bestDx = dx;
					best = ic;
				}
			}
			return best;
		};

		const icComp = nearestLeft(completeCell?.x);
		const icNot = nearestLeft(notCompleteCell?.x);
		const icIp = nearestLeft(inProgressCell?.x);
		if (icComp) legendNameMap.set(icComp.name, 'complete');
		if (icNot) legendNameMap.set(icNot.name, 'not_complete');
		if (icIp) legendNameMap.set(icIp.name, 'in_progress');

		// Learn actual table-row icon dimensions from Page 1 status column icons
		for (const ic of p1.icons) {
			if (ic.x >= 45 && ic.x <= 75 && ic.y < p1BodyTopY) {
				const st = legendNameMap.get(ic.name);
				if (st && !learnedDims.some((d) => d.status === st && Math.hypot(d.w - ic.w, d.h - ic.h) < 0.3)) {
					learnedDims.push({ w: ic.w, h: ic.h, status: st });
				}
			}
		}
	}

	// 2. Walk every page in reading order, combining non-row headers and bordered table rows
	const sections: AuditSection[] = [];
	const cur: { section: AuditSection | null; group: AuditRequirementGroup | null } = {
		section: null,
		group: null
	};
	let secSeq = 0;
	let grpSeq = 0;
	let rowSeq = 0;

	const ensureSection = (title: string): AuditSection => {
		const existing =
			cur.section && cur.section.title.toUpperCase() === title.toUpperCase()
				? cur.section
				: null;
		if (existing) return existing;
		const sec: AuditSection = {
			id: `sec_${++secSeq}`,
			title,
			groups: []
		};
		sections.push(sec);
		cur.section = sec;
		cur.group = null;
		return sec;
	};

	const ensureGroup = (title: string, status: AuditStatus): AuditRequirementGroup => {
		const sec = cur.section ?? ensureSection('DEGREE REQUIREMENTS');
		const grp: AuditRequirementGroup = {
			id: `grp_${++grpSeq}`,
			title,
			status,
			rows: []
		};
		sec.groups.push(grp);
		cur.group = grp;
		return grp;
	};

	for (const page of pages) {
		const pageRows = groupIntoYRows(page.items, 2.5);
		let bodyTopY = p1BodyTopY;
		if (page.pageNumber > 1) {
			const ctpRow = pageRows.find((r) => /\bCTP\b/i.test(r.text) && /\bGPA\b/i.test(r.text));
			bodyTopY = ctpRow ? ctpRow.y - 6 : 692;
		}
		const footerRow = pageRows.find((r) => /^Page\s+\d+\s+of\s+\d+$/i.test(r.text));
		const bodyBottomY = footerRow ? footerRow.y + 8 : 44;

		const rowBoxes = [...page.rowBoxes]
			.filter((rb) => rb.yTop <= bodyTopY + 4 && rb.yBottom >= bodyBottomY - 4)
			.sort((a, b) => b.yTop - a.yTop);

		// Separate body text items into inside-a-rowBox vs outside-all-rowBoxes
		const bodyItems = page.items.filter((it) => it.y <= bodyTopY && it.y >= bodyBottomY);
		const outsideItems: PositionedTextItem[] = [];
		const rowItemBuckets: PositionedTextItem[][] = rowBoxes.map(() => []);

		for (const it of bodyItems) {
			let placed = false;
			for (let rIdx = 0; rIdx < rowBoxes.length; rIdx++) {
				const rb = rowBoxes[rIdx];
				if (it.y >= rb.yBottom - 1.5 && it.y <= rb.yTop + 1.5) {
					rowItemBuckets[rIdx].push(it);
					placed = true;
					break;
				}
			}
			if (!placed) {
				outsideItems.push(it);
			}
		}

		// Build a merged top-to-bottom event stream of outside text lines and table rows
		type StreamEvent =
			| { kind: 'line'; sortY: number; text: string }
			| { kind: 'row'; sortY: number; box: PdfRowBox; items: PositionedTextItem[] };

		const events: StreamEvent[] = [];
		for (const lr of groupIntoYRows(outsideItems, 2.5)) {
			if (!lr.text || /^Page\s+\d+\s+of\s+\d+$/i.test(lr.text)) continue;
			events.push({ kind: 'line', sortY: lr.y, text: lr.text });
		}
		for (let rIdx = 0; rIdx < rowBoxes.length; rIdx++) {
			events.push({
				kind: 'row',
				sortY: rowBoxes[rIdx].yTop,
				box: rowBoxes[rIdx],
				items: rowItemBuckets[rIdx]
			});
		}
		events.sort((a, b) => b.sortY - a.sortY);

		const pageIcons = page.icons.filter(
			(ic) => ic.x >= 45 && ic.x <= 75 && ic.y <= bodyTopY + 4 && ic.y >= bodyBottomY - 4
		);

		let lastWasGroupHeader = false;
		for (const ev of events) {
			if (ev.kind === 'line') {
				const text = ev.text;
				const gm = GROUP_STATUS_RE.exec(text);
				if (gm) {
					const status = parseGroupStatus(gm[1]);
					const title = gm[2].trim();
					if (GENERAL_ELECTIVES_RE.test(title)) {
						ensureSection('GENERAL ELECTIVES');
					}
					ensureGroup(title, status);
					lastWasGroupHeader = true;
					continue;
				}

				if (META_LINE_RE.test(text)) {
					if (cur.group && cur.group.rows.length === 0) {
						cur.group.metaLine = cur.group.metaLine
							? `${cur.group.metaLine} · ${text}`
							: text;
					} else if (cur.section) {
						cur.section.metaLine = cur.section.metaLine
							? `${cur.section.metaLine} · ${text}`
							: text;
					}
					lastWasGroupHeader = false;
					continue;
				}

				if (isAllCapsSectionHeader(text)) {
					ensureSection(text);
					lastWasGroupHeader = false;
					continue;
				}

				// Wrapped continuation line of a multi-line group title
				if (lastWasGroupHeader && cur.group) {
					cur.group.title = `${cur.group.title} ${text}`.replace(/\s+/g, ' ').trim();
				}
				continue;
			}

			// Table row event
			lastWasGroupHeader = false;
			const { box, items } = ev;
			const leftItems = items.filter((it) => it.x < box.splitX);
			const rightItems = items.filter((it) => it.x >= box.splitX);

			const leftText = groupIntoYRows(leftItems, 2.5)
				.map((r) => r.text)
				.join(' ')
				.replace(/\s+/g, ' ')
				.trim();
			const rightLines = groupIntoYRows(rightItems, 2.5).map((r) => r.text);
			const parsedRight = parseRightCellLines(rightLines);

			const isNotUsedRow = NOT_USED_ROW_RE.test(leftText);

			// Handle General Electives / Not Used rows that start on a new page without a group banner
			if (
				(GENERAL_ELECTIVES_RE.test(leftText) || isNotUsedRow) &&
				(!cur.group || !/General Electives/i.test(cur.group.title))
			) {
				ensureSection('GENERAL ELECTIVES');
				ensureGroup('General Electives and Courses Not Used for Graduation', 'info');
			} else if (!cur.group) {
				ensureGroup(cur.section?.title ?? 'Requirements', 'info');
			}

			// Find matching status icon inside [yBottom, yTop]
			const rowIcon = pageIcons.find(
				(ic) => ic.y >= box.yBottom - 1.5 && ic.y <= box.yTop + 1.5
			);
			const rowStatus: AuditStatus = rowIcon
				? classifyStatusIcon(rowIcon, legendNameMap, learnedDims)
				: 'info';

			const rowObj: AuditRequirementRow = {
				id: `row_${++rowSeq}`,
				label: leftText,
				status: rowStatus,
				valueText: parsedRight.valueText,
				courses: parsedRight.courses,
				notes: parsedRight.notes,
				referencedCourses: isNotUsedRow ? [] : extractReferencedCourses(leftText),
				isNotUsedRow
			};

			cur.group!.rows.push(rowObj);
		}
	}

	return finalizeAuditResult({
		studentName: meta.studentName,
		uniqname: meta.uniqname,
		generatedOn: meta.generatedOn,
		ctp: meta.ctp,
		inProgressCredits: meta.inProgressCredits,
		gpa: meta.gpa,
		programs,
		sections,
		knownCatalogCodes,
		activeProgramKey
	});
}

/**
 * Text-only fallback parser for copy-pasted or `.txt` UMich Degree Audit Checklists
 * where PDF vector row geometry and status icons are unavailable.
 */
export function parseUmichDegreeAuditText(
	rawLines: string[],
	knownCatalogCodes?: ReadonlySet<string>,
	activeProgramKey?: string | null
): ParsedTranscript {
	const lines = rawLines.map((l) => l.trim().replace(/\s+/g, ' ')).filter(Boolean);
	const meta = parseHeaderMetadata(lines.slice(0, 25));

	const programs: AuditProgramRow[] = [];
	const sections: AuditSection[] = [];
	const cur: {
		section: AuditSection | null;
		group: AuditRequirementGroup | null;
		row: AuditRequirementRow | null;
	} = { section: null, group: null, row: null };
	let inBody = false;
	let secSeq = 0;
	let grpSeq = 0;
	let rowSeq = 0;

	const ensureSection = (title: string): AuditSection => {
		const sec: AuditSection = { id: `sec_${++secSeq}`, title, groups: [] };
		sections.push(sec);
		cur.section = sec;
		cur.group = null;
		cur.row = null;
		return sec;
	};

	const ensureGroup = (title: string, status: AuditStatus): AuditRequirementGroup => {
		const sec = cur.section ?? ensureSection('DEGREE REQUIREMENTS');
		const grp: AuditRequirementGroup = {
			id: `grp_${++grpSeq}`,
			title,
			status,
			rows: []
		};
		sec.groups.push(grp);
		cur.group = grp;
		cur.row = null;
		return grp;
	};

	const startRow = (label: string, status: AuditStatus = 'info'): AuditRequirementRow => {
		const isNotUsedRow = NOT_USED_ROW_RE.test(label);
		if (
			(GENERAL_ELECTIVES_RE.test(label) || isNotUsedRow) &&
			(!cur.group || !/General Electives/i.test(cur.group.title))
		) {
			ensureSection('GENERAL ELECTIVES');
			ensureGroup('General Electives and Courses Not Used for Graduation', 'info');
		} else if (!cur.group) {
			ensureGroup(cur.section?.title ?? 'Requirements', 'info');
		}
		const row: AuditRequirementRow = {
			id: `row_${++rowSeq}`,
			label,
			status,
			courses: [],
			notes: [],
			referencedCourses: isNotUsedRow ? [] : extractReferencedCourses(label),
			isNotUsedRow
		};
		cur.group!.rows.push(row);
		cur.row = row;
		return row;
	};

	const INLINE_COURSE_RE =
		/\b(FA|WN|SP|SU|SS)\s+(\d{4})\s+([A-Z]{2,12})\s+(\d{3}[A-Z]?)\s+(.+?)\s+(\d+\.\d{2})(?:\s+(A[+-]?|B[+-]?|C[+-]?|D[+-]?|E|F|P|CR|NC|S|U|W|I|NR|T|ED|VI|\*))?$/;

	for (const line of lines) {
		// Skip repeated page headers & footers
		if (
			/^Degree Audit Checklist Report$/i.test(line) ||
			/^For:\s*.+Generated On:/i.test(line) ||
			/^UMID:\s*\d+/i.test(line) ||
			/^CTP\s*:/i.test(line) ||
			/^Page\s+\d+\s+of\s+\d+$/i.test(line) ||
			/^\*\* This is an unofficial audit/i.test(line) ||
			/^toward degree\. An official audit/i.test(line) ||
			/^requirements below include both/i.test(line) ||
			/^-\s*Complete\s*-\s*Not Complete/i.test(line)
		) {
			if (/^-\s*Complete/i.test(line)) inBody = true;
			continue;
		}

		if (!inBody) {
			if (isAllCapsSectionHeader(line)) {
				inBody = true;
			} else if (!/^Program\s+Requirement Term/i.test(line)) {
				const termMatch = /\b(Fall|Winter|Spring|Summer)\s+(\d{4})\b/i.exec(line);
				if (termMatch) {
					const progName = line.slice(0, termMatch.index).trim();
					const rest = line.slice(termMatch.index).trim();
					const terms = [...rest.matchAll(/\b(?:Fall|Winter|Spring|Summer)\s+\d{4}\b/gi)].map(
						(m) => m[0]
					);
					if (progName) {
						programs.push({
							program: progName,
							requirementTerm: terms[0],
							expectedGradTerm: terms[1]
						});
					}
				}
				continue;
			} else {
				continue;
			}
		}

		const gm = GROUP_STATUS_RE.exec(line);
		if (gm) {
			const status = parseGroupStatus(gm[1]);
			const title = gm[2].trim();
			if (GENERAL_ELECTIVES_RE.test(title)) {
				ensureSection('GENERAL ELECTIVES');
			}
			ensureGroup(title, status);
			continue;
		}

		if (META_LINE_RE.test(line)) {
			if (cur.group && cur.group.rows.length === 0) {
				cur.group.metaLine = line;
			} else if (cur.section) {
				cur.section.metaLine = line;
			}
			continue;
		}

		if (isAllCapsSectionHeader(line)) {
			ensureSection(line);
			continue;
		}

		// Course line (either standalone or appended on same line as a requirement label)
		const cm = INLINE_COURSE_RE.exec(line);
		if (cm) {
			const prefix = line.slice(0, cm.index).trim();
			const courseStr = line.slice(cm.index).trim();
			const parsed = parseRightCellLines([courseStr]);
			if (prefix) {
				const row = startRow(
					prefix,
					parsed.courses[0]?.inProgress
						? 'in_progress'
						: cur.group?.status === 'complete'
							? 'complete'
							: 'info'
				);
				row.courses.push(...parsed.courses);
			} else {
				const row = cur.row ?? startRow(cur.group?.title ?? 'Applied Courses', 'info');
				row.courses.push(...parsed.courses);
				if (row.status === 'info' && parsed.courses[0]) {
					row.status = parsed.courses[0].inProgress ? 'in_progress' : 'complete';
				}
			}
			continue;
		}

		if (STANDALONE_VALUE_RE.test(line) && cur.row) {
			if (!cur.row.valueText) cur.row.valueText = line;
			continue;
		}

		if (/has been directed to this line/i.test(line) && cur.row) {
			const prevCourse = cur.row.courses[cur.row.courses.length - 1];
			if (prevCourse) prevCourse.directedNote = line;
			cur.row.notes.push(line);
			continue;
		}

		if (line.startsWith('(') && cur.row && cur.row.courses.length > 0) {
			const prevCourse = cur.row.courses[cur.row.courses.length - 1];
			prevCourse.subtitle = line.replace(/^\(/, '').replace(/\)$/, '').trim();
			continue;
		}

		// Otherwise treat as a requirement row label (with optional trailing value like "51.00")
		const trailingNum = /^(.*?)\s+(\d+\.\d{2,3})$/.exec(line);
		if (trailingNum && trailingNum[1].length >= 6) {
			const row = startRow(trailingNum[1].trim(), cur.group?.status ?? 'info');
			row.valueText = trailingNum[2];
		} else {
			startRow(line, cur.group?.status === 'complete' ? 'complete' : 'not_complete');
		}
	}

	return finalizeAuditResult({
		studentName: meta.studentName,
		uniqname: meta.uniqname,
		generatedOn: meta.generatedOn,
		ctp: meta.ctp,
		inProgressCredits: meta.inProgressCredits,
		gpa: meta.gpa,
		programs,
		sections,
		knownCatalogCodes,
		activeProgramKey
	});
}

/**
 * Returns unique catalog courses referenced in remaining (Not Complete) audit rows,
 * useful for building a focused prerequisite flowchart of unfinished degree requirements.
 */
export function getRemainingAuditCourses(
	audit: ParsedDegreeAudit,
	knownCatalogCodes?: ReadonlySet<string>,
	excludeCodes?: ReadonlySet<string>
): string[] {
	const out: string[] = [];
	const seen = new Set<string>();
	for (const sec of audit.sections) {
		for (const grp of sec.groups) {
			for (const row of grp.rows) {
				if (row.status !== 'not_complete' || row.isNotUsedRow) continue;
				for (const code of row.referencedCourses) {
					if (knownCatalogCodes && !knownCatalogCodes.has(code)) continue;
					if (excludeCodes && excludeCodes.has(code)) continue;
					if (!seen.has(code)) {
						seen.add(code);
						out.push(code);
					}
				}
			}
		}
	}
	return out;
}
