import type { PageServerLoad } from './$types';
import { readMap } from '../../../lib/server/status/map.ts';
import { ownerPage } from '../../../lib/server/status/ownerPage.ts';

export const prerender = false;

export const load: PageServerLoad = ({ request, setHeaders }) => ownerPage(request, setHeaders, '/status/map/', async () => ({ now: Date.now(), map: await readMap() }));
