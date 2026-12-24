import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
	addEmailAlias,
	approveDevicePair,
	createApiToken,
	ensureOwnerSeed,
	isRunner,
	OWNER_USER_ID,
	pollDevicePair,
	requireOwner,
	resolveAuth,
	revokeApiToken,
	RUNNER_SCOPE,
	startDevicePair,
	upsertOAuthIdentity
} from './auth.ts';
import { buildOAuthCallbackUri, handleOAuthCallback, handleOAuthLogin } from './oauth.ts';
import { createSqliteD1, type SqliteD1Database } from './sqliteD1.ts';

describe('Unified Site Auth (multi-Google linking, QR device pairing, API tokens)', () => {
	let db: SqliteD1Database;
	let platform: App.Platform;

	beforeEach(async () => {
		db = createSqliteD1(':memory:', { migrate: ['auth'] });
		platform = {
			env: {
				AUTH_DB: db,
				NOTES_SYNC_KEY: 'test_master_sync_key_123456'
			} as unknown as Env
		} as App.Platform;
		await ensureOwnerSeed(db);
	});

	afterEach(() => {
		db.close();
	});

	it('maps all linked Google accounts & newly added aliases to the ONE unified owner account', async () => {
		// 1. Primary Gmail
		const g1 = await upsertOAuthIdentity(db, {
			provider: 'google',
			providerId: '105073032892360381649',
			email: 'ryanoc1026@gmail.com',
			username: 'Ryan',
			avatarUrl: ''
		});
		assert.equal(g1.user.id, OWNER_USER_ID);
		assert.equal(g1.user.role, 'owner');

		// 2. UMich Google Workspace account (brand new Google sub, pre-seeded email alias!)
		const g2 = await upsertOAuthIdentity(db, {
			provider: 'google',
			providerId: '999888777666555',
			email: 'PECKHAMR@umich.edu',
			username: 'Ryan Peckham',
			avatarUrl: ''
		});
		assert.equal(g2.user.id, OWNER_USER_ID);
		assert.equal(g2.user.role, 'owner');

		// 3. Dynamically linked extra Google account added in Drive Settings
		const added = await addEmailAlias(db, OWNER_USER_ID, 'ryan.alt.extra@gmail.com', 'Alt');
		assert.equal(added.ok, true);
		const g3 = await upsertOAuthIdentity(db, {
			provider: 'google',
			providerId: '111222333444',
			email: 'ryan.alt.extra@gmail.com',
			username: 'Ryan Alt',
			avatarUrl: ''
		});
		assert.equal(g3.user.id, OWNER_USER_ID);
		assert.equal(g3.user.role, 'owner');
	});

	it('keeps non-owner Google accounts isolated as normal users and blocks them from personal Drive', async () => {
		const friend = await upsertOAuthIdentity(db, {
			provider: 'google',
			providerId: 'friend_sub_42',
			email: 'friend@example.com',
			username: 'Friend',
			avatarUrl: ''
		});
		assert.notEqual(friend.user.id, OWNER_USER_ID);
		assert.equal(friend.user.role, 'user');

		const req = new Request('https://peckhamr.com/cosmo/api', {
			headers: { Cookie: `peckhamr_session=${friend.token}` }
		});
		const guard = await requireOwner(req, platform);
		assert.equal(guard.ok, false);
		if (!guard.ok) {
			assert.equal(guard.response.status, 403);
		}
	});

	it('completes 6-digit / QR device pairing securely and prevents code replay', async () => {
		const pair = await startDevicePair(db, 'iPad · Safari');
		assert.equal(pair.code.length, 6);

		// Wrong poll secret rejected
		const badPoll = await pollDevicePair(db, pair.code, 'wrong_secret');
		assert.equal(badPoll.status, 'expired');

		// Still pending before approval
		const pending = await pollDevicePair(db, pair.code, pair.pollSecret);
		assert.equal(pending.status, 'pending');

		// Owner approves with hyphenated lowercase input
		const approved = await approveDevicePair(
			db,
			`${pair.code.slice(0, 3)}-${pair.code.slice(3)}`.toLowerCase(),
			OWNER_USER_ID
		);
		assert.equal(approved.ok, true);

		// Waiting device receives real 90-day session token
		const claimed = await pollDevicePair(db, pair.code, pair.pollSecret);
		assert.equal(claimed.status, 'approved');
		if (claimed.status === 'approved') {
			assert.ok(claimed.token.startsWith('pks_'));
			const req = new Request('https://peckhamr.com/cosmo/api', {
				headers: { Cookie: `peckhamr_session=${claimed.token}` }
			});
			const auth = await resolveAuth(req, platform);
			assert.equal(auth?.isOwner, true);
			assert.equal(auth?.user.id, OWNER_USER_ID);
		}

		// Second poll cannot replay claimed token
		const replay = await pollDevicePair(db, pair.code, pair.pollSecret);
		assert.equal(replay.status, 'expired');
	});

	it('authenticates owner via personal pk_ API tokens and master NOTES_SYNC_KEY', async () => {
		// Master sync key
		const masterReq = new Request('https://peckhamr.com/notes/api', {
			headers: { 'X-Notes-Sync-Key': 'test_master_sync_key_123456' }
		});
		const masterAuth = await resolveAuth(masterReq, platform);
		assert.equal(masterAuth?.isOwner, true);
		assert.equal(masterAuth?.authMethod, 'master_key');

		// Personal API token
		const tok = await createApiToken(db, OWNER_USER_ID, 'iPhone Shortcut');
		assert.ok(tok.token.startsWith('pk_'));

		const apiReq = new Request('https://peckhamr.com/cosmo/api', {
			headers: { 'X-Auth-Key': tok.token }
		});
		const apiAuth = await resolveAuth(apiReq, platform);
		assert.equal(apiAuth?.isOwner, true);
		assert.equal(apiAuth?.authMethod, 'api_token');

		// Revoked token rejected
		await revokeApiToken(db, OWNER_USER_ID, tok.id);
		const revokedAuth = await resolveAuth(apiReq, platform);
		assert.equal(revokedAuth, null);
	});

	it('gives the rig runner a token that is nobody everywhere but in its job calls', async () => {
		const runner = await createApiToken(db, OWNER_USER_ID, 'Rig runner', RUNNER_SCOPE);
		const full = await createApiToken(db, OWNER_USER_ID, 'Phone');
		const asks = [
			(t: string) => ({ Authorization: `Bearer ${t}` }),
			(t: string) => ({ 'X-Auth-Key': t }),
			(t: string) => ({ 'X-Notes-Sync-Key': t }),
			(t: string) => ({ 'X-Magic-Session': t }),
			(t: string) => ({ Cookie: `peckhamr_session=${t}` })
		];
		for (const headers of asks) {
			const req = new Request('https://peckhamr.com/cosmo/api', { headers: headers(runner.token) });
			assert.equal(await resolveAuth(req, platform), null);
			const guard = await requireOwner(req, platform);
			assert.equal(guard.ok ? 200 : guard.response.status, 401);
		}
		const bearer = (t: string) => new Request('https://peckhamr.com/cosmo/api', { headers: { Authorization: `Bearer ${t}` } });
		assert.equal(await isRunner(bearer(runner.token), platform), true);
		assert.equal(await isRunner(bearer(full.token), platform), false);
		assert.equal(await isRunner(bearer('pk_made_up'), platform), false);
		assert.equal(await isRunner(new Request('https://peckhamr.com/'), platform), false);

		await assert.rejects(createApiToken(db, OWNER_USER_ID, 'x', 'notes'), /scope/, 'no scope that would only look limited');
		await db.prepare("UPDATE api_tokens SET scopes = 'notes' WHERE id = ?").bind(full.id).run();
		assert.equal(await resolveAuth(bearer(full.token), platform), null, 'an unknown scope opens nothing');

		await revokeApiToken(db, OWNER_USER_ID, runner.id);
		assert.equal(await isRunner(bearer(runner.token), platform), false);
	});

	it('generates clean path-based /api/auth/callback/<provider> OAuth redirect URIs', () => {
		assert.equal(
			buildOAuthCallbackUri('https://peckhamr.com', 'google'),
			'https://peckhamr.com/api/auth/callback/google'
		);
		assert.equal(
			buildOAuthCallbackUri('https://peckhamr.com', 'github'),
			'https://peckhamr.com/api/auth/callback/github'
		);

		const oauthPlatform = {
			env: {
				GOOGLE_CLIENT_ID: 'gid_test',
				GITHUB_CLIENT_ID: 'ghid_test'
			} as unknown as Env
		} as App.Platform;

		const gUrl = new URL('https://peckhamr.com/api/auth?action=login&provider=google&next=/cosmo');
		const gRes = handleOAuthLogin(gUrl, new Request(gUrl), oauthPlatform, '/cosmo');
		assert.equal(gRes.status, 302);
		const gLoc = new URL(gRes.headers.get('Location') || '');
		assert.equal(gLoc.searchParams.get('redirect_uri'), 'https://peckhamr.com/api/auth/callback/google');
		assert.equal(gLoc.searchParams.get('prompt'), 'select_account');

		const ghUrl = new URL('https://peckhamr.com/api/auth?action=login&provider=github&next=/notes');
		const ghRes = handleOAuthLogin(ghUrl, new Request(ghUrl), oauthPlatform, '/cosmo');
		assert.equal(ghRes.status, 302);
		const ghLoc = new URL(ghRes.headers.get('Location') || '');
		assert.equal(ghLoc.searchParams.get('redirect_uri'), 'https://peckhamr.com/api/auth/callback/github');
	});

	describe('OAuth callback failures', () => {
		const cbPlatform = {
			env: { GOOGLE_CLIENT_ID: 'gid_test', GITHUB_CLIENT_ID: 'ghid_test' } as unknown as Env
		} as App.Platform;

		function callback(query: string, cookie = ''): Promise<Response> {
			const url = new URL(`https://peckhamr.com/api/auth/callback/github?${query}`);
			const req = new Request(url, { headers: cookie ? { cookie } : {} });
			return handleOAuthCallback(url, req, cbPlatform, { provider: 'github', defaultNext: '/cosmo' });
		}

		function failure(res: Response) {
			assert.equal(res.status, 302);
			const loc = new URL(res.headers.get('Location') || '', 'https://peckhamr.com');
			return {
				path: loc.pathname,
				code: loc.searchParams.get('auth_error'),
				reason: loc.searchParams.get('auth_reason')
			};
		}

		it('reports provider errors as ?auth_error= so AuthNotice shows them', async () => {
			const f = failure(
				await callback('error=access_denied&error_description=The+user+denied', 'peckhamr_oauth_next=%2Fnotes')
			);
			assert.deepEqual(f, { path: '/notes', code: 'access_denied', reason: 'The user denied' });
		});

		it('rejects a callback whose state does not match the login cookie', async () => {
			const noCookie = failure(await callback('code=abc&state=s1'));
			assert.equal(noCookie.code, 'state_mismatch');

			const wrong = failure(await callback('code=abc&state=s1', 'magic_oauth_state=s2'));
			assert.equal(wrong.code, 'state_mismatch');
		});
	});

	it('refuses Magic dev_login outside localhost so nobody can mint an owner session', async () => {
		const { POST } = await import('../../routes/magic/api/auth/+server.ts');
		const devLogin = (origin: string) => {
			const url = new URL(`${origin}/magic/api/auth`);
			const request = new Request(url, {
				method: 'POST',
				body: JSON.stringify({
					action: 'dev_login',
					provider: 'google',
					providerId: 'google-dev-test-1',
					email: 'owner@example.com'
				})
			});
			return (POST as unknown as (e: unknown) => Promise<Response>)({ request, url, platform });
		};

		const prod = await devLogin('https://peckhamr.com');
		assert.equal(prod.status, 403);
		assert.equal(prod.headers.get('set-cookie'), null);

		const local = await devLogin('http://localhost:5173');
		assert.equal(local.status, 200);
	});
});
