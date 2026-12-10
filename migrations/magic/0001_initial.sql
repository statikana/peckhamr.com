-- peckhamr_magic (binding: MAGIC_DB): Commander lobbies, decks, chat, card image cache.
-- Also applied to the homelab backend's SQLite file (server/magic-backend).
-- Baseline of the schema previously created at runtime (IF NOT EXISTS: no-op on production).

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
);
CREATE INDEX IF NOT EXISTS idx_magic_decks_user ON magic_decks(user_id);

-- Lobby + full game state are one document, updated with optimistic `version` CAS.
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
);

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
);
CREATE INDEX IF NOT EXISTS idx_magic_chat_lobby ON magic_chat_messages(lobby_code, created_at);

CREATE TABLE IF NOT EXISTS magic_card_images (
	key TEXT PRIMARY KEY,
	image_url TEXT NOT NULL,
	art_crop_url TEXT NOT NULL,
	updated_at INTEGER NOT NULL
);
