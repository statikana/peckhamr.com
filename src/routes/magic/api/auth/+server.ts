import type { RequestHandler } from '@sveltejs/kit';
import {
	CORS_HEADERS,
	deleteSession,
	extractSessionToken,
	getAuthenticatedUser,
	getEnvVar,
	jsonResponse,
	upsertUserAndCreateSession
} from '../../../../lib/magic/db.ts';
import { isLocalDevHost } from '../../../../lib/apps.ts';
import { buildSessionCookies, clearSessionCookies } from '../../../../lib/server/cf.ts';
import { handleOAuthCallback, handleOAuthLogin } from '../../../../lib/server/oauth.ts';

export const trailingSlash = 'ignore';

export const OPTIONS: RequestHandler = async () => {
	return new Response(null, { status: 204, headers: CORS_HEADERS });
};

export const GET: RequestHandler = async ({ url, request, platform }) => {
	const action = url.searchParams.get('action') || 'me';
	const googleClientId = getEnvVar(platform, 'GOOGLE_CLIENT_ID');
	const githubClientId = getEnvVar(platform, 'GITHUB_CLIENT_ID');

	if (action === 'me') {
		const user = await getAuthenticatedUser(request, platform);
		return jsonResponse({
			ok: true,
			user,
			oauthConfigured: {
				google: Boolean(googleClientId),
				github: Boolean(githubClientId)
			}
		});
	}

	if (action === 'login') {
		return handleOAuthLogin(url, request, platform, '/magic');
	}

	if (action === 'callback') {
		const provider = url.searchParams.get('provider') === 'github' ? 'github' : 'google';
		return handleOAuthCallback(url, request, platform, {
			provider,
			redirectUri: `${url.origin}/magic/api/auth?action=callback&provider=${provider}`,
			defaultNext: '/magic'
		});
	}

	return jsonResponse({ ok: false, error: `Unknown auth action: ${action}` }, 400);
};

export const POST: RequestHandler = async ({ request, url, platform }) => {
	const body = (await request.json()) as Record<string, any>;
	const action = String(body.action || '');
	const ua = request.headers.get('user-agent') || '';

	if (action === 'guest_login') {
		const username = String(body.username || '').trim().slice(0, 32);
		if (!username) {
			return jsonResponse(
				{ ok: false, error: 'Please enter a display name to continue as a guest.' },
				400
			);
		}
		const providerId = String(
			body.guestId ||
				`${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
		);
		const { user, token } = await upsertUserAndCreateSession(
			platform,
			{
				provider: 'guest',
				providerId,
				email: '',
				username,
				avatarUrl: ''
			},
			ua
		);

		const headers = new Headers({
			'Content-Type': 'application/json',
			'Cache-Control': 'no-store',
			...CORS_HEADERS
		});
		for (const c of buildSessionCookies(token, request)) {
			headers.append('Set-Cookie', c);
		}
		return new Response(JSON.stringify({ ok: true, user, token }), { status: 200, headers });
	}

	if (action === 'dev_login') {
		// Dev logins mint real sessions for arbitrary Google/GitHub IDs and emails,
		// which would let anyone claim the owner account. Local dev hosts only.
		if (!isLocalDevHost(url.host)) {
			return jsonResponse({ ok: false, error: 'Dev login is only available on localhost.' }, 403);
		}
		const provider =
			body.provider === 'google' || body.provider === 'github' ? body.provider : 'dev';
		const username = String(body.username || 'Jace Beleren').trim().slice(0, 32);
		const email = String(
			body.email || `${username.toLowerCase().replace(/[^a-z0-9]/g, '.')}@planeswalker.mtg`
		);
		const providerId = String(
			body.providerId || username.toLowerCase().replace(/[^a-z0-9]/g, '_')
		);
		const avatarUrl = String(body.avatarUrl || '');

		const { user, token } = await upsertUserAndCreateSession(
			platform,
			{
				provider,
				providerId,
				email,
				username,
				avatarUrl
			},
			ua
		);

		const headers = new Headers({
			'Content-Type': 'application/json',
			'Cache-Control': 'no-store',
			...CORS_HEADERS
		});
		for (const c of buildSessionCookies(token, request)) {
			headers.append('Set-Cookie', c);
		}
		return new Response(JSON.stringify({ ok: true, user, token }), { status: 200, headers });
	}

	if (action === 'logout') {
		const token = extractSessionToken(request);
		if (token) {
			await deleteSession(platform, token);
		}
		const headers = new Headers({
			'Content-Type': 'application/json',
			'Cache-Control': 'no-store',
			...CORS_HEADERS
		});
		for (const c of clearSessionCookies(request)) {
			headers.append('Set-Cookie', c);
		}
		return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
	}

	return jsonResponse({ ok: false, error: `Unknown auth POST action: ${action}` }, 400);
};
