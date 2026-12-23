-- Cosmo's files are a real folder now (src/lib/server/node/cosmoTree.ts). These columns record
-- where each row was on disk the last time the two agreed. A file's place is its r2_key,
-- 'cosmo:<path>'; anything else there is a blob still waiting to be moved into the folder.
ALTER TABLE drive_folders ADD COLUMN disk_path TEXT NOT NULL DEFAULT '';
ALTER TABLE drive_folders ADD COLUMN disk_id TEXT NOT NULL DEFAULT '';
ALTER TABLE drive_files ADD COLUMN disk_id TEXT NOT NULL DEFAULT '';
ALTER TABLE drive_files ADD COLUMN disk_mtime INTEGER NOT NULL DEFAULT 0;

-- Files and folders that vanished from disk. If one comes back within 30 days it gets its old row,
-- and with it its id, star and share links.
CREATE TABLE IF NOT EXISTS drive_missing (
	id TEXT PRIMARY KEY,
	kind TEXT NOT NULL,              -- 'file' | 'folder'
	path TEXT NOT NULL,
	disk_id TEXT NOT NULL DEFAULT '',
	row_json TEXT NOT NULL,
	missing_since INTEGER NOT NULL
);
