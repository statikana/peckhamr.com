import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSession, OWNER_USER_ID, upsertOAuthIdentity } from './auth.ts';
import { sha256Hex } from './cf.ts';
import { fileHeaders, OUTSIDE_MS, rigAccess, setOutsideAccess } from './rigFiles.ts';
import { applyMigrations, createSqliteD1 } from './sqliteD1.ts';

const KEY = 'nsk_test';
async function setup() {
	const db = createSqliteD1(':memory:');
	applyMigrations(db, 'auth');
	const platform = { env: { AUTH_DB: db, NOTES_SYNC_KEY: KEY } } as unknown as App.Platform;
	const oauth = (providerId: string, email = '') =>
		upsertOAuthIdentity(db, { provider: 'github', providerId, email, username: 'x', avatarUrl: '' }).then((r) => r.token);
	const req = (via: string, token = '', header = 'cookie') =>
		new Request('https://peckhamr.com/cosmo/rig/api', {
			headers: { ...(via ? { 'x-peckhamr-via': via } : {}), ...(token ? { [header]: header === 'cookie' ? `peckhamr_session=${token}` : token } : {}) }
		});
	return { db, platform, oauth, req };
}

test('who gets to the rig', async () => {
	const { db, platform, oauth, req } = await setup();
	const now = Date.now();
	const needs = async (r: Request, at = now) => (await rigAccess(r, platform, at)).needs;
	const ok = async (r: Request, at = now) => (await rigAccess(r, platform, at)).allowed;

	const fresh = await oauth('86629697');
	const paired = (await createSession(db, OWNER_USER_ID, 'Phone', 'Device Pair')).token;
	const stranger = await oauth('999');

	// Over Tailscale: any owner session, or the owner key. Being on the tailnet isn't enough by itself.
	assert.equal(await ok(req('tailnet', paired)), true);
	assert.equal(await ok(req('tailnet', KEY, 'x-auth-key')), true);
	assert.equal(await needs(req('tailnet')), 'sign-in');
	assert.equal(await needs(req('tailnet', stranger)), 'owner');

	// Outside with the switch off, and straight to the port: nobody.
	assert.equal(await needs(req('edge', fresh)), 'tailscale');
	assert.equal(await needs(req('edge', KEY, 'x-auth-key')), 'tailscale');
	assert.equal(await needs(req('', fresh)), 'tailscale');

	// The switch only turns on over Tailscale.
	assert.equal((await setOutsideAccess(req('edge', fresh), platform, true, now)).status, 403);
	assert.equal((await setOutsideAccess(req('tailnet'), platform, true, now)).status, 401);
	assert.equal((await setOutsideAccess(req('tailnet', paired), platform, true, now)).status, 200);

	// Now a fresh sign-in gets in; a pairing code or the key doesn't, nor an account linked later.
	assert.equal(await ok(req('edge', fresh)), true);
	assert.equal(await needs(req('edge', paired)), 'fresh-sign-in');
	assert.equal(await needs(req('edge', KEY, 'x-auth-key')), 'fresh-sign-in');
	await db.prepare("INSERT INTO user_identities (provider, provider_id, email, user_id, display_name, avatar_url, linked_at) VALUES ('github', '666', 'evil@x.y', ?, '', '', 1)").bind(OWNER_USER_ID).run();
	assert.equal(await needs(req('edge', await oauth('666'))), 'fresh-sign-in');
	assert.equal(await needs(req('edge', stranger)), 'owner');
	assert.equal(await needs(req('', fresh)), 'tailscale');

	// An old sign-in doesn't count, and the switch turns itself off.
	await db.prepare('UPDATE sessions SET created_at = ? WHERE token = ?').bind(now - OUTSIDE_MS - 1, fresh).run();
	assert.equal(await needs(req('edge', fresh)), 'fresh-sign-in');
	const later = await oauth('86629697');
	assert.equal(await ok(req('edge', later)), true);
	assert.equal(await needs(req('edge', later), now + OUTSIDE_MS + 1), 'tailscale');

	// Off works from anywhere.
	assert.equal((await setOutsideAccess(req('edge', later), platform, false, now)).status, 200);
	assert.equal(await needs(req('edge', later)), 'tailscale');
});

test('API tokens never open the rig, and strangers learn nothing', async () => {
	const { db, platform, req } = await setup();
	await rigAccess(req('tailnet', KEY, 'x-auth-key'), platform);
	const { token } = await createSession(db, OWNER_USER_ID);
	await setOutsideAccess(req('tailnet', token), platform, true);
	await db.prepare("INSERT INTO api_tokens (id, user_id, name, token_hash, prefix, scopes, created_at, last_used_at) VALUES ('t', ?, 'runner', ?, 'pk_', 'drive,notes,device', 1, 1)").bind(OWNER_USER_ID, await sha256Hex('pk_runner')).run();
	process.env.RIG_TAILNET_URL = 'https://rig.example.ts.net:8443';
	const a = await rigAccess(req('tailnet', 'pk_runner', 'x-auth-key'), platform);
	assert.deepEqual([a.allowed, a.openUntil, a.tailnetUrl], [false, 0, '']);
	const s = await rigAccess(req('edge'), platform);
	assert.deepEqual([s.allowed, s.openUntil, s.tailnetUrl], [false, 0, '']);
	delete process.env.RIG_TAILNET_URL;
});

test('files from disk can’t run on the site', () => {
	const res = { headers: { 'content-length': '5' } } as never;
	const html = fileHeaders(res, 'a.html', false);
	assert.equal(html.get('content-type'), 'text/plain; charset=utf-8');
	for (const n of ['a.html', 'a.svg', 'a.bin']) assert.match(fileHeaders(res, n, false).get('content-security-policy')!, /^sandbox/);
	assert.equal(html.get('x-content-type-options'), 'nosniff');
	assert.equal(html.get('access-control-allow-origin'), null);
	assert.match(fileHeaders(res, 'é"\r\n.txt', true).get('content-disposition')!, /^attachment; filename="____\.txt"; filename\*=UTF-8''%C3%A9%22%0D%0A\.txt$/);
});
