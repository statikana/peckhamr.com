import { error } from '@sveltejs/kit';
import { thing } from '../../../lib/home/content.ts';
import { reader } from '../../../lib/server/blog/reader.ts';
import { pageOf, posts } from '../../../lib/server/blog/posts.ts';
import type { PageServerLoad } from './$types';

/** One project or experience: what the front page knows, what Ryan wrote about it, and the posts. */
export const load: PageServerLoad = async ({ params, request, setHeaders }) => {
	const about = thing(params.id);
	if (!about) error(404, 'There’s no such page');
	const owner = await reader(request, setHeaders);
	const page = await pageOf(about.id, owner);
	return { thing: about, owner, page: page && { id: page.id, body: page.body, out: page.out }, posts: await posts(owner, about.id) };
};
