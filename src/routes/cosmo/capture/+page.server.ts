import { ownerPage } from '../../../lib/server/auth/ownerPage.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ request, setHeaders }) => ownerPage(request, setHeaders, '/cosmo/capture/', async () => ({}));
