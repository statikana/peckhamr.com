/**
 * The passages search and Ask look through (index.sqlite: passages, and passage_words for search by
 * word). Every write goes through here, so the two tables always agree: rowid of passage_words =
 * passages.id.
 *
 * A source is one note ('note:<path in the vault>') or one of Cosmo's files ('file:<id>').
 */

export type PassageKind = 'note' | 'pdf' | 'slides' | 'doc' | 'text' | 'transcript' | 'ocr';
/** For the model, which weighs an official solution differently than a transcript. */
export const KINDS: Record<PassageKind, string> = { note: 'their notes', pdf: 'PDF', slides: 'slides', doc: 'document', text: 'text file', transcript: 'lecture recording, transcribed', ocr: 'picture, read by OCR' };

export interface Passage {
	kind: PassageKind;
	/** The note's title or the file's name. */
	title: string;
	/** A course in the vault, or ''. */
	course: string;
	/** Where in it, for people: a heading, "p. 12", "slide 4", "12:34". */
	place: string;
	/** Page or slide number, or seconds into a recording; 0 if none. */
	at: number;
	body: string;
}

export const noteSource = (path: string) => `note:${path}`;
export const fileSource = (id: string) => `file:${id}`;

/**
 * Statements (for one db.batch) that make these the only passages of `source`. A passage whose text
 * didn't change keeps its vector, so editing one heading of a long note doesn't cost a new vector
 * for every other one.
 */
export async function replacePassages(db: Database, source: string, passages: Passage[]): Promise<Statement[]> {
	const old = (await db.prepare('SELECT body, embedding FROM passages WHERE source = ? AND embedding IS NOT NULL').bind(source).all<{ body: string; embedding: Uint8Array }>()).results;
	const vectors = new Map(old.map((r) => [r.body, r.embedding]));
	return [
		...deletePassages(db, source),
		...passages.map((p) =>
			db
				.prepare('INSERT INTO passages (source, kind, title, course, place, at, body, embedding) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
				.bind(source, p.kind, p.title, p.course, p.place, Math.round(p.at), p.body, vectors.get(p.body) ?? null)
		),
		db.prepare('INSERT INTO passage_words (rowid, title, place, body) SELECT id, title, place, body FROM passages WHERE source = ?').bind(source)
	];
}

/** Statements (for one db.batch) that remove every passage of `source`. */
export function deletePassages(db: Database, source: string): Statement[] {
	return [
		db.prepare('DELETE FROM passage_words WHERE rowid IN (SELECT id FROM passages WHERE source = ?)').bind(source),
		db.prepare('DELETE FROM passages WHERE source = ?').bind(source)
	];
}
