import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getBootstrapAsync } from '../../../../lib/courses/engine.ts';
import { tryProxyToUmflow } from '../../../../lib/courses/proxy.ts';

export const GET: RequestHandler = async ({ url, platform }) => {
	const proxied = await tryProxyToUmflow(platform, `/api/bootstrap${url.search}`);
	if (proxied) return proxied;

	const program = url.searchParams.get('program');
	try {
		return json(await getBootstrapAsync(program, platform?.env?.ASSETS), {
			headers: { 'Cache-Control': 'public, max-age=300' }
		});
	} catch (err) {
		return json(
			{ detail: err instanceof Error ? err.message : 'Unknown program' },
			{ status: 404 }
		);
	}
};
