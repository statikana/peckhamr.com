/**
 * Private visitor metrics for peckhamr.com.
 *
 * - Page views are recorded by a client beacon (POST /api/metrics/hit) so that
 *   SvelteKit client-side navigations are counted, and non-JS crawlers mostly aren't.
 * - The dashboard lives at an unlisted URL (METRICS_PATH) and additionally
 *   requires a session that was created via *Google* OAuth with one of
 *   METRICS_ALLOWED_EMAILS (verified). That is tracked in `metrics_grants`, keyed
 *   by the sha256 of the session token, written only by the Google OAuth callback.
 */
import { getAuthDb, sha256Hex } from './cf.ts';
import { resolveAuth } from './auth.ts';

export const METRICS_PATH = '/stats-ff2c94980836';
export const METRICS_ALLOWED_EMAILS = ['peckhamr@umich.edu', 'ryanoc1026@gmail.com'];
const GRANT_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function isMetricsEmailAllowed(email: string | null | undefined): boolean {
	const e = (email || '').trim().toLowerCase();
	return Boolean(e) && METRICS_ALLOWED_EMAILS.includes(e);
}

const initialized = new WeakSet<object>();

export async function ensureMetricsSchema(db: D1Database): Promise<void> {
	if (initialized.has(db)) return;
	await db.batch([
		db.prepare(`
			CREATE TABLE IF NOT EXISTS page_views (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				ts INTEGER NOT NULL,
				path TEXT NOT NULL,
				referrer TEXT DEFAULT '',
				visitor_id TEXT DEFAULT '',
				session_id TEXT DEFAULT '',
				ip TEXT DEFAULT '',
				country TEXT DEFAULT '',
				region TEXT DEFAULT '',
				city TEXT DEFAULT '',
				as_org TEXT DEFAULT '',
				user_agent TEXT DEFAULT '',
				browser TEXT DEFAULT '',
				os TEXT DEFAULT '',
				device TEXT DEFAULT '',
				screen TEXT DEFAULT '',
				language TEXT DEFAULT '',
				is_bot INTEGER NOT NULL DEFAULT 0,
				user_id TEXT DEFAULT '',
				user_email TEXT DEFAULT '',
				is_owner INTEGER NOT NULL DEFAULT 0
			)
		`),
		db.prepare(`CREATE INDEX IF NOT EXISTS idx_page_views_ts ON page_views(ts)`),
		db.prepare(`CREATE INDEX IF NOT EXISTS idx_page_views_visitor ON page_views(visitor_id)`),
		db.prepare(`
			CREATE TABLE IF NOT EXISTS metrics_grants (
				token_hash TEXT PRIMARY KEY,
				email TEXT NOT NULL,
				created_at INTEGER NOT NULL,
				expires_at INTEGER NOT NULL
			)
		`)
	]);
	initialized.add(db);
}

// ---------------------------------------------------------------------------
// Access grants
// ---------------------------------------------------------------------------

/** Called from the Google OAuth callback only, after Google verified the email. */
export async function grantMetricsAccess(
	platform: App.Platform | undefined,
	sessionToken: string,
	email: string
): Promise<boolean> {
	if (!sessionToken || !isMetricsEmailAllowed(email)) return false;
	const db = getAuthDb(platform);
	if (!db) return false;
	await ensureMetricsSchema(db);
	const now = Date.now();
	await db
		.prepare(
			`INSERT OR REPLACE INTO metrics_grants (token_hash, email, created_at, expires_at)
			 VALUES (?, ?, ?, ?)`
		)
		.bind(await sha256Hex(sessionToken), email.trim().toLowerCase(), now, now + GRANT_TTL_MS)
		.run();
	return true;
}

export type MetricsAccess =
	| { status: 'granted'; email: string }
	| { status: 'anonymous' }
	| { status: 'forbidden'; who: string };

export async function checkMetricsAccess(
	request: Request,
	platform: App.Platform | undefined
): Promise<MetricsAccess> {
	const db = getAuthDb(platform);
	const auth = await resolveAuth(request, platform);
	// Only browser sessions count; master keys / API tokens never unlock the dashboard.
	if (!auth || auth.authMethod !== 'session' || !auth.sessionToken || !db) {
		return { status: 'anonymous' };
	}
	await ensureMetricsSchema(db);
	const row = await db
		.prepare('SELECT email FROM metrics_grants WHERE token_hash = ? AND expires_at > ?')
		.bind(await sha256Hex(auth.sessionToken), Date.now())
		.first<{ email: string }>();
	if (row && isMetricsEmailAllowed(row.email)) {
		return { status: 'granted', email: row.email };
	}
	return { status: 'forbidden', who: auth.user.email || auth.user.username };
}

// ---------------------------------------------------------------------------
// Recording
// ---------------------------------------------------------------------------

const BOT_RE =
	/bot|crawl|spider|slurp|scrap|preview|fetch|curl|wget|python|httpx|axios|go-http|java\/|headless|lighthouse|pagespeed|facebookexternalhit|embedly|monitor|uptime|phantom|selenium|playwright|puppeteer/i;

export function parseUserAgent(ua: string): {
	browser: string;
	os: string;
	device: string;
	isBot: boolean;
} {
	const s = ua || '';
	const isBot = !s || BOT_RE.test(s);
	let browser = 'Other';
	if (/Edg\//.test(s)) browser = 'Edge';
	else if (/OPR\/|Opera/.test(s)) browser = 'Opera';
	else if (/SamsungBrowser/.test(s)) browser = 'Samsung Internet';
	else if (/Firefox\/|FxiOS/.test(s)) browser = 'Firefox';
	else if (/Chrome\/|CriOS/.test(s)) browser = 'Chrome';
	else if (/Safari\//.test(s)) browser = 'Safari';
	let os = 'Other';
	if (/iPhone|iPad|iPod/.test(s)) os = 'iOS';
	else if (/Android/.test(s)) os = 'Android';
	else if (/CrOS/.test(s)) os = 'ChromeOS';
	else if (/Windows/.test(s)) os = 'Windows';
	else if (/Mac OS X|Macintosh/.test(s)) os = 'macOS';
	else if (/Linux/.test(s)) os = 'Linux';
	let device = 'Desktop';
	if (/iPad|Tablet/.test(s) || (/Android/.test(s) && !/Mobile/.test(s))) device = 'Tablet';
	else if (/Mobi|iPhone|iPod/.test(s)) device = 'Mobile';
	if (isBot) device = 'Bot';
	return { browser, os, device, isBot };
}

function clip(v: unknown, max: number): string {
	return String(v ?? '').slice(0, max);
}

export interface HitPayload {
	path?: unknown;
	referrer?: unknown;
	visitorId?: unknown;
	sessionId?: unknown;
	screen?: unknown;
	language?: unknown;
}

export async function recordHit(
	request: Request,
	platform: App.Platform | undefined,
	payload: HitPayload
): Promise<boolean> {
	const db = getAuthDb(platform);
	if (!db) return false;
	const path = clip(payload.path, 512);
	if (!path.startsWith('/') || path.startsWith(METRICS_PATH)) return false;

	await ensureMetricsSchema(db);
	const ua = clip(request.headers.get('user-agent'), 512);
	const parsed = parseUserAgent(ua);
	const cf = (platform?.cf ||
		(request as unknown as { cf?: Record<string, unknown> }).cf ||
		{}) as Record<string, unknown>;

	// Strip our own origin from referrers so internal navigation shows as "(internal)".
	let referrer = clip(payload.referrer, 512);
	try {
		if (referrer && new URL(referrer).host === new URL(request.url).host) referrer = '(internal)';
	} catch {
		referrer = '';
	}

	let userId = '';
	let userEmail = '';
	let isOwner = 0;
	try {
		const auth = await resolveAuth(request, platform);
		if (auth && auth.authMethod === 'session') {
			userId = auth.user.id;
			userEmail = auth.user.email;
			isOwner = auth.isOwner ? 1 : 0;
		}
	} catch {
		// tracking must never fail because of auth
	}

	await db
		.prepare(
			`INSERT INTO page_views
			 (ts, path, referrer, visitor_id, session_id, ip, country, region, city, as_org,
			  user_agent, browser, os, device, screen, language, is_bot, user_id, user_email, is_owner)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
		)
		.bind(
			Date.now(),
			path,
			referrer,
			clip(payload.visitorId, 64),
			clip(payload.sessionId, 64),
			clip(request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for'), 64),
			clip(cf.country, 8),
			clip(cf.region, 64),
			clip(cf.city, 64),
			clip(cf.asOrganization, 128),
			ua,
			parsed.browser,
			parsed.os,
			parsed.device,
			clip(payload.screen, 32),
			clip(payload.language, 32),
			parsed.isBot ? 1 : 0,
			userId,
			userEmail,
			isOwner
		)
		.run();
	return true;
}

// ---------------------------------------------------------------------------
// Dashboard queries
// ---------------------------------------------------------------------------

export const RANGES = { '24h': 1, '7d': 7, '30d': 30, '90d': 90, all: 0 } as const;
export type RangeKey = keyof typeof RANGES;

export interface DashboardOptions {
	range: RangeKey;
	includeBots: boolean;
	includeMe: boolean;
	/** minutes east of UTC used for daily buckets (e.g. -300 for EST) */
	tzOffsetMin: number;
}

type Row = Record<string, unknown>;

export async function getDashboard(platform: App.Platform | undefined, opts: DashboardOptions) {
	const db = getAuthDb(platform);
	if (!db) throw new Error('AUTH_DB binding missing');
	await ensureMetricsSchema(db);

	const days = RANGES[opts.range];
	const since = days ? Date.now() - days * 86_400_000 : 0;
	const where = [`ts >= ?`];
	if (!opts.includeBots) where.push('is_bot = 0');
	if (!opts.includeMe) where.push('is_owner = 0');
	const W = `WHERE ${where.join(' AND ')}`;
	const off = Math.trunc(opts.tzOffsetMin) * 60; // seconds
	const dayExpr = `date(ts / 1000 + ${off}, 'unixepoch')`;
	const hourExpr = `strftime('%Y-%m-%d %H:00', ts / 1000 + ${off}, 'unixepoch')`;
	const bucket = opts.range === '24h' ? hourExpr : dayExpr;

	const q = (sql: string) => db.prepare(sql).bind(since);
	const top = (col: string, limit = 10) =>
		q(
			`SELECT ${col} AS k, COUNT(*) AS views, COUNT(DISTINCT visitor_id) AS visitors
			 FROM page_views ${W} GROUP BY ${col} ORDER BY views DESC LIMIT ${limit}`
		);

	const results = await db.batch<Row>([
		q(
			`SELECT COUNT(*) AS views, COUNT(DISTINCT visitor_id) AS visitors,
			        COUNT(DISTINCT session_id) AS sessions, COUNT(DISTINCT ip) AS ips
			 FROM page_views ${W}`
		),
		q(
			`SELECT ${bucket} AS k, COUNT(*) AS views, COUNT(DISTINCT visitor_id) AS visitors
			 FROM page_views ${W} GROUP BY k ORDER BY k`
		),
		top('path', 15),
		top(`CASE WHEN referrer = '' THEN '(direct)' ELSE referrer END`, 15),
		top(
			`CASE WHEN country = '' THEN '??' ELSE country END`,
			15
		),
		top('browser'),
		top('os'),
		top('device'),
		q(
			`SELECT visitor_id, COUNT(*) AS views, COUNT(DISTINCT session_id) AS sessions,
			        MIN(ts) AS first_seen, MAX(ts) AS last_seen,
			        MAX(ip) AS ip, MAX(city) AS city, MAX(region) AS region, MAX(country) AS country,
			        MAX(as_org) AS as_org, MAX(browser) AS browser, MAX(os) AS os, MAX(device) AS device,
			        MAX(user_email) AS user_email
			 FROM page_views ${W} GROUP BY visitor_id ORDER BY last_seen DESC LIMIT 100`
		),
		q(
			`SELECT ts, path, referrer, visitor_id, ip, city, region, country, as_org,
			        browser, os, device, user_email, is_bot, user_agent
			 FROM page_views ${W} ORDER BY ts DESC LIMIT 150`
		),
		db
			.prepare(
				`SELECT COUNT(*) AS views, COUNT(DISTINCT visitor_id) AS visitors FROM page_views
				 WHERE ts >= ? ${opts.includeBots ? '' : 'AND is_bot = 0'} ${opts.includeMe ? '' : 'AND is_owner = 0'}`
			)
			.bind(Date.now() - 5 * 60_000)
	]);

	const rows = (i: number) => (results[i]?.results || []) as Row[];
	return {
		totals: rows(0)[0] || { views: 0, visitors: 0, sessions: 0, ips: 0 },
		live: rows(10)[0] || { views: 0, visitors: 0 },
		series: rows(1),
		pages: rows(2),
		referrers: rows(3),
		countries: rows(4),
		browsers: rows(5),
		oses: rows(6),
		devices: rows(7),
		visitors: rows(8),
		recent: rows(9)
	};
}

export type Dashboard = Awaited<ReturnType<typeof getDashboard>>;
