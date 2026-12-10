-- peckhamr_drive (binding: DRIVE_DB): Cosmo Drive, share links, device bridge, media jobs.
-- File bytes live in R2 bucket `cosmo-drive` (binding: DRIVE_BUCKET).
-- Baseline of the schema previously created at runtime (IF NOT EXISTS: no-op on production).

CREATE TABLE IF NOT EXISTS drive_folders (
	id TEXT PRIMARY KEY,
	parent_id TEXT NOT NULL DEFAULT '',
	owner_id TEXT NOT NULL,
	name TEXT NOT NULL,
	color TEXT DEFAULT '',
	starred INTEGER NOT NULL DEFAULT 0,
	trashed_at INTEGER NOT NULL DEFAULT 0,
	created_at INTEGER NOT NULL,
	updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_drive_folders_parent ON drive_folders(owner_id, parent_id, trashed_at);

CREATE TABLE IF NOT EXISTS drive_files (
	id TEXT PRIMARY KEY,
	folder_id TEXT NOT NULL DEFAULT '',
	owner_id TEXT NOT NULL,
	name TEXT NOT NULL,
	mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
	size_bytes INTEGER NOT NULL DEFAULT 0,
	r2_key TEXT NOT NULL,
	sha256 TEXT DEFAULT '',
	starred INTEGER NOT NULL DEFAULT 0,
	description TEXT DEFAULT '',
	source_device TEXT DEFAULT 'web',
	trashed_at INTEGER NOT NULL DEFAULT 0,
	created_at INTEGER NOT NULL,
	updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_drive_files_folder ON drive_files(owner_id, folder_id, trashed_at);
CREATE INDEX IF NOT EXISTS idx_drive_files_updated ON drive_files(owner_id, trashed_at, updated_at);

CREATE TABLE IF NOT EXISTS drive_shares (
	token TEXT PRIMARY KEY,
	target_type TEXT NOT NULL, -- 'file' | 'folder'
	target_id TEXT NOT NULL,
	owner_id TEXT NOT NULL,
	label TEXT DEFAULT '',
	expires_at INTEGER NOT NULL DEFAULT 0,
	download_count INTEGER NOT NULL DEFAULT 0,
	created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_drive_shares_target ON drive_shares(target_type, target_id);

CREATE TABLE IF NOT EXISTS device_state (
	key TEXT PRIMARY KEY,
	value TEXT NOT NULL DEFAULT '',
	updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS media_jobs (
	id TEXT PRIMARY KEY,
	filename TEXT NOT NULL,
	mime_type TEXT NOT NULL,
	options_json TEXT DEFAULT '{}',
	input_r2_key TEXT NOT NULL,
	output_r2_key TEXT DEFAULT '',
	output_filename TEXT DEFAULT '',
	output_mime TEXT DEFAULT '',
	status TEXT NOT NULL DEFAULT 'queued',
	summary_json TEXT DEFAULT '{}',
	created_at INTEGER NOT NULL,
	updated_at INTEGER NOT NULL
);
