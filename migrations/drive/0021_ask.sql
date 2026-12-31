-- Ask's conversations (src/lib/server/search/conversations.ts). An answer is written here while the
-- rig's model writes it, so nobody has to wait for it, and it's still there tomorrow.
CREATE TABLE ask_conversations (
	-- Made by the page that asks, so sending the same thing twice asks once.
	id TEXT PRIMARY KEY,
	-- When something was last asked in it.
	asked_at INTEGER NOT NULL
);
CREATE INDEX ask_conversations_newest ON ask_conversations (asked_at DESC);

CREATE TABLE ask_turns (
	conversation TEXT NOT NULL REFERENCES ask_conversations (id) ON DELETE CASCADE,
	-- 1 for the first question in it.
	n INTEGER NOT NULL,
	at INTEGER NOT NULL,
	question TEXT NOT NULL,
	-- What was meant, complete by itself: for a follow-up, and for a photo with what's on it.
	whole TEXT NOT NULL DEFAULT '',
	-- What it's about (src/lib/search/about.ts), and what that was called then: a file can go.
	about TEXT NOT NULL DEFAULT '',
	about_name TEXT NOT NULL DEFAULT '',
	-- The type of its photo, or ''. The photo itself is in the file store: ask/<conversation>/<n>
	photo TEXT NOT NULL DEFAULT '',
	-- looking, writing, done, stopped or failed; 'unkept' for what was asked before answers were kept
	state TEXT NOT NULL,
	error TEXT NOT NULL DEFAULT '',
	answer TEXT NOT NULL DEFAULT '',
	-- What the answer names, as the page shows it: [{n, kind, id, title, place, at, text}]
	sources TEXT NOT NULL DEFAULT '[]',
	-- How much of a file or folder it read: 'whole', 'parts', or '' when it searched everything
	read TEXT NOT NULL DEFAULT '',
	PRIMARY KEY (conversation, n)
);

-- What was asked so far comes along, each question as a conversation of its own. Only where its answer
-- came from was kept ("p. 12", "slide 4" or "12:34" in which file, or a heading in which note).
INSERT INTO ask_conversations (id, asked_at) SELECT printf('%016x', id), at FROM questions;
INSERT INTO ask_turns (conversation, n, at, question, about, state, sources)
SELECT
	printf('%016x', q.id), 1, q.at, q.question,
	CASE q.course WHEN '' THEN '' ELSE 'course:' || q.course END,
	'unkept',
	(
		SELECT json_group_array(json_object(
			'n', f.key + 1,
			'kind', CASE
				WHEN f.source LIKE 'note:%' THEN 'note'
				WHEN f.place GLOB 'p. [0-9]*' THEN 'pdf'
				WHEN f.place GLOB 'slide [0-9]*' THEN 'slides'
				WHEN f.place GLOB '[0-9]*:[0-9][0-9]' THEN 'transcript'
				ELSE 'text'
			END,
			'id', substr(f.source, 6),
			'title', CASE
				-- The last part of "quantum/notes/week 3.md", without the .md
				WHEN f.source LIKE 'note:%' THEN replace(replace(f.source, rtrim(f.source, replace(substr(f.source, 6), '/', '')), ''), '.md', '')
				ELSE coalesce((SELECT name FROM drive_files WHERE id = substr(f.source, 6)), 'A file that isn’t there any more')
			END,
			'place', f.place,
			'at', CASE
				WHEN f.place GLOB 'p. [0-9]*' THEN CAST(substr(f.place, 4) AS INTEGER)
				WHEN f.place GLOB 'slide [0-9]*' THEN CAST(substr(f.place, 7) AS INTEGER)
				-- "12:34" as 00:12:34
				WHEN f.place GLOB '[0-9]*:[0-9][0-9]' THEN coalesce(unixepoch('1970-01-01 ' || substr('00:00:00', 1, 8 - length(f.place)) || f.place), 0)
				ELSE 0
			END,
			'text', ''
		))
		FROM (
			SELECT key, coalesce(value ->> 'source', '') AS source, coalesce(value ->> 'place', '') AS place
			FROM json_each(CASE WHEN json_valid(q.found) THEN q.found ELSE '[]' END)
			WHERE type = 'object'
			ORDER BY key
		) f
	)
FROM questions q;
