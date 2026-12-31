/** The recipes Ryan keeps: Markdown files in Cosmo's Recipes folder and the folders in it (format: src/lib/recipes/recipe.ts). */
import { readIngredient } from '../../recipes/ingredient.ts';
import { addressKey, fileNameOf, formatRecipe, parseRecipe, type KeptRecipe } from '../../recipes/recipe.ts';
import { plainWords } from '../../recipes/weights.ts';
import { OWNER_USER_ID } from '../auth/owner.ts';
import { addFile, folderNamed, newFileId, newKey } from '../cosmo/rows.ts';
import { sha256Hex } from '../platform/crypto.ts';
import { services } from '../platform/services.ts';

const FOLDER = 'Recipes';

/** One in the list. */
export interface RecipeLink {
	id: string;
	title: string;
	total: string;
	kept: string;
	/** What's in it, to search by: "leek potato cream". */
	has: string;
}
interface Row { id: string; name: string; r2_key: string }
const read = new Map<string, { stamp: string; link: RecipeLink; source: string }>();

async function rows(id = ''): Promise<Row[]> {
	return (
		await services()
			.site.prepare(
				`WITH RECURSIVE inside(id) AS (
				   SELECT id FROM drive_folders WHERE owner_id = ?1 AND parent_id = '' AND name = ?2 COLLATE NOCASE AND trashed_at = 0
				   UNION SELECT d.id FROM drive_folders d JOIN inside ON d.parent_id = inside.id WHERE d.trashed_at = 0
				 )
				 SELECT id, name, r2_key FROM drive_files WHERE folder_id IN (SELECT id FROM inside) AND trashed_at = 0 AND name LIKE '%.md' AND (?3 = '' OR id = ?3)`
			)
			.bind(OWNER_USER_ID, FOLDER, id)
			.all<Row>()
	).results;
}

/** Files that were added or changed on disk. */
const look = () => services().cosmo.sync().catch((err) => console.error('[recipes] Cosmo’s folder:', err));

async function all() {
	const { files } = services();
	const found = await Promise.all(
		(await rows()).map(async (f) => {
			const at = await files.head(f.r2_key);
			if (!at) return null;
			const stamp = `${f.r2_key} ${f.name} ${at.size} ${at.uploaded.getTime()}`;
			const had = read.get(f.id);
			if (had?.stamp === stamp) return had;
			const r = parseRecipe((await (await files.get(f.r2_key))?.text()) ?? '', f.name);
			const has = [...new Set(r.ingredients.flatMap((p) => p.lines).flatMap((l) => plainWords(readIngredient(l).item)))].filter((w) => w.length > 2).join(' ');
			const now = { stamp, link: { id: f.id, title: r.title, total: r.total, kept: r.kept, has }, source: addressKey(r.source) };
			read.set(f.id, now);
			return now;
		})
	);
	return found.filter((f) => f !== null);
}

export async function keptRecipes(): Promise<RecipeLink[]> {
	await look();
	return (await all()).map((f) => f.link).sort((a, b) => a.title.localeCompare(b.title));
}

/** The one that came from this address. */
export async function keptFrom(source: string): Promise<string | null> {
	await look();
	return idFrom(source);
}
async function idFrom(source: string): Promise<string | null> {
	const key = addressKey(source);
	return (key && (await all()).find((f) => f.source === key)?.link.id) || null;
}

/** The file as it is now, and its hash to save against. */
export async function keptRecipe(id: string): Promise<{ id: string; name: string; text: string; sha: string; recipe: KeptRecipe } | null> {
	await look();
	const [file] = await rows(id);
	const body = file && (await services().files.get(file.r2_key));
	if (!body) return null;
	const bytes = await body.arrayBuffer();
	const text = new TextDecoder().decode(bytes);
	return { id, name: file.name, text, sha: await sha256Hex(bytes), recipe: parseRecipe(text, file.name) };
}

/** Writes it, unless it's there: from the same address, or word for word. A double tap or a second tab gets the first one. */
export async function keep(recipe: KeptRecipe, now = Date.now()): Promise<{ id: string; there: boolean }> {
	const { site, files, cosmo } = services();
	await look();
	return cosmo.change(async () => {
		const text = formatRecipe(recipe);
		const had = recipe.source ? await idFrom(recipe.source) : null;
		if (had) return { id: had, there: true };
		const name = fileNameOf(recipe.title);
		if (!recipe.source) for (const f of await rows()) if (f.name === name && (await (await files.get(f.r2_key))?.text()) === text) return { id: f.id, there: true };
		const bytes = new TextEncoder().encode(text);
		const id = newFileId(now);
		const key = newKey(OWNER_USER_ID, id);
		const folderId = await folderNamed(site, OWNER_USER_ID, FOLDER, now);
		await files.put(key, bytes);
		await addFile(site, { id, folderId, ownerId: OWNER_USER_ID, name, mime: 'text/markdown', size: bytes.byteLength, key, sha256: await sha256Hex(bytes), from: 'recipes' }, now).run();
		return { id, there: false };
	});
}
