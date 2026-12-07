import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
	evaluateDualProgramAsync,
	getSecondaryCatalogAsync
} from '../../../../lib/courses/dualProgram.ts';

export const GET: RequestHandler = async ({ platform }) => {
	const catalog = await getSecondaryCatalogAsync(platform?.env?.ASSETS);
	return json(catalog, {
		headers: { 'Cache-Control': 'public, max-age=300' }
	});
};

export const POST: RequestHandler = async ({ request, platform }) => {
	let body: {
		primary_key?: string;
		secondary_type?: 'major' | 'minor' | 'supplemental_studies';
		secondary_key?: string;
		completed?: string[];
		in_progress?: string[];
		planned?: string[];
	};
	try {
		body = (await request.json()) as typeof body;
	} catch {
		return json({ detail: 'Invalid JSON request body' }, { status: 400 });
	}

	if (!body.primary_key || !body.secondary_type || !body.secondary_key) {
		return json(
			{ detail: 'primary_key, secondary_type, and secondary_key are required' },
			{ status: 400 }
		);
	}

	try {
		const evaluation = await evaluateDualProgramAsync({
			primaryKey: body.primary_key,
			secondaryType: body.secondary_type,
			secondaryKey: body.secondary_key,
			completed: Array.isArray(body.completed) ? body.completed : [],
			inProgress: Array.isArray(body.in_progress) ? body.in_progress : [],
			planned: Array.isArray(body.planned) ? body.planned : [],
			assets: platform?.env?.ASSETS
		});
		return json(evaluation);
	} catch (err) {
		return json(
			{ detail: err instanceof Error ? err.message : 'Dual program evaluation failed' },
			{ status: 400 }
		);
	}
};
