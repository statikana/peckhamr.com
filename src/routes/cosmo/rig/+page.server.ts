import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { rigAccess } from '../../../lib/server/rigFiles.ts';

export const prerender = false;

export const load: PageServerLoad = async ({ request, platform, setHeaders }) => {
	setHeaders({
		'Cache-Control': 'private, no-store',
		'X-Robots-Tag': 'noindex, nofollow, noarchive',
		'Referrer-Policy': 'no-referrer'
	});
	const access = await rigAccess(request, platform);
	// Google and GitHub only send people back to peckhamr.com, so over Tailscale the page offers pairing instead.
	if (access.needs === 'sign-in' && access.via === 'edge') redirect(302, `/api/auth?action=login&provider=google&select=1&next=${encodeURIComponent('/cosmo/rig/')}`);
	return { access };
};
