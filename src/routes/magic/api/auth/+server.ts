/** Signing in for Magic: Google and GitHub through the site's own OAuth, or a name as a guest. */
import type { RequestHandler } from '@sveltejs/kit';
import { isLocalDevHost } from '../../../../lib/apps.ts';
import { API_CORS_HEADERS, buildSessionCookies, clearSessionCookies, getEnvVar } from '../../../../lib/server/cf.ts';
import { handleOAuthCallback, handleOAuthLogin } from '../../../../lib/server/oauth.ts';
import { playerOf, signInPlayer, signOut, type SignIn } from '../../../../lib/server/players.ts';

export const trailingSlash = 'ignore';

function answer(data: unknown, status = 200, cookies: string[] = []): Response {
	const headers = new Headers({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...API_CORS_HEADERS });
	for (const c of cookies) headers.append('Set-Cookie', c);
	return new Response(JSON.stringify(data), { status, headers });
}

export const OPTIONS: RequestHandler = async () => new Response(null, { status: 204, headers: API_CORS_HEADERS });

export const GET: RequestHandler = async ({ url, request, platform }) => {
	const action = url.searchParams.get('action') || 'me';
	if (action === 'me') {
		const has = (key: string) => Boolean(getEnvVar(platform, key));
		return answer({ ok: true, user: await playerOf(request, platform), oauthConfigured: { google: has('GOOGLE_CLIENT_ID'), github: has('GITHUB_CLIENT_ID') } });
	}
	if (action === 'login') return handleOAuthLogin(url, request, platform, '/magic');
	if (action === 'callback') {
		const provider = url.searchParams.get('provider') === 'github' ? 'github' : 'google';
		return handleOAuthCallback(url, request, platform, { provider, redirectUri: `${url.origin}/magic/api/auth?action=callback&provider=${provider}`, defaultNext: '/magic' });
	}
	return answer({ ok: false, error: `Unknown auth action: ${action}` }, 400);
};

export const POST: RequestHandler = async ({ request, url, platform }) => {
	const body = (await request.json()) as Record<string, unknown>;
	const s = (key: string) => String(body[key] || '').trim();
	const signIn = async (who: SignIn) => {
		const { user, token } = await signInPlayer(platform, who, request.headers.get('user-agent') || '');
		return answer({ ok: true, user, token }, 200, buildSessionCookies(token, request));
	};

	if (body.action === 'guest_login') {
		const username = s('username').slice(0, 32);
		if (!username) return answer({ ok: false, error: 'Please enter a display name to continue as a guest.' }, 400);
		return signIn({ provider: 'guest', providerId: '', email: '', username, avatarUrl: '' });
	}
	if (body.action === 'dev_login') {
		// Mints real sessions for any id and email, the owner's too. Local dev hosts only.
		if (!isLocalDevHost(url.host)) return answer({ ok: false, error: 'Dev login is only available on localhost.' }, 403);
		const provider = body.provider === 'google' || body.provider === 'github' ? body.provider : 'dev';
		const username = (s('username') || 'Jace Beleren').slice(0, 32);
		const slug = (gap: string) => username.toLowerCase().replace(/[^a-z0-9]/g, gap);
		return signIn({ provider, username, email: s('email') || `${slug('.')}@planeswalker.mtg`, providerId: s('providerId') || slug('_'), avatarUrl: s('avatarUrl') });
	}
	if (body.action === 'logout') {
		await signOut(request, platform);
		return answer({ ok: true }, 200, clearSessionCookies(request));
	}
	return answer({ ok: false, error: `Unknown auth POST action: ${body.action}` }, 400);
};
