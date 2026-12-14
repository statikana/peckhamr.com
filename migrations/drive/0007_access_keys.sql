-- Access keys (/cosmo/k/<token>): one kind of link with granular permissions, replacing share
-- links (drive_shares) and upload links (drive_upload_links).
--
-- Additive only. Existing rows are COPIED with the same tokens, so every old /cosmo/s/ and
-- /cosmo/u/ URL keeps working. The old tables stay in place and are no longer written.
-- "Files added with a key" stay in drive_upload_files (its token column is the key's token).

CREATE TABLE IF NOT EXISTS drive_keys (
	token TEXT PRIMARY KEY,
	owner_id TEXT NOT NULL,
	target_type TEXT NOT NULL,                 -- 'folder' | 'file'
	target_id TEXT NOT NULL DEFAULT '',        -- folder id ('' = My Drive) or file id
	label TEXT NOT NULL DEFAULT '',
	can_view TEXT NOT NULL DEFAULT 'none',     -- none | own (files added with this key) | all
	can_add INTEGER NOT NULL DEFAULT 0,        -- may add files to the target folder
	can_edit TEXT NOT NULL DEFAULT 'none',     -- none | own | all: replace contents, rename
	can_delete TEXT NOT NULL DEFAULT 'none',   -- none | own | all: moves to the owner's trash
	max_files INTEGER NOT NULL DEFAULT 0,      -- files that may be added; 0 = unlimited
	max_file_bytes INTEGER NOT NULL DEFAULT 0, -- per-file cap when adding or replacing
	expires_at INTEGER NOT NULL DEFAULT 0,     -- 0 = never
	files_used INTEGER NOT NULL DEFAULT 0,     -- added files plus in-progress reservations
	bytes_uploaded INTEGER NOT NULL DEFAULT 0,
	download_count INTEGER NOT NULL DEFAULT 0,
	created_at INTEGER NOT NULL,
	updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_drive_keys_owner ON drive_keys(owner_id, created_at);
CREATE INDEX IF NOT EXISTS idx_drive_keys_target ON drive_keys(target_type, target_id);

-- Share links become view-only keys.
INSERT OR IGNORE INTO drive_keys
	(token, owner_id, target_type, target_id, label, can_view, expires_at, download_count, created_at, updated_at)
SELECT token, owner_id, target_type, target_id, COALESCE(label, ''), 'all', expires_at, download_count, created_at, created_at
FROM drive_shares;

-- Upload links become add-only keys that can also edit and delete what was added with them.
INSERT OR IGNORE INTO drive_keys
	(token, owner_id, target_type, target_id, label, can_view, can_add, can_edit, can_delete,
	 max_files, max_file_bytes, expires_at, files_used, bytes_uploaded, created_at, updated_at)
SELECT token, owner_id, 'folder', folder_id, label, 'none', 1, 'own', 'own',
	max_files, max_file_bytes, expires_at, files_used, bytes_uploaded, created_at, created_at
FROM drive_upload_links;
