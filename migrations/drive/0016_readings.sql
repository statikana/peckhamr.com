-- What the rig's sensors, disks, services and connection said over time (status/history.ts), in
-- steps: 'm' five minutes (kept three days) and 'h' an hour (kept for good, a few MB a year).
CREATE TABLE IF NOT EXISTS readings (
	metric TEXT NOT NULL,
	span TEXT NOT NULL,
	at INTEGER NOT NULL,
	n INTEGER NOT NULL,
	total REAL NOT NULL,
	lo REAL NOT NULL,
	hi REAL NOT NULL,
	PRIMARY KEY (metric, span, at)
) WITHOUT ROWID;
