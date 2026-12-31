/**
 * What a question is about, as one word that fits in an address and a database row. The choice under
 * Ask's question and "Ask about this" in Cosmo and the notes are both this.
 *
 *   (nothing)   everything      notes          only the class notes      course:quantum       one course
 *   file:fil_1  a file          folder:fld_1   a folder and all in it    note:quantum/hom.md  a note
 */
import { getCourseMeta } from '../notes/organization.ts';

export type AboutKind = '' | 'notes' | 'course' | 'file' | 'folder' | 'note';

export function aboutOf(about: string): { kind: AboutKind; id: string } {
	const m = /^(course|file|folder|note):(.+)$/s.exec(about);
	return m ? { kind: m[1] as AboutKind, id: m[2] } : { kind: about === 'notes' ? 'notes' : '', id: '' };
}

/** A file, a folder or a note: one thing, whose name has to be looked up. */
export const isOneThing = (about: string) => /^(file|folder|note):/.test(about);

/** What it's called: `name` for one thing. Everything is ''. */
export function aboutName(about: string, name = ''): string {
	const { kind, id } = aboutOf(about);
	return kind === 'course' ? getCourseMeta(id).code : kind === 'notes' ? 'My notes' : kind && (name || `a ${kind} that isn’t there any more`);
}
