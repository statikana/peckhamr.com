import { resolveScryfallImageLinks } from './cardImages.ts';
import {
	createGuestUserAndSession,
	createSession,
	deleteSession as deleteAuthSession,
	ensureAuthSchema,
	extractSessionToken as extractUnifiedSessionToken,
	resolveAuth,
	upsertOAuthIdentity,
	type AuthUser
} from '../server/auth.ts';
import { getAuthDb, getEnvVar as getServerEnvVar, getMagicDb } from '../server/cf.ts';
import {
	DEFAULT_LOBBY_RULES,
	type MagicChatMessage,
	type MagicDeck,
	type MagicLobby,
	type MagicUser,
	type LobbyRulesConfig,
	type LobbySeat,
	type GameState
} from './types.ts';

export const CORS_HEADERS: Record<string, string> = {
	'Access-Control-Allow-Origin': '*',
	'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
	'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Magic-Session'
};

export function jsonResponse(
	data: unknown,
	status = 200,
	extraHeaders: Record<string, string> = {}
): Response {
	return new Response(JSON.stringify(data), {
		status,
		headers: {
			'Content-Type': 'application/json',
			'Cache-Control': 'no-store',
			...CORS_HEADERS,
			...extraHeaders
		}
	});
}

export function getD1(platform: App.Platform | undefined): D1Database | undefined {
	return getMagicDb(platform);
}

export function getMagicAuthDb(platform: App.Platform | undefined): D1Database | undefined {
	return getAuthDb(platform) || getMagicDb(platform);
}

export function getEnvVar(platform: App.Platform | undefined, key: string): string {
	return getServerEnvVar(platform, key);
}

// In-memory fallback store if D1 is not bound in a bare Node/Vite test environment
const memoryStore = {
	users: new Map<string, MagicUser>(),
	sessions: new Map<string, { token: string; userId: string; expiresAt: number; createdAt: number }>(),
	decks: new Map<string, MagicDeck>(),
	lobbies: new Map<string, MagicLobby>(),
	chats: new Map<string, MagicChatMessage[]>()
};

const initializedDbs = new WeakSet<object>();
const schemaInitPromises = new WeakMap<object, Promise<void>>();

export async function ensureMagicSchema(db: D1Database | undefined): Promise<void> {
	if (!db || initializedDbs.has(db)) return;
	const existingPromise = schemaInitPromises.get(db);
	if (existingPromise) {
		await existingPromise;
		return;
	}
	const initPromise = (async () => {
		try {
			await db.batch([
				db.prepare(`
					CREATE TABLE IF NOT EXISTS magic_decks (
						id TEXT PRIMARY KEY,
						user_id TEXT NOT NULL,
						name TEXT NOT NULL,
						description TEXT DEFAULT '',
						commanders_json TEXT NOT NULL,
						cards_json TEXT NOT NULL,
						color_identity TEXT NOT NULL,
						card_count INTEGER DEFAULT 100,
						is_legal INTEGER DEFAULT 1,
						validation_errors_json TEXT DEFAULT '[]',
						win_count INTEGER DEFAULT 0,
						play_count INTEGER DEFAULT 0,
						created_at INTEGER NOT NULL,
						updated_at INTEGER NOT NULL
					)
				`),
				db.prepare(`CREATE INDEX IF NOT EXISTS idx_magic_decks_user ON magic_decks(user_id)`),
				db.prepare(`
					CREATE TABLE IF NOT EXISTS magic_lobbies (
						code TEXT PRIMARY KEY,
						name TEXT NOT NULL,
						host_user_id TEXT NOT NULL,
						status TEXT NOT NULL DEFAULT 'waiting',
						is_private INTEGER DEFAULT 1,
						rules_json TEXT NOT NULL,
						seats_json TEXT NOT NULL,
						game_state_json TEXT DEFAULT '',
						version INTEGER DEFAULT 1,
						bot_resume_at INTEGER DEFAULT NULL,
						created_at INTEGER NOT NULL,
						updated_at INTEGER NOT NULL
					)
				`),
				db.prepare(`
					CREATE TABLE IF NOT EXISTS magic_chat_messages (
						id TEXT PRIMARY KEY,
						lobby_code TEXT NOT NULL,
						user_id TEXT NOT NULL,
						username TEXT NOT NULL,
						avatar_url TEXT DEFAULT '',
						seat_idx INTEGER DEFAULT -1,
						kind TEXT DEFAULT 'chat',
						message TEXT NOT NULL,
						created_at INTEGER NOT NULL
					)
				`),
				db.prepare(`CREATE INDEX IF NOT EXISTS idx_magic_chat_lobby ON magic_chat_messages(lobby_code, created_at)`),
				db.prepare(`
					CREATE TABLE IF NOT EXISTS magic_card_images (
						key TEXT PRIMARY KEY,
						image_url TEXT NOT NULL,
						art_crop_url TEXT NOT NULL,
						updated_at INTEGER NOT NULL
					)
				`)
			]);
			try {
				await db
					.prepare('ALTER TABLE magic_lobbies ADD COLUMN bot_resume_at INTEGER DEFAULT NULL')
					.run();
			} catch (err) {
				const msg = err instanceof Error ? err.message : String(err);
				if (!/duplicate column/i.test(msg)) {
					throw err;
				}
			}
			initializedDbs.add(db);
		} finally {
			schemaInitPromises.delete(db);
		}
	})();
	schemaInitPromises.set(db, initPromise);
	await initPromise;
}

export function extractSessionToken(request: Request): string | null {
	const tok = extractUnifiedSessionToken(request);
	return tok || null;
}

function authUserToMagicUser(u: AuthUser): MagicUser {
	const provider: MagicUser['provider'] =
		u.provider === 'google' || u.provider === 'github' || u.provider === 'guest'
			? u.provider
			: 'dev';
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

export async function getAuthenticatedUser(
	request: Request,
	platform: App.Platform | undefined
): Promise<MagicUser | null> {
	const authDb = getMagicAuthDb(platform);
	if (authDb) {
		const effectivePlatform = getAuthDb(platform)
			? platform
			: ({ ...(platform || {}), env: { ...((platform?.env as unknown as Record<string, unknown>) || {}), AUTH_DB: authDb } } as unknown as App.Platform);
		const ctx = await resolveAuth(request, effectivePlatform);
		if (!ctx) return null;
		return authUserToMagicUser(ctx.user);
	}

	const token = extractSessionToken(request);
	if (!token) return null;
	const memSession = memoryStore.sessions.get(token);
	if (!memSession || memSession.expiresAt < Date.now()) return null;
	return memoryStore.users.get(memSession.userId) || null;
}

export async function upsertUserAndCreateSession(
	platform: App.Platform | undefined,
	params: {
		provider: 'google' | 'github' | 'guest' | 'dev';
		providerId: string;
		email: string;
		username: string;
		avatarUrl: string;
	},
	userAgent = ''
): Promise<{ user: MagicUser; token: string }> {
	const authDb = getMagicAuthDb(platform);
	const now = Date.now();

	if (authDb) {
		await ensureAuthSchema(authDb);
		if (params.provider === 'google' || params.provider === 'github') {
			const res = await upsertOAuthIdentity(authDb, {
				provider: params.provider,
				providerId: params.providerId,
				email: params.email,
				username: params.username,
				avatarUrl: params.avatarUrl,
				userAgent
			});
			return { user: authUserToMagicUser(res.user), token: res.token };
		}

		if (params.provider === 'guest') {
			const res = await createGuestUserAndSession(authDb, params.username, userAgent);
			return { user: authUserToMagicUser(res.user), token: res.token };
		}

		// Dev/test login stored cleanly in AUTH_DB
		const slug = params.providerId.replace(/[^a-zA-Z0-9_-]/g, '') || 'dev';
		const userId = `usr_dev_${slug}`;
		await authDb
			.prepare(
				`INSERT INTO users (id, role, username, primary_email, avatar_url, stats_json, created_at, last_login_at)
				 VALUES (?, 'user', ?, ?, ?, '{"gamesPlayed":0,"wins":0}', ?, ?)
				 ON CONFLICT(id) DO UPDATE SET
				   username = excluded.username,
				   primary_email = excluded.primary_email,
				   avatar_url = excluded.avatar_url,
				   last_login_at = excluded.last_login_at`
			)
			.bind(userId, params.username, params.email, params.avatarUrl, now, now)
			.run();
		const { token } = await createSession(authDb, userId, 'Dev Login', userAgent);
		return {
			user: {
				id: userId,
				provider: 'dev',
				providerId: params.providerId,
				email: params.email,
				username: params.username,
				avatarUrl: params.avatarUrl,
				isGuest: false,
				stats: { gamesPlayed: 0, wins: 0 },
				createdAt: now,
				lastLoginAt: now
			},
			token
		};
	}

	const userId = `usr_${params.provider}_${params.providerId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
	const token = `pks_${now}_${Math.random().toString(36).slice(2, 12)}`;
	const expiresAt = now + 1000 * 60 * 60 * 24 * 30;
	const existingMem = memoryStore.users.get(userId);
	const user: MagicUser = existingMem
		? {
				...existingMem,
				username: params.username,
				email: params.email,
				avatarUrl: params.avatarUrl,
				isGuest: params.provider === 'guest',
				lastLoginAt: now
			}
		: {
				id: userId,
				provider: params.provider,
				providerId: params.providerId,
				email: params.email,
				username: params.username,
				avatarUrl: params.avatarUrl,
				isGuest: params.provider === 'guest',
				stats: { gamesPlayed: 0, wins: 0 },
				createdAt: now,
				lastLoginAt: now
			};
	memoryStore.users.set(userId, user);
	memoryStore.sessions.set(token, { token, userId, expiresAt, createdAt: now });
	return { user, token };
}

export async function deleteSession(
	platform: App.Platform | undefined,
	token: string
): Promise<void> {
	const authDb = getMagicAuthDb(platform);
	if (authDb) {
		await deleteAuthSession(authDb, token);
	} else {
		memoryStore.sessions.delete(token);
	}
}

function mapRowToDeck(row: Record<string, any>): MagicDeck {
	let commanders = [];
	let cards = [];
	let validationErrors = [];
	try {
		commanders = JSON.parse(String(row.commanders_json || '[]'));
	} catch {}
	try {
		cards = JSON.parse(String(row.cards_json || '[]'));
	} catch {}
	try {
		validationErrors = JSON.parse(String(row.validation_errors_json || '[]'));
	} catch {}

	const ciRaw = String(row.color_identity || '');
	const colorIdentity = ciRaw ? (ciRaw.split('').filter(Boolean) as any[]) : [];

	return {
		id: String(row.id),
		userId: String(row.user_id),
		name: String(row.name),
		description: String(row.description || ''),
		commanders,
		cards,
		colorIdentity,
		cardCount: Number(row.card_count || 100),
		isLegal: Boolean(row.is_legal),
		validationErrors,
		winCount: Number(row.win_count || 0),
		playCount: Number(row.play_count || 0),
		createdAt: Number(row.created_at || Date.now()),
		updatedAt: Number(row.updated_at || Date.now())
	};
}

export async function listUserDecks(
	platform: App.Platform | undefined,
	userId: string
): Promise<MagicDeck[]> {
	const db = getD1(platform);
	await ensureMagicSchema(db);
	if (db) {
		const res = await db
			.prepare('SELECT * FROM magic_decks WHERE user_id = ? ORDER BY updated_at DESC')
			.bind(userId)
			.all<Record<string, any>>();
		return (res.results || []).map(mapRowToDeck);
	}
	return Array.from(memoryStore.decks.values())
		.filter((d) => d.userId === userId)
		.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getDeckById(
	platform: App.Platform | undefined,
	deckId: string
): Promise<MagicDeck | null> {
	const db = getD1(platform);
	await ensureMagicSchema(db);
	if (db) {
		const row = await db
			.prepare('SELECT * FROM magic_decks WHERE id = ?')
			.bind(deckId)
			.first<Record<string, any>>();
		return row ? mapRowToDeck(row) : null;
	}
	return memoryStore.decks.get(deckId) || null;
}

export async function saveUserDeck(
	platform: App.Platform | undefined,
	deck: MagicDeck
): Promise<MagicDeck> {
	const db = getD1(platform);
	await ensureMagicSchema(db);
	if (db) {
		await db
			.prepare(
				`INSERT INTO magic_decks
				 (id, user_id, name, description, commanders_json, cards_json, color_identity, card_count, is_legal, validation_errors_json, win_count, play_count, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
				 ON CONFLICT(id) DO UPDATE SET
				   name = excluded.name,
				   description = excluded.description,
				   commanders_json = excluded.commanders_json,
				   cards_json = excluded.cards_json,
				   color_identity = excluded.color_identity,
				   card_count = excluded.card_count,
				   is_legal = excluded.is_legal,
				   validation_errors_json = excluded.validation_errors_json,
				   updated_at = excluded.updated_at`
			)
			.bind(
				deck.id,
				deck.userId,
				deck.name,
				deck.description,
				JSON.stringify(deck.commanders),
				JSON.stringify(deck.cards),
				deck.colorIdentity.join(''),
				deck.cardCount,
				deck.isLegal ? 1 : 0,
				JSON.stringify(deck.validationErrors),
				deck.winCount,
				deck.playCount,
				deck.createdAt,
				deck.updatedAt
			)
			.run();
	} else {
		memoryStore.decks.set(deck.id, deck);
	}
	return deck;
}

export async function deleteUserDeck(
	platform: App.Platform | undefined,
	deckId: string,
	userId: string
): Promise<boolean> {
	const db = getD1(platform);
	await ensureMagicSchema(db);
	if (db) {
		await db
			.prepare('DELETE FROM magic_decks WHERE id = ? AND user_id = ?')
			.bind(deckId, userId)
			.run();
		return true;
	}
	const d = memoryStore.decks.get(deckId);
	if (d && d.userId === userId) {
		memoryStore.decks.delete(deckId);
		return true;
	}
	return false;
}

function mapRowToLobby(row: Record<string, any>): MagicLobby {
	let rules: LobbyRulesConfig = { ...DEFAULT_LOBBY_RULES };
	let seats: LobbySeat[] = [];
	let gameState: GameState | null = null;

	try {
		rules = { ...rules, ...JSON.parse(String(row.rules_json || '{}')) };
	} catch {}
	if (!rules.botSpeed) {
		rules.botSpeed = 'normal';
	}
	try {
		seats = JSON.parse(String(row.seats_json || '[]'));
	} catch {}
	try {
		if (row.game_state_json) {
			gameState = JSON.parse(String(row.game_state_json));
		}
	} catch {}

	const rawResume = row.bot_resume_at;
	const parsedResume =
		rawResume === null || rawResume === undefined || rawResume === ''
			? null
			: Number(rawResume);

	return {
		code: String(row.code),
		name: String(row.name),
		hostUserId: String(row.host_user_id),
		status: (row.status as 'waiting' | 'active' | 'finished') || 'waiting',
		isPrivate: Boolean(row.is_private),
		rules,
		seats,
		gameState,
		version: Number(row.version || 1),
		botResumeAt: parsedResume !== null && Number.isFinite(parsedResume) ? parsedResume : null,
		createdAt: Number(row.created_at || Date.now()),
		updatedAt: Number(row.updated_at || Date.now())
	};
}

export async function getLobbyByCode(
	platform: App.Platform | undefined,
	code: string
): Promise<MagicLobby | null> {
	const cleanCode = code.trim().toUpperCase();
	const db = getD1(platform);
	await ensureMagicSchema(db);
	if (db) {
		const row = await db
			.prepare('SELECT * FROM magic_lobbies WHERE code = ?')
			.bind(cleanCode)
			.first<Record<string, any>>();
		return row ? mapRowToLobby(row) : null;
	}
	return memoryStore.lobbies.get(cleanCode) || null;
}

export async function deleteLobby(
	platform: App.Platform | undefined,
	code: string
): Promise<void> {
	const cleanCode = code.trim().toUpperCase();
	const db = getD1(platform);
	await ensureMagicSchema(db);
	if (db) {
		await db.prepare('DELETE FROM magic_lobbies WHERE code = ?').bind(cleanCode).run();
		await db.prepare('DELETE FROM magic_chat_messages WHERE lobby_code = ?').bind(cleanCode).run();
	} else {
		memoryStore.lobbies.delete(cleanCode);
		memoryStore.chats.delete(cleanCode);
	}
}

export async function listUserActiveLobbies(
	platform: App.Platform | undefined,
	userId: string
): Promise<MagicLobby[]> {
	const db = getD1(platform);
	await ensureMagicSchema(db);
	const staleThreshold = Date.now() - 60 * 60 * 1000;

	const isLobbyAbandoned = (l: MagicLobby): boolean => {
		const humans = l.seats.filter((s) => s.userId !== null && !s.isBot);
		if (humans.length === 0) return true;
		const anyRecentHeartbeat = humans.some((s) => (s.lastHeartbeat || l.updatedAt) >= staleThreshold);
		return !anyRecentHeartbeat && l.updatedAt < staleThreshold;
	};

	if (db) {
		const res = await db
			.prepare('SELECT * FROM magic_lobbies ORDER BY updated_at DESC LIMIT 25')
			.all<Record<string, any>>();
		const all = (res.results || []).map(mapRowToLobby);
		const valid: MagicLobby[] = [];
		for (const l of all) {
			if (isLobbyAbandoned(l)) {
				await deleteLobby(platform, l.code);
				continue;
			}
			if (l.hostUserId === userId || l.seats.some((s) => s.userId === userId)) {
				valid.push(l);
			}
		}
		return valid;
	}
	const valid: MagicLobby[] = [];
	for (const l of Array.from(memoryStore.lobbies.values())) {
		if (isLobbyAbandoned(l)) {
			memoryStore.lobbies.delete(l.code);
			memoryStore.chats.delete(l.code);
			continue;
		}
		if (l.hostUserId === userId || l.seats.some((s) => s.userId === userId)) {
			valid.push(l);
		}
	}
	return valid.sort((a, b) => b.updatedAt - a.updatedAt);
}

export interface SaveLobbyOptions {
	expectedVersion?: number;
}

export interface SaveLobbyResult {
	lobby: MagicLobby;
	saved: boolean;
	changes: number;
}

export async function saveLobby(
	platform: App.Platform | undefined,
	lobby: MagicLobby,
	opts: SaveLobbyOptions = {}
): Promise<SaveLobbyResult> {
	const db = getD1(platform);
	await ensureMagicSchema(db);
	await resolveScryfallImageLinks(db, lobby);
	const resumeAt = lobby.botResumeAt ?? null;
	if (db) {
		const hasCas = opts.expectedVersion !== undefined;
		const sql = `INSERT INTO magic_lobbies
			 (code, name, host_user_id, status, is_private, rules_json, seats_json, game_state_json, version, bot_resume_at, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			 ON CONFLICT(code) DO UPDATE SET
			   name = excluded.name,
			   host_user_id = excluded.host_user_id,
			   status = excluded.status,
			   is_private = excluded.is_private,
			   rules_json = excluded.rules_json,
			   seats_json = excluded.seats_json,
			   game_state_json = excluded.game_state_json,
			   version = excluded.version,
			   bot_resume_at = excluded.bot_resume_at,
			   updated_at = excluded.updated_at${hasCas ? ' WHERE magic_lobbies.version = ?' : ''}`;
		const baseArgs: unknown[] = [
			lobby.code,
			lobby.name,
			lobby.hostUserId,
			lobby.status,
			lobby.isPrivate ? 1 : 0,
			JSON.stringify(lobby.rules),
			JSON.stringify(lobby.seats),
			lobby.gameState ? JSON.stringify(lobby.gameState) : '',
			lobby.version,
			resumeAt,
			lobby.createdAt,
			lobby.updatedAt
		];
		if (hasCas) {
			baseArgs.push(opts.expectedVersion);
		}
		const res = await db
			.prepare(sql)
			.bind(...baseArgs)
			.run();
		const changes = Number(res.meta?.changes ?? 0);
		return { lobby, saved: changes > 0, changes };
	}

	if (opts.expectedVersion !== undefined) {
		const existing = memoryStore.lobbies.get(lobby.code);
		if (existing && existing.version !== opts.expectedVersion) {
			return { lobby: existing, saved: false, changes: 0 };
		}
	}
	memoryStore.lobbies.set(lobby.code, { ...lobby, botResumeAt: resumeAt });
	return { lobby, saved: true, changes: 1 };
}

export async function addChatMessage(
	platform: App.Platform | undefined,
	msg: MagicChatMessage
): Promise<MagicChatMessage> {
	const db = getD1(platform);
	await ensureMagicSchema(db);
	if (db) {
		await db
			.prepare(
				`INSERT INTO magic_chat_messages (id, lobby_code, user_id, username, avatar_url, seat_idx, kind, message, created_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
			)
			.bind(
				msg.id,
				msg.lobbyCode,
				msg.userId,
				msg.username,
				msg.avatarUrl,
				msg.seatIdx,
				msg.kind,
				msg.message,
				msg.createdAt
			)
			.run();
	} else {
		const list = memoryStore.chats.get(msg.lobbyCode) || [];
		list.push(msg);
		if (list.length > 150) list.splice(0, list.length - 150);
		memoryStore.chats.set(msg.lobbyCode, list);
	}
	return msg;
}

export async function getLobbyChatMessages(
	platform: App.Platform | undefined,
	lobbyCode: string,
	limit = 80
): Promise<MagicChatMessage[]> {
	const db = getD1(platform);
	await ensureMagicSchema(db);
	if (db) {
		const res = await db
			.prepare(
				'SELECT * FROM magic_chat_messages WHERE lobby_code = ? ORDER BY created_at DESC LIMIT ?'
			)
			.bind(lobbyCode.toUpperCase(), limit)
			.all<Record<string, any>>();
		return (res.results || [])
			.map((r) => ({
				id: String(r.id),
				lobbyCode: String(r.lobby_code),
				userId: String(r.user_id),
				username: String(r.username),
				avatarUrl: String(r.avatar_url || ''),
				seatIdx: Number(r.seat_idx ?? -1),
				kind: (r.kind as 'chat' | 'system' | 'game_log' | 'emote') || 'chat',
				message: String(r.message),
				createdAt: Number(r.created_at)
			}))
			.reverse();
	}
	const list = memoryStore.chats.get(lobbyCode.toUpperCase()) || [];
	return list.slice(-limit);
}
