import { reader } from '../../lib/server/blog/reader.ts';
import { posts } from '../../lib/server/blog/posts.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ request, setHeaders }) => {
	const owner = await reader(request, setHeaders);
	return { owner, posts: await posts(owner) };
};
