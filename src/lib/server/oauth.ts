import { upsertUserAndCreateSession } from '../magic/db.ts';
import {
	buildSessionCookies,
	getEnvVar,
	isHttpsRequest,
	parseCookies,
	randomHex,
	sanitizeNextPath,
	timingSafeEqualStr
} from './cf.ts';
import { grantMetricsAccess, isMetricsEmailAllowed } from './metrics.ts';

export type OAuthProvider = 'google' | 'github';

export function buildOAuthCallbackUri(origin: string, provider: OAuthProvider): string {
	return `${origin}/api/auth/callback/${provider}`;
}

/**
 * Redirects back to the app with `?auth_error=<code>&auth_reason=<detail>`, which
 * the global AuthNotice (src/lib/bloom/AuthNotice.svelte) shows on every page.
 */
function oauthFailed(
	error: string,
	reason?: string,
	description?: string,
	nextPath = '/cosmo',
	secure = ''
): Response {
	console.error(
		`[auth] ${error}: ${reason || 'no reason given'}${description ? ` (${description})` : ''}`
	);
	const params = new URLSearchParams({ auth_error: error });
	if (reason) params.set('auth_reason', reason.slice(0, 80));
	const sep = nextPath.includes('?') ? '&' : '?';
	const headers = new Headers({ Location: `${nextPath}${sep}${params}` });
	headers.append('Set-Cookie', `magic_oauth_state=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`);
	headers.append('Set-Cookie', `peckhamr_oauth_next=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`);
	return new Response(null, { status: 302, headers });
}

export function handleOAuthLogin(
	url: URL,
	request: Request,
	platform: App.Platform | undefined,
	defaultNext = '/cosmo'
): Response {
	const provider: OAuthProvider =
		url.searchParams.get('provider') === 'github' ? 'github' : 'google';
	const next = sanitizeNextPath(url.searchParams.get('next'), defaultNext);
	const state = `${Date.now().toString(36)}_${randomHex(8)}`;
	const redirectUri = buildOAuthCallbackUri(url.origin, provider);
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
		const googleClientId = getEnvVar(platform, 'GOOGLE_CLIENT_ID');
		if (!googleClientId) {
			const fallback =
				defaultNext === '/magic'
					? '/magic?oauth_setup=google'
					: `${next}?auth_error=google_not_configured`;
			headers.set('Location', fallback);
			return new Response(null, { status: 302, headers });
		}
		const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
		authUrl.searchParams.set('client_id', googleClientId);
		authUrl.searchParams.set('redirect_uri', redirectUri);
		authUrl.searchParams.set('response_type', 'code');
		authUrl.searchParams.set('scope', 'openid email profile');
		authUrl.searchParams.set('state', state);
		// Always show Google's account chooser so users can pick (or switch) accounts
		// instead of being silently signed in with whichever session is active.
		authUrl.searchParams.set('prompt', 'select_account');
		headers.set('Location', authUrl.toString());
		return new Response(null, { status: 302, headers });
	}

	const githubClientId = getEnvVar(platform, 'GITHUB_CLIENT_ID');
	if (!githubClientId) {
		const fallback =
			defaultNext === '/magic'
				? '/magic?oauth_setup=github'
				: `${next}?auth_error=github_not_configured`;
		headers.set('Location', fallback);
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

export async function handleOAuthCallback(
	url: URL,
	request: Request,
	platform: App.Platform | undefined,
	options: {
		provider: OAuthProvider;
		redirectUri?: string;
		defaultNext?: string;
	}
): Promise<Response> {
	const { provider } = options;
	const cookies = parseCookies(request);
	const nextPath = sanitizeNextPath(cookies.peckhamr_oauth_next, options.defaultNext || '/cosmo');
	const secure = isHttpsRequest(request) ? '; Secure' : '';
	const code = url.searchParams.get('code') || '';
	if (!code) {
		const providerErr = url.searchParams.get('error') || '';
		return oauthFailed(
			providerErr || 'missing_code',
			url.searchParams.get('error_description') || undefined,
			undefined,
			nextPath,
			secure
		);
	}

	// CSRF: the provider must echo back the state we set as a cookie at login.
	const returnedState = url.searchParams.get('state') || '';
	const expectedState = cookies.magic_oauth_state || '';
	if (!returnedState || !expectedState || !timingSafeEqualStr(returnedState, expectedState)) {
		return oauthFailed(
			'state_mismatch',
			expectedState ? 'state did not match' : 'login cookie missing or expired',
			undefined,
			nextPath,
			secure
		);
	}

	const redirectUri = options.redirectUri || buildOAuthCallbackUri(url.origin, provider);
	const ua = request.headers.get('user-agent') || '';

	try {
		let token = '';
		if (provider === 'google') {
			const googleClientId = getEnvVar(platform, 'GOOGLE_CLIENT_ID');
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
					nextPath,
					secure
				);
			}

			const profileRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
				headers: { Authorization: `Bearer ${tokenData.access_token}` }
			});
			const profile = (await profileRes.json()) as {
				sub?: string;
				email?: string;
				email_verified?: boolean;
				name?: string;
				picture?: string;
			};

			const res = await upsertUserAndCreateSession(
				platform,
				{
					provider: 'google',
					providerId: profile.sub || profile.email || 'google_user',
					email: profile.email || '',
					username: profile.name || profile.email?.split('@')[0] || 'User',
					avatarUrl: profile.picture || ''
				},
				ua
			);
			token = res.token;

			// Unlock the private metrics dashboard for this session only if Google
			// itself verified one of the allow-listed emails.
			if (profile.email_verified === true && isMetricsEmailAllowed(profile.email)) {
				try {
					await grantMetricsAccess(platform, token, profile.email || '');
				} catch (err) {
					console.error('[auth] failed to record metrics grant', err);
				}
			}
		} else {
			const githubClientId = getEnvVar(platform, 'GITHUB_CLIENT_ID');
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
					nextPath,
					secure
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
				email?: string | null;
				avatar_url?: string;
			};

			let email = ghUser.email || '';
			if (!email) {
				try {
					const emailsRes = await fetch('https://api.github.com/user/emails', {
						headers: {
							Authorization: `Bearer ${tokenData.access_token}`,
							'User-Agent': 'PeckhamrAuth/2.0'
						}
					});
					if (emailsRes.ok) {
						const emails = (await emailsRes.json()) as Array<{
							email?: string;
							primary?: boolean;
							verified?: boolean;
						}>;
						const primary = emails.find((e) => e.primary && e.verified) || emails.find((e) => e.verified);
						if (primary?.email) email = primary.email;
					}
				} catch {
					// Optional enrichment — providerId alone is enough
				}
			}

			const res = await upsertUserAndCreateSession(
				platform,
				{
					provider: 'github',
					providerId: String(ghUser.id || ghUser.login || 'gh_user'),
					email,
					username: ghUser.name || ghUser.login || 'User',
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
		headers.append(
			'Set-Cookie',
			`magic_oauth_state=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`
		);
		return new Response(null, { status: 302, headers });
	} catch (err) {
		return oauthFailed(
			'oauth_exception',
			err instanceof Error ? err.message : String(err),
			undefined,
			nextPath,
			secure
		);
	}
}
