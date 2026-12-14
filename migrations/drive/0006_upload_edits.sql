-- Uploaders can edit (replace, rename, delete) files they sent through an upload link while the
-- link is open. Additive only.

-- One row per file that arrived through an upload link. edit_key_hash is sha256 of the edit key
-- handed to the uploader when the upload finished.
CREATE TABLE IF NOT EXISTS drive_upload_files (
	file_id TEXT PRIMARY KEY,
	token TEXT NOT NULL,
	edit_key_hash TEXT NOT NULL,
	created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_drive_upload_files_token ON drive_upload_files(token);

-- Set when an in-progress upload replaces an existing file's contents (no new file slot used).
ALTER TABLE drive_upload_pending ADD COLUMN replaces_file_id TEXT NOT NULL DEFAULT '';
