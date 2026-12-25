-- When a link (or key) was last used, so links nobody uses any more can be spotted and removed.
ALTER TABLE drive_keys ADD COLUMN last_used_at INTEGER NOT NULL DEFAULT 0;
