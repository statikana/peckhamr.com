-- Exams and other days that count, as the rig's model read them in a syllabus or schedule
-- (notes/dates.ts). `stamp` is the file's in indexed_files: when it differs, the file is read again.
CREATE TABLE IF NOT EXISTS course_dates (
	file_id TEXT PRIMARY KEY,
	stamp TEXT NOT NULL,
	course TEXT NOT NULL,
	dates TEXT NOT NULL,
	read_at INTEGER NOT NULL
);
