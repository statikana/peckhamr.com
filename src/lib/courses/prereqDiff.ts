export interface PrereqDiscrepancy {
	hasBoth: boolean;
	differs: boolean;
	onlyInBulletin: string[];
	onlyInAtlas: string[];
}

const COURSE_CODE_RE = /\b([A-Z]{2,8})\s*(\d{3}[A-Z]?)\b/g;

function extractCourseCodes(raw: string, selfCode?: string): Set<string> {
	const out = new Set<string>();
	const upper = raw.toUpperCase();
	for (const match of upper.matchAll(COURSE_CODE_RE)) {
		const code = `${match[1]} ${match[2]}`;
		if (!selfCode || code !== selfCode.toUpperCase()) {
			out.add(code);
		}
	}
	return out;
}

function isMeaningfulPrereqText(raw?: string | null): boolean {
	if (!raw) return false;
	const trimmed = raw.trim().toLowerCase();
	return trimmed.length > 0 && trimmed !== 'none' && trimmed !== 'n/a' && trimmed !== '-';
}

/**
 * Compare CoE Bulletin / curated enforced prerequisite text against live UMich Atlas
 * (`#course-props-data` / MPathways) enforced prerequisites.
 */
export function detectPrereqDiscrepancy(
	bulletinRaw?: string | null,
	atlasRaw?: string | null,
	selfCode?: string
): PrereqDiscrepancy {
	const hasBul = isMeaningfulPrereqText(bulletinRaw);
	const hasAtlas = isMeaningfulPrereqText(atlasRaw);
	if (!hasBul || !hasAtlas) {
		return { hasBoth: false, differs: false, onlyInBulletin: [], onlyInAtlas: [] };
	}

	const bulCodes = extractCourseCodes(bulletinRaw!, selfCode);
	const atlasCodes = extractCourseCodes(atlasRaw!, selfCode);

	const onlyInBulletin = [...bulCodes].filter((c) => !atlasCodes.has(c)).sort();
	const onlyInAtlas = [...atlasCodes].filter((c) => !bulCodes.has(c)).sort();

	return {
		hasBoth: true,
		differs: onlyInBulletin.length > 0 || onlyInAtlas.length > 0,
		onlyInBulletin,
		onlyInAtlas
	};
}
