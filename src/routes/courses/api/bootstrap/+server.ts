import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getBootstrap } from '../../../../lib/courses/engine.ts';
import { tryProxyToUmflow } from '../../../../lib/courses/proxy.ts';

export const GET: RequestHandler = async ({ platform }) => {
	const proxied = await tryProxyToUmflow(platform, '/api/bootstrap');
	if (proxied) return proxied;

	return json(getBootstrap(), {
		headers: { 'Cache-Control': 'public, max-age=300' }
	});
};
