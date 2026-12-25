/** The status pages: only for the owner, never cached or indexed. Everyone else is asked to sign in. */
import { redirect } from '@sveltejs/kit';
import { resolveAuth } from '../auth/auth.ts';

export async function ownerPage<T extends object>(request: Request, setHeaders: (h: Record<string, string>) => void, path: string, load: () => Promise<T>): Promise<{ authorized: false } | ({ authorized: true } & T)> {
	setHeaders({ 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow, noarchive', 'Referrer-Policy': 'no-referrer' });
	const auth = await resolveAuth(request).catch(() => null);
	if (!auth) redirect(302, `/api/auth?action=login&provider=google&select=1&next=${encodeURIComponent(path)}`);
	if (!auth.isOwner) return { authorized: false };
	return { authorized: true, ...(await load()) };
}
