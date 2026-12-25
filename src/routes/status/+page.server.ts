import type { PageServerLoad } from './$types';
import { ownerPage } from '../../lib/server/status/ownerPage.ts';
import { getStatus } from '../../lib/server/status/status.ts';

export const prerender = false;

export const load: PageServerLoad = ({ request, setHeaders }) => ownerPage(request, setHeaders, '/status/', async () => ({ status: await getStatus() }));
