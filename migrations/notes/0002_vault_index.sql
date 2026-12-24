-- Notes are read from the vault's folder now (src/lib/server/node/notesIndex.ts). These tables are
-- its index and can be rebuilt from it at any time.

-- One row per heading of a note: what search and Ask look through.
CREATE VIRTUAL TABLE IF NOT EXISTS note_sections USING fts5(
	path UNINDEXED,
	course UNINDEXED,
	title,
	heading,
	body,
	tokenize = 'porter unicode61 remove_diacritics 2'
);
