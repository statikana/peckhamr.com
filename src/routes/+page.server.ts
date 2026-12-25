import { posts } from '../lib/server/blog/posts.ts';
import type { PageServerLoad } from './$types';

/** The latest posts. Without Cosmo's folder the page still opens. */
export const load: PageServerLoad = async () => ({
	posts: await posts(false).catch((err) => (console.error('[blog]', err), []))
});
