import { error } from '@sveltejs/kit';
import { reader } from '../../../lib/server/blog/reader.ts';
import { post } from '../../../lib/server/blog/posts.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, request, setHeaders }) => {
	const owner = await reader(request, setHeaders);
	const p = await post(params.slug, owner);
	if (!p) error(404, 'There’s no such post');
	return { owner, post: { id: p.id, title: p.title, published: p.published, about: p.about, out: p.out, body: p.body } };
};
