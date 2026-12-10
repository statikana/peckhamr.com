import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createSession, ensureOwnerSeed, OWNER_USER_ID } from './auth.ts';
import {
	checkMetricsAccess,
	getDashboard,
	grantMetricsAccess,
	METRICS_PATH,
	parseUserAgent,
	recordHit
} from './metrics.ts';
import { createSqliteD1, type SqliteD1Database } from './sqliteD1.ts';

const CHROME =
	'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

function req(path: string, init: { cookie?: string; ua?: string; ip?: string; key?: string } = {}) {
	const headers: Record<string, string> = { 'user-agent': init.ua ?? CHROME };
	if (init.cookie) headers.cookie = init.cookie;
	if (init.ip) headers['cf-connecting-ip'] = init.ip;
	if (init.key) headers['x-auth-key'] = init.key;
	return new Request(`https://peckhamr.com${path}`, { headers });
}

describe('private metrics', () => {
	let db: SqliteD1Database;
	let platform: App.Platform;

	beforeEach(async () => {
		db = createSqliteD1(':memory:', { migrate: ['auth'] });
		platform = {
			env: { AUTH_DB: db, NOTES_SYNC_KEY: 'master_key_abcdef' } as unknown as Env,
			cf: { country: 'US', city: 'Ann Arbor', region: 'Michigan' }
		} as unknown as App.Platform;
		await ensureOwnerSeed(db);
	});
	afterEach(() => db.close());

	it('parses user agents and flags bots', () => {
		assert.deepEqual(parseUserAgent(CHROME), {
			browser: 'Chrome',
			os: 'Windows',
			device: 'Desktop',
			isBot: false
		});
		assert.equal(parseUserAgent('Googlebot/2.1').isBot, true);
		assert.equal(parseUserAgent('').isBot, true);
	});

	it('records hits and aggregates them', async () => {
		await recordHit(req('/', { ip: '1.2.3.4' }), platform, {
			path: '/',
			visitorId: 'v1',
			sessionId: 's1',
			referrer: 'https://news.ycombinator.com/'
		});
		await recordHit(req('/'), platform, { path: '/resume/', visitorId: 'v1', sessionId: 's1', referrer: 'https://peckhamr.com/' });
		await recordHit(req('/'), platform, { path: '/', visitorId: 'v2', sessionId: 's2' });
		await recordHit(req('/', { ua: 'Googlebot' }), platform, { path: '/', visitorId: 'b', sessionId: 'b' });
		assert.equal(await recordHit(req('/'), platform, { path: `${METRICS_PATH}/` }), false);
		assert.equal(await recordHit(req('/'), platform, { path: 'https://evil' }), false);

		const d = await getDashboard(platform, { range: '7d', includeBots: false, includeMe: false, tzOffsetMin: -300 });
		assert.equal(Number(d.totals.views), 3);
		assert.equal(Number(d.totals.visitors), 2);
		assert.equal(d.recent[0].city, 'Ann Arbor');
		assert.ok(d.referrers.some((r) => r.k === '(internal)'));
		assert.ok(d.referrers.some((r) => r.k === 'https://news.ycombinator.com/'));
		const withBots = await getDashboard(platform, { range: 'all', includeBots: true, includeMe: false, tzOffsetMin: 0 });
		assert.equal(Number(withBots.totals.views), 4);
	});

	it('requires a Google-granted session for an allow-listed email', async () => {
		assert.deepEqual(await checkMetricsAccess(req('/'), platform), { status: 'anonymous' });
		// master key never unlocks the dashboard
		assert.deepEqual(await checkMetricsAccess(req('/', { key: 'master_key_abcdef' }), platform), {
			status: 'anonymous'
		});

		const { token } = await createSession(db, OWNER_USER_ID);
		const cookie = `peckhamr_session=${token}`;
		// owner session without a Google grant (e.g. GitHub login) is denied
		assert.equal((await checkMetricsAccess(req('/', { cookie }), platform)).status, 'forbidden');

		assert.equal(await grantMetricsAccess(platform, token, 'someone@else.com'), false);
		assert.equal((await checkMetricsAccess(req('/', { cookie }), platform)).status, 'forbidden');

		assert.equal(await grantMetricsAccess(platform, token, 'PeckhamR@umich.edu'), true);
		assert.deepEqual(await checkMetricsAccess(req('/', { cookie }), platform), {
			status: 'granted',
			email: 'peckhamr@umich.edu'
		});
	});
});
