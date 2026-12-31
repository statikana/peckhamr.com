-- What was said about exams in each recording, as the rig's model found it in the transcript
-- (notes/examTalk.ts). `stamp` says which transcript, and how it was read: when it differs, it's read again.
CREATE TABLE IF NOT EXISTS exam_mentions (
	file_id TEXT PRIMARY KEY,
	stamp TEXT NOT NULL,
	-- [{at, said, about, exam}], most often []
	mentions TEXT NOT NULL,
	read_at INTEGER NOT NULL
);
