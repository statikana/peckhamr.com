import type { PageServerLoad } from './$types';
import { rigAccess } from '../../lib/server/rigFiles.ts';

export const prerender = false;

/** Whether this visitor may open the rig's disks, which the sidebar needs to know from the start. */
export const load: PageServerLoad = async ({ request, platform, setHeaders }) => {
	setHeaders({ 'Cache-Control': 'private, no-store' });
	return { access: await rigAccess(request, platform) };
};
