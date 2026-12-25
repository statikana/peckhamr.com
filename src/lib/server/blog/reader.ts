import { resolveAuth } from '../auth/auth.ts';

/** Is it Ryan reading? Then drafts show, so nothing in between may keep the page. */
export async function reader(request: Request, setHeaders: (h: Record<string, string>) => void): Promise<boolean> {
	setHeaders({ 'Cache-Control': 'private, no-cache' });
	return !!(await resolveAuth(request).catch(() => null))?.isOwner;
}
