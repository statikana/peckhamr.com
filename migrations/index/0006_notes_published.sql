-- Class notes are private unless they say `published: 2026-12-26`, like posts on the blog. The day is
-- kept with a note, and with a file the earliest day among the notes that show it. '' = private.
ALTER TABLE notes ADD COLUMN published TEXT NOT NULL DEFAULT '';
ALTER TABLE note_assets ADD COLUMN published TEXT NOT NULL DEFAULT '';
