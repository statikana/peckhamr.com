import type { PageServerLoad } from './$types';
import { services } from '../../../lib/server/platform/services.ts';
import { KINDS, readActivity, type Kind } from '../../../lib/server/platform/activity.ts';
import { ownerPage } from '../../../lib/server/status/ownerPage.ts';
import { readWeek } from '../../../lib/server/status/weekly.ts';

export const prerender = false;

const PAGE = 200;

export const load: PageServerLoad = ({ request, url, setHeaders }) =>
	ownerPage(request, setHeaders, '/status/log/', async () => {
		const show = url.searchParams.get('show') ?? '';
		const kind = show in KINDS ? (show as Kind) : null;
		const now = Date.now();
		const before = Number(url.searchParams.get('before'));
		const { site, files } = services();
		const [entries, week] = await Promise.all([readActivity(site, kind, before || now + 1, PAGE), kind || before ? null : readWeek(site, files, now)]);
		return { now, kind, entries, week, older: entries.length === PAGE ? entries.at(-1)!.last : null };
	});
