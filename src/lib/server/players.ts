/**
 * Accounts for Magic, which runs as its own service (server/site/magic.ts passes /magic on to it).
 * It keeps decks and games; who somebody is stays here, guests included.
 */
import { createGuestUserAndSession, createSession, deleteSession, ensureOwnerSeed, extractSessionToken, resolveAuth, upsertOAuthIdentity, type AuthUser } from './auth.ts';
import { getAuthDb } from './cf.ts';

export interface Player {
	id: string;
	provider: 'google' | 'github' | 'guest' | 'dev';
	providerId: string;
	email: string;
	username: string;
	avatarUrl: string;
	isGuest?: boolean;
	stats: { gamesPlayed: number; wins: number; favoriteCommander?: string };
	createdAt: number;
	lastLoginAt: number;
}

export interface SignIn {
	provider: Player['provider'];
	providerId: string;
	email: string;
	username: string;
	avatarUrl: string;
}

function toPlayer(u: AuthUser): Player {
	const provider = u.provider === 'google' || u.provider === 'github' || u.provider === 'guest' ? u.provider : 'dev';
	return {
		id: u.id,
		provider,
		providerId: u.id,
		email: u.email,
		username: u.username,
		avatarUrl: u.avatarUrl,
		isGuest: u.role === 'guest' || provider === 'guest',
		stats: u.stats,
		createdAt: u.createdAt,
		lastLoginAt: u.lastLoginAt
	};
}

export async function playerOf(request: Request, platform: App.Platform | undefined): Promise<Player | null> {
	const auth = await resolveAuth(request, platform);
	return auth && toPlayer(auth.user);
}

export async function signInPlayer(platform: App.Platform | undefined, who: SignIn, userAgent = ''): Promise<{ user: Player; token: string }> {
	const db = getAuthDb(platform);
	if (!db) throw new Error('AUTH_DB is not available');
	await ensureOwnerSeed(db);
	if (who.provider === 'google' || who.provider === 'github') {
		const res = await upsertOAuthIdentity(db, { ...who, provider: who.provider, userAgent });
		return { user: toPlayer(res.user), token: res.token };
	}
	if (who.provider === 'guest') {
		const res = await createGuestUserAndSession(db, who.username, userAgent);
		return { user: toPlayer(res.user), token: res.token };
	}
	// Test accounts, on localhost only (the route checks).
	const now = Date.now();
	const id = `usr_dev_${who.providerId.replace(/[^a-zA-Z0-9_-]/g, '') || 'dev'}`;
	await db
		.prepare(
			`INSERT INTO users (id, role, username, primary_email, avatar_url, stats_json, created_at, last_login_at)
			 VALUES (?, 'user', ?, ?, ?, '{"gamesPlayed":0,"wins":0}', ?, ?)
			 ON CONFLICT(id) DO UPDATE SET username = excluded.username, primary_email = excluded.primary_email,
			   avatar_url = excluded.avatar_url, last_login_at = excluded.last_login_at`
		)
		.bind(id, who.username, who.email, who.avatarUrl, now, now)
		.run();
	const { token } = await createSession(db, id, 'Dev Login', userAgent);
	return { user: { id, ...who, isGuest: false, stats: { gamesPlayed: 0, wins: 0 }, createdAt: now, lastLoginAt: now }, token };
}

export async function signOut(request: Request, platform: App.Platform | undefined): Promise<void> {
	const token = extractSessionToken(request);
	const db = getAuthDb(platform);
	if (token && db) await deleteSession(db, token);
}
