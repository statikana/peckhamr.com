import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { OWNER_NAME } from '../../../lib/server/auth/owner.ts';
import { deadLinks, fixDeadLinks } from '../../../lib/server/notes/vault.ts';
import { note } from '../../../lib/server/platform/activity.ts';
import { ownerOnly, ownerPage } from '../../../lib/server/status/ownerPage.ts';

export const prerender = false;

const said = (err: unknown) => (err instanceof Error ? err.message : String(err));

export const load: PageServerLoad = ({ request, setHeaders }) =>
	ownerPage(request, setHeaders, '/status/links/', () =>
		deadLinks().then(
			(report) => ({ report, error: '' }),
			(err) => ({ report: null, error: said(err) })
		)
	);

export const actions: Actions = {
	default: async ({ request }) => {
		await ownerOnly(request);
		const form = await request.formData();
		try {
			// Without a target: every one with a clear answer.
			const fix = form.has('target') ? [{ target: String(form.get('target')), to: String(form.get('to') ?? '') }] : (await deadLinks()).groups.filter((g) => g.to);
			const done = await fixDeadLinks(fix);
			if (done.links) note('notes', OWNER_NAME, `fixed ${done.links} links in ${done.notes === 1 ? 'a note' : `${done.notes} notes`}`);
			return { done };
		} catch (err) {
			return fail(502, { error: `That didn't work: ${said(err)}` });
		}
	}
};
