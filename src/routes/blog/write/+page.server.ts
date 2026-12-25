import { error, redirect } from '@sveltejs/kit';
import { thing } from '../../../lib/home/content.ts';
import { pageOf, toEdit } from '../../../lib/server/blog/posts.ts';
import { ownerPage } from '../../../lib/server/status/ownerPage.ts';
import type { PageServerLoad } from './$types';

/** ?id= an existing file, ?page= the details of a thing, ?about= a new post about one. */
export const load: PageServerLoad = async ({ url, request, setHeaders }) => {
	const [id, page, about] = ['id', 'page', 'about'].map((k) => url.searchParams.get(k) ?? '');
	const data = await ownerPage(request, setHeaders, url.pathname + url.search, async () => {
		if (id) return { piece: (await toEdit(id)) ?? error(404, 'That file isn’t in Cosmo’s Blog folder any more') };
		const there = page && (await pageOf(page, true));
		if (there) redirect(302, `/blog/write?id=${there.id}`);
		return { piece: { id: '', slug: '', sha: '', title: thing(page)?.name ?? '', published: '', about: thing(about) ? [about] : [], page: thing(page) ? page : '', extra: [], body: '', out: false } };
	});
	if (!data.authorized) error(403, 'Only Ryan writes here');
	return { piece: data.piece };
};
