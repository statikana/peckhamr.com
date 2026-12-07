import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
	computeCriticalPathAsync,
	evaluateWhatIfMajorsAsync
} from '../../../../lib/courses/whatIf.ts';

export const POST: RequestHandler = async ({ request, platform }) => {
	let body: {
		action?: 'majors' | 'critical_path';
		program?: string | null;
		completed?: string[];
		in_progress?: string[];
		target_courses?: string[];
	};
	try {
		body = (await request.json()) as typeof body;
	} catch {
		return json({ detail: 'Invalid JSON request body' }, { status: 400 });
	}

	try {
		if (body.action === 'critical_path') {
			const report = await computeCriticalPathAsync({
				programKey: body.program,
				targetCourses: Array.isArray(body.target_courses) ? body.target_courses : [],
				completed: Array.isArray(body.completed) ? body.completed : [],
				inProgress: Array.isArray(body.in_progress) ? body.in_progress : [],
				assets: platform?.env?.ASSETS
			});
			return json(report);
		}

		const majors = await evaluateWhatIfMajorsAsync({
			completed: Array.isArray(body.completed) ? body.completed : [],
			inProgress: Array.isArray(body.in_progress) ? body.in_progress : [],
			assets: platform?.env?.ASSETS
		});
		return json({ majors });
	} catch (err) {
		return json(
			{ detail: err instanceof Error ? err.message : 'What-If analysis failed' },
			{ status: 400 }
		);
	}
};
