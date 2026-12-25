-- When each line of a transcript was said: JSON [[seconds, "text"], ...], '' when it isn't known.
-- Search and Ask use it to say which minute of a recording something is from.
ALTER TABLE drive_file_text ADD COLUMN cues TEXT NOT NULL DEFAULT '';
