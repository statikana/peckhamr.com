import type { PageServerLoad } from './$types';
import { services } from '../../../lib/server/platform/services.ts';
import { KINDS, readActivity, type Kind } from '../../../lib/server/status/activity.ts';
import { ownerPage } from '../../../lib/server/status/ownerPage.ts';

export const prerender = false;

const PAGE = 200;

export const load: PageServerLoad = ({ request, url, setHeaders }) =>
	ownerPage(request, setHeaders, '/status/log/', async () => {
		const show = url.searchParams.get('show') ?? '';
		const kind = show in KINDS ? (show as Kind) : null;
		const now = Date.now();
		const entries = await readActivity(services().site, kind, Number(url.searchParams.get('before')) || now + 1, PAGE);
		return { now, kind, entries, older: entries.length === PAGE ? entries.at(-1)!.last : null };
	});
