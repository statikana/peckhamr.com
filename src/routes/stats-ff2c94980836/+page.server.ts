import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import {
	checkMetricsAccess,
	getDashboard,
	METRICS_PATH,
	RANGES,
	type RangeKey
} from '../../lib/server/metrics.ts';

export const prerender = false;
export const ssr = true;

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

export const load: PageServerLoad = async ({ request, platform, url, setHeaders }) => {
	setHeaders({
		'Cache-Control': 'private, no-store',
		'X-Robots-Tag': 'noindex, nofollow, noarchive',
		'Referrer-Policy': 'no-referrer'
	});

	const access = await checkMetricsAccess(request, platform);
	const loginUrl = `/api/auth?action=login&provider=google&select=1&next=${encodeURIComponent(`${METRICS_PATH}/`)}`;
	if (access.status === 'anonymous') {
		redirect(302, loginUrl);
	}
	if (access.status === 'forbidden') {
		return { authorized: false as const, who: access.who, loginUrl };
	}

	const rawRange = url.searchParams.get('range') || '7d';
	const range: RangeKey = rawRange in RANGES ? (rawRange as RangeKey) : '7d';
	const includeBots = url.searchParams.get('bots') === '1';
	const includeMe = url.searchParams.get('me') === '1';
	const dashboard = await getDashboard(platform, {
		range,
		includeBots,
		includeMe,
		tzOffsetMin: tzOffsetMinutes(TZ)
	});
	return {
		authorized: true as const,
		email: access.email,
		range,
		includeBots,
		includeMe,
		timeZone: TZ,
		dashboard
	};
};
