-- Which recording in Cosmo a lecture note was made from (its `recording:`), so it's never made twice.
ALTER TABLE notes ADD COLUMN recording TEXT NOT NULL DEFAULT '';
