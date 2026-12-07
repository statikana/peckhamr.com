import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { autoBuildRoadmapAsync, validateRoadmapAsync } from '../../../../lib/courses/roadmap.ts';
import type {
	AtlasStats,
	CustomPrereqLink,
	RoadmapSemester,
	SemesterSeason
} from '../../../../lib/courses/types.ts';

export const POST: RequestHandler = async ({ request, platform }) => {
	let body: {
		action?: 'validate' | 'autobuild';
		program?: string | null;
		semesters?: RoadmapSemester[];
		completed?: string[];
		in_progress?: string[];
		target_courses?: string[];
		custom_prereqs?: Record<string, CustomPrereqLink[]>;
		atlas_overrides?: Record<string, AtlasStats>;
		start_season?: SemesterSeason;
		start_year?: number;
		max_credits_per_term?: number;
	};
	try {
		body = (await request.json()) as typeof body;
	} catch {
		return json({ detail: 'Invalid JSON request body' }, { status: 400 });
	}

	try {
		if (body.action === 'autobuild') {
			const res = await autoBuildRoadmapAsync({
				programKey: body.program,
				targetCourses: Array.isArray(body.target_courses) ? body.target_courses : [],
				completed: Array.isArray(body.completed) ? body.completed : [],
				inProgress: Array.isArray(body.in_progress) ? body.in_progress : [],
				startSeason: body.start_season ?? 'FA',
				startYear: Number.isFinite(body.start_year) ? Number(body.start_year) : 2026,
				maxCreditsPerTerm: Number.isFinite(body.max_credits_per_term)
					? Math.min(Math.max(Number(body.max_credits_per_term), 9), 20)
					: 16,
				assets: platform?.env?.ASSETS
			});
			return json(res);
		}

		const report = await validateRoadmapAsync({
			programKey: body.program,
			semesters: Array.isArray(body.semesters) ? body.semesters : [],
			completed: Array.isArray(body.completed) ? body.completed : [],
			inProgress: Array.isArray(body.in_progress) ? body.in_progress : [],
			targetCourses: Array.isArray(body.target_courses) ? body.target_courses : [],
			customPrereqs: body.custom_prereqs ?? {},
			atlasOverrides: body.atlas_overrides ?? {},
			assets: platform?.env?.ASSETS
		});
		return json({ report });
	} catch (err) {
		return json(
			{ detail: err instanceof Error ? err.message : 'Roadmap operation failed' },
			{ status: 400 }
		);
	}
};
