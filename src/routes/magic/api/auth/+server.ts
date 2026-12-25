/** Signing in for Magic: Google and GitHub through the site's own OAuth, or a name as a guest. */
import type { RequestHandler } from '@sveltejs/kit';
import { API_CORS_HEADERS, buildSessionCookies, clearSessionCookies } from '../../../../lib/server/platform/http.ts';
import { env } from '../../../../lib/server/platform/services.ts';
import { handleOAuthCallback, handleOAuthLogin } from '../../../../lib/server/auth/oauth.ts';
import { playerOf, signInPlayer, signOut, type SignIn } from '../../../../lib/server/auth/players.ts';

export const trailingSlash = 'ignore';

function answer(data: unknown, status = 200, cookies: string[] = []): Response {
	const headers = new Headers({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...API_CORS_HEADERS });
	for (const c of cookies) headers.append('Set-Cookie', c);
	return new Response(JSON.stringify(data), { status, headers });
}

export const OPTIONS: RequestHandler = async () => new Response(null, { status: 204, headers: API_CORS_HEADERS });

export const GET: RequestHandler = async ({ url, request }) => {
	const action = url.searchParams.get('action') || 'me';
	if (action === 'me') {
		const has = (key: string) => Boolean(env(key));
		return answer({ ok: true, user: await playerOf(request), oauthConfigured: { google: has('GOOGLE_CLIENT_ID'), github: has('GITHUB_CLIENT_ID') } });
	}
	if (action === 'login') return handleOAuthLogin(url, request, '/magic');
	if (action === 'callback') {
		const provider = url.searchParams.get('provider') === 'github' ? 'github' : 'google';
		return handleOAuthCallback(url, request, { provider, redirectUri: `${url.origin}/magic/api/auth?action=callback&provider=${provider}`, defaultNext: '/magic' });
	}
	return answer({ ok: false, error: `Unknown auth action: ${action}` }, 400);
};

export const POST: RequestHandler = async ({ request, url }) => {
	const body = (await request.json()) as Record<string, unknown>;
	const s = (key: string) => String(body[key] || '').trim();
	const signIn = async (who: SignIn) => {
		const { user, token } = await signInPlayer(who, request.headers.get('user-agent') || '');
		return answer({ ok: true, user, token }, 200, buildSessionCookies(token, request));
	};

	if (body.action === 'guest_login') {
		const username = s('username').slice(0, 32);
		if (!username) return answer({ ok: false, error: 'Please enter a display name to continue as a guest.' }, 400);
		return signIn({ provider: 'guest', providerId: '', email: '', username, avatarUrl: '' });
	}
	if (body.action === 'logout') {
		await signOut(request);
		return answer({ ok: true }, 200, clearSessionCookies(request));
	}
	return answer({ ok: false, error: `Unknown auth POST action: ${body.action}` }, 400);
};
