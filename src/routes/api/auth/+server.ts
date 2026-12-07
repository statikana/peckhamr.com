import type { RequestHandler } from '@sveltejs/kit';
import {
	addEmailAlias,
	approveDevicePair,
	createApiToken,
	createSession,
	deleteSession,
	ensureAuthSchema,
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
} from '../../../lib/server/auth.ts';
import {
	API_CORS_HEADERS,
	buildSessionCookies,
	clearSessionCookies,
	getAuthDb,
	getEnvVar,
	inferDeviceLabel,
	isHttpsRequest,
	jsonResponse,
	randomHex,
	sanitizeNextPath,
	timingSafeEqualStr
} from '../../../lib/server/cf.ts';

export const trailingSlash = 'ignore';

export const OPTIONS: RequestHandler = async () => {
	return new Response(null, { status: 204, headers: API_CORS_HEADERS });
};

export const GET: RequestHandler = async ({ url, request, platform }) => {
	const action = url.searchParams.get('action') || 'me';
	const googleClientId = getEnvVar(platform, 'GOOGLE_CLIENT_ID');
	const githubClientId = getEnvVar(platform, 'GITHUB_CLIENT_ID');

	if (action === 'me') {
		const auth = await resolveAuth(request, platform);
		const includeDevices = url.searchParams.get('include_devices') === '1';
		const db = getAuthDb(platform);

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
		const provider = url.searchParams.get('provider') === 'github' ? 'github' : 'google';
		const next = sanitizeNextPath(url.searchParams.get('next'), '/cosmo');
		const selectAccount = url.searchParams.get('select') === '1';
		const state = `${Date.now().toString(36)}_${randomHex(8)}`;

		// Reuse the already-registered OAuth callback URI so Google/GitHub work with zero console edits
		const redirectUri = `${url.origin}/magic/api/auth?action=callback&provider=${provider}`;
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
				headers.set('Location', `${next}?auth_error=google_not_configured`);
				return new Response(null, { status: 302, headers });
			}
			const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
			authUrl.searchParams.set('client_id', googleClientId);
			authUrl.searchParams.set('redirect_uri', redirectUri);
			authUrl.searchParams.set('response_type', 'code');
			authUrl.searchParams.set('scope', 'openid email profile');
			authUrl.searchParams.set('state', state);
			if (selectAccount) {
				authUrl.searchParams.set('prompt', 'select_account');
			}
			headers.set('Location', authUrl.toString());
			return new Response(null, { status: 302, headers });
		}

		if (!githubClientId) {
			headers.set('Location', `${next}?auth_error=github_not_configured`);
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

	return jsonResponse({ ok: false, error: `Unknown auth GET action: ${action}` }, 400);
};

export const POST: RequestHandler = async ({ request, url, platform }) => {
	const db = getAuthDb(platform);
	if (!db) {
		return jsonResponse({ ok: false, error: 'AUTH_DB binding not available' }, 500);
	}
	await ensureAuthSchema(db);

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
		const approveUrl = `${url.origin}/cosmo?pair=${pair.code}`;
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
		const guard = await requireOwner(request, platform);
		if (!guard.ok) return guard.response;
		const code = String(body.code || '');
		const res = await approveDevicePair(db, code, guard.auth.user.id);
		if (!res.ok) return jsonResponse({ ok: false, error: res.error }, 400);
		return jsonResponse({ ok: true, device_label: res.deviceLabel });
	}

	// 4. Unlock browser session directly using master NOTES_SYNC_KEY or a personal pk_ API token
	if (action === 'unlock_key') {
		const candidate = String(body.key || '').trim();
		const masterKey = getEnvVar(platform, 'NOTES_SYNC_KEY').trim();
		let matchedUserId = '';

		if (candidate && masterKey && timingSafeEqualStr(candidate, masterKey)) {
			const ownerCheck = await resolveAuth(
				new Request(request.url, { headers: { 'X-Auth-Key': candidate } }),
				platform
			);
			matchedUserId = ownerCheck?.user.id || '';
		} else if (candidate.startsWith('pk_')) {
			const tokenCheck = await resolveAuth(
				new Request(request.url, { headers: { 'X-Auth-Key': candidate } }),
				platform
			);
			if (tokenCheck?.isOwner) matchedUserId = tokenCheck.user.id;
		}

		if (!matchedUserId) {
			return jsonResponse({ ok: false, error: 'Invalid sync key or device token.' }, 403);
		}

		const deviceLabel = String(body.device_label || '').trim() || inferDeviceLabel(ua);
		const { token } = await createSession(db, matchedUserId, deviceLabel, ua);
		const authAfter = await resolveAuth(
			new Request(request.url, { headers: { Authorization: `Bearer ${token}` } }),
			platform
		);
		return jsonResponse(
			{ ok: true, user: authAfter?.user || null },
			200,
			{},
			buildSessionCookies(token, request)
		);
	}

	// 5. Link an additional Google email alias to the owner account
	if (action === 'add_email') {
		const guard = await requireOwner(request, platform);
		if (!guard.ok) return guard.response;
		const res = await addEmailAlias(
			db,
			guard.auth.user.id,
			String(body.email || ''),
			String(body.label || '')
		);
		if (!res.ok) return jsonResponse({ ok: false, error: res.error }, 400);
		const identities = await listUserIdentities(db, guard.auth.user.id);
		return jsonResponse({ ok: true, email: res.email, identities });
	}

	// 6. Remove a linked identity / alias
	if (action === 'remove_identity') {
		const guard = await requireOwner(request, platform);
		if (!guard.ok) return guard.response;
		const res = await removeUserIdentity(
			db,
			guard.auth.user.id,
			String(body.provider || ''),
			String(body.provider_id || '')
		);
		if (!res.ok) return jsonResponse({ ok: false, error: res.error }, 400);
		const identities = await listUserIdentities(db, guard.auth.user.id);
		return jsonResponse({ ok: true, identities });
	}

	// 7. Create a personal device API token (for CLI / shortcuts / scripts)
	if (action === 'create_token') {
		const guard = await requireOwner(request, platform);
		if (!guard.ok) return guard.response;
		const created = await createApiToken(
			db,
			guard.auth.user.id,
			String(body.name || 'Device Token'),
			String(body.scopes || 'drive,notes,device')
		);
		const apiTokens = await listApiTokens(db, guard.auth.user.id);
		return jsonResponse({ ok: true, created, apiTokens });
	}

	// 8. Revoke an API token
	if (action === 'revoke_token') {
		const guard = await requireOwner(request, platform);
		if (!guard.ok) return guard.response;
		await revokeApiToken(db, guard.auth.user.id, String(body.id || ''));
		const apiTokens = await listApiTokens(db, guard.auth.user.id);
		return jsonResponse({ ok: true, apiTokens });
	}

	// 9. Revoke an active device session
	if (action === 'revoke_session') {
		const auth = await resolveAuth(request, platform);
		if (!auth) return jsonResponse({ ok: false, error: 'Authentication required' }, 401);
		await revokeSessionByHash(db, auth.user.id, String(body.id_hash || ''));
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
