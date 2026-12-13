-- peckhamr_drive: searchable text extracted from Cosmo files in the browser
-- (OCR for images, PDF text layer, Whisper transcripts for audio/video).
-- Additive only. source = 'none' marks a file that was indexed but had no text,
-- so the bulk indexer doesn't retry it.

CREATE TABLE IF NOT EXISTS drive_file_text (
	file_id TEXT PRIMARY KEY,
	owner_id TEXT NOT NULL,
	source TEXT NOT NULL DEFAULT '', -- 'ocr' | 'pdf' | 'transcript' | 'none'
	text TEXT NOT NULL DEFAULT '',
	updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_drive_file_text_owner ON drive_file_text(owner_id);
