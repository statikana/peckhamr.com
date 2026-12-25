-- Left over from before: Cloudflare D1's migration table, and two tables nothing reads since notes
-- became a read-only view of the vault (edits are made in Obsidian).
DROP TABLE IF EXISTS d1_migrations;
DROP TABLE IF EXISTS note_edits;
DROP TABLE IF EXISTS notes_meta;
