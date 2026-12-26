/**
 * The address of a file opened full screen (/cosmo/view/). What to show goes after the #, so share
 * tokens and rig paths stay out of the server's logs and the visitor counts.
 */
export type FullView = {
	/** Where the file's bytes come from: one of Cosmo's own download addresses. */
	src: string;
	name: string;
	size: number;
	/** A PDF's page or a recording's second. */
	at?: number;
};

/** Cosmo's drive, its share keys and the rig's disks. Nothing else, so a crafted link can't show another site's content. */
const SOURCES = /^\/cosmo\/(api|api\/key|rig\/api)\/?$/;

export function fullViewHref(v: FullView): string {
	const q = new URLSearchParams({ src: v.src, name: v.name, size: String(v.size) });
	if (v.at) q.set('at', String(v.at));
	return `/cosmo/view/#${q}`;
}

/** The file a #hash asks for, or null when it isn't one of Cosmo's. `origin` is the page's own. */
export function readFullView(hash: string, origin: string): FullView | null {
	const q = new URLSearchParams(hash.replace(/^#/, ''));
	const raw = q.get('src');
	const name = q.get('name');
	if (!raw || !name || !raw.startsWith('/') || raw.startsWith('//')) return null;
	let url: URL;
	try {
		url = new URL(raw, origin);
	} catch {
		return null;
	}
	if (url.origin !== origin || !SOURCES.test(url.pathname)) return null;
	const size = Number(q.get('size'));
	const at = Number(q.get('at'));
	return { src: url.pathname + url.search, name, size: Number.isFinite(size) && size >= 0 ? size : 0, ...(at > 0 ? { at } : {}) };
}
