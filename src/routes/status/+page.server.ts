import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { services } from '../../lib/server/platform/services.ts';
import { cancelBatch, cancelJob } from '../../lib/server/runner/queue.ts';
import { releaseGpu, reserveGpu } from '../../lib/server/status/gpu.ts';
import { ownerOnly, ownerPage } from '../../lib/server/status/ownerPage.ts';
import { getStatus } from '../../lib/server/status/status.ts';

export const prerender = false;

export const load: PageServerLoad = ({ request, setHeaders }) => ownerPage(request, setHeaders, '/status/', async () => ({ status: await getStatus() }));

/** The GPU: keep it free for a while, give it back, drop what waits for it. */
export const actions: Actions = {
	reserve: async ({ request }) => {
		await ownerOnly(request);
		const form = await request.formData();
		try {
			await reserveGpu(Number(form.get('hours')), String(form.get('why') ?? ''), Date.now());
		} catch (err) {
			return fail(503, { gpu: `That didn't work: ${err instanceof Error ? err.message : err}` });
		}
	},
	release: async ({ request }) => {
		await ownerOnly(request);
		await releaseGpu();
	},
	cancel: async ({ request }) => {
		await ownerOnly(request);
		const id = String((await request.formData()).get('id') ?? '');
		const db = services().site;
		if (id === 'batch') await cancelBatch(db, Date.now());
		else await cancelJob(db, id, Date.now());
	}
};
