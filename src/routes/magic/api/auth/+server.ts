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
import {
	buildSessionCookies,
	clearSessionCookies,
	isHttpsRequest,
	parseCookies,
	sanitizeNextPath
} from '../../../../lib/server/cf.ts';

export const trailingSlash = 'ignore';

export const OPTIONS: RequestHandler = async () => {
	return new Response(null, { status: 204, headers: CORS_HEADERS });
};

/**
 * Sends the browser back to the originating app with the failure and provider reason.
 * Never includes secrets.
 */
function oauthFailed(
	error: string,
	reason?: string,
	description?: string,
	nextPath = '/magic'
): Response {
	console.error(
		`[auth] ${error}: ${reason || 'no reason given'}${description ? ` (${description})` : ''}`
	);
	const params = new URLSearchParams({ error });
	if (reason) params.set('reason', reason.slice(0, 80));
	const sep = nextPath.includes('?') ? '&' : '?';
	return new Response(null, { status: 302, headers: { Location: `${nextPath}${sep}${params}` } });
}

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
		const provider = url.searchParams.get('provider') === 'github' ? 'github' : 'google';
		const state = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
		const redirectUri = `${url.origin}/magic/api/auth?action=callback&provider=${provider}`;
		const next = sanitizeNextPath(url.searchParams.get('next'), '/magic');
		const secure = isHttpsRequest(request) ? '; Secure' : '';

		const headers = new Headers();
		headers.append(
			'Set-Cookie',
			`magic_oauth_state=${state}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${secure}`
		);
		headers.append(
			'Set-Cookie',
			`peckhamr_oauth_next=${encodeURIComponent(next)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${secure}`
		);

		if (provider === 'google') {
			if (!googleClientId) {
				headers.set('Location', `/magic?oauth_setup=google`);
				return new Response(null, { status: 302, headers });
			}
			const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
			authUrl.searchParams.set('client_id', googleClientId);
			authUrl.searchParams.set('redirect_uri', redirectUri);
			authUrl.searchParams.set('response_type', 'code');
			authUrl.searchParams.set('scope', 'openid email profile');
			authUrl.searchParams.set('state', state);
			headers.set('Location', authUrl.toString());
			return new Response(null, { status: 302, headers });
		} else {
			if (!githubClientId) {
				headers.set('Location', `/magic?oauth_setup=github`);
				return new Response(null, { status: 302, headers });
			}
			const authUrl = new URL('https://github.com/login/oauth/authorize');
			authUrl.searchParams.set('client_id', githubClientId);
			authUrl.searchParams.set('redirect_uri', redirectUri);
			authUrl.searchParams.set('scope', 'read:user user:email');
			authUrl.searchParams.set('state', state);
			headers.set('Location', authUrl.toString());
			return new Response(null, { status: 302, headers });
		}
	}

	if (action === 'callback') {
		const provider = url.searchParams.get('provider') === 'github' ? 'github' : 'google';
		const cookies = parseCookies(request);
		const nextPath = sanitizeNextPath(cookies.peckhamr_oauth_next, '/magic');
		const code = url.searchParams.get('code') || '';
		if (!code) {
			return oauthFailed('missing_code', undefined, undefined, nextPath);
		}

		const redirectUri = `${url.origin}/magic/api/auth?action=callback&provider=${provider}`;
		const ua = request.headers.get('user-agent') || '';
		const secure = isHttpsRequest(request) ? '; Secure' : '';

		try {
			let token = '';
			if (provider === 'google') {
				const googleSecret = getEnvVar(platform, 'GOOGLE_CLIENT_SECRET');
				const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
					method: 'POST',
					headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
					body: new URLSearchParams({
						code,
						client_id: googleClientId,
						client_secret: googleSecret,
						redirect_uri: redirectUri,
						grant_type: 'authorization_code'
					})
				});
				const tokenData = (await tokenRes.json()) as {
					access_token?: string;
					error?: string;
					error_description?: string;
				};
				if (!tokenData.access_token) {
					return oauthFailed(
						'google_token_failed',
						tokenData.error,
						tokenData.error_description,
						nextPath
					);
				}

				const profileRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
					headers: { Authorization: `Bearer ${tokenData.access_token}` }
				});
				const profile = (await profileRes.json()) as {
					sub?: string;
					email?: string;
					name?: string;
					picture?: string;
				};

				const res = await upsertUserAndCreateSession(
					platform,
					{
						provider: 'google',
						providerId: profile.sub || profile.email || 'google_user',
						email: profile.email || '',
						username: profile.name || profile.email?.split('@')[0] || 'Planeswalker',
						avatarUrl: profile.picture || ''
					},
					ua
				);
				token = res.token;
			} else {
				const githubSecret = getEnvVar(platform, 'GITHUB_CLIENT_SECRET');
				const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
					method: 'POST',
					headers: {
						'Content-Type': 'application/json',
						Accept: 'application/json',
						'User-Agent': 'PeckhamrAuth/2.0'
					},
					body: JSON.stringify({
						client_id: githubClientId,
						client_secret: githubSecret,
						code,
						redirect_uri: redirectUri
					})
				});
				const tokenData = (await tokenRes.json()) as {
					access_token?: string;
					error?: string;
					error_description?: string;
				};
				if (!tokenData.access_token) {
					return oauthFailed(
						'github_token_failed',
						tokenData.error,
						tokenData.error_description,
						nextPath
					);
				}

				const userRes = await fetch('https://api.github.com/user', {
					headers: {
						Authorization: `Bearer ${tokenData.access_token}`,
						'User-Agent': 'PeckhamrAuth/2.0'
					}
				});
				const ghUser = (await userRes.json()) as {
					id?: number | string;
					login?: string;
					name?: string;
					email?: string;
					avatar_url?: string;
				};

				const res = await upsertUserAndCreateSession(
					platform,
					{
						provider: 'github',
						providerId: String(ghUser.id || ghUser.login || 'gh_user'),
						email: ghUser.email || '',
						username: ghUser.name || ghUser.login || 'Planeswalker',
						avatarUrl: ghUser.avatar_url || ''
					},
					ua
				);
				token = res.token;
			}

			const dest =
				nextPath === '/magic' ? `/magic?session_token=${encodeURIComponent(token)}` : nextPath;
			const headers = new Headers({ Location: dest });
			for (const c of buildSessionCookies(token, request)) {
				headers.append('Set-Cookie', c);
			}
			headers.append(
				'Set-Cookie',
				`peckhamr_oauth_next=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`
			);
			return new Response(null, { status: 302, headers });
		} catch (err) {
			return oauthFailed(
				'oauth_exception',
				err instanceof Error ? err.message : String(err),
				undefined,
				nextPath
			);
		}
	}

	return jsonResponse({ ok: false, error: `Unknown auth action: ${action}` }, 400);
};

export const POST: RequestHandler = async ({ request, platform }) => {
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
