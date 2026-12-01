import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getCourseDetail } from '../../../../../lib/courses/engine.ts';
import { tryProxyToUmflow } from '../../../../../lib/courses/proxy.ts';

export const GET: RequestHandler = async ({ params, platform }) => {
	const code = decodeURIComponent(params.code);
	const proxied = await tryProxyToUmflow(
		platform,
		`/api/courses/${encodeURIComponent(code)}`
	);
	if (proxied) return proxied;

	const detail = getCourseDetail(code);
	if (!detail) {
		return json({ detail: `Course "${code}" not found` }, { status: 404 });
	}
	return json(detail, {
		headers: { 'Cache-Control': 'public, max-age=300' }
	});
};
