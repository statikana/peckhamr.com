import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { clearCardImageMemory, resolveScryfallImageLinks } from '../magic/cardImages.ts';
import {
	addChatMessage,
	deleteLobby,
	deleteSession,
	deleteUserDeck,
	ensureMagicSchema,
	getAuthenticatedUser,
	getDeckById,
	getLobbyByCode,
	getLobbyChatMessages,
	listUserActiveLobbies,
	listUserDecks,
	saveLobby,
	saveUserDeck,
	upsertUserAndCreateSession
} from '../magic/db.ts';
import { DEFAULT_LOBBY_RULES, type MagicDeck, type MagicLobby } from '../magic/types.ts';
import { ensureAuthSchema } from './auth.ts';
import { createSqliteD1, type SqliteD1Database } from './sqliteD1.ts';

function makePlatform(db: D1Database): App.Platform {
	return {
		env: { MAGIC_DB: db, AUTH_DB: db } as unknown as Env
	} as App.Platform;
}

describe('sqliteD1 shim + real db.ts & cardImages.ts (Part 1)', () => {
	let db: SqliteD1Database;
	let platform: App.Platform;

	beforeEach(() => {
		clearCardImageMemory();
		db = createSqliteD1(':memory:');
		platform = makePlatform(db);
		mock.method(globalThis, 'fetch', async () => {
			throw new Error('Unexpected network fetch in offline test');
		});
	});

	afterEach(() => {
		mock.restoreAll();
		db.close();
	});

	it('ensureMagicSchema creates all 4 domain Magic tables (snake_case) and is idempotent', async () => {
		await ensureMagicSchema(db);
		await ensureMagicSchema(db);

		const rows = await db
			.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name ASC")
			.all<{ name: string }>();
		assert.deepEqual(
			rows.results.map((r) => r.name),
			['magic_card_images', 'magic_chat_messages', 'magic_decks', 'magic_lobbies']
		);
	});

	it('first() returns null (not undefined) when no row matches', async () => {
		await ensureAuthSchema(db);

		const missingRow = await db
			.prepare('SELECT * FROM users WHERE id = ?')
			.bind('usr_does_not_exist')
			.first();
		assert.strictEqual(missingRow, null);

		const missingCol = await db
			.prepare('SELECT username FROM users WHERE id = ?')
			.bind('usr_does_not_exist')
			.first<string>('username');
		assert.strictEqual(missingCol, null);
	});

	it('batch() rolls back all statements inside the transaction on failure', async () => {
		await ensureAuthSchema(db);

		await assert.rejects(async () => {
			await db.batch([
				db
					.prepare(
						'INSERT INTO sessions (token, user_id, device_label, user_agent, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
					)
					.bind('tok_1', 'usr_1', 'Test', '', 1000, 1000, 999999),
				// Duplicate PRIMARY KEY token forces statement #2 to fail and roll back #1
				db
					.prepare(
						'INSERT INTO sessions (token, user_id, device_label, user_agent, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
					)
					.bind('tok_1', 'usr_2', 'Test', '', 1000, 1000, 999999)
			]);
		});

		const survivor = await db
			.prepare('SELECT * FROM sessions WHERE token = ?')
			.bind('tok_1')
			.first();
		assert.strictEqual(survivor, null);
	});

	it('upsertUserAndCreateSession + getAuthenticatedUser (cookie and header tokens) + deleteSession', async () => {
		const created = await upsertUserAndCreateSession(platform, {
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
		const fromCookie = await getAuthenticatedUser(cookieReq, platform);
		assert.equal(fromCookie?.id, created.user.id);
		assert.equal(fromCookie?.username, 'Jace');

		// X-Magic-Session header auth
		const headerReq = new Request('https://magic.peckhamr.com/api/auth?action=me', {
			headers: { 'X-Magic-Session': created.token }
		});
		const fromHeader = await getAuthenticatedUser(headerReq, platform);
		assert.equal(fromHeader?.id, created.user.id);

		// Authorization: Bearer header auth
		const bearerReq = new Request('https://magic.peckhamr.com/api/auth?action=me', {
			headers: { Authorization: `Bearer ${created.token}` }
		});
		const fromBearer = await getAuthenticatedUser(bearerReq, platform);
		assert.equal(fromBearer?.id, created.user.id);

		// Upsert updates existing user profile
		const updated = await upsertUserAndCreateSession(platform, {
			provider: 'google',
			providerId: 'g-12345',
			email: 'jace.beleren@example.com',
			username: 'Jace Beleren',
			avatarUrl: 'https://example.com/jace2.png'
		});
		assert.equal(updated.user.id, created.user.id);
		assert.equal(updated.user.username, 'Jace Beleren');
		assert.equal(updated.user.email, 'jace.beleren@example.com');

		// deleteSession invalidates token
		await deleteSession(platform, created.token);
		const afterLogout = await getAuthenticatedUser(cookieReq, platform);
		assert.strictEqual(afterLogout, null);
	});

	it('saveUserDeck / listUserDecks / getDeckById / deleteUserDeck', async () => {
		const now = Date.now();
		const deck: MagicDeck = {
			id: 'deck_1',
			userId: 'usr_1',
			name: 'Azorius Blink',
			description: 'Control & blink value',
			commanders: [],
			cards: [],
			colorIdentity: ['W', 'U'],
			cardCount: 100,
			isLegal: true,
			validationErrors: [],
			winCount: 2,
			playCount: 5,
			createdAt: now - 1000,
			updatedAt: now - 1000
		};

		await saveUserDeck(platform, deck);

		const fetched = await getDeckById(platform, 'deck_1');
		assert.ok(fetched);
		assert.equal(fetched.name, 'Azorius Blink');
		assert.deepEqual(fetched.colorIdentity, ['W', 'U']);
		assert.equal(fetched.isLegal, true);

		// Update via ON CONFLICT(id) DO UPDATE
		await saveUserDeck(platform, {
			...deck,
			name: 'Azorius Ephemerate',
			isLegal: false,
			validationErrors: ['99 cards'],
			updatedAt: now
		});

		const listed = await listUserDecks(platform, 'usr_1');
		assert.equal(listed.length, 1);
		assert.equal(listed[0].name, 'Azorius Ephemerate');
		assert.equal(listed[0].isLegal, false);
		assert.deepEqual(listed[0].validationErrors, ['99 cards']);

		await deleteUserDeck(platform, 'deck_1', 'usr_1');
		assert.strictEqual(await getDeckById(platform, 'deck_1'), null);
		assert.deepEqual(await listUserDecks(platform, 'usr_1'), []);
	});

	it('saveLobby / getLobbyByCode / listUserActiveLobbies / deleteLobby + chat messages', async () => {
		const now = Date.now();
		const activeLobby: MagicLobby = {
			code: 'ab12cd',
			name: 'Friday Pod',
			hostUserId: 'usr_host',
			status: 'waiting',
			isPrivate: true,
			rules: { ...DEFAULT_LOBBY_RULES },
			seats: [
				{
					seatIndex: 0,
					userId: 'usr_host',
					username: 'Host',
					avatarUrl: '',
					isBot: false,
					botDifficulty: 'focused',
					deckId: 'precon-0',
					deckName: 'Precon',
					commanderNames: ['Sol Ring'],
					commanderArtUrl: '',
					colorIdentity: ['W'],
					isDeckLegal: true,
					ready: true,
					lastHeartbeat: now
				}
			],
			gameState: null,
			version: 1,
			createdAt: now,
			updatedAt: now
		};

		// Note: code gets uppercased on lookup; store uppercase to match lobby handler convention
		activeLobby.code = 'AB12CD';
		await saveLobby(platform, activeLobby);

		// Also insert an abandoned lobby (>60m stale) to verify listUserActiveLobbies prunes it
		const staleTime = now - 2 * 60 * 60 * 1000;
		await saveLobby(platform, {
			...activeLobby,
			code: 'OLD999',
			name: 'Abandoned Pod',
			seats: [{ ...activeLobby.seats[0], lastHeartbeat: staleTime }],
			createdAt: staleTime,
			updatedAt: staleTime
		});

		const loaded = await getLobbyByCode(platform, 'ab12cd');
		assert.ok(loaded);
		assert.equal(loaded.code, 'AB12CD');
		assert.equal(loaded.name, 'Friday Pod');

		// Update via ON CONFLICT(code) DO UPDATE
		await saveLobby(platform, { ...activeLobby, status: 'active', version: 2, updatedAt: now + 50 });
		const updated = await getLobbyByCode(platform, 'AB12CD');
		assert.equal(updated?.status, 'active');
		assert.equal(updated?.version, 2);

		const userLobbies = await listUserActiveLobbies(platform, 'usr_host');
		assert.deepEqual(
			userLobbies.map((l) => l.code),
			['AB12CD']
		);
		// Abandoned lobby was deleted from SQLite
		assert.strictEqual(await getLobbyByCode(platform, 'OLD999'), null);

		// Chat messages
		await addChatMessage(platform, {
			id: 'chat_1',
			lobbyCode: 'AB12CD',
			userId: 'usr_host',
			username: 'Host',
			avatarUrl: '',
			seatIdx: 0,
			kind: 'system',
			message: 'Lobby created.',
			createdAt: now + 10
		});
		await addChatMessage(platform, {
			id: 'chat_2',
			lobbyCode: 'AB12CD',
			userId: 'usr_host',
			username: 'Host',
			avatarUrl: '',
			seatIdx: 0,
			kind: 'chat',
			message: 'GLHF!',
			createdAt: now + 20
		});

		const chats = await getLobbyChatMessages(platform, 'ab12cd', 80);
		assert.deepEqual(
			chats.map((c) => c.message),
			['Lobby created.', 'GLHF!']
		);

		// deleteLobby removes both lobby and its chat messages
		await deleteLobby(platform, 'ab12cd');
		assert.strictEqual(await getLobbyByCode(platform, 'AB12CD'), null);
		assert.deepEqual(await getLobbyChatMessages(platform, 'AB12CD', 80), []);
	});

	it('cardImages.ts reads and writes MagicCardImages through sqliteD1 offline', async () => {
		await ensureMagicSchema(db);

		let scryfallCalls = 0;
		mock.restoreAll();
		mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
			scryfallCalls++;
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			assert.equal(url, 'https://api.scryfall.com/cards/collection');
			return new Response(
				JSON.stringify({
					data: [
						{
							name: 'Sol Ring',
							image_uris: {
								normal: 'https://cards.scryfall.io/normal/front/s/o/sol-ring.jpg',
								art_crop: 'https://cards.scryfall.io/art_crop/front/s/o/sol-ring.jpg'
							}
						}
					],
					not_found: []
				}),
				{ status: 200, headers: { 'Content-Type': 'application/json' } }
			);
		});

		const payload1 = {
			imageUrl: 'https://api.scryfall.com/cards/named?exact=Sol%20Ring&format=image&version=normal',
			artCropUrl:
				'https://api.scryfall.com/cards/named?exact=Sol%20Ring&format=image&version=art_crop'
		};
		await resolveScryfallImageLinks(db, payload1, 1_700_000_000_000);
		assert.equal(scryfallCalls, 1);
		assert.equal(payload1.imageUrl, 'https://cards.scryfall.io/normal/front/s/o/sol-ring.jpg');
		assert.equal(payload1.artCropUrl, 'https://cards.scryfall.io/art_crop/front/s/o/sol-ring.jpg');

		// Clear in-memory cache so the second call MUST read from SQLite MagicCardImages without hitting fetch
		clearCardImageMemory();
		const payload2 = {
			imageUrl: 'https://api.scryfall.com/cards/named?exact=Sol%20Ring&format=image&version=normal'
		};
		await resolveScryfallImageLinks(db, payload2, 1_700_000_001_000);
		assert.equal(scryfallCalls, 1);
		assert.equal(payload2.imageUrl, 'https://cards.scryfall.io/normal/front/s/o/sol-ring.jpg');
	});

	it('migrates an old-shape magic_lobbies table (adds bot_resume_at, defaults botSpeed to normal) and supports CAS saveLobby({ expectedVersion })', async () => {
		// Create a pre-pacing magic_lobbies table WITHOUT `bot_resume_at` and seed an old lobby lacking `botSpeed`
		const legacyDb = createSqliteD1(':memory:');
		try {
			legacyDb.sqlite.exec(`
				CREATE TABLE magic_lobbies (
					code TEXT PRIMARY KEY,
					name TEXT NOT NULL,
					host_user_id TEXT NOT NULL,
					status TEXT NOT NULL DEFAULT 'waiting',
					is_private INTEGER DEFAULT 1,
					rules_json TEXT NOT NULL,
					seats_json TEXT NOT NULL,
					game_state_json TEXT DEFAULT '',
					version INTEGER DEFAULT 1,
					created_at INTEGER NOT NULL,
					updated_at INTEGER NOT NULL
				);
			`);
			legacyDb.sqlite
				.prepare(
					`INSERT INTO magic_lobbies (code, name, host_user_id, status, is_private, rules_json, seats_json, game_state_json, version, created_at, updated_at)
					 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
				)
				.run('LEGACY', 'Old Pod', 'usr_h', 'active', 1, '{"startingLife":40}', '[]', '', 3, 1000, 1000);

			const legacyPlatform = makePlatform(legacyDb);
			const loadedOld = await getLobbyByCode(legacyPlatform, 'LEGACY');
			assert.ok(loadedOld);
			assert.strictEqual(loadedOld.botResumeAt, null);
			assert.equal(loadedOld.rules.botSpeed, 'normal');
			assert.equal(loadedOld.version, 3);

			// CAS write against version 3: first writer wins, second writer with stale expectedVersion 3 loses
			const winSave = await saveLobby(
				legacyPlatform,
				{
					...loadedOld,
					name: 'Winner Update',
					version: 4,
					botResumeAt: 1_700_000_005_500,
					updatedAt: 2000
				},
				{ expectedVersion: 3 }
			);
			assert.equal(winSave.saved, true);
			assert.equal(winSave.changes, 1);

			const loseSave = await saveLobby(
				legacyPlatform,
				{
					...loadedOld,
					name: 'Stale Loser Update',
					version: 4,
					botResumeAt: null,
					updatedAt: 2001
				},
				{ expectedVersion: 3 }
			);
			assert.equal(loseSave.saved, false);
			assert.equal(loseSave.changes, 0);

			const afterRace = await getLobbyByCode(legacyPlatform, 'LEGACY');
			assert.ok(afterRace);
			assert.equal(afterRace.name, 'Winner Update');
			assert.equal(afterRace.version, 4);
			assert.equal(afterRace.botResumeAt, 1_700_000_005_500);
		} finally {
			legacyDb.close();
		}
	});
});
