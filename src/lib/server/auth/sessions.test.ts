import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGuestUserAndSession, createSession, GUEST_SESSION_TTL_MS, OWNER_USER_ID, resolveAuth, SESSION_TTL_MS } from './auth.ts';
import { replaceServices } from '../platform/services.ts';
import { openSqlite } from '../platform/sqlite.ts';

const DAY = 24 * 3600 * 1000;
const withCookie = (token: string) => new Request('https://peckhamr.com/cosmo', { headers: { cookie: `peckhamr_session=${token}` } });

test('a sign-in in use is seen, and lasts a month from its last use (a guest: a week)', async (t) => {
	const db = openSqlite(':memory:', { migrate: ['auth'] });
	t.after(() => (db.close(), replaceServices(null)));
	replaceServices({ site: db });
	const row = (token: string) => db.prepare('SELECT last_seen_at, expires_at FROM sessions WHERE token = ?').bind(token).first<{ last_seen_at: number; expires_at: number }>();

	const { token, expiresAt } = await createSession(db, OWNER_USER_ID, 'Laptop', 'test');
	assert.ok(Math.abs(expiresAt - Date.now() - SESSION_TTL_MS) < 5000);
	// As if it was made 20 days ago and not used since.
	await db.prepare('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE token = ?').bind(Date.now() - 20 * DAY, Date.now() + 10 * DAY, token).run();
	assert.equal((await resolveAuth(withCookie(token)))?.isOwner, true);
	await new Promise((r) => setTimeout(r, 20)); // the update isn't awaited by resolveAuth
	const seen = (await row(token))!;
	assert.ok(Date.now() - seen.last_seen_at < 5000, 'last seen is now');
	assert.ok(Math.abs(seen.expires_at - Date.now() - SESSION_TTL_MS) < 5000, 'a month from now');

	const guest = await createGuestUserAndSession(db, 'Robot', 'test');
	assert.ok(Math.abs(guest.expiresAt - Date.now() - GUEST_SESSION_TTL_MS) < 5000);

	await db.prepare('UPDATE sessions SET expires_at = ? WHERE token = ?').bind(Date.now() - 1, token).run();
	assert.equal(await resolveAuth(withCookie(token)), null, 'an ended sign-in is nobody');
});
