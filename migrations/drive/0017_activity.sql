-- One log of who did what (status/activity.ts). The same thing by the same subject on the same
-- device within an hour is one line that counts up.
CREATE TABLE IF NOT EXISTS activity (
	hour INTEGER NOT NULL,
	what TEXT NOT NULL,                  -- 'signin', 'link_put', 'rig_open', 'problem', ...
	subject TEXT NOT NULL,               -- who or what: a person, a token's or link's name, a problem
	device TEXT NOT NULL DEFAULT '',
	place TEXT NOT NULL DEFAULT '',
	at INTEGER NOT NULL,                 -- the first time in that hour
	last INTEGER NOT NULL,               -- and the last
	n INTEGER NOT NULL DEFAULT 1,
	details TEXT NOT NULL DEFAULT '[]',  -- up to eight names of what it was about, as JSON
	PRIMARY KEY (hour, what, subject, device)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS activity_last ON activity (last);
