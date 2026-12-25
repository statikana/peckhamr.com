import { error, type RequestHandler } from '@sveltejs/kit';
import { resolveAuth } from '../../../../lib/server/auth/auth.ts';
import { picture } from '../../../../lib/server/blog/posts.ts';

export const GET: RequestHandler = async ({ params, request }) => {
	const owner = !!(await resolveAuth(request).catch(() => null))?.isOwner;
	return (await picture(params.name ?? '', owner, request)) ?? error(404, 'There’s no such picture');
};
