import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

export const prerender = false;

/** The disks are part of Cosmo now. Browsers carry a #/path along by themselves. */
export const load: PageServerLoad = () => redirect(307, '/cosmo/?rig');
