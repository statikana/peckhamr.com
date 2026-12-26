/** Ryan's posts, and what's written on the pages of the projects: the Markdown files in Cosmo's Blog folder (format: src/lib/blog/post.ts). */
import { dayOf, isOut, parsePost, PICTURE, slugOf, type Post } from '../../blog/post.ts';
import { sha256Hex } from '../platform/crypto.ts';
import { waitUntil } from '../platform/platform.ts';
import { services } from '../platform/services.ts';
import { streamFile } from '../platform/streamFile.ts';

export interface Piece extends Post {
	id: string;
	slug: string;
	/** Anyone may read it. */
	out: boolean;
}
export type PostLink = Pick<Piece, 'slug' | 'title' | 'published' | 'about' | 'out'>;

const LOOK_EVERY_MS = 30_000;
let looked = 0;
const read = new Map<string, { stamp: string; post: Post }>();

/** Notices files that were added or renamed on disk. Visitors don't wait for it, the owner does. */
async function look(owner: boolean) {
	if (!owner && Date.now() - looked < LOOK_EVERY_MS) return;
	looked = Date.now();
	const sync = services().cosmo.sync();
	if (owner) await sync.catch((err) => console.error('[blog] Cosmo’s folder:', err));
	else waitUntil(sync);
}

async function inBlog(name: string): Promise<Array<{ id: string; name: string; r2_key: string }>> {
	return (
		await services()
			.site.prepare(
				`SELECT f.id, f.name, f.r2_key FROM drive_files f JOIN drive_folders d ON d.id = f.folder_id
				 WHERE d.parent_id = '' AND d.name = 'Blog' COLLATE NOCASE AND d.trashed_at = 0 AND f.trashed_at = 0 AND f.name LIKE ? ESCAPE '\\' ORDER BY f.name`
			)
			.bind(name)
			.all<{ id: string; name: string; r2_key: string }>()
	).results;
}

async function pieces(owner: boolean): Promise<Piece[]> {
	await look(owner);
	const today = dayOf();
	const out: Piece[] = [];
	for (const f of await inBlog('%.md')) {
		const at = await services().files.head(f.r2_key);
		if (!at) continue;
		const stamp = `${f.r2_key} ${at.size} ${at.uploaded.getTime()}`;
		let had = read.get(f.id);
		if (had?.stamp !== stamp) {
			had = { stamp, post: parsePost((await (await services().files.get(f.r2_key))?.text()) ?? '', f.name) };
			read.set(f.id, had);
		}
		const piece = { ...had.post, id: f.id, slug: slugOf(f.name), out: isOut(had.post, today) };
		if (owner || piece.out) out.push(piece);
	}
	// Drafts first, then the newest.
	return out.sort((a, b) => Number(a.out) - Number(b.out) || b.published.localeCompare(a.published) || a.title.localeCompare(b.title));
}

const brief = ({ slug, title, published, about, out }: Piece): PostLink => ({ slug, title, published, about, out });

/** The posts someone may see; with `about`, only those about one thing. */
export async function posts(owner: boolean, about = ''): Promise<PostLink[]> {
	return (await pieces(owner)).filter((p) => !p.page && (!about || p.about.includes(about))).map(brief);
}

export async function post(slug: string, owner: boolean): Promise<Piece | null> {
	return (await pieces(owner)).find((p) => !p.page && p.slug === slug) ?? null;
}

/** What's written on a thing's own page. */
export async function pageOf(thing: string, owner: boolean): Promise<Piece | null> {
	const all = (await pieces(owner)).filter((p) => p.page === thing);
	return all.find((p) => p.out) ?? all[0] ?? null;
}

/** For writing: the file as it is now, and its hash to save against. */
export async function toEdit(id: string): Promise<(Piece & { sha: string }) | null> {
	const piece = (await pieces(true)).find((p) => p.id === id);
	const file = piece && (await inBlog('%.md')).find((f) => f.id === id);
	const body = file && (await services().files.get(file.r2_key));
	if (!piece || !body) return null;
	const bytes = await body.arrayBuffer();
	return { ...piece, ...parsePost(new TextDecoder().decode(bytes), file.name), sha: await sha256Hex(bytes) };
}

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif' };

const shows = (p: Piece, name: string) => p.body.includes(name) || p.body.includes(encodeURIComponent(name)) || p.body.includes(encodeURI(name));

/** The files everyone may see: what's out, and the pictures in it (public/publish.ts). */
export async function publicFiles(): Promise<Array<{ name: string; r2_key: string }>> {
	const out = await pieces(false);
	return (await inBlog('%')).filter((f) => out.some((p) => p.id === f.id || (PICTURE.test(f.name) && shows(p, f.name))));
}

/** A picture from the Blog folder. For everyone else only once something they can read shows it. */
export async function picture(name: string, owner: boolean, request: Request): Promise<Response | null> {
	if (!PICTURE.test(name)) return null;
	const shown = owner || (await pieces(false)).some((p) => shows(p, name));
	const file = shown && (await inBlog(name.replace(/[\\%_]/g, '\\$&'))).find((f) => f.name === name);
	return file ? streamFile(services().files, file.r2_key, name, MIME[name.split('.').pop()!.toLowerCase()], request, false) : null;
}
