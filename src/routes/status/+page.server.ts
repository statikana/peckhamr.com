import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { services } from '../../lib/server/platform/services.ts';
import { cancelBatch, cancelJob } from '../../lib/server/runner/queue.ts';
import { OWNER_NAME } from '../../lib/server/auth/owner.ts';
import { note } from '../../lib/server/platform/activity.ts';
import { releaseGpu, reserveGpu } from '../../lib/server/runner/gpu.ts';
import { countDeadLinks } from '../../lib/server/notes/vault.ts';
import { ownerOnly, ownerPage } from '../../lib/server/status/ownerPage.ts';
import { getStatus } from '../../lib/server/status/status.ts';

export const prerender = false;

export const load: PageServerLoad = ({ request, setHeaders }) => ownerPage(request, setHeaders, '/status/', async () => {
	const [status, links] = await Promise.all([getStatus(), countDeadLinks()]);
	return { status, links };
});

/** The GPU: keep it free for a while, give it back, drop what waits for it. */
export const actions: Actions = {
	reserve: async ({ request }) => {
		await ownerOnly(request);
		const form = await request.formData();
		const [hours, why] = [Number(form.get('hours')), String(form.get('why') ?? '').trim()];
		try {
			await reserveGpu(hours, why, Date.now());
			note('gpu', OWNER_NAME, `reserved the GPU for ${hours} h${why ? ` (${why})` : ''}`);
		} catch (err) {
			return fail(503, { gpu: `That didn't work: ${err instanceof Error ? err.message : err}` });
		}
	},
	release: async ({ request }) => {
		await ownerOnly(request);
		await releaseGpu();
		note('gpu', OWNER_NAME, 'gave the GPU back');
	},
	cancel: async ({ request }) => {
		await ownerOnly(request);
		const id = String((await request.formData()).get('id') ?? '');
		const db = services().site;
		if (id === 'batch') note('gpu', OWNER_NAME, `cancelled ${await cancelBatch(db, Date.now())} jobs`);
		else await cancelJob(db, id, Date.now());
	}
};
