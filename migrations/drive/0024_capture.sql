-- Recordings in Cosmo's Inbox that were sent to the rig for their words (inbox/recordings.ts): how many
-- times, when last, and the size of the file then. With another size it's another recording.
CREATE TABLE IF NOT EXISTS inbox_tries (
	file_id TEXT PRIMARY KEY,
	size_bytes INTEGER NOT NULL,
	tries INTEGER NOT NULL,
	tried_at INTEGER NOT NULL
) WITHOUT ROWID;
