import type { PageServerLoad } from './$types';
import { ownerPage } from '../../../lib/server/status/ownerPage.ts';
import { readStorage } from '../../../lib/server/status/storage.ts';

export const prerender = false;

export const load: PageServerLoad = ({ request, setHeaders }) => ownerPage(request, setHeaders, '/status/storage/', async () => ({ now: Date.now(), ...(await readStorage()) }));
