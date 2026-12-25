import type { RequestHandler } from '@sveltejs/kit';
import { recordHit, type HitPayload } from '../../../../lib/server/status/metrics.ts';
import { waitUntil } from '../../../../lib/server/platform/platform.ts';

export const trailingSlash = 'ignore';

export const POST: RequestHandler = async ({ request, platform }) => {
	// Same-origin beacons only.
	const origin = request.headers.get('origin');
	if (origin && origin !== new URL(request.url).origin) {
		return new Response(null, { status: 403 });
	}
	let payload: HitPayload = {};
	try {
		const text = await request.text();
		if (text.length > 4096) return new Response(null, { status: 413 });
		payload = JSON.parse(text) as HitPayload;
	} catch {
		return new Response(null, { status: 400 });
	}
	const work = recordHit(request, payload, platform?.cf).catch((err) => {
		console.error('[metrics] failed to record hit', err);
		return false;
	});
	waitUntil(work);
	return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
};
