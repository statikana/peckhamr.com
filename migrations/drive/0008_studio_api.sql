-- Studio API (/studio/api): conversions, transcription and OCR on the PC, called with an API
-- token (owner) or an access key that has the new "convert" permission. Additive only.

-- Access keys may use Studio (files go through the owner's PC, up to the key's size cap).
ALTER TABLE drive_keys ADD COLUMN can_convert INTEGER NOT NULL DEFAULT 0;

-- Who queued a job and where its result should be saved.
ALTER TABLE studio_jobs ADD COLUMN owner_id TEXT NOT NULL DEFAULT '';
ALTER TABLE studio_jobs ADD COLUMN key_token TEXT NOT NULL DEFAULT '';   -- '' = the owner
ALTER TABLE studio_jobs ADD COLUMN op TEXT NOT NULL DEFAULT '';          -- convert | transcribe | ocr ('' = Studio page)
ALTER TABLE studio_jobs ADD COLUMN save_folder_id TEXT;                  -- NULL = don't save, '' = My Drive
ALTER TABLE studio_jobs ADD COLUMN saved_file_id TEXT NOT NULL DEFAULT '';
ALTER TABLE studio_jobs ADD COLUMN save_error TEXT NOT NULL DEFAULT '';
