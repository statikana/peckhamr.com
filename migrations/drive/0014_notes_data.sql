-- Course plans and photos of pages waiting to be filed move here from notes.sqlite, which becomes
-- index.sqlite: only what can be rebuilt. platform/mergeSite.ts copies the rows over once.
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
CREATE TABLE IF NOT EXISTS course_user_plans (
	user_id TEXT PRIMARY KEY,
	title TEXT NOT NULL DEFAULT 'My Course Plan',
	plan_json TEXT NOT NULL,
	created_at INTEGER NOT NULL,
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
