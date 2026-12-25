import { randomHex, randomPairCode, sha256Hex, timingSafeEqualStr } from '../platform/crypto.ts';
import { inferDeviceLabel, jsonResponse, parseCookies } from '../platform/http.ts';
import { services } from '../platform/services.ts';
import { note } from '../status/activity.ts';
import { OWNER_USER_ID } from './owner.ts';

export { OWNER_USER_ID };
/** A sign-in ends after this long unused; every use starts the count again. */
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** Magic's guests: a week unused (nightly maintenance then removes the guest too). */
export const GUEST_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** How often a sign-in in use writes down that it was seen (and starts its count again). */
const SEEN_EVERY_MS = 10 * 60 * 1000;
const PAIR_TTL_MS = 10 * 60 * 1000; // 10 minutes

export interface AuthUser {
	id: string;
	role: 'owner' | 'user' | 'guest';
	username: string;
	email: string;
	avatarUrl: string;
	provider: string;
	stats: { gamesPlayed: number; wins: number };
	createdAt: number;
	lastLoginAt: number;
}

export interface AuthContext {
	user: AuthUser;
	isOwner: boolean;
	authMethod: 'session' | 'api_token';
	sessionToken?: string;
}

export interface LinkedIdentityRow {
	provider: string;
	provider_id: string;
	email: string;
	display_name: string;
	avatar_url: string;
	linked_at: number;
}

export interface ActiveSessionRow {
	token_prefix: string;
	id_hash: string;
	device_label: string;
	created_at: number;
	last_seen_at: number;
	expires_at: number;
	is_current: boolean;
}

export interface ApiTokenRow {
	id: string;
	name: string;
	prefix: string;
	scopes: string;
	created_at: number;
	last_used_at: number;
}

const DEFAULT_OWNER_IDENTITIES: Array<{
	provider: string;
	providerId: string;
	email: string;
	displayName: string;
}> = [
	{
		provider: 'google',
		providerId: '105073032892360381649',
		email: 'ryanoc1026@gmail.com',
		displayName: 'Ryan (Gmail)'
	},
	{
		provider: 'github',
		providerId: '86629697',
		email: '',
		displayName: 'statikana (GitHub)'
	},
	{
		provider: 'email_alias',
		providerId: 'ryanoc1026@gmail.com',
		email: 'ryanoc1026@gmail.com',
		displayName: 'Primary Gmail'
	},
	{
		provider: 'email_alias',
		providerId: 'ryanoc102@gmail.com',
		email: 'ryanoc102@gmail.com',
		displayName: 'Secondary Gmail'
	},
	{
		provider: 'email_alias',
		providerId: 'peckhamr@umich.edu',
		email: 'peckhamr@umich.edu',
		displayName: 'UMich Google'
	}
];

const initializedAuthDbs = new WeakSet<object>();
const authInitPromises = new WeakMap<object, Promise<void>>();

/**
 * Idempotently seeds the canonical owner account and its linked identities
 * (INSERT OR IGNORE), once per isolate per database. Tables themselves are
 * defined in migrations/auth/ and applied when the server starts.
 */
export async function ensureOwnerSeed(db: Database | undefined): Promise<void> {
	if (!db || initializedAuthDbs.has(db)) return;
	const existing = authInitPromises.get(db);
	if (existing) {
		await existing;
		return;
	}

	const p = (async () => {
		const now = Date.now();

		// Seed canonical owner account and initial linked Google/GitHub identities (idempotent)
		const seedStmts: Statement[] = [
			db
				.prepare(
					`INSERT OR IGNORE INTO users
					(id, role, username, primary_email, avatar_url, stats_json, created_at, last_login_at)
					VALUES (?, 'owner', 'Ryan', 'ryanoc1026@gmail.com', '', '{"gamesPlayed":0,"wins":0}', ?, ?)`
				)
				.bind(OWNER_USER_ID, now, now)
		];
		for (const ident of DEFAULT_OWNER_IDENTITIES) {
			seedStmts.push(
				db
					.prepare(
						`INSERT OR IGNORE INTO user_identities
						(provider, provider_id, email, user_id, display_name, avatar_url, linked_at)
						VALUES (?, ?, ?, ?, ?, '', ?)`
					)
					.bind(ident.provider, ident.providerId, ident.email.toLowerCase(), OWNER_USER_ID, ident.displayName, now)
			);
		}
		await db.batch(seedStmts);
		initializedAuthDbs.add(db);
	})().finally(() => {
		authInitPromises.delete(db);
	});

	authInitPromises.set(db, p);
	await p;
}

function rowToAuthUser(row: Record<string, unknown>, providerFallback = 'google'): AuthUser {
	let stats = { gamesPlayed: 0, wins: 0 };
	try {
		const parsed = JSON.parse(String(row.stats_json || '{}'));
		stats = {
			gamesPlayed: Number(parsed?.gamesPlayed || 0),
			wins: Number(parsed?.wins || 0)
		};
	} catch {
		// ignore
	}
	const rawRole = String(row.role || 'user');
	const role: AuthUser['role'] = rawRole === 'owner' ? 'owner' : rawRole === 'guest' ? 'guest' : 'user';
	return {
		id: String(row.id || ''),
		role,
		username: String(row.username || 'User'),
		email: String(row.primary_email || row.email || ''),
		avatarUrl: String(row.avatar_url || ''),
		provider: String(row.provider || providerFallback),
		stats,
		createdAt: Number(row.created_at || 0),
		lastLoginAt: Number(row.last_login_at || 0)
	};
}

export function extractBearerOrHeaderKey(request: Request): string {
	const authHdr = (request.headers.get('authorization') || '').trim();
	const bearer = authHdr.toLowerCase().startsWith('bearer ') ? authHdr.slice(7).trim() : '';
	return (
		request.headers.get('x-auth-key') ||
		request.headers.get('x-notes-sync-key') ||
		bearer ||
		''
	).trim();
}

export function extractSessionToken(request: Request): string {
	const cookies = parseCookies(request);
	if (cookies.peckhamr_session) return cookies.peckhamr_session.trim();
	if (cookies.magic_session) return cookies.magic_session.trim();
	const magicHdr = (request.headers.get('x-magic-session') || '').trim();
	if (magicHdr) return magicHdr;
	const authHdr = (request.headers.get('authorization') || '').trim();
	if (authHdr.toLowerCase().startsWith('bearer ')) {
		return authHdr.slice(7).trim();
	}
	return '';
}

export async function getOwnerUser(db: Database | undefined): Promise<AuthUser> {
	const now = Date.now();
	if (db) {
		await ensureOwnerSeed(db);
		const row = await db
			.prepare('SELECT * FROM users WHERE id = ?')
			.bind(OWNER_USER_ID)
			.first<Record<string, unknown>>();
		if (row) return rowToAuthUser(row, 'google');
	}
	return {
		id: OWNER_USER_ID,
		role: 'owner',
		username: 'Ryan',
		email: 'ryanoc1026@gmail.com',
		avatarUrl: '',
		provider: 'google',
		stats: { gamesPlayed: 0, wins: 0 },
		createdAt: now,
		lastLoginAt: now
	};
}

/** What an API token may do: everything its owner can, only run jobs (the rig runner), or only search notes and files (the chat's tools). */
export const FULL_SCOPES = 'drive,notes,device';
export const RUNNER_SCOPE = 'runner';
export const SEARCH_SCOPE = 'search';

/** Runners use their token every few seconds; last_used_at is kept to the minute, to save writes. */
function touchToken(db: Database, id: string, now: number) {
	db.prepare('UPDATE api_tokens SET last_used_at = ? WHERE id = ? AND last_used_at < ?')
		.bind(now, id, now - 60_000)
		.run()
		.catch(() => {});
}

/**
 * Is this a token made for one thing only? Such a token counts as nobody everywhere else
 * (resolveAuth returns null), so a route opens to it only by asking this.
 */
async function hasScope(request: Request, scope: string): Promise<boolean> {
	const db = services().site;
	const key = extractBearerOrHeaderKey(request);
	if (!db || !key.startsWith('pk_')) return false;
	const row = await db
		.prepare('SELECT id, name, last_used_at FROM api_tokens WHERE token_hash = ? AND scopes = ?')
		.bind(await sha256Hex(key), scope)
		.first<{ id: string; name: string; last_used_at: number }>();
	if (!row) return false;
	const now = Date.now();
	touchToken(db, row.id, now);
	// The runner asks for work every few seconds, which would be a line every hour of the log for nothing.
	if (scope !== RUNNER_SCOPE && now - row.last_used_at > 60_000) note('token', row.name);
	return true;
}

/** The rig runner: the job calls in runner/api.ts are all it gets. */
export const isRunner = (request: Request) => hasScope(request, RUNNER_SCOPE);
/** The chat's tools on the rig: finding passages in notes and files is all they get (notes/api, passages). */
export const isSearcher = (request: Request) => hasScope(request, SEARCH_SCOPE);

export async function resolveAuth(
	request: Request
): Promise<AuthContext | null> {
	const db = services().site;
	const headerKey = extractBearerOrHeaderKey(request);
	// (A master key, NOTES_SYNC_KEY, also signed in as the owner until 2026-12-25. Every way in is
	// now a row someone can see and revoke: an API token or a sign-in.)
	if (!db) return null;
	await ensureOwnerSeed(db);
	const now = Date.now();

	// 2. Personal API token (pk_...)
	if (headerKey && headerKey.startsWith('pk_')) {
		const tokenHash = await sha256Hex(headerKey);
		const row = await db
			.prepare(
				`SELECT t.id AS token_id, t.name AS token_name, t.last_used_at AS token_used, t.scopes AS token_scopes, u.*
				 FROM api_tokens t
				 JOIN users u ON u.id = t.user_id
				 WHERE t.token_hash = ?`
			)
			.bind(tokenHash)
			.first<Record<string, unknown>>();
		if (row) {
			// Anything less than full access isn't a sign-in: see isRunner.
			if (row.token_scopes !== FULL_SCOPES) return null;
			touchToken(db, String(row.token_id), now);
			if (now - Number(row.token_used) > 60_000) note('token', String(row.token_name));
			const user = rowToAuthUser(row, 'api_token');
			return {
				user,
				isOwner: user.role === 'owner',
				authMethod: 'api_token'
			};
		}
	}

	// 3. Browser / Device session cookie or token
	const sessionToken = extractSessionToken(request);
	if (!sessionToken) return null;

	const row = await db
		.prepare(
			`SELECT s.token AS sess_token, s.expires_at, s.last_seen_at AS sess_seen, u.*
			 FROM sessions s
			 JOIN users u ON u.id = s.user_id
			 WHERE s.token = ? AND s.expires_at > ?`
		)
		.bind(sessionToken, now)
		.first<Record<string, unknown>>();

	if (!row) return null;

	// Seen now: the sign-in lasts another SESSION_TTL_MS from here (a week for guests), and the
	// list of sign-ins can tell the ones in use from the forgotten ones.
	if (now - Number(row.sess_seen || 0) >= SEEN_EVERY_MS) {
		db.prepare('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE token = ?')
			.bind(now, now + (row.role === 'guest' ? GUEST_SESSION_TTL_MS : SESSION_TTL_MS), sessionToken)
			.run()
			.catch(() => {});
	}

	const user = rowToAuthUser(row, 'google');
	return {
		user,
		isOwner: user.role === 'owner',
		authMethod: 'session',
		sessionToken
	};
}

export async function requireOwner(
	request: Request
): Promise<{ ok: true; auth: AuthContext } | { ok: false; response: Response }> {
	const auth = await resolveAuth(request);
	if (!auth) {
		return {
			ok: false,
			response: jsonResponse({ ok: false, error: 'Authentication required' }, 401)
		};
	}
	if (!auth.isOwner) {
		return {
			ok: false,
			response: jsonResponse(
				{
					ok: false,
					error: `Access denied for ${auth.user.email || auth.user.username}. Link this email in Drive Settings from an already-signed-in device.`
				},
				403
			)
		};
	}
	return { ok: true, auth };
}

export async function createSession(
	db: Database,
	userId: string,
	deviceLabel = '',
	userAgent = '',
	/** `provider:id` for a Google or GitHub sign-in; '' for everything else. */
	signedInWith = '',
	ttl = SESSION_TTL_MS
): Promise<{ token: string; expiresAt: number }> {
	await ensureOwnerSeed(db);
	const now = Date.now();
	const token = `pks_${randomHex(24)}`;
	const expiresAt = now + ttl;
	const label = (deviceLabel || inferDeviceLabel(userAgent)).slice(0, 64);

	await db
		.prepare(
			`INSERT INTO sessions (token, user_id, device_label, user_agent, created_at, last_seen_at, expires_at, signed_in_with)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
		)
		.bind(token, userId, label, userAgent.slice(0, 220), now, now, expiresAt, signedInWith)
		.run();
	const who = await db.prepare('SELECT username, role FROM users WHERE id = ?').bind(userId).first<{ username: string; role: string }>();
	const how = signedInWith.startsWith('google:') ? 'Google' : signedInWith.startsWith('github:') ? 'GitHub' : who?.role === 'guest' ? 'just a name' : 'a code or token';
	note('signin', who?.username || 'Somebody', how, label);

	return { token, expiresAt };
}

export async function deleteSession(db: Database | undefined, token: string): Promise<void> {
	if (!db || !token) return;
	await ensureOwnerSeed(db);
	await db.prepare('DELETE FROM sessions WHERE token = ?').bind(token).run();
}

export async function upsertOAuthIdentity(
	db: Database,
	params: {
		provider: 'google' | 'github';
		providerId: string;
		email: string;
		username: string;
		avatarUrl: string;
		deviceLabel?: string;
		userAgent?: string;
	}
): Promise<{ user: AuthUser; token: string; expiresAt: number }> {
	await ensureOwnerSeed(db);
	const now = Date.now();
	const normEmail = (params.email || '').trim().toLowerCase();
	const cleanProviderId = String(params.providerId || '').trim();

	// 1. Check exact (provider, provider_id) match
	let identity = await db
		.prepare('SELECT user_id FROM user_identities WHERE provider = ? AND provider_id = ?')
		.bind(params.provider, cleanProviderId)
		.first<{ user_id: string }>();

	// 2. If new OAuth sub, check if email is already linked (e.g. Ryan's multiple Google accounts!)
	if (!identity && normEmail) {
		identity = await db
			.prepare('SELECT user_id FROM user_identities WHERE LOWER(email) = ? LIMIT 1')
			.bind(normEmail)
			.first<{ user_id: string }>();
	}

	let userId = identity?.user_id || '';
	if (!userId) {
		const slug = cleanProviderId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || randomHex(8);
		userId = `usr_${params.provider}_${slug}`;
		await db
			.prepare(
				`INSERT OR IGNORE INTO users
				 (id, role, username, primary_email, avatar_url, stats_json, created_at, last_login_at)
				 VALUES (?, 'user', ?, ?, ?, '{"gamesPlayed":0,"wins":0}', ?, ?)`
			)
			.bind(
				userId,
				params.username || normEmail.split('@')[0] || 'User',
				normEmail,
				params.avatarUrl || '',
				now,
				now
			)
			.run();
	} else {
		await db
			.prepare(
				`UPDATE users
				 SET last_login_at = ?,
				     username = CASE WHEN role = 'owner' THEN username ELSE COALESCE(NULLIF(?, ''), username) END,
				     avatar_url = COALESCE(NULLIF(?, ''), avatar_url),
				     primary_email = CASE WHEN role = 'owner' AND primary_email != '' THEN primary_email ELSE COALESCE(NULLIF(?, ''), primary_email) END
				 WHERE id = ?`
			)
			.bind(now, params.username || '', params.avatarUrl || '', normEmail, userId)
			.run();
	}

	// Upsert the specific OAuth identity row pointing to userId
	await db
		.prepare(
			`INSERT INTO user_identities (provider, provider_id, email, user_id, display_name, avatar_url, linked_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?)
			 ON CONFLICT(provider, provider_id) DO UPDATE SET
			   email = COALESCE(NULLIF(excluded.email, ''), user_identities.email),
			   display_name = COALESCE(NULLIF(excluded.display_name, ''), user_identities.display_name),
			   avatar_url = COALESCE(NULLIF(excluded.avatar_url, ''), user_identities.avatar_url)`
		)
		.bind(
			params.provider,
			cleanProviderId,
			normEmail,
			userId,
			params.username || normEmail || cleanProviderId,
			params.avatarUrl || '',
			now
		)
		.run();

	const userRow = await db
		.prepare('SELECT * FROM users WHERE id = ?')
		.bind(userId)
		.first<Record<string, unknown>>();
	const user = userRow
		? rowToAuthUser(userRow, params.provider)
		: await getOwnerUser(db);

	const { token, expiresAt } = await createSession(
		db,
		user.id,
		params.deviceLabel || '',
		params.userAgent || '',
		`${params.provider}:${cleanProviderId}`
	);

	return { user, token, expiresAt };
}

/**
 * When this session signed in with one of the owner's built-in Google or GitHub accounts, or 0 if
 * it began another way (pairing code, API token) or with an account linked later: anyone holding an
 * old session could start one of those.
 */
export async function ownerSignInTime(db: Database | undefined, sessionToken: string | undefined): Promise<number> {
	if (!db || !sessionToken) return 0;
	const row = await db
		.prepare('SELECT signed_in_with, created_at FROM sessions WHERE token = ? AND user_id = ? AND expires_at > ?')
		.bind(sessionToken, OWNER_USER_ID, Date.now())
		.first<{ signed_in_with: string; created_at: number }>();
	if (!row) return 0;
	const builtIn = DEFAULT_OWNER_IDENTITIES.some(
		(i) => (i.provider === 'google' || i.provider === 'github') && `${i.provider}:${i.providerId}` === row.signed_in_with
	);
	return builtIn ? Number(row.created_at) : 0;
}

export async function createGuestUserAndSession(
	db: Database,
	username: string,
	userAgent = ''
): Promise<{ user: AuthUser; token: string; expiresAt: number }> {
	await ensureOwnerSeed(db);
	const now = Date.now();
	const cleanName = username.trim().slice(0, 32) || 'Guest';
	const id = `usr_guest_${now.toString(36)}_${randomHex(4)}`;
	await db
		.prepare(
			`INSERT INTO users (id, role, username, primary_email, avatar_url, stats_json, created_at, last_login_at)
			 VALUES (?, 'guest', ?, '', '', '{"gamesPlayed":0,"wins":0}', ?, ?)`
		)
		.bind(id, cleanName, now, now)
		.run();

	const { token, expiresAt } = await createSession(db, id, 'Guest Session', userAgent, '', GUEST_SESSION_TTL_MS);
	return {
		user: {
			id,
			role: 'guest',
			username: cleanName,
			email: '',
			avatarUrl: '',
			provider: 'guest',
			stats: { gamesPlayed: 0, wins: 0 },
			createdAt: now,
			lastLoginAt: now
		},
		token,
		expiresAt
	};
}

// ---- 6-Digit / QR Device Pairing ----

export async function startDevicePair(
	db: Database,
	deviceLabel: string
): Promise<{ code: string; pollSecret: string; expiresAt: number }> {
	await ensureOwnerSeed(db);
	const now = Date.now();
	// Prune stale codes opportunistically
	await db.prepare('DELETE FROM device_pair_codes WHERE expires_at < ?').bind(now).run().catch(() => {});

	const code = randomPairCode(6);
	const pollSecret = randomHex(20);
	const expiresAt = now + PAIR_TTL_MS;

	await db
		.prepare(
			`INSERT INTO device_pair_codes
			 (code, poll_secret, device_label, status, approved_user_id, issued_session_token, created_at, expires_at)
			 VALUES (?, ?, ?, 'pending', '', '', ?, ?)`
		)
		.bind(code, pollSecret, deviceLabel.slice(0, 64), now, expiresAt)
		.run();

	return { code, pollSecret, expiresAt };
}

export async function approveDevicePair(
	db: Database,
	rawCode: string,
	userId: string
): Promise<{ ok: true; deviceLabel: string } | { ok: false; error: string }> {
	await ensureOwnerSeed(db);
	const code = rawCode.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
	const now = Date.now();
	const row = await db
		.prepare('SELECT * FROM device_pair_codes WHERE code = ?')
		.bind(code)
		.first<Record<string, unknown>>();

	if (!row) return { ok: false, error: 'Pairing code not found.' };
	if (Number(row.expires_at || 0) < now) return { ok: false, error: 'Pairing code expired.' };
	if (String(row.status) !== 'pending') {
		return { ok: false, error: 'Pairing code was already used.' };
	}

	const deviceLabel = String(row.device_label || 'Paired Device');
	const { token } = await createSession(db, userId, deviceLabel, 'Device Pair');
	await db
		.prepare(
			`UPDATE device_pair_codes
			 SET status = 'approved', approved_user_id = ?, issued_session_token = ?
			 WHERE code = ?`
		)
		.bind(userId, token, code)
		.run();

	return { ok: true, deviceLabel };
}

export async function pollDevicePair(
	db: Database,
	rawCode: string,
	pollSecret: string
): Promise<
	| { status: 'pending'; expiresAt: number }
	| { status: 'expired' }
	| { status: 'approved'; token: string; user: AuthUser }
> {
	await ensureOwnerSeed(db);
	const code = rawCode.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
	const now = Date.now();
	const row = await db
		.prepare('SELECT * FROM device_pair_codes WHERE code = ?')
		.bind(code)
		.first<Record<string, unknown>>();

	if (!row || !timingSafeEqualStr(String(row.poll_secret || ''), pollSecret)) {
		return { status: 'expired' };
	}
	if (Number(row.expires_at || 0) < now) {
		return { status: 'expired' };
	}
	if (String(row.status) === 'approved' && row.issued_session_token) {
		const token = String(row.issued_session_token);
		const userId = String(row.approved_user_id || OWNER_USER_ID);
		// Mark claimed & wipe token from pairing table so it can only be claimed once
		await db
			.prepare("UPDATE device_pair_codes SET status = 'claimed', issued_session_token = '' WHERE code = ?")
			.bind(code)
			.run();
		const userRow = await db
			.prepare('SELECT * FROM users WHERE id = ?')
			.bind(userId)
			.first<Record<string, unknown>>();
		const user = userRow ? rowToAuthUser(userRow) : await getOwnerUser(db);
		return { status: 'approved', token, user };
	}
	if (String(row.status) !== 'pending') {
		return { status: 'expired' };
	}
	return { status: 'pending', expiresAt: Number(row.expires_at || 0) };
}

// ---- Linked Accounts, Sessions & Device API Tokens Management ----

export async function listUserIdentities(db: Database, userId: string): Promise<LinkedIdentityRow[]> {
	await ensureOwnerSeed(db);
	const { results } = await db
		.prepare(
			`SELECT provider, provider_id, email, display_name, avatar_url, linked_at
			 FROM user_identities WHERE user_id = ? ORDER BY linked_at ASC`
		)
		.bind(userId)
		.all<LinkedIdentityRow>();
	return results || [];
}

export async function addEmailAlias(
	db: Database,
	userId: string,
	rawEmail: string,
	label = ''
): Promise<{ ok: true; email: string } | { ok: false; error: string }> {
	await ensureOwnerSeed(db);
	const email = rawEmail.trim().toLowerCase();
	if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
		return { ok: false, error: 'Please enter a valid email address.' };
	}
	const now = Date.now();
	// Reassign any existing identity with this email to userId so linking works even if user signed in previously
	await db.batch([
		db
			.prepare(
				`INSERT INTO user_identities (provider, provider_id, email, user_id, display_name, avatar_url, linked_at)
				 VALUES ('email_alias', ?, ?, ?, ?, '', ?)
				 ON CONFLICT(provider, provider_id) DO UPDATE SET user_id = excluded.user_id, display_name = excluded.display_name`
			)
			.bind(email, email, userId, label.trim() || email, now),
		db
			.prepare('UPDATE user_identities SET user_id = ? WHERE LOWER(email) = ?')
			.bind(userId, email)
	]);
	return { ok: true, email };
}

export async function removeUserIdentity(
	db: Database,
	userId: string,
	provider: string,
	providerId: string
): Promise<{ ok: true } | { ok: false; error: string }> {
	await ensureOwnerSeed(db);
	const all = await listUserIdentities(db, userId);
	if (all.length <= 1) {
		return { ok: false, error: 'Cannot remove your last remaining login identity.' };
	}
	await db
		.prepare('DELETE FROM user_identities WHERE user_id = ? AND provider = ? AND provider_id = ?')
		.bind(userId, provider, providerId)
		.run();
	return { ok: true };
}

export async function listUserSessions(
	db: Database,
	userId: string,
	currentToken?: string
): Promise<ActiveSessionRow[]> {
	await ensureOwnerSeed(db);
	const now = Date.now();
	const { results } = await db
		.prepare(
			`SELECT token, device_label, created_at, last_seen_at, expires_at
			 FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY last_seen_at DESC`
		)
		.bind(userId, now)
		.all<{
			token: string;
			device_label: string;
			created_at: number;
			last_seen_at: number;
			expires_at: number;
		}>();

	const rows: ActiveSessionRow[] = [];
	for (const r of results || []) {
		const idHash = (await sha256Hex(r.token)).slice(0, 16);
		rows.push({
			token_prefix: `${r.token.slice(0, 8)}...`,
			id_hash: idHash,
			device_label: r.device_label || 'Browser',
			created_at: r.created_at,
			last_seen_at: r.last_seen_at,
			expires_at: r.expires_at,
			is_current: Boolean(currentToken && timingSafeEqualStr(r.token, currentToken))
		});
	}
	return rows;
}

export async function revokeSessionByHash(
	db: Database,
	userId: string,
	idHash: string
): Promise<boolean> {
	await ensureOwnerSeed(db);
	const { results } = await db
		.prepare('SELECT token FROM sessions WHERE user_id = ?')
		.bind(userId)
		.all<{ token: string }>();
	for (const r of results || []) {
		const h = (await sha256Hex(r.token)).slice(0, 16);
		if (h === idHash) {
			await db.prepare('DELETE FROM sessions WHERE token = ?').bind(r.token).run();
			return true;
		}
	}
	return false;
}

export async function listApiTokens(db: Database, userId: string): Promise<ApiTokenRow[]> {
	await ensureOwnerSeed(db);
	const { results } = await db
		.prepare(
			`SELECT id, name, prefix, scopes, created_at, last_used_at
			 FROM api_tokens WHERE user_id = ? ORDER BY created_at DESC`
		)
		.bind(userId)
		.all<ApiTokenRow>();
	return results || [];
}

export async function createApiToken(
	db: Database,
	userId: string,
	name: string,
	scopes: string = FULL_SCOPES
): Promise<{ id: string; token: string; prefix: string; name: string }> {
	if (![FULL_SCOPES, RUNNER_SCOPE, SEARCH_SCOPE].includes(scopes)) throw new Error('Unknown token scope');
	await ensureOwnerSeed(db);
	const now = Date.now();
	const id = `tok_${now.toString(36)}_${randomHex(4)}`;
	const token = `pk_${randomHex(24)}`;
	const prefix = token.slice(0, 10);
	const tokenHash = await sha256Hex(token);
	const cleanName = name.trim().slice(0, 48) || 'Device Token';

	await db
		.prepare(
			`INSERT INTO api_tokens (id, user_id, name, token_hash, prefix, scopes, created_at, last_used_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, 0)`
		)
		.bind(id, userId, cleanName, tokenHash, prefix, scopes, now)
		.run();

	return { id, token, prefix, name: cleanName };
}

export async function revokeApiToken(db: Database, userId: string, id: string): Promise<void> {
	await ensureOwnerSeed(db);
	await db.prepare('DELETE FROM api_tokens WHERE id = ? AND user_id = ?').bind(id, userId).run();
}
