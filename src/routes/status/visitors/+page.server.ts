import type { PageServerLoad } from './$types';
import { getDashboard, RANGES, type RangeKey } from '../../../lib/server/status/metrics.ts';
import { ownerPage } from '../../../lib/server/status/ownerPage.ts';

export const prerender = false;

const TZ = 'America/New_York';

function tzOffsetMinutes(timeZone: string, at = new Date()): number {
	const parts = new Intl.DateTimeFormat('en-US', {
		timeZone,
		hourCycle: 'h23',
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
		hour: '2-digit',
		minute: '2-digit'
	}).formatToParts(at);
	const get = (t: string) => Number(parts.find((p) => p.type === t)?.value || 0);
	const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'));
	return Math.round((asUtc - Math.floor(at.getTime() / 60000) * 60000) / 60000);
}

export const load: PageServerLoad = ({ request, url, setHeaders }) =>
	ownerPage(request, setHeaders, '/status/visitors/', async () => {
		const asked = url.searchParams.get('range') || '7d';
		const range: RangeKey = asked in RANGES ? (asked as RangeKey) : '7d';
		const includeBots = url.searchParams.get('bots') === '1';
		const includeMe = url.searchParams.get('me') === '1';
		return { range, includeBots, includeMe, timeZone: TZ, dashboard: await getDashboard({ range, includeBots, includeMe, tzOffsetMin: tzOffsetMinutes(TZ) }) };
	});
