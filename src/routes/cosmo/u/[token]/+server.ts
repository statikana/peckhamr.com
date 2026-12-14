import { redirect, type RequestHandler } from '@sveltejs/kit';

// Share links (/cosmo/s/) and upload links (/cosmo/u/) are access keys now, with the same tokens.
export const GET: RequestHandler = ({ params }) => redirect(308, `/cosmo/k/${params.token}/`);
