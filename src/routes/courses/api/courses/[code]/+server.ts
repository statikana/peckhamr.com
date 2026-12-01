import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getCourseDetailAsync } from '../../../../../lib/courses/engine.ts';
import { tryProxyToUmflow } from '../../../../../lib/courses/proxy.ts';

export const GET: RequestHandler = async ({ params, url, platform }) => {
	const code = decodeURIComponent(params.code);
	const proxied = await tryProxyToUmflow(
		platform,
		`/api/courses/${encodeURIComponent(code)}${url.search}`
	);
	if (proxied) return proxied;

	const program = url.searchParams.get('program');
	const track = url.searchParams.get('track');
	const detail = await getCourseDetailAsync(code, program, track, platform?.env?.ASSETS);
	if (!detail) {
		return json({ detail: `Course "${code}" not found` }, { status: 404 });
	}
	return json(detail, {
		headers: { 'Cache-Control': 'public, max-age=300' }
	});
};
