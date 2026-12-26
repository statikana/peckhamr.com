import { error } from '@sveltejs/kit';
import { dayOf } from '../../lib/blog/post.ts';
import { normalizeNotePath } from '../../lib/notes/organization.ts';
import { reader } from '../../lib/server/blog/reader.ts';
import { PUBLIC } from '../../lib/server/notes/vaultIndex.ts';
import { services } from '../../lib/server/platform/services.ts';
import type { PageServerLoad } from './$types';

/** The open note's title, for the tab and for links people share. The page fetches the rest itself. */
export const load: PageServerLoad = async ({ url, request, setHeaders }) => {
	const owner = await reader(request, setHeaders);
	const asked = url.searchParams.get('note') ?? '';
	const path = normalizeNotePath(asked);
	const row = path && (await services().index.prepare(`SELECT title FROM notes WHERE path = ? AND (? OR (${PUBLIC}))`).bind(path, owner ? 1 : 0, dayOf()).first<{ title: string }>());
	// A 404 also takes a note that was public once out of search engines.
	if (asked && !row) error(404, 'This note isn’t here. It may have been renamed, or it isn’t public.');
	return { path: path || '', title: row ? row.title : '' };
};
