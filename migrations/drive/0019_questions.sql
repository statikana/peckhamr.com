-- What the owner asked Ask, to measure its search on real questions (scripts/search-eval.ts).
CREATE TABLE IF NOT EXISTS questions (
	id INTEGER PRIMARY KEY,
	at INTEGER NOT NULL,
	question TEXT NOT NULL,
	course TEXT NOT NULL DEFAULT '',
	-- What the answer was made from: [{source, place}], best first
	found TEXT NOT NULL DEFAULT '[]',
	-- 'done', or what went wrong
	outcome TEXT NOT NULL DEFAULT ''
);
