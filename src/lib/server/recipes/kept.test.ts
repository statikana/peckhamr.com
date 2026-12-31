import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { emptyRecipe, type KeptRecipe } from '../../recipes/recipe.ts';
import { OWNER_USER_ID } from '../auth/owner.ts';
import { CosmoStore, CosmoTree } from '../cosmo/tree.ts';
import { replaceServices } from '../platform/services.ts';
import { openSqlite } from '../platform/sqlite.ts';
import { syncDocuments } from '../search/documents.ts';
import { keep, keptFrom, keptRecipe, keptRecipes } from './kept.ts';

const SOUP: KeptRecipe = { ...emptyRecipe(), title: 'Leek soup', source: 'https://www.example.com/soup/', kept: '2026-12-31', ingredients: [{ title: '', lines: ['2 leeks', '1 l stock'] }], steps: [{ title: '', lines: ['Boil the leeks.'] }] };

test('recipes are Markdown files in Cosmo: kept once, found by hand and by Ask', async (t) => {
	const dir = mkdtempSync(join(tmpdir(), 'recipes-'));
	const root = join(dir, 'cosmo');
	const site = openSqlite(':memory:', { migrate: ['auth', 'drive'] });
	const index = openSqlite(':memory:', { migrate: ['index'] });
	const files = new CosmoStore(join(dir, 'files'), root);
	const cosmo = new CosmoTree(root, site, files, OWNER_USER_ID);
	replaceServices({ site, files, cosmo });
	t.after(() => {
		replaceServices(null);
		site.close();
		index.close();
		rmSync(dir, { recursive: true });
	});
	assert.deepEqual(await keptRecipes(), []);

	// Two taps at once.
	const [a, b] = await Promise.all([keep(SOUP), keep(SOUP)]);
	assert.deepEqual([a.id === b.id, a.there, b.there], [true, false, true]);
	assert.match(readFileSync(join(root, 'Recipes/Leek soup.md'), 'utf8'), /## Ingredients\n\n- 2 leeks\n/);
	assert.equal(await keptFrom('http://example.com/soup?utm_source=x'), a.id);
	// Another of that name, and pasted ones that have no address.
	const other = await keep({ ...SOUP, source: 'https://example.org/leeks' });
	assert.ok(!other.there && existsSync(join(root, 'Recipes/Leek soup (2).md')));
	const pasted = { ...SOUP, source: '', title: 'Pasted' };
	assert.deepEqual([(await keep(pasted)).there, (await keep(pasted)).there], [false, true]);

	mkdirSync(join(root, 'Recipes/Sweet'));
	writeFileSync(join(root, 'Recipes/Sweet/Cake.md'), '- 2 cups flour\n- 3 eggs\n\n1. Bake.\n');
	writeFileSync(join(root, 'Elsewhere.md'), '- 2 cups flour');
	const all = await keptRecipes();
	assert.deepEqual(all.map((r) => r.title), ['Cake', 'Leek soup', 'Leek soup (2)', 'Pasted']);
	assert.equal(all[0].has, 'flour egg');
	assert.deepEqual((await keptRecipe(all[0].id))?.recipe.steps, [{ title: '', lines: ['Bake.'] }]);
	const { results } = await site.prepare("SELECT id FROM drive_files WHERE name = 'Elsewhere.md'").all<{ id: string }>();
	assert.equal(await keptRecipe(results[0].id), null);

	await syncDocuments(site, index, cosmo, {});
	const found = await index.prepare("SELECT COUNT(*) AS n FROM passage_words WHERE passage_words MATCH 'leeks'").first<{ n: number }>();
	assert.ok(found!.n >= 2, 'Ask reads them');
});
