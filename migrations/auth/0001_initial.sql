-- peckhamr_auth (binding: AUTH_DB): unified site auth, linked accounts, device pairing, metrics.
-- Baseline of the schema previously created at runtime. Every statement is
-- IF NOT EXISTS so applying it to the existing production database is a no-op.

CREATE TABLE IF NOT EXISTS users (
	id TEXT PRIMARY KEY,
	role TEXT NOT NULL DEFAULT 'user', -- 'owner' | 'user' | 'guest'
	username TEXT NOT NULL,
	primary_email TEXT DEFAULT '',
	avatar_url TEXT DEFAULT '',
	stats_json TEXT DEFAULT '{}',
	created_at INTEGER NOT NULL,
	last_login_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS user_identities (
	provider TEXT NOT NULL, -- 'google' | 'github' | 'email_alias'
	provider_id TEXT NOT NULL,
	email TEXT DEFAULT '',
	user_id TEXT NOT NULL,
	display_name TEXT DEFAULT '',
	avatar_url TEXT DEFAULT '',
	linked_at INTEGER NOT NULL,
	PRIMARY KEY (provider, provider_id)
);
CREATE INDEX IF NOT EXISTS idx_identities_email ON user_identities(email);
CREATE INDEX IF NOT EXISTS idx_identities_user ON user_identities(user_id);

CREATE TABLE IF NOT EXISTS sessions (
	token TEXT PRIMARY KEY,
	user_id TEXT NOT NULL,
	device_label TEXT DEFAULT '',
	user_agent TEXT DEFAULT '',
	created_at INTEGER NOT NULL,
	last_seen_at INTEGER NOT NULL,
	expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS device_pair_codes (
	code TEXT PRIMARY KEY,
	poll_secret TEXT NOT NULL,
	device_label TEXT DEFAULT '',
	status TEXT NOT NULL DEFAULT 'pending',
	approved_user_id TEXT DEFAULT '',
	issued_session_token TEXT DEFAULT '',
	created_at INTEGER NOT NULL,
	expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS api_tokens (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL,
	name TEXT NOT NULL,
	token_hash TEXT NOT NULL UNIQUE,
	prefix TEXT NOT NULL,
	scopes TEXT NOT NULL DEFAULT 'drive,notes,device',
	created_at INTEGER NOT NULL,
	last_used_at INTEGER DEFAULT 0
);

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
);
CREATE INDEX IF NOT EXISTS idx_page_views_ts ON page_views(ts);
CREATE INDEX IF NOT EXISTS idx_page_views_visitor ON page_views(visitor_id);

-- Keyed by sha256 of the session token; written only by the Google OAuth callback.
CREATE TABLE IF NOT EXISTS metrics_grants (
	token_hash TEXT PRIMARY KEY,
	email TEXT NOT NULL,
	created_at INTEGER NOT NULL,
	expires_at INTEGER NOT NULL
);
