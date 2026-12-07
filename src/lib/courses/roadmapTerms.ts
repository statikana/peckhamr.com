import type { RoadmapSemester, SemesterSeason } from './types.ts';

const SEASON_LABELS: Record<SemesterSeason, string> = {
	FA: 'Fall',
	WN: 'Winter',
	SP: 'Spring',
	SU: 'Summer'
};

export function formatTermLabel(season: SemesterSeason, year: number): string {
	return `${SEASON_LABELS[season]} ${year}`;
}

export function makeTermId(season: SemesterSeason, year: number): string {
	return `${season}${String(year).slice(-2)}`;
}

export function parseTermId(id: string): { season: SemesterSeason; year: number; label: string } {
	const m = /^(FA|WN|SP|SU)(\d{2,4})$/i.exec(id.trim());
	if (!m) {
		return { season: 'FA', year: 2026, label: id.trim() || 'Fall 2026' };
	}
	const season = m[1].toUpperCase() as SemesterSeason;
	const rawYear = Number(m[2]);
	const year = rawYear < 100 ? 2000 + rawYear : rawYear;
	return { season, year, label: formatTermLabel(season, year) };
}

export function createDefaultSemesters(
	startSeason: SemesterSeason = 'FA',
	startYear = 2026,
	count = 6
): RoadmapSemester[] {
	const out: RoadmapSemester[] = [];
	let season: SemesterSeason = startSeason === 'SP' || startSeason === 'SU' ? 'FA' : startSeason;
	let year = startYear;
	for (let i = 0; i < count; i++) {
		out.push({
			id: makeTermId(season, year),
			label: formatTermLabel(season, year),
			season,
			year,
			courses: []
		});
		if (season === 'FA') {
			season = 'WN';
			year += 1;
		} else {
			season = 'FA';
		}
	}
	return out;
}
