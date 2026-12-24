import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { clearCardImageMemory, resolveScryfallImageLinks } from './cardImages.ts';
import {
	addChatMessage,
	deleteLobby,
	deleteUserDeck,
	getDeckById,
	getLobbyByCode,
	getLobbyChatMessages,
	listUserActiveLobbies,
	listUserDecks,
	saveLobby,
	saveUserDeck,
} from './db.ts';
import { DEFAULT_LOBBY_RULES, type MagicDeck, type MagicLobby } from './types.ts';
import { replaceServices } from '../server/services.ts';
import { applyMigrations, openSqlite, type SqliteDatabase } from '../server/sqlite.ts';

describe('sqlite shim + real db.ts & cardImages.ts (Part 1)', () => {
	let db: SqliteDatabase;

	beforeEach(() => {
		clearCardImageMemory();
		db = openSqlite(':memory:', { migrate: ['auth', 'magic'] });
		replaceServices({ auth: db, magic: db });
		mock.method(globalThis, 'fetch', async () => {
			throw new Error('Unexpected network fetch in offline test');
		});
	});

	afterEach(() => {
		mock.restoreAll();
		db.close();
	});

	it('applyMigrations creates the 4 snake_case Magic tables once and is idempotent', async () => {
		const fresh = openSqlite(':memory:');
		try {
			assert.deepEqual(applyMigrations(fresh, 'magic'), ['0001_initial.sql']);
			assert.deepEqual(applyMigrations(fresh, 'magic'), []);

			const rows = await fresh
				.prepare(
					"SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'magic_%' ORDER BY name ASC"
				)
				.all<{ name: string }>();
			assert.deepEqual(
				rows.results.map((r) => r.name),
				['magic_card_images', 'magic_chat_messages', 'magic_decks', 'magic_lobbies']
			);
		} finally {
			fresh.close();
		}
	});

	it('first() returns null (not undefined) when no row matches', async () => {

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

		await saveUserDeck(deck);

		const fetched = await getDeckById('deck_1');
		assert.ok(fetched);
		assert.equal(fetched.name, 'Azorius Blink');
		assert.deepEqual(fetched.colorIdentity, ['W', 'U']);
		assert.equal(fetched.isLegal, true);

		// Update via ON CONFLICT(id) DO UPDATE
		await saveUserDeck({
			...deck,
			name: 'Azorius Ephemerate',
			isLegal: false,
			validationErrors: ['99 cards'],
			updatedAt: now
		});

		const listed = await listUserDecks('usr_1');
		assert.equal(listed.length, 1);
		assert.equal(listed[0].name, 'Azorius Ephemerate');
		assert.equal(listed[0].isLegal, false);
		assert.deepEqual(listed[0].validationErrors, ['99 cards']);

		await deleteUserDeck('deck_1', 'usr_1');
		assert.strictEqual(await getDeckById('deck_1'), null);
		assert.deepEqual(await listUserDecks('usr_1'), []);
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
		await saveLobby(activeLobby);

		// Also insert an abandoned lobby (>60m stale) to verify listUserActiveLobbies prunes it
		const staleTime = now - 2 * 60 * 60 * 1000;
		await saveLobby({
			...activeLobby,
			code: 'OLD999',
			name: 'Abandoned Pod',
			seats: [{ ...activeLobby.seats[0], lastHeartbeat: staleTime }],
			createdAt: staleTime,
			updatedAt: staleTime
		});

		const loaded = await getLobbyByCode('ab12cd');
		assert.ok(loaded);
		assert.equal(loaded.code, 'AB12CD');
		assert.equal(loaded.name, 'Friday Pod');

		// Update via ON CONFLICT(code) DO UPDATE
		await saveLobby({ ...activeLobby, status: 'active', version: 2, updatedAt: now + 50 });
		const updated = await getLobbyByCode('AB12CD');
		assert.equal(updated?.status, 'active');
		assert.equal(updated?.version, 2);

		const userLobbies = await listUserActiveLobbies('usr_host');
		assert.deepEqual(
			userLobbies.map((l) => l.code),
			['AB12CD']
		);
		// Abandoned lobby was deleted from SQLite
		assert.strictEqual(await getLobbyByCode('OLD999'), null);

		// Chat messages
		await addChatMessage({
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
		await addChatMessage({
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

		const chats = await getLobbyChatMessages('ab12cd', 80);
		assert.deepEqual(
			chats.map((c) => c.message),
			['Lobby created.', 'GLHF!']
		);

		// deleteLobby removes both lobby and its chat messages
		await deleteLobby('ab12cd');
		assert.strictEqual(await getLobbyByCode('AB12CD'), null);
		assert.deepEqual(await getLobbyChatMessages('AB12CD', 80), []);
	});

	it('cardImages.ts reads and writes magic_card_images through sqlite offline', async () => {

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

	it('loads a pre-pacing lobby row (null bot_resume_at, botSpeed defaults to normal) and supports CAS saveLobby({ expectedVersion })', async () => {
		// Seed an old lobby row written before bot pacing: no bot_resume_at value, no botSpeed rule
		const legacyDb = openSqlite(':memory:', { migrate: ['magic'] });
		try {
			legacyDb.sqlite
				.prepare(
					`INSERT INTO magic_lobbies (code, name, host_user_id, status, is_private, rules_json, seats_json, game_state_json, version, created_at, updated_at)
					 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
				)
				.run('LEGACY', 'Old Pod', 'usr_h', 'active', 1, '{"startingLife":40}', '[]', '', 3, 1000, 1000);

			replaceServices({ auth: legacyDb, magic: legacyDb });
			const loadedOld = await getLobbyByCode('LEGACY');
			assert.ok(loadedOld);
			assert.strictEqual(loadedOld.botResumeAt, null);
			assert.equal(loadedOld.rules.botSpeed, 'normal');
			assert.equal(loadedOld.version, 3);

			// CAS write against version 3: first writer wins, second writer with stale expectedVersion 3 loses
			const winSave = await saveLobby(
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

			const afterRace = await getLobbyByCode('LEGACY');
			assert.ok(afterRace);
			assert.equal(afterRace.name, 'Winner Update');
			assert.equal(afterRace.version, 4);
			assert.equal(afterRace.botResumeAt, 1_700_000_005_500);
		} finally {
			legacyDb.close();
		}
	});
});
