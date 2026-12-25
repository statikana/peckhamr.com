-- Jobs queued in a batch (every recording in a folder, say) wait behind everyone else's.
ALTER TABLE studio_jobs ADD COLUMN batch INTEGER NOT NULL DEFAULT 0;
