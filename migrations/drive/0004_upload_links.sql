-- Public upload links (/cosmo/u/<token>): anyone with the link can add up to max_files files,
-- each at most max_file_bytes, into folder_id until expires_at. Additive only.

CREATE TABLE IF NOT EXISTS drive_upload_links (
	token TEXT PRIMARY KEY,
	owner_id TEXT NOT NULL,
	folder_id TEXT NOT NULL DEFAULT '',
	label TEXT NOT NULL DEFAULT '',
	max_files INTEGER NOT NULL DEFAULT 0, -- 0 = unlimited
	max_file_bytes INTEGER NOT NULL,
	expires_at INTEGER NOT NULL,
	files_used INTEGER NOT NULL DEFAULT 0, -- finished uploads plus in-progress reservations
	bytes_uploaded INTEGER NOT NULL DEFAULT 0,
	created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_drive_upload_links_owner ON drive_upload_links(owner_id, created_at);

-- One row per upload in progress (an R2 multipart upload holding a reserved slot).
CREATE TABLE IF NOT EXISTS drive_upload_pending (
	file_id TEXT PRIMARY KEY,
	token TEXT NOT NULL,
	owner_id TEXT NOT NULL,
	r2_key TEXT NOT NULL,
	upload_id TEXT NOT NULL,
	name TEXT NOT NULL,
	mime_type TEXT NOT NULL,
	size_bytes INTEGER NOT NULL,
	uploader TEXT NOT NULL DEFAULT '',
	created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_drive_upload_pending_token ON drive_upload_pending(token, created_at);
