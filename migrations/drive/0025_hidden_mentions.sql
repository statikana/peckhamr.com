-- Remarks about an exam that Ryan doesn't want to see (notes/examTalk.ts). By what was said and when, not
-- by a number: reading the recording again makes them anew, and this has to find them then.
CREATE TABLE IF NOT EXISTS hidden_mentions (
	file_id TEXT NOT NULL,
	at INTEGER NOT NULL,
	said TEXT NOT NULL,
	hidden_at INTEGER NOT NULL,
	PRIMARY KEY (file_id, at, said)
);
