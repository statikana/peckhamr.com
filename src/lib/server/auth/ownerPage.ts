/** Ryan's own pages (status, writing a post): never cached or indexed. Everyone else is asked to sign in. */
import { error, redirect } from '@sveltejs/kit';
import { resolveAuth } from './auth.ts';

export async function ownerPage<T extends object>(request: Request, setHeaders: (h: Record<string, string>) => void, path: string, load: () => Promise<T>): Promise<{ authorized: false } | ({ authorized: true } & T)> {
	setHeaders({ 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow, noarchive', 'Referrer-Policy': 'no-referrer' });
	const auth = await resolveAuth(request).catch(() => null);
	// A sign-in that failed or was called off comes back here. Sent there again, it would go round in circles.
	if (!auth && new URL(request.url).searchParams.has('auth_error')) return { authorized: false };
	if (!auth) redirect(302, `/api/auth?action=login&provider=google&select=1&next=${encodeURIComponent(path)}`);
	if (!auth.isOwner) return { authorized: false };
	return { authorized: true, ...(await load()) };
}

/** For what those pages do: the answer to a form is no place to sign in. */
export async function ownerOnly(request: Request): Promise<void> {
	const auth = await resolveAuth(request).catch(() => null);
	if (!auth?.isOwner) error(403, 'Only for the site owner');
}
