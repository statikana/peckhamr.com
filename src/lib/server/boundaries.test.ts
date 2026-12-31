/**
 * What keeps the parts of the server apart:
 *   - each area may use the ones before it in ORDER, never the ones after, so none go in circles;
 *   - only rows.ts and tree.ts write the rows of Cosmo's files and folders.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, normalize, relative } from 'node:path';
import { test } from 'node:test';

const ROOT = 'src/lib/server';
/** Cosmo's API is last but one: it's where everything Ryan can do in Cosmo comes together. */
const ORDER = ['platform', 'auth', 'cosmo', 'runner', 'studio', 'search', 'inbox', 'notes', 'rig', 'blog', 'recipes', 'public', 'status', 'cosmo/api'];
/** Where the site is put together from its parts, so it knows them. */
const ASSEMBLY = ['platform/platform.ts', 'platform/services.ts'];

const files = (readdirSync(ROOT, { recursive: true }) as string[]).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
const areaOf = (f: string) => (f.startsWith('cosmo/api/') ? 'cosmo/api' : f.split('/')[0]);

test('areas only use the ones before them', () => {
	const wrong: string[] = [];
	for (const f of files) {
		if (ASSEMBLY.includes(f) || !f.includes('/')) continue;
		assert.ok(ORDER.includes(areaOf(f)), `${f}: put its area in ORDER`);
		const text = readFileSync(join(ROOT, f), 'utf8');
		for (const [, types, from] of text.matchAll(/^import (type )?[^;]*? from '(\.[^']+)';/gm)) {
			const to = relative(ROOT, normalize(join(ROOT, dirname(f), from)));
			if (types || to.startsWith('..') || areaOf(to) === areaOf(f)) continue; // types are gone when it runs
			if (ORDER.indexOf(areaOf(to)) > ORDER.indexOf(areaOf(f))) wrong.push(`${f} uses ${to}`);
		}
	}
	assert.deepEqual(wrong, []);
});

test('one place writes the rows of files and folders', () => {
	const writes = /(INSERT[A-Z ]*INTO|UPDATE|DELETE FROM)\s+(drive_files|drive_folders|drive_file_text)\b/;
	const others = [...files.map((f) => join(ROOT, f)), ...(readdirSync('server/site') as string[]).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts')).map((f) => join('server/site', f))];
	assert.deepEqual(others.filter((f) => writes.test(readFileSync(f, 'utf8'))), [`${ROOT}/cosmo/rows.ts`, `${ROOT}/cosmo/tree.ts`]);
});
