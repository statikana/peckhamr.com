-- peckhamr_notes (binding: NOTES_DB): class notes vault, scan inbox, course plans.
-- Baseline of the schema previously created at runtime (IF NOT EXISTS: no-op on production).

CREATE TABLE IF NOT EXISTS notes (
	path TEXT PRIMARY KEY,
	course TEXT NOT NULL,
	title TEXT NOT NULL,
	content TEXT NOT NULL,
	sha256 TEXT NOT NULL,
	size_bytes INTEGER DEFAULT 0,
	updated_at INTEGER NOT NULL,
	doc_date TEXT DEFAULT '',
	tags_json TEXT DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS idx_notes_course ON notes(course, path);

CREATE TABLE IF NOT EXISTS note_assets (
	path TEXT PRIMARY KEY,
	mime_type TEXT NOT NULL,
	sha256 TEXT NOT NULL,
	size_bytes INTEGER DEFAULT 0,
	r2_key TEXT NOT NULL,
	updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS note_edits (
	id TEXT PRIMARY KEY,
	op TEXT NOT NULL,
	path TEXT NOT NULL,
	old_path TEXT DEFAULT '',
	course TEXT NOT NULL,
	title TEXT NOT NULL,
	content TEXT NOT NULL,
	base_sha256 TEXT DEFAULT '',
	new_sha256 TEXT NOT NULL,
	status TEXT NOT NULL DEFAULT 'pending',
	detail TEXT DEFAULT '',
	created_at INTEGER NOT NULL,
	applied_at INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_note_edits_status ON note_edits(status, created_at);

CREATE TABLE IF NOT EXISTS note_uploads (
	id TEXT PRIMARY KEY,
	filename TEXT NOT NULL,
	mime_type TEXT NOT NULL,
	r2_key TEXT NOT NULL,
	voice_r2_key TEXT DEFAULT '',
	course_hint TEXT DEFAULT 'auto',
	auto_route INTEGER DEFAULT 1,
	note_text TEXT DEFAULT '',
	size_bytes INTEGER DEFAULT 0,
	status TEXT NOT NULL DEFAULT 'queued',
	routed_to TEXT DEFAULT '',
	badge TEXT DEFAULT '',
	summary TEXT DEFAULT '',
	created_at INTEGER NOT NULL,
	synced_at INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_note_uploads_status ON note_uploads(status, created_at);

CREATE TABLE IF NOT EXISTS notes_meta (
	key TEXT PRIMARY KEY,
	value TEXT NOT NULL,
	updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS course_plan_snapshots (
	id TEXT PRIMARY KEY,
	title TEXT NOT NULL DEFAULT 'Shared Course Plan',
	plan_json TEXT NOT NULL,
	owner_id TEXT DEFAULT NULL,
	created_at INTEGER NOT NULL,
	updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS course_user_plans (
	user_id TEXT PRIMARY KEY,
	title TEXT NOT NULL DEFAULT 'My Course Plan',
	plan_json TEXT NOT NULL,
	created_at INTEGER NOT NULL,
	updated_at INTEGER NOT NULL
);
