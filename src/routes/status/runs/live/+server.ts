import { error, type RequestHandler } from '@sveltejs/kit';
import { live, mayRun } from '../../../../lib/server/runner/runs.ts';

/** What the runs do and what one of them says, as it happens (EventSource). ?id= picks the one. */
export const GET: RequestHandler = async ({ request, url }) => {
	if (!(await mayRun(request))) error(403, 'Only over Tailscale, from one of Ryan’s devices');
	return new Response(live(url.searchParams.get('id') ?? '', request.signal), { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' } });
};
