-- Files with the same contents that someone wants to keep more than once: not suggested again.
CREATE TABLE IF NOT EXISTS kept_duplicates (
	hash TEXT PRIMARY KEY,
	kept_at INTEGER NOT NULL
);
