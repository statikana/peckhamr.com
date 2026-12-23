import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { resolveAuth } from '../../lib/server/auth.ts';
import { getStatus } from '../../lib/server/status.ts';

export const prerender = false;

export const load: PageServerLoad = async ({ request, platform, setHeaders }) => {
	setHeaders({
		'Cache-Control': 'private, no-store',
		'X-Robots-Tag': 'noindex, nofollow, noarchive',
		'Referrer-Policy': 'no-referrer'
	});
	const auth = await resolveAuth(request, platform).catch(() => null);
	if (!auth) redirect(302, `/api/auth?action=login&provider=google&select=1&next=${encodeURIComponent('/status/')}`);
	if (!auth.isOwner) return { authorized: false as const };
	return { authorized: true as const, status: await getStatus(platform) };
};
