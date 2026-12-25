-- index.sqlite: everything here is derived from somewhere else and can be rebuilt. Deleted, it
-- fills again on the next start (from the vault, and from Cosmo's files). It isn't backed up.

-- The vault's class notes as the site shows them (notes/vaultIndex.ts).
CREATE TABLE IF NOT EXISTS notes (
	path TEXT PRIMARY KEY,
	course TEXT NOT NULL,
	title TEXT NOT NULL,
	content TEXT NOT NULL,
	sha256 TEXT NOT NULL,
	size_bytes INTEGER DEFAULT 0,
	updated_at INTEGER NOT NULL,
	doc_date TEXT DEFAULT '',
	tags_json TEXT DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS idx_notes_course ON notes(course, path);

-- Files the notes show (slides, pictures), from the vault.
CREATE TABLE IF NOT EXISTS note_assets (
	path TEXT PRIMARY KEY,
	mime_type TEXT NOT NULL,
	sha256 TEXT NOT NULL,
	size_bytes INTEGER DEFAULT 0,
	r2_key TEXT NOT NULL,
	updated_at INTEGER NOT NULL
);

-- What search and Ask look through: each note by heading, and each of Cosmo's documents by page,
-- slide or stretch of a recording (search/).
CREATE TABLE IF NOT EXISTS passages (
	id INTEGER PRIMARY KEY,
	-- 'note:<path in the vault>' or 'file:<Cosmo file id>'
	source TEXT NOT NULL,
	-- note | pdf | slides | doc | text | transcript | ocr
	kind TEXT NOT NULL,
	-- The note's title or the file's name
	title TEXT NOT NULL,
	-- A course in the vault (classes/<course>/), or '' for files outside any
	course TEXT NOT NULL DEFAULT '',
	-- Where in it, for people: a heading, "p. 12", "slide 4", "12:34"
	place TEXT NOT NULL DEFAULT '',
	-- Page or slide number, or seconds into a recording; 0 when there's no such thing
	at INTEGER NOT NULL DEFAULT 0,
	body TEXT NOT NULL,
	-- float32 vector of the passage (search/vectors.ts), NULL until it's been made
	embedding BLOB
);
CREATE INDEX IF NOT EXISTS idx_passages_source ON passages(source);
CREATE INDEX IF NOT EXISTS idx_passages_unembedded ON passages(id) WHERE embedding IS NULL;

-- Their words, for search by word (BM25); rowid = passages.id. search/store.ts writes both together.
CREATE VIRTUAL TABLE IF NOT EXISTS passage_words USING fts5(
	title,
	place,
	body,
	tokenize = 'porter unicode61 remove_diacritics 2'
);

-- Which of Cosmo's files are in, as of which version, so a changed file is read again.
CREATE TABLE IF NOT EXISTS indexed_files (
	file_id TEXT PRIMARY KEY,
	stamp TEXT NOT NULL,
	passages INTEGER NOT NULL DEFAULT 0,
	error TEXT NOT NULL DEFAULT '',
	indexed_at INTEGER NOT NULL
);
