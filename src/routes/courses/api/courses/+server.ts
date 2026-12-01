import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { searchCourses } from '../../../../lib/courses/engine.ts';
import { tryProxyToUmflow } from '../../../../lib/courses/proxy.ts';

export const GET: RequestHandler = async ({ url, platform }) => {
	const proxied = await tryProxyToUmflow(platform, `/api/courses${url.search}`);
	if (proxied) return proxied;

	const program = url.searchParams.get('program');
	const q = url.searchParams.get('q') ?? '';
	const subject = url.searchParams.get('subject') ?? '';
	const offered = url.searchParams.get('offered') ?? '';
	const category = url.searchParams.get('category') ?? '';
	const limitRaw = Number(url.searchParams.get('limit') ?? 60);
	const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 250) : 60;

	const results = searchCourses({ program, q, subject, offered, category, limit });
	return json({
		count: results.length,
		courses: results.map((r) => ({
			code: r.code,
			title: r.title,
			credits: r.credits,
			category_key: r.category_key,
			category_label: r.category_label,
			style_class: r.style_class,
			is_mde: r.is_mde,
			offered_terms: r.offered_terms
		}))
	});
};
