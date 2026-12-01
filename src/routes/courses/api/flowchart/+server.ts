import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { buildFlowchartAsync } from '../../../../lib/courses/engine.ts';
import { tryProxyToUmflow } from '../../../../lib/courses/proxy.ts';
import type { FlowchartRequest } from '../../../../lib/courses/types.ts';

export const POST: RequestHandler = async ({ request, platform }) => {
	let body: FlowchartRequest;
	try {
		body = (await request.json()) as FlowchartRequest;
	} catch {
		return json({ detail: 'Invalid JSON request body' }, { status: 400 });
	}

	const proxied = await tryProxyToUmflow(platform, '/api/flowchart', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body)
	});
	if (proxied) return proxied;

	try {
		const res = await buildFlowchartAsync(body, platform?.env?.ASSETS);
		return json(res);
	} catch (err) {
		const msg = err instanceof Error ? err.message : 'Failed to build flowchart';
		return json({ detail: msg }, { status: 400 });
	}
};
