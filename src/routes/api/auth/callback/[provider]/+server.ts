import type { RequestHandler } from '@sveltejs/kit';
import { API_CORS_HEADERS, jsonResponse } from '../../../../../lib/server/cf.ts';
import { handleOAuthCallback, type OAuthProvider } from '../../../../../lib/server/oauth.ts';

export const trailingSlash = 'ignore';

export const OPTIONS: RequestHandler = async () => {
	return new Response(null, { status: 204, headers: API_CORS_HEADERS });
};

export const GET: RequestHandler = async ({ params, url, request, platform }) => {
	const raw = (params.provider || '').toLowerCase();
	if (raw !== 'google' && raw !== 'github') {
		return jsonResponse({ ok: false, error: `Unsupported OAuth provider: ${raw}` }, 400);
	}
	const provider: OAuthProvider = raw;
	return handleOAuthCallback(url, request, platform, { provider, defaultNext: '/cosmo' });
};
