/**
 * Turns a Studio transcript (Whisper or OCR text) into a class note under
 * `<course>/recordings/`, which /notes lists as "Lecture Recordings" and the vault sync writes back.
 */
import { COURSE_CATALOG, normalizeNotePath } from '../notes/organization.ts';

export interface TranscriptNoteInput {
	course: string;
	title: string;
	/** YYYY-MM-DD */
	date: string;
	/** Original file name, recorded in the frontmatter. */
	source: string;
	text: string;
}

/** Courses to offer, in the same order /notes shows them (the "All classes" index is not one). */
export function noteCourses(): Array<{ key: string; label: string }> {
	return Object.values(COURSE_CATALOG)
		.filter((c) => c.key !== 'classes')
		.sort((a, b) => a.order - b.order)
		.map((c) => ({ key: c.key, label: `${c.code}: ${c.name}` }));
}

/** A title that is safe as a file name segment (no path or reserved characters). */
export function cleanTitle(raw: string): string {
	return (
		String(raw || '')
			.replace(/[\\/<>:"|?*\0]/g, ' ')
			.replace(/\s+/g, ' ')
			.trim()
			.replace(/^\.+/, '')
			.slice(0, 80)
			.trim() || 'Transcript'
	);
}

/** Title from a file name: drop the extension and turn _ and - runs into spaces. */
export function titleFromFile(name: string): string {
	return cleanTitle(String(name || '').replace(/\.[^./]+$/, '').replace(/[_-]+/g, ' '));
}

function yamlString(s: string): string {
	return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export function buildTranscriptNote(input: TranscriptNoteInput): { path: string; content: string; title: string } {
	const title = cleanTitle(input.title);
	const date = /^\d{4}-\d{2}-\d{2}$/.test(input.date) ? input.date : new Date().toISOString().slice(0, 10);
	const course = String(input.course || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'classes';
	const path = normalizeNotePath(`${course}/recordings/${date} ${title}.md`);
	if (!path) throw new Error('That title can’t be used as a note name');
	const source = String(input.source || '').replace(/[\r\n]+/g, ' ').trim();
	const lines = ['---', `title: ${yamlString(title)}`, `date: ${date}`, `course: ${course}`, 'tags: [transcript]'];
	if (source) lines.push(`source: ${yamlString(`${source} (Studio)`)}`);
	lines.push('---', '', `# ${title}`, '', String(input.text || '').trim(), '');
	return { path, content: lines.join('\n'), title };
}
