import { normalizeCourseCode } from './engine.ts';
import type { ParsedDegreeAudit } from './degreeAudit.ts';

export interface PositionedTextItem {
	str: string;
	x: number;
	y: number;
}

export interface ParsedTranscriptCourse {
	code: string;
	title: string;
	term: string;
	grade: string | null;
	hours: number;
	ctp: number;
	status: 'completed' | 'in_progress' | 'ignored';
	isTransfer: boolean;
}

export interface MappedEquivalent {
	from: string;
	to: string;
}

export interface ParsedTranscript {
	documentType?: 'transcript' | 'degree_audit';
	completed: string[];
	inProgress: string[];
	ignored: ParsedTranscriptCourse[];
	entries: ParsedTranscriptCourse[];
	mappedEquivalents: MappedEquivalent[];
	detectedProgram: string | null;
	detectedProgramLabel: string | null;
	degreeAudit?: ParsedDegreeAudit | null;
}

/**
 * Official UMich AP / Exam / Honors credit equivalencies that satisfy standard
 * prerequisite course codes in degree flowcharts.
 */
export const UMICH_EXAM_EQUIVALENTS: Record<string, string> = {
	'EECS 180': 'ENGR 101',
	'ENGR 151': 'ENGR 101',
	'MATH 119': 'MATH 115',
	'MATH 120': 'MATH 115',
	'MATH 121': 'MATH 116',
	'MATH 156': 'MATH 116',
	'MATH 185': 'MATH 115',
	'MATH 186': 'MATH 116',
	'MATH 285': 'MATH 215',
	'MATH 286': 'MATH 216',
	'PHYSICS 139': 'PHYSICS 140',
	'PHYSICS 160': 'PHYSICS 140',
	'PHYSICS 239': 'PHYSICS 240',
	'PHYSICS 260': 'PHYSICS 240',
	'STATS 180': 'STATS 250',
	'STATS 280': 'STATS 250'
};

export const LSA_INTRO_CS_PROGRAMS = new Set(['cs_lsa', 'ds_lsa', 'math', 'econ', 'si', 'ross_bba']);

export const PASSING_GRADES = new Set([
	'A+',
	'A',
	'A-',
	'B+',
	'B',
	'B-',
	'C+',
	'C',
	'C-',
	'D+',
	'D',
	'D-',
	'P',
	'CR',
	'S',
	'T'
]);

const TERM_HEADER_RE =
	/^(Fall|Winter|Spring|Summer|Spring\/Summer)\s+(\d{4})\b/i;

// Matches UMich SSR_TSRPT_SC course rows:
//   Completed: "EECS 203 Discrete Math B+ 4.00 4.00 4.00 13.20"
//   Transfer:  "MATH 120 Exam Calc Credit I T 0.00 0.00 4.00 0.00"
//   In-Prog:   "EECS 280 Prog&Data Struct 4.00 0.00 0.00 0.00"
const COURSE_ROW_RE =
	/^([A-Z]{2,10})\s+(\d{3}[A-Z]?)\s+(.+?)\s+(?:(A[+-]?|B[+-]?|C[+-]?|D[+-]?|E|F|P|CR|NC|S|U|W|I|NR|T|ED|VI)\s+)?(\d+\.\d{2})\s+(\d+\.\d{2})\s+(\d+\.\d{2})\s+(\d+\.\d{2})$/;

export const PROGRAM_PATTERNS: Array<{ re: RegExp; key: string; label: string }> = [
	{ re: /Computer Eng(?:ineering)?\s+BSE\b/i, key: 'ce', label: 'B.S.E. Computer Engineering' },
	{ re: /Computer Sci(?:ence)?[\s-]+(?:BSE|Eng)\b/i, key: 'cs_eng', label: 'B.S.E. Computer Science (CoE)' },
	{ re: /Computer Sci(?:ence)?[\s-]+(?:BS|BA|LSA)\b/i, key: 'cs_lsa', label: 'B.S. / B.A. Computer Science (LSA)' },
	{ re: /Data Science[\s-]+(?:BSE|Eng)\b/i, key: 'ds_eng', label: 'B.S.E. Data Science (CoE)' },
	{ re: /Data Science[\s-]+(?:BS|LSA)\b/i, key: 'ds_lsa', label: 'B.S. Data Science (LSA)' },
	{ re: /Electrical Eng(?:ineering)?\s+BSE\b/i, key: 'ee', label: 'B.S.E. Electrical Engineering' },
	{ re: /Aerospace Eng(?:ineering)?\s+BSE\b/i, key: 'aero', label: 'B.S.E. Aerospace Engineering' },
	{ re: /Biomedical Eng(?:ineering)?\s+BSE\b/i, key: 'bme', label: 'B.S.E. Biomedical Engineering' },
	{ re: /Chemical Eng(?:ineering)?\s+BSE\b/i, key: 'che', label: 'B.S.E. Chemical Engineering' },
	{ re: /Civil Eng(?:ineering)?\s+BSE\b/i, key: 'cee', label: 'B.S.E. Civil Engineering' },
	{ re: /Environmental Eng(?:ineering)?\s+BSE\b/i, key: 'enve', label: 'B.S.E. Environmental Engineering' },
	{ re: /(?:Climate|Space Sciences|Meteorology).*BSE\b/i, key: 'clasp', label: 'B.S.E. Climate & Space Sciences and Engineering' },
	{ re: /Industrial\s+(?:&|and)\s+Operations\s+Eng(?:ineering)?\s+BSE\b/i, key: 'ioe', label: 'B.S.E. Industrial & Operations Engineering' },
	{ re: /Mechanical Eng(?:ineering)?\s+BSE\b/i, key: 'me', label: 'B.S.E. Mechanical Engineering' },
	{ re: /Materials Sci(?:ence)?.*BSE\b/i, key: 'mse', label: 'B.S.E. Materials Science & Engineering' },
	{ re: /Naval Arch(?:itecture)?.*BSE\b/i, key: 'name', label: 'B.S.E. Naval Architecture & Marine Engineering' },
	{ re: /Nuclear Eng(?:ineering)?.*BSE\b/i, key: 'ners', label: 'B.S.E. Nuclear Engineering & Radiological Sciences' },
	{ re: /Robotics\s+BSE\b/i, key: 'rob', label: 'B.S.E. Robotics' },
	{ re: /Mathematics\s+(?:BS|BA)\b/i, key: 'math', label: 'B.S. Mathematics (LSA)' },
	{ re: /Economics\s+(?:BS|BA)\b/i, key: 'econ', label: 'B.A. / B.S. Economics (LSA)' },
	{ re: /Information\s+BSI\b/i, key: 'si', label: 'B.S.I. Information (School of Information)' },
	{ re: /Business Admin(?:istration)?\s+BBA\b/i, key: 'ross_bba', label: 'B.B.A. Business Administration (Ross)' }
];

export function detectProgramFromText(text: string): { key: string; label: string } | null {
	for (const pat of PROGRAM_PATTERNS) {
		if (pat.re.test(text)) {
			return { key: pat.key, label: pat.label };
		}
	}
	return null;
}

export function groupItemsIntoLines(items: PositionedTextItem[]): string[] {
	if (items.length === 0) return [];
	// Sort top-to-bottom (descending Y in PDF coordinates), then left-to-right
	const sorted = [...items].sort((a, b) => (Math.abs(b.y - a.y) > 2.5 ? b.y - a.y : a.x - b.x));

	const rows: Array<{ y: number; cells: PositionedTextItem[] }> = [];
	for (const item of sorted) {
		const trimmed = item.str.trim();
		if (!trimmed) continue;
		const last = rows[rows.length - 1];
		if (last && Math.abs(last.y - item.y) <= 2.5) {
			last.cells.push(item);
		} else {
			rows.push({ y: item.y, cells: [item] });
		}
	}

	return rows.map((row) =>
		row.cells
			.sort((a, b) => a.x - b.x)
			.map((c) => c.str.trim())
			.join(' ')
			.replace(/\s+/g, ' ')
			.trim()
	);
}

/**
 * Reconstructs clean reading-order text lines from PDF text items.
 * Automatically splits UMich's landscape 2-column transcript pages into left
 * column then right column before grouping by Y.
 */
export function extractTranscriptLines(
	items: PositionedTextItem[],
	pageWidth: number,
	pageHeight: number
): string[] {
	if (pageWidth > pageHeight) {
		const midX = pageWidth / 2;
		const left = items.filter((i) => i.x < midX);
		const right = items.filter((i) => i.x >= midX);
		return [...groupItemsIntoLines(left), ...groupItemsIntoLines(right)];
	}
	return groupItemsIntoLines(items);
}

/**
 * Parses lines extracted from a UMich Wolverine Access Unofficial Transcript
 * (SSR_TSRPT_SC.pdf) into completed courses, in-progress elections, AP/Exam
 * equivalencies, and optional auto-detected degree program.
 */
export function parseUmichTranscriptLines(
	lines: string[],
	knownCatalogCodes?: ReadonlySet<string>,
	activeProgramKey?: string | null
): ParsedTranscript {
	let currentTerm = '';
	let inElectionsSection = false;
	let inTransferSection = false;
	let detectedProgram: string | null = null;
	let detectedProgramLabel: string | null = null;

	const entries: ParsedTranscriptCourse[] = [];
	const completedSet = new Set<string>();
	const inProgressSet = new Set<string>();
	const ignored: ParsedTranscriptCourse[] = [];

	for (const rawLine of lines) {
		const line = rawLine.trim().replace(/\s+/g, ' ');
		if (!line) continue;

		// Detect degree program from Program Action History (most recent appears first)
		if (!detectedProgram) {
			for (const pat of PROGRAM_PATTERNS) {
				if (pat.re.test(line)) {
					detectedProgram = pat.key;
					detectedProgramLabel = pat.label;
					break;
				}
			}
		}

		// Track term headers & section boundaries
		const termMatch = TERM_HEADER_RE.exec(line);
		if (termMatch && /Grade|Undergraduate|Graduate|Hours/i.test(line)) {
			currentTerm = `${termMatch[1]} ${termMatch[2]}`;
			inElectionsSection = false;
			inTransferSection = false;
			continue;
		}
		if (/^Elections as of:/i.test(line)) {
			inElectionsSection = true;
			inTransferSection = false;
			continue;
		}
		if (/^Transfer\s+(?:Test\s+)?Credit/i.test(line) || /^Advanced Placement$/i.test(line)) {
			inTransferSection = true;
			inElectionsSection = false;
			continue;
		}
		if (
			/^(?:Elected Term Hours|Term Total|Cumulative Total|Academic Statistics|Transfer Credit Accepted)/i.test(
				line
			)
		) {
			inElectionsSection = false;
			continue;
		}

		const m = COURSE_ROW_RE.exec(line);
		if (!m) continue;

		const subject = m[1].toUpperCase();
		const number = m[2].toUpperCase();
		const title = m[3].trim();
		const grade = m[4] ? m[4].toUpperCase() : null;
		const hours = parseFloat(m[5]);
		const msh = parseFloat(m[6]);
		const ctp = parseFloat(m[7]);
		const mhp = parseFloat(m[8]);

		const code = normalizeCourseCode(`${subject} ${number}`);
		const isTransfer = grade === 'T' || inTransferSection;

		// Skip departmental transfer placeholders like "ENGCMPTC 101X"
		if (/X$/.test(number)) {
			const entry: ParsedTranscriptCourse = {
				code,
				title,
				term: currentTerm,
				grade,
				hours,
				ctp,
				status: 'ignored',
				isTransfer
			};
			entries.push(entry);
			ignored.push(entry);
			continue;
		}

		let status: ParsedTranscriptCourse['status'] = 'ignored';
		if (grade) {
			if (PASSING_GRADES.has(grade) && ctp > 0) {
				status = 'completed';
				completedSet.add(code);
				inProgressSet.delete(code);
			}
		} else if (inElectionsSection || (hours > 0 && msh === 0 && ctp === 0 && mhp === 0)) {
			status = 'in_progress';
			if (!completedSet.has(code)) {
				inProgressSet.add(code);
			}
		}

		const entry: ParsedTranscriptCourse = {
			code,
			title,
			term: currentTerm,
			grade,
			hours,
			ctp,
			status,
			isTransfer
		};
		entries.push(entry);
		if (status === 'ignored') {
			ignored.push(entry);
		}
	}

	// Map UMich AP / Exam / Honors credit codes to their single canonical equivalent
	// (replacing the raw exam code so credits are never double-counted)
	const effectiveProgram = detectedProgram ?? activeProgramKey ?? 'ce';
	const mappedEquivalents: MappedEquivalent[] = [];
	const baseCompleted = [...completedSet];
	for (const code of baseCompleted) {
		let target = UMICH_EXAM_EQUIVALENTS[code];
		if (!target) continue;
		if (code === 'EECS 180' && LSA_INTRO_CS_PROGRAMS.has(effectiveProgram)) {
			target = 'EECS 183';
		}
		if (knownCatalogCodes && !knownCatalogCodes.has(target)) continue;
		completedSet.delete(code);
		if (!completedSet.has(target)) {
			completedSet.add(target);
			inProgressSet.delete(target);
			mappedEquivalents.push({ from: code, to: target });
		}
	}

	return {
		documentType: 'transcript',
		completed: [...completedSet].sort(),
		inProgress: [...inProgressSet].sort(),
		ignored,
		entries,
		mappedEquivalents,
		detectedProgram,
		detectedProgramLabel,
		degreeAudit: null
	};
}
