import assert from 'node:assert/strict';
import test from 'node:test';
import { playerOf, signInPlayer, signOut } from './players.ts';
import { createSqliteD1 } from './sqliteD1.ts';

test('players sign in, are known by cookie or token, and sign out', async (t) => {
	const db = createSqliteD1(':memory:', { migrate: ['auth'] });
	t.after(() => db.close());
	const platform = { env: { AUTH_DB: db } } as unknown as App.Platform;
	const created = await signInPlayer(platform, {
		provider: 'google',
		providerId: 'g-12345',
		email: 'planeswalker@example.com',
		username: 'Jace',
		avatarUrl: 'https://example.com/jace.png'
	});
	assert.equal(created.user.id, 'usr_google_g-12345');
	assert.equal(created.user.username, 'Jace');
	assert.equal(created.user.isGuest, false);
	assert.ok(created.token.startsWith('pks_'));

	// Cookie auth
	const cookieReq = new Request('https://magic.peckhamr.com/api/auth?action=me', {
		headers: { Cookie: `other=1; magic_session=${encodeURIComponent(created.token)}` }
	});
	const fromCookie = await playerOf(cookieReq, platform);
	assert.equal(fromCookie?.id, created.user.id);
	assert.equal(fromCookie?.username, 'Jace');

	// X-Magic-Session header auth
	const headerReq = new Request('https://magic.peckhamr.com/api/auth?action=me', {
		headers: { 'X-Magic-Session': created.token }
	});
	const fromHeader = await playerOf(headerReq, platform);
	assert.equal(fromHeader?.id, created.user.id);

	// Authorization: Bearer header auth
	const bearerReq = new Request('https://magic.peckhamr.com/api/auth?action=me', {
		headers: { Authorization: `Bearer ${created.token}` }
	});
	const fromBearer = await playerOf(bearerReq, platform);
	assert.equal(fromBearer?.id, created.user.id);

	// Upsert updates existing user profile
	const updated = await signInPlayer(platform, {
		provider: 'google',
		providerId: 'g-12345',
		email: 'jace.beleren@example.com',
		username: 'Jace Beleren',
		avatarUrl: 'https://example.com/jace2.png'
	});
	assert.equal(updated.user.id, created.user.id);
	assert.equal(updated.user.username, 'Jace Beleren');
	assert.equal(updated.user.email, 'jace.beleren@example.com');

	await signOut(cookieReq, platform);
	const afterLogout = await playerOf(cookieReq, platform);
	assert.strictEqual(afterLogout, null);
});
