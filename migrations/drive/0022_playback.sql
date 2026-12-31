-- Where Ryan left each recording, by file, so it stays when the file is renamed or moved
-- (cosmo/playback.ts). Whether it's finished follows from the two numbers.
CREATE TABLE IF NOT EXISTS playback (
	file_id TEXT PRIMARY KEY,
	position REAL NOT NULL,             -- seconds
	length REAL NOT NULL DEFAULT 0,     -- seconds; 0 while no browser could tell
	played_at INTEGER NOT NULL,
	off_at INTEGER NOT NULL DEFAULT 0   -- taken off "Go on watching"; played after that, it's back
) WITHOUT ROWID;
