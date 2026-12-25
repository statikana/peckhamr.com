-- Contents of Cosmo's files that share their size with another, to find the same file twice
-- (cosmo/duplicates.ts).
CREATE TABLE IF NOT EXISTS file_hashes (
	file_id TEXT PRIMARY KEY,
	stamp TEXT NOT NULL,
	hash TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_file_hashes_hash ON file_hashes(hash);
