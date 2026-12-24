import { normalizeNotePath } from '../../lib/notes/organization.ts';
import { getNotesDb } from '../../lib/server/cf.ts';
import type { PageServerLoad } from './$types';

/** The open note's title, for the tab and for links people share. The page fetches the rest itself. */
export const load: PageServerLoad = async ({ url, platform }) => {
	const path = normalizeNotePath(url.searchParams.get('note') ?? '');
	const row = path && (await getNotesDb(platform)?.prepare('SELECT title FROM notes WHERE path = ?').bind(path).first<{ title: string }>());
	return { path: path || url.searchParams.get('note') || '', title: row ? row.title : '' };
};
