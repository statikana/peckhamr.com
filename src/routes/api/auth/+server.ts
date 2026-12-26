import { viaOf } from '../../../lib/server/auth/door.ts';
import type { RequestHandler } from '@sveltejs/kit';
import {
	addEmailAlias,
	approveDevicePair,
	FULL_SCOPES,
	RUNNER_SCOPE,
	SEARCH_SCOPE,
	createApiToken,
	createSession,
	deleteSession,
	ensureOwnerSeed,
	extractSessionToken,
	listApiTokens,
	listUserIdentities,
	listUserSessions,
	pollDevicePair,
	removeUserIdentity,
	requireOwner,
	resolveAuth,
	revokeApiToken,
	revokeSessionByHash,
	startDevicePair
} from '../../../lib/server/auth/auth.ts';
import { API_CORS_HEADERS, buildSessionCookies, clearSessionCookies, inferDeviceLabel, jsonResponse } from '../../../lib/server/platform/http.ts';
import { env, services } from '../../../lib/server/platform/services.ts';
import { handleOAuthCallback, handleOAuthLogin } from '../../../lib/server/auth/oauth.ts';
import { note } from '../../../lib/server/platform/activity.ts';

export const trailingSlash = 'ignore';

export const OPTIONS: RequestHandler = async () => {
	return new Response(null, { status: 204, headers: API_CORS_HEADERS });
};

export const GET: RequestHandler = async ({ url, request }) => {
	const action = url.searchParams.get('action') || 'me';
	const googleClientId = env('GOOGLE_CLIENT_ID');
	const githubClientId = env('GITHUB_CLIENT_ID');

	if (action === 'me') {
		const auth = await resolveAuth(request);
		const includeDevices = url.searchParams.get('include_devices') === '1';
		const db = services().site;

		let identities = undefined;
		let sessions = undefined;
		let apiTokens = undefined;
		if (auth?.isOwner && includeDevices && db) {
			[identities, sessions, apiTokens] = await Promise.all([
				listUserIdentities(db, auth.user.id),
				listUserSessions(db, auth.user.id, auth.sessionToken),
				listApiTokens(db, auth.user.id)
			]);
		}

		return jsonResponse({
			ok: true,
			authenticated: Boolean(auth),
			isOwner: Boolean(auth?.isOwner),
			authMethod: auth?.authMethod || null,
			user: auth?.user || null,
			oauthConfigured: {
				google: Boolean(googleClientId),
				github: Boolean(githubClientId)
			},
			identities,
			sessions,
			apiTokens
		});
	}

	if (action === 'login') {
		return handleOAuthLogin(url, request, '/cosmo');
	}

	if (action === 'callback') {
		const provider = url.searchParams.get('provider') === 'github' ? 'github' : 'google';
		return handleOAuthCallback(url, request, {
			provider,
			redirectUri: `${url.origin}/api/auth?action=callback&provider=${provider}`,
			defaultNext: '/cosmo'
		});
	}

	return jsonResponse({ ok: false, error: `Unknown auth GET action: ${action}` }, 400);
};

export const POST: RequestHandler = async ({ request, url }) => {
	const db = services().site;
	await ensureOwnerSeed(db);

	let body: Record<string, unknown> = {};
	try {
		body = (await request.json()) as Record<string, unknown>;
	} catch {
		return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
	}
	const action = String(body.action || '');
	const ua = request.headers.get('user-agent') || '';

	// 1. Start 6-digit / QR device pairing on an unauthenticated device
	if (action === 'pair_start') {
		const deviceLabel = String(body.device_label || '').trim() || inferDeviceLabel(ua);
		const pair = await startDevicePair(db, deviceLabel);
		const formatted = `${pair.code.slice(0, 3)}-${pair.code.slice(3)}`;
		// Over Tailscale the device that can approve is signed in at peckhamr.com, not here.
		const approveUrl = `${viaOf(request) === 'tailnet' && process.env.PUBLIC_ORIGIN ? process.env.PUBLIC_ORIGIN : url.origin}/cosmo?pair=${pair.code}`;
		return jsonResponse({
			ok: true,
			code: pair.code,
			formatted_code: formatted,
			poll_secret: pair.pollSecret,
			expires_at: pair.expiresAt,
			approve_url: approveUrl
		});
	}

	// 2. Poll waiting pairing code (returns Set-Cookie immediately when approved!)
	if (action === 'pair_poll') {
		const code = String(body.code || '');
		const pollSecret = String(body.poll_secret || '');
		const res = await pollDevicePair(db, code, pollSecret);
		if (res.status === 'approved') {
			return jsonResponse(
				{ ok: true, status: 'approved', user: res.user },
				200,
				{},
				buildSessionCookies(res.token, request)
			);
		}
		return jsonResponse({ ok: true, ...res });
	}

	// 3. Approve a waiting device from an already-signed-in owner device
	if (action === 'pair_approve') {
		const guard = await requireOwner(request);
		if (!guard.ok) return guard.response;
		const code = String(body.code || '');
		const res = await approveDevicePair(db, code, guard.auth.user.id);
		if (!res.ok) return jsonResponse({ ok: false, error: res.error }, 400);
		return jsonResponse({ ok: true, device_label: res.deviceLabel });
	}

	// 4. Sign this browser in with one of the owner's API tokens (pk_...)
	if (action === 'unlock_key') {
		const candidate = String(body.key || '').trim();
		let matchedUserId = '';
		if (candidate.startsWith('pk_')) {
			const tokenCheck = await resolveAuth(new Request(request.url, { headers: { 'X-Auth-Key': candidate } }));
			if (tokenCheck?.isOwner) matchedUserId = tokenCheck.user.id;
		}
		if (!matchedUserId) {
			return jsonResponse({ ok: false, error: 'That isn’t one of your API tokens.' }, 403);
		}

		const deviceLabel = String(body.device_label || '').trim() || inferDeviceLabel(ua);
		const { token } = await createSession(db, matchedUserId, deviceLabel, ua);
		const authAfter = await resolveAuth(new Request(request.url, { headers: { Authorization: `Bearer ${token}` } }));
		return jsonResponse(
			{ ok: true, user: authAfter?.user || null },
			200,
			{},
			buildSessionCookies(token, request)
		);
	}

	// 5. Link an additional Google email alias to the owner account
	if (action === 'add_email') {
		const guard = await requireOwner(request);
		if (!guard.ok) return guard.response;
		const res = await addEmailAlias(
			db,
			guard.auth.user.id,
			String(body.email || ''),
			String(body.label || '')
		);
		if (!res.ok) return jsonResponse({ ok: false, error: res.error }, 400);
		note('keys', guard.auth.user.username, `linked ${res.email}`);
		const identities = await listUserIdentities(db, guard.auth.user.id);
		return jsonResponse({ ok: true, email: res.email, identities });
	}

	// 6. Remove a linked identity / alias
	if (action === 'remove_identity') {
		const guard = await requireOwner(request);
		if (!guard.ok) return guard.response;
		const res = await removeUserIdentity(
			db,
			guard.auth.user.id,
			String(body.provider || ''),
			String(body.provider_id || '')
		);
		if (!res.ok) return jsonResponse({ ok: false, error: res.error }, 400);
		note('keys', guard.auth.user.username, `unlinked a ${String(body.provider || '')} account`);
		const identities = await listUserIdentities(db, guard.auth.user.id);
		return jsonResponse({ ok: true, identities });
	}

	// 7. Create a personal device API token (for CLI / shortcuts / scripts)
	if (action === 'create_token') {
		const guard = await requireOwner(request);
		if (!guard.ok) return guard.response;
		const scopes = String(body.scopes || FULL_SCOPES);
		if (![FULL_SCOPES, RUNNER_SCOPE, SEARCH_SCOPE].includes(scopes)) return jsonResponse({ ok: false, error: `scopes: '${RUNNER_SCOPE}' or '${SEARCH_SCOPE}', or leave it out` }, 400);
		const created = await createApiToken(db, guard.auth.user.id, String(body.name || 'Device Token'), scopes);
		note('keys', guard.auth.user.username, `made the token “${created.name}”`);
		const apiTokens = await listApiTokens(db, guard.auth.user.id);
		return jsonResponse({ ok: true, created, apiTokens });
	}

	// 8. Revoke an API token
	if (action === 'revoke_token') {
		const guard = await requireOwner(request);
		if (!guard.ok) return guard.response;
		const gone = (await listApiTokens(db, guard.auth.user.id)).find((t) => t.id === body.id);
		await revokeApiToken(db, guard.auth.user.id, String(body.id || ''));
		if (gone) note('keys', guard.auth.user.username, `revoked the token “${gone.name}”`);
		const apiTokens = await listApiTokens(db, guard.auth.user.id);
		return jsonResponse({ ok: true, apiTokens });
	}

	// 9. Revoke an active device session
	if (action === 'revoke_session') {
		const auth = await resolveAuth(request);
		if (!auth) return jsonResponse({ ok: false, error: 'Authentication required' }, 401);
		const gone = (await listUserSessions(db, auth.user.id)).find((x) => x.id_hash === body.id_hash);
		if ((await revokeSessionByHash(db, auth.user.id, String(body.id_hash || ''))) && gone) note('keys', auth.user.username, `signed out ${gone.device_label}`);
		const sessions = await listUserSessions(db, auth.user.id, auth.sessionToken);
		return jsonResponse({ ok: true, sessions });
	}

	// 10. Sign out current device
	if (action === 'logout') {
		const token = extractSessionToken(request);
		if (token) {
			await deleteSession(db, token);
		}
		return jsonResponse({ ok: true }, 200, {}, clearSessionCookies(request));
	}

	return jsonResponse({ ok: false, error: `Unknown auth POST action: ${action}` }, 400);
};
