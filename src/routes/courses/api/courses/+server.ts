import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { searchCoursesAsync } from '../../../../lib/courses/engine.ts';
import { tryProxyToUmflow } from '../../../../lib/courses/proxy.ts';

export const GET: RequestHandler = async ({ url, platform }) => {
	const proxied = await tryProxyToUmflow(platform, `/api/courses${url.search}`);
	if (proxied) return proxied;

	const program = url.searchParams.get('program');
	const q = url.searchParams.get('q') ?? '';
	const school = url.searchParams.get('school') ?? '';
	const subject = url.searchParams.get('subject') ?? '';
	const offered = url.searchParams.get('offered') ?? '';
	const category = url.searchParams.get('category') ?? '';
	const limitRaw = Number(url.searchParams.get('limit') ?? 60);
	const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 250) : 60;

	const results = await searchCoursesAsync(
		{ program, q, school, subject, offered, category, limit },
		platform?.env?.ASSETS
	);
	return json({
		count: results.length,
		courses: results.map((r) => ({
			code: r.code,
			title: r.title,
			credits: r.credits,
			school: r.school ?? '',
			category_key: r.category_key,
			category_label: r.category_label,
			style_class: r.style_class,
			is_mde: r.is_mde,
			offered_terms: r.offered_terms
		}))
	});
};
