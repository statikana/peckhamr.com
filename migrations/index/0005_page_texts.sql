-- Pages of Cosmo's PDFs, and its pictures (page 1), as the rig's vision model reads them: formulas,
-- handwriting, scans and figures, which a file's own text doesn't have (search/pages.ts). `stamp` is
-- the size and change time of the file it was read from. Rebuilding this takes the GPU a few hours.
CREATE TABLE IF NOT EXISTS page_texts (
	file_id TEXT NOT NULL,
	page INTEGER NOT NULL,
	stamp TEXT NOT NULL,
	text TEXT NOT NULL,
	PRIMARY KEY (file_id, page)
);
ALTER TABLE indexed_files ADD COLUMN pages INTEGER NOT NULL DEFAULT 0;
