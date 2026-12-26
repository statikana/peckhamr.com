import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { embedsOf, resolveNotePath, sectionsOf } from '../../notes/sections.ts';
import { dumpDatabase } from '../../../../server/site/maintenance.ts';
import { searchNotes, searchSections } from './search.ts';
import { ftsWords } from '../search/words.ts';
import { openSqlite } from '../platform/sqlite.ts';
import { NotesIndex, PUBLIC } from './vaultIndex.ts';

function vault(t: { after(fn: () => void): void }) {
	const root = mkdtempSync(join(tmpdir(), 'vault-'));
	const db = openSqlite(':memory:', { migrate: ['index'] });
	t.after(() => (db.close(), rmSync(root, { recursive: true, force: true })));
	let clock = 1_700_000_000;
	const put = (path: string, text: string) => {
		mkdirSync(dirname(join(root, path)), { recursive: true });
		writeFileSync(join(root, path), text);
		utimesSync(join(root, path), ++clock, clock);
	};
	const paths = async (table = 'notes') => (await db.prepare(`SELECT path FROM ${table} ORDER BY path`).all<{ path: string }>()).results.map((r) => r.path);
	return { root, db, index: new NotesIndex(db, root), put, paths };
}

test('publishes course notes and only the images they show', async (t) => {
	const { root, index, put, paths } = vault(t);
	put('classes/quantum/notes/L1.md', '---\ntitle: "First"\ntags: [Optics]\ndate: 2026-09-01\n---\n# x\n![[assets/scan 1.png]] ![[Lecture Data/quantum/s1.png|400]] ![[secret.txt]] ![](../../../career/me.png)');
	put('classes/quantum/notes/assets/scan 1.png', 'png');
	put('classes/quantum/notes/assets/unused.png', 'png');
	put('Lecture Data/quantum/s1.png', 'png');
	put('Lecture Data/quantum/other.png', 'png');
	put('classes/quantum/notes/secret.txt', 'x');
	put('career/me.png', 'png');
	put('career/Resume.md', '# private');
	put('Home.md', '# private');
	put('classes/INDEX.md', '# not in a course');
	put('classes/quantum/.hidden/n.md', '# hidden');
	put('classes/quantum/L1.sync-conflict-20261224-000000-ABC.md', '# clash');
	put('classes/quantum/empty.md', '  \n');
	assert.equal(await index.sync(), 1);
	assert.deepEqual(await paths(), ['quantum/notes/L1.md']);
	assert.deepEqual(await paths('note_assets'), ['Lecture Data/quantum/s1.png', 'quantum/notes/assets/scan 1.png']);
	assert.equal(await index.open('Lecture Data/quantum/s1.png'), join(root, 'Lecture Data/quantum/s1.png'));

	// A link on disk that leads out of the two folders is not followed.
	symlinkSync(join(root, 'career/me.png'), join(root, 'classes/quantum/notes/assets/link.png'));
	assert.equal(await index.open('quantum/notes/assets/link.png'), null);
	assert.equal(await index.open('../career/me.png'), null);
});

test('follows edits and deletions, keeps the last good version of a held note', async (t) => {
	const { root, db, index, put, paths } = vault(t);
	put('classes/stats/a.md', '# One\nchi square');
	put('classes/stats/b.md', '---\nnote_check: held\n---\n# Never seen');
	await index.sync();
	assert.deepEqual(await paths(), ['stats/a.md']);
	assert.equal(await index.sync(), 0);

	put('classes/stats/a.md', '---\nnote_check: held\n---\n# One, broken');
	await index.sync();
	assert.match(String((await db.prepare('SELECT content FROM notes').first<{ content: string }>())!.content), /chi square/);
	put('classes/stats/a.md', '# One\nmean');
	assert.equal(await index.sync(), 1);
	assert.equal((await searchNotes(db, 'chi square')).length, 0);
	assert.equal((await searchNotes(db, 'mean'))[0].path, 'stats/a.md');

	put('classes/stats/c.md', '# Three');
	unlinkSync(join(root, 'classes/stats/a.md'));
	await index.sync();
	assert.deepEqual(await paths(), ['stats/c.md']);
});

test('a restored backup gets its search back', async (t) => {
	const { root, db, index, put } = vault(t);
	put('classes/stats/a.md', '# One\nchi square');
	await index.sync();
	const { sql } = await dumpDatabase(db);
	const back = openSqlite(':memory:');
	back.sqlite.exec(sql);
	assert.equal((await searchNotes(back, 'chi')).length, 0);
	await new NotesIndex(back, root).sync();
	assert.equal((await searchNotes(back, 'chi')).length, 1);
	back.close();
});

test('an empty or missing vault never empties the site', async (t) => {
	const { root, index, put, paths } = vault(t);
	put('classes/stats/a.md', '# One');
	await index.sync();
	rmSync(join(root, 'classes'), { recursive: true });
	await assert.rejects(index.sync());
	mkdirSync(join(root, 'classes'));
	await assert.rejects(index.sync(), /no notes/);
	assert.deepEqual(await paths(), ['stats/a.md']);
});

test('search finds sections, prefers headings, and survives anything typed', async (t) => {
	const { db, index, put } = vault(t);
	put('classes/quantum/bs.md', '# Beam splitters\nintro\n## Hong-Ou-Mandel effect\nTwo photons bunch.\n## Other\nphotons');
	put('classes/physics/g.md', "# Gauss's law\nFlux through a closed surface.\n> [!quote]- Full Lecture Transcript\n> bunch bunch bunch\n");
	await index.sync();
	const [top] = await searchSections(db, 'hong mandel');
	assert.deepEqual([top.path, top.heading], ['quantum/bs.md', 'Hong-Ou-Mandel effect']);
	assert.deepEqual((await searchNotes(db, 'what is the flux through a surface?')).map((h) => h.path), ['physics/g.md']);
	assert.deepEqual((await searchNotes(db, 'bunch')).map((h) => h.path), ['quantum/bs.md'], 'transcripts are left out');
	assert.equal((await searchNotes(db, 'photon', { course: 'physics' })).length, 0);
	assert.equal((await searchNotes(db, 'manu')).length, 0);
	assert.equal((await searchNotes(db, 'mand')).length, 1, 'finds while typing');
	for (const odd of ['"', 'a AND (', 'NEAR/2 *', "'; DROP TABLE notes;--", '😀', '', '   ', 'path:x']) await searchNotes(db, odd);
	assert.deepEqual(ftsWords('What is the RC time constant?'), ['rc', 'time', 'constant']);
});

test('note text: embeds, paths and sections', () => {
	assert.deepEqual(embedsOf('![[a b.png|300]] ![x](c%20d.jpg "t") ![](https://x/y.png) ![[All.base]] [[link]]'), ['a b.png', 'c%20d.jpg']);
	assert.equal(resolveNotePath('quantum/notes/L.md', '../img/a%20b.png'), 'quantum/img/a b.png');
	assert.equal(resolveNotePath('quantum/L.md', 'classes/stats/x.png'), 'stats/x.png');
	assert.equal(resolveNotePath('quantum/L.md', 'Lecture Data/q/x.png'), 'Lecture Data/q/x.png');
	assert.equal(resolveNotePath('quantum/L.md', '../../x.png'), null);
	assert.equal(resolveNotePath('quantum/L.md', '.git/config'), null);
	assert.deepEqual(sectionsOf('---\na: b\n---\ntop\n# A #\none\n```\n# not a heading\n```\n').map((s) => s.heading), ['', 'A']);
});

test('a note is private until the day it says it is published, and so are its pictures', async (t) => {
	const { db, index, put } = vault(t);
	put('classes/stats/mine.md', '# Mine\nbayes ![[a.png]] ![[both.png]]');
	put('classes/stats/out.md', '---\npublished: 2026-01-02\n---\n# Out\nbayes ![[both.png]]');
	put('classes/stats/later.md', '---\npublished: "2999-01-01"\n---\n# Later\nbayes');
	put('classes/stats/odd.md', '---\npublished: true\n---\n# Odd\nbayes');
	put('classes/stats/a.png', 'png');
	put('classes/stats/both.png', 'png');
	await index.sync();
	const open = async (table: string, day = '2026-12-26') => (await db.prepare(`SELECT path FROM ${table} WHERE ${PUBLIC} ORDER BY path`).bind(day).all<{ path: string }>()).results.map((r) => r.path);
	assert.deepEqual([await open('notes'), await open('note_assets'), await open('notes', '2026-01-01')], [['stats/out.md'], ['stats/both.png'], []]);
	const found = async (publicOn: string) => (await searchNotes(db, 'bayes', { publicOn })).map((h) => h.path).sort();
	assert.deepEqual([await found('2026-12-26'), (await found('')).length], [['stats/out.md'], 4]);

	// Taken back, even in a version that is held for another reason; and nothing else about it changes.
	put('classes/stats/out.md', '---\nnote_check: held\n---\n# Broken');
	await index.sync();
	assert.deepEqual([await open('notes'), await open('note_assets')], [[], []]);
	assert.equal((await db.prepare("SELECT title FROM notes WHERE path = 'stats/out.md'").first<{ title: string }>())!.title, 'Out');
});
