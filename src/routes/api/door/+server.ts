/**
 * Which address this device uses for Cosmo and Status (auth/door.ts). It's opened at peckhamr.com,
 * because that's the address that has to remember.
 */
import type { RequestHandler } from '@sveltejs/kit';
import { DOOR_COOKIE } from '../../../lib/server/auth/door.ts';

export const GET: RequestHandler = ({ url }) => {
	const tailnet = url.searchParams.get('to') === 'tailnet';
	const asked = url.searchParams.get('next') ?? '';
	const next = /^\/(cosmo|status)(\/[\w\-/]*)?$/.test(asked) ? asked : '/cosmo/';
	const cookie = `${DOOR_COOKIE}=${tailnet ? 'tailnet' : ''}; Path=/; Max-Age=${tailnet ? 400 * 86400 : 0}; Secure; SameSite=Lax`;
	return new Response(null, { status: 302, headers: { Location: next, 'Set-Cookie': cookie, 'Cache-Control': 'no-store' } });
};
