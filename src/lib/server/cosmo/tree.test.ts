import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { applyMigrations, openSqlite } from '../platform/sqlite.ts';
import { CosmoStore, CosmoTree, diskName, MISSING_KEEP_MS, numbered } from './tree.ts';

const ME = 'me';
type Row = Record<string, any>;

function setup() {
	const dir = mkdtempSync(join(tmpdir(), 'cosmotree-'));
	const root = join(dir, 'cosmo');
	const db = openSqlite(':memory:');
	applyMigrations(db, 'drive');
	const bucket = new CosmoStore(join(dir, 'files'), root);
	const make = () => new CosmoTree(root, db, bucket, ME);
	let n = 0;
	const x = {
		dir, root, db, bucket, tree: make(), make,
		at: (p: string) => join(root, p),
		read: (p: string) => readFileSync(join(root, p), 'utf8'),
		/** The way every upload path in the site adds a file: a blob, then a row. */
		async upload(name: string, text: string, folder = '') {
			const id = `fil_${++n}`;
			await bucket.put(`drive/me/${id}`, text);
			await db.prepare("INSERT INTO drive_files (id, folder_id, owner_id, name, mime_type, size_bytes, r2_key, starred, created_at, updated_at) VALUES (?, ?, 'me', ?, 'text/plain', ?, ?, 1, 5, 1700000000000)").bind(id, folder, name, text.length, `drive/me/${id}`).run();
			return id;
		},
		async folder(name: string, parent = '') {
			const id = `fld_${++n}`;
			await db.prepare("INSERT INTO drive_folders (id, parent_id, owner_id, name, created_at, updated_at) VALUES (?, ?, 'me', ?, 5, 5)").bind(id, parent, name).run();
			return id;
		},
		run: (sql: string, ...b: unknown[]) => db.prepare(sql).bind(...b).run(),
		file: (id: string) => db.prepare('SELECT * FROM drive_files WHERE id = ?').bind(id).first<Row>(),
		dirRow: (id: string) => db.prepare('SELECT * FROM drive_folders WHERE id = ?').bind(id).first<Row>(),
		byName: (name: string) => db.prepare('SELECT * FROM drive_files WHERE name = ? AND trashed_at = 0').bind(name).first<Row>(),
		/** Every live path according to the index, and according to the disk. */
		async both() {
			const folders = (await db.prepare('SELECT * FROM drive_folders').all<Row>()).results;
			const files = (await db.prepare('SELECT * FROM drive_files').all<Row>()).results;
			const byId = new Map(folders.map((f) => [f.id, f]));
			const path = (f: Row, parent: string): string => {
				const p = byId.get(parent);
				return p ? `${path(p, p.parent_id)}/${f.name}` : f.name;
			};
			const index = [...folders.filter((f) => !f.trashed_at).map((f) => `${path(f, f.parent_id)}/`), ...files.filter((f) => !f.trashed_at).map((f) => path(f, f.folder_id))].sort();
			const disk: string[] = [];
			const walk = (rel: string) => {
				for (const e of readdirSync(join(root, rel), { withFileTypes: true })) {
					const p = rel ? `${rel}/${e.name}` : e.name;
					if (!rel && e.name.startsWith('.')) continue;
					disk.push(e.isDirectory() ? `${p}/` : p);
					if (e.isDirectory()) walk(p);
				}
			};
			walk('');
			return { index, disk: disk.sort(), files, folders };
		},
		async agree(msg = '') {
			const { index, disk, files } = await x.both();
			assert.deepEqual(index, disk, msg);
			for (const f of files) {
				assert.match(f.r2_key, /^cosmo:/, `${msg} ${f.name} is in the folder`);
				assert.ok(existsSync(join(root, f.r2_key.slice(6))), `${msg} ${f.r2_key} exists`);
				if (!f.trashed_at) assert.equal(f.size_bytes, statSync(join(root, f.r2_key.slice(6))).size, `${msg} ${f.name} size`);
			}
			assert.deepEqual(readdirSync(join(root, '.incoming')), []);
		},
		end() {
			rmSync(dir, { recursive: true });
		}
	};
	return x;
}

test('first run: files move out of the blobs into a real folder, and the blobs stay as a way back', async () => {
	const x = setup();
	const f = await x.folder('Homelab');
	const g = await x.folder('archive', f);
	const a = await x.upload('todo.md', 'todo', f);
	const b = await x.upload('old.md', 'old', g);
	const m1 = await x.upload('main.pdf', 'one');
	const m2 = await x.upload('main.pdf', 'two!');
	const t = await x.upload('gone.txt', 'bye');
	await x.run('UPDATE drive_files SET trashed_at = 9 WHERE id = ?', t);
	await x.tree.sync();
	await x.agree();
	assert.equal(x.read('Homelab/todo.md'), 'todo');
	assert.equal(x.read('Homelab/archive/old.md'), 'old');
	assert.deepEqual([x.read('main.pdf'), x.read('main (2).pdf')].sort(), ['one', 'two!']);
	assert.equal(x.read(`.trash/${t}/gone.txt`), 'bye');
	assert.equal(statSync(x.at('Homelab/todo.md')).mtimeMs, 1700000000000);
	for (const id of [a, b, m1, m2]) assert.equal(await (await x.bucket.get(`drive/me/${id}`))!.text().then((s) => s.length > 0), true);
	// A later upload doesn't leave its blob behind.
	const c = await x.upload('new.txt', 'new');
	await x.tree.sync();
	assert.equal(await x.bucket.head(`drive/me/${c}`), null);
	assert.equal(await (await x.bucket.get((await x.file(c))!.r2_key))!.text(), 'new');
	await x.agree();
	x.end();
});

test('a first run that was cut short finishes, still keeping the blobs', async () => {
	const x = setup();
	const a = await x.upload('a.txt', 'a');
	mkdirSync(x.root);
	writeFileSync(x.at('.cosmo'), 'Setting up.');
	await x.tree.sync();
	await x.agree();
	assert.ok(await x.bucket.head(`drive/me/${a}`));
	assert.doesNotMatch(x.read('.cosmo'), /^Setting up/);
	x.end();
});

test('changes made in Cosmo happen on disk', async () => {
	const x = setup();
	const f = await x.folder('A');
	const sub = await x.folder('sub', f);
	const g = await x.folder('B');
	const a = await x.upload('a.txt', 'a', sub);
	await x.tree.sync();
	await x.tree.change(async () => x.run("UPDATE drive_folders SET name = 'A renamed' WHERE id = ?", f));
	assert.equal(x.read('A renamed/sub/a.txt'), 'a');
	await x.agree('rename');
	await x.tree.change(async () => x.run('UPDATE drive_folders SET parent_id = ? WHERE id = ?', g, f));
	assert.equal(x.read('B/A renamed/sub/a.txt'), 'a');
	await x.agree('move');
	await x.tree.change(async () => {
		for (const id of [f, sub]) await x.run('UPDATE drive_folders SET trashed_at = 7 WHERE id = ?', id);
		await x.run('UPDATE drive_files SET trashed_at = 7 WHERE id = ?', a);
	});
	assert.equal(x.read(`.trash/${f}/A renamed/sub/a.txt`), 'a');
	await x.agree('trash');
	// Restore only the file: its folder is still in the trash, so it lands at the top.
	await x.tree.change(async () => x.run('UPDATE drive_files SET trashed_at = 0 WHERE id = ?', a));
	assert.equal(x.read('a.txt'), 'a');
	assert.equal((await x.file(a))!.folder_id, '');
	await x.agree('restore file');
	await x.tree.change(async () => x.run('UPDATE drive_folders SET trashed_at = 0'));
	assert.ok(existsSync(x.at('B/A renamed/sub')));
	assert.deepEqual(readdirSync(x.at('.trash')), []);
	await x.agree('restore folder');
	// Never over something that's already there.
	const c = await x.upload('b.txt', 'mine');
	await x.tree.sync();
	await x.tree.change(async () => x.run("UPDATE drive_files SET name = 'a.txt' WHERE id = ?", c));
	assert.deepEqual([x.read('a.txt'), x.read('a (2).txt'), (await x.file(c))!.name], ['a', 'mine', 'a (2).txt']);
	x.end();
});

test('changes made on disk show up in Cosmo, and keep ids, stars and links', async () => {
	const x = setup();
	const f = await x.folder('A');
	const a = await x.upload('a.txt', 'a', f);
	await x.tree.sync();
	await x.run("INSERT INTO drive_file_text (file_id, owner_id, source, text, updated_at) VALUES (?, 'me', 'pdf', 'words', 1)", a);

	// moved and renamed
	mkdirSync(x.at('New/deep'), { recursive: true });
	renameSync(x.at('A/a.txt'), x.at('New/deep/b.pdf'));
	await x.tree.sync();
	let r = (await x.file(a))!;
	assert.deepEqual([r.name, r.mime_type, r.starred, r.r2_key], ['b.pdf', 'application/pdf', 1, 'cosmo:New/deep/b.pdf']);
	assert.ok(await x.db.prepare('SELECT 1 AS x FROM drive_file_text WHERE file_id = ?').bind(a).first(), 'same contents, so the text stays');
	await x.agree('moved');

	// a whole folder moved
	const deep = (await x.dirRow(r.folder_id))!.id;
	renameSync(x.at('New/deep'), x.at('Elsewhere'));
	await x.tree.sync();
	assert.deepEqual([(await x.file(a))!.r2_key, (await x.file(a))!.folder_id, (await x.dirRow(deep))!.name], ['cosmo:Elsewhere/b.pdf', deep, 'Elsewhere']);
	await x.agree('folder moved');

	// replaced the way editors save: a new file renamed over the old one
	writeFileSync(x.at('Elsewhere/.b.tmp~'), 'edited contents');
	renameSync(x.at('Elsewhere/.b.tmp~'), x.at('Elsewhere/b.pdf'));
	await x.tree.sync();
	r = (await x.file(a))!;
	assert.deepEqual([r.size_bytes, r.starred], [15, 1]);
	assert.equal(await x.db.prepare('SELECT 1 AS x FROM drive_file_text WHERE file_id = ?').bind(a).first(), null);
	// the way vim keeps a backup: old file renamed away, new one written in its place
	renameSync(x.at('Elsewhere/b.pdf'), x.at('Elsewhere/b.bak'));
	writeFileSync(x.at('Elsewhere/b.pdf'), 'v3');
	await x.tree.sync();
	assert.equal((await x.file(a))!.r2_key, 'cosmo:Elsewhere/b.pdf');
	await x.agree('replaced');

	// edited in place: only a full look (or opening the folder) rereads it
	appendFileSync(x.at('Elsewhere/b.pdf'), ' and more');
	await x.tree.sync({ folderId: deep });
	assert.equal((await x.file(a))!.size_bytes, 11);

	// deleted, then back from a backup with a new identity: same row
	const bytes = x.read('Elsewhere/b.pdf');
	rmSync(x.at('Elsewhere'), { recursive: true });
	await x.tree.sync();
	assert.equal(await x.file(a), null);
	await x.agree('deleted');
	mkdirSync(x.at('Elsewhere'));
	writeFileSync(x.at('Elsewhere/b.pdf'), bytes);
	await x.tree.sync();
	assert.deepEqual([(await x.file(a))!.starred, (await x.file(a))!.folder_id, (await x.file(a))!.created_at], [1, deep, 5]);
	await x.agree('back');
	x.end();
});

test('a missing disk is an error, never "everything was deleted"', async () => {
	const x = setup();
	const a = await x.upload('a.txt', 'a');
	await x.tree.sync();
	renameSync(x.root, `${x.root}-unplugged`);
	mkdirSync(x.root);
	await assert.rejects(x.tree.sync(), /isn't there/);
	await assert.rejects(x.make().sync(), /isn't there/);
	assert.ok(await x.file(a));
	assert.deepEqual(readdirSync(x.root), []);
	rmSync(x.root, { recursive: true });
	renameSync(`${x.root}-unplugged`, x.root);
	await x.tree.sync();
	await x.agree();
	x.end();
});

test('vanished files are forgotten after a month, with their links and where they were left', async () => {
	const x = setup();
	const a = await x.upload('a.txt', 'a');
	await x.tree.sync();
	await x.run("INSERT INTO drive_keys (token, owner_id, target_type, target_id, created_at) VALUES ('k', 'me', 'file', ?, 1)", a);
	await x.run('INSERT INTO playback (file_id, position, played_at) VALUES (?, 100, 1)', a);
	rmSync(x.at('a.txt'));
	await x.tree.sync();
	assert.equal(await x.tree.forgetMissing(Date.now()), 0);
	assert.ok(await x.db.prepare("SELECT 1 AS x FROM drive_keys WHERE token = 'k'").first());
	assert.ok(await x.db.prepare('SELECT 1 AS x FROM playback').first());
	assert.equal(await x.tree.forgetMissing(Date.now() + MISSING_KEEP_MS + 1), 1);
	assert.equal(await x.db.prepare("SELECT 1 AS x FROM drive_keys WHERE token = 'k'").first(), null);
	assert.equal(await x.db.prepare('SELECT 1 AS x FROM playback').first(), null);
	x.end();
});

test('names: odd ones from disk are left alone, impossible ones from Cosmo are made to fit', async () => {
	const x = setup();
	const a = await x.upload('a/b\0c.txt', 'a');
	const long = await x.upload(`${'é'.repeat(180)}.txt`, 'b');
	const res = await x.upload('.trash', 'c');
	mkdirSync(x.root);
	await x.tree.sync();
	for (const n of [' spaced ', 'tab\there', '-rf', 'ünï.txt', 'a:b?.txt']) writeFileSync(x.at(n), n);
	for (const n of ['.DS_Store', 'Thumbs.db', '~$doc.docx', 'half.part']) writeFileSync(x.at(n), 'junk');
	await x.tree.sync();
	for (const n of [' spaced ', 'tab\there', '-rf', 'ünï.txt', 'a:b?.txt']) {
		assert.ok(await x.byName(n), n);
		assert.equal(x.read(n), n);
	}
	assert.equal(await x.byName('.DS_Store'), null);
	assert.equal((await x.file(a))!.name, 'a b c.txt');
	assert.ok(Buffer.byteLength((await x.file(long))!.name) <= 255 && (await x.file(long))!.name.endsWith('é.txt'));
	assert.equal((await x.file(res))!.name, '_.trash');
	assert.deepEqual([diskName('..'), diskName(''), numbered('a.tar.gz', 2), numbered('.env', 2)], ['Untitled', 'Untitled', 'a.tar (2).gz', '.env (2)']);
	x.end();
});

test('the bucket refuses to leave the folder', async () => {
	const x = setup();
	await x.tree.sync();
	writeFileSync(join(x.dir, 'secret'), 's');
	for (const k of ['cosmo:../secret', 'cosmo:/etc/passwd', 'cosmo:a/../../secret']) await assert.rejects(x.bucket.get(k), /Bad path/, k);
	execFileSync('ln', ['-s', join(x.dir, 'secret'), x.at('link')]);
	assert.equal(await x.bucket.get('cosmo:link'), null);
	await x.tree.sync();
	assert.equal(await x.byName('link'), null);
	x.end();
});

test('hundreds of random changes on both sides, with restarts: nothing is lost and both sides agree', async () => {
	const seed = Number(process.env.SEED || Date.now() % 1e9);
	let s = seed;
	const rnd = (n: number) => ((s = (s * 1103515245 + 12345) % 2147483648) >> 8) % n;
	const x = setup();
	const names = ['a', 'b.txt', 'c.md', 'b (2).txt', 'Dir', 'é'];
	const contents = new Set<string>();
	let made = 0;
	const pick = async (table: string, live = true) => {
		const r = (await x.db.prepare(`SELECT * FROM ${table} WHERE trashed_at ${live ? '=' : '>'} 0 ORDER BY id`).all<Row>()).results;
		return r.length ? r[rnd(r.length)] : null;
	};
	const diskPaths = async (dirs: boolean) => (await x.both()).disk.filter((p) => p.endsWith('/') === dirs).map((p) => p.replace(/\/$/, ''));
	const inside = async (id: string, of: string): Promise<boolean> => id === of || (!!id && inside((await x.dirRow(id))?.parent_id ?? '', of));
	const all = () => execFileSync('find', [x.root, '-type', 'f', '!', '-name', '.cosmo', '-exec', 'cat', '{}', ';'], { encoding: 'utf8' });
	const web = [
		async () => { const t = `<${++made}>`; contents.add(t); await x.upload(names[rnd(6)], t, (await pick('drive_folders'))?.id ?? ''); },
		async () => { await x.folder(names[rnd(6)], (await pick('drive_folders'))?.id ?? ''); },
		async () => { const f = await pick('drive_files'); if (f) await x.run('UPDATE drive_files SET name = ? WHERE id = ?', names[rnd(6)], f.id); },
		async () => { const f = await pick('drive_folders'); if (f) await x.run('UPDATE drive_folders SET name = ? WHERE id = ?', names[rnd(6)], f.id); },
		async () => { const f = await pick('drive_files'); if (f) await x.run('UPDATE drive_files SET folder_id = ? WHERE id = ?', (await pick('drive_folders'))?.id ?? '', f.id); },
		async () => { const f = await pick('drive_folders'); const to = await pick('drive_folders'); if (f && to && !(await inside(to.id, f.id))) await x.run('UPDATE drive_folders SET parent_id = ? WHERE id = ?', to.id, f.id); },
		async () => { const f = await pick('drive_files'); if (f) await x.run('UPDATE drive_files SET trashed_at = 5 WHERE id = ?', f.id); },
		async () => { const f = await pick('drive_files', false); if (f) await x.run('UPDATE drive_files SET trashed_at = 0 WHERE id = ?', f.id); },
		async () => {
			const f = await pick('drive_folders', rnd(3) > 0);
			if (!f) return;
			const t = f.trashed_at ? 0 : 5;
			const ids = (await x.db.prepare('WITH RECURSIVE t(id) AS (SELECT ?1 UNION SELECT d.id FROM drive_folders d JOIN t ON d.parent_id = t.id) SELECT id FROM t').bind(f.id).all<{ id: string }>()).results;
			for (const { id } of ids) { await x.run('UPDATE drive_folders SET trashed_at = ? WHERE id = ?', t, id); await x.run('UPDATE drive_files SET trashed_at = ? WHERE folder_id = ?', t, id); }
		}
	];
	const disk = [
		async () => { const t = `<${++made}>`; contents.add(t); const d = await diskPaths(true); const p = x.at([...(rnd(2) && d.length ? [d[rnd(d.length)]] : []), names[rnd(6)]].join('/')); if (!existsSync(p)) writeFileSync(p, t); else contents.delete(t); },
		async () => { const d = await diskPaths(true); const p = x.at([...(rnd(2) && d.length ? [d[rnd(d.length)]] : []), names[rnd(6)]].join('/')); if (!existsSync(p)) mkdirSync(p); },
		async () => { const f = await diskPaths(false); const d = ['', ...(await diskPaths(true))]; if (!f.length) return; const p = x.at(join(d[rnd(d.length)], names[rnd(6)])); if (!existsSync(p)) renameSync(x.at(f[rnd(f.length)]), p); },
		async () => { const d = await diskPaths(true); if (!d.length) return; const from = d[rnd(d.length)]; const into = ['', ...d][rnd(d.length + 1)]; const to = join(into, names[rnd(6)]); if (!existsSync(x.at(to)) && into !== from && !into.startsWith(`${from}/`)) renameSync(x.at(from), x.at(to)); },
		async () => { const f = await diskPaths(false); if (!f.length) return; const p = x.at(f[rnd(f.length)]); const st = statSync(p); appendFileSync(p, `<${++made}>`); contents.add(`<${made}>`); utimesSync(p, st.atime, new Date(st.mtimeMs + 5000)); }
	];
	await x.tree.sync();
	for (let i = 0; i < Number(process.env.STEPS || 250); i++) {
		const label = `seed ${seed}, step ${i}`;
		const burst = 1 + rnd(3);
		// Either side alone, or the disk changing under a change made in Cosmo.
		if (rnd(2)) for (let k = 0; k < burst; k++) await disk[rnd(disk.length)]();
		if (rnd(2)) {
			await x.tree.change(async () => { for (let k = 0; k < burst; k++) await web[rnd(web.length)](); });
		} else await x.tree.sync({ full: rnd(4) === 0 });
		if (rnd(25) === 0) x.tree = x.make(); // restart
		if (i % 5 === 0) {
			await x.tree.sync({ full: true });
			await x.agree(label);
			const now = all();
			for (const t of contents) assert.ok(now.includes(t), `${label}: lost ${t}`);
		}
	}
	x.end();
});
