import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openSqlite } from '../platform/sqlite.ts';
import { tempStore } from '../platform/testStore.ts';
import { claimJob, completeJob, failJob, storeOutput } from '../runner/queue.ts';
import { syncDocuments } from './documents.ts';
import { fuller } from './extract.ts';
import { keepPages, queueReadings } from './pages.ts';

const NOW = Date.UTC(2026, 11, 25, 10);

/** The smallest PDF with a line of text on each page ('' for a scan). */
function pdf(pages: string[]): string {
	const objects = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + 2 * i} 0 R`).join(' ')}] >>`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
	for (const [i, text] of pages.entries()) {
		const draw = text ? `BT /F1 12 Tf 20 100 Td (${text}) Tj ET` : '';
		objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + 2 * i} 0 R >>`, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
	}
	let out = '%PDF-1.4\n';
	const at = objects.map((o, i) => {
		const here = out.length;
		out += `${i + 1} 0 obj\n${o}\nendobj\n`;
		return here;
	});
	const xref = out.length;
	return `${out}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
}

test('a page as it was read, and its own words where the reading lost them', () => {
	const own = 'Gauss law says the flux through closed surfaces equals enclosed charge over epsilon naught always';
	assert.equal(fuller(own, ''), own);
	assert.equal(fuller('ψ∗ψ dx', '$\\psi^*\\psi\\,dx$'), '$\\psi^*\\psi\\,dx$');
	assert.equal(fuller(own, `# Gauss's law\n${own}\nFigure: a sphere.`), `# Gauss's law\n${own}\nFigure: a sphere.`);
	assert.equal(fuller(own, 'Figure: a sphere.'), `Figure: a sphere.\n\n${own}`);
	const page = 'EECS 498 Introduction to Quantum Photonics\nInstructor: Zheshen Zhang (zszh)\nOffice hours Wednesday in the EECS building, room 2305\nψ∗ψ dx∫ iħ';
	assert.equal(fuller(page, page.replace('Zheshen', 'Zhen Shen').replace('ψ∗ψ dx∫ iħ', '$\\int\\psi^*\\psi dx$')).split('\n\n').at(-1), 'Exactly as in the file: Instructor: Zheshen Zhang (zszh)', 'a misread name is kept as it is');
	assert.equal(fuller('The quan-\ntum state', 'The quantum state'), 'The quantum state');
});

test('every page is read once, in the background, and then the file is found by what was on it', async (t) => {
	const root = mkdtempSync(join(tmpdir(), 'pages-'));
	const dbs = { site: openSqlite(':memory:', { migrate: ['drive'] }), index: openSqlite(':memory:', { migrate: ['index'] }) };
	t.after(() => (rmSync(root, { recursive: true, force: true }), dbs.site.close(), dbs.index.close()));
	const { bucket } = tempStore();
	const tree = { abs: (rel: string) => join(root, rel) };
	const put = async (id: string, name: string, mime: string, data: string, updated = 1) => {
		writeFileSync(join(root, name), data);
		await dbs.site.prepare('INSERT OR REPLACE INTO drive_files (id, folder_id, owner_id, name, mime_type, size_bytes, r2_key, created_at, updated_at) VALUES (?, \'\', \'me\', ?, ?, ?, ?, 1, ?)').bind(id, name, mime, data.length, `cosmo:${name}`, updated).run();
	};
	const sync = () => syncDocuments(dbs.site, dbs.index, tree, {});
	const queue = (free = true) => queueReadings(dbs, bucket, tree, { ownerId: 'me', runnerSecret: 's' }, NOW, async () => free);
	const find = async (word: string) => (await dbs.index.prepare('SELECT p.source, p.place FROM passage_words w JOIN passages p ON p.id = w.rowid WHERE passage_words MATCH ?').bind(word).all<{ source: string; place: string }>()).results.map((r) => `${r.source} ${r.place}`);
	/** The rig's turn: reads whatever is next. */
	const work = async (say: (page: number, name: string) => string) => {
		const job = await claimJob(dbs.site, 'rig', ['read_pages'], NOW);
		if (!job) return null;
		const { first, last } = JSON.parse(String((job.ticket.options as { studio: string }).studio)) as { first: number; last: number };
		const out = new TextEncoder().encode(JSON.stringify(Array.from({ length: last - first + 1 }, (_, i) => [first + i, say(first + i, job.job.filename)])));
		await storeOutput(dbs.site, bucket, job.job.id, 'rig', out.buffer as ArrayBuffer, out.byteLength, 'application/json');
		await completeJob(dbs.site, bucket, job.job.id, 'rig', { name: 'p.json', mime: 'application/json' }, { pages: last - first + 1 }, NOW);
		await keepPages(dbs, bucket, job.job.id);
		return `${job.job.filename} ${first}-${last}`;
	};

	await put('f1', 'deck.pdf', 'application/pdf', pdf(Array.from({ length: 23 }, (_, i) => (i === 21 ? '' : `Slide number ${i + 1} on induction`))));
	await put('f2', 'board.jpg', 'image/jpeg', 'jpg');
	await put('f3', 'logo.svg', 'image/svg+xml', '<svg/>');
	await sync();
	assert.deepEqual(await find('induction'), Array.from({ length: 22 }, (_, i) => `file:f1 p. ${i < 21 ? i + 1 : 23}`), 'by its own text right away');

	assert.equal(await queue(false), 0, 'a game has the GPU');
	assert.equal(await queue(), 3, 'the deck in two parts, and the picture');
	assert.equal(await queue(), 0);
	const say = (n: number, name: string) => (name === 'board.jpg' ? 'Capacitor circuit on the board' : n === 22 ? 'Handwritten: Lenz opposes the change' : `$\\oint E\\,dl$ page ${n}`);
	assert.equal(await work(say), 'board.jpg 1-1', 'what search knows least about comes first');
	assert.equal(await work(say), 'deck.pdf 1-20');
	assert.equal((await sync()).indexed, 1);
	assert.equal((await find('oint')).length, 0, 'not before all of it is read');
	assert.equal(await work(say), 'deck.pdf 21-23');
	assert.equal(await work(say), null);
	assert.deepEqual(await sync(), { indexed: 1, removed: 0, failed: 0, left: 0 });
	assert.deepEqual(await find('lenz'), ['file:f1 p. 22'], 'handwriting on a page without text');
	assert.deepEqual(await find('capacitor'), ['file:f2 '], 'a picture is found by what is on it');
	assert.equal((await find('oint')).length, 22);
	assert.equal(await queue(), 0, 'nothing is read twice');
	assert.deepEqual(await sync(), { indexed: 0, removed: 0, failed: 0, left: 0 });

	// The file changes: its own text counts at once, and it is read again.
	await put('f1', 'deck.pdf', 'application/pdf', pdf(['Only one slide about relays now']), 5);
	await sync();
	assert.equal((await find('lenz')).length, 0);
	assert.equal(await queue(), 1);
	const job = (await claimJob(dbs.site, 'rig', ['read_pages'], NOW))!;
	await failJob(dbs.site, job.job.id, 'rig', 'no', '', NOW);
	assert.equal(await queue(), 0, 'a failed one waits a day');
	assert.equal(await queueReadings(dbs, bucket, tree, { ownerId: 'me', runnerSecret: 's' }, NOW + 2 * 86_400_000, async () => true), 1);

	await dbs.site.prepare("DELETE FROM drive_files WHERE id = 'f2'").run();
	await sync();
	assert.equal((await dbs.index.prepare("SELECT COUNT(*) AS n FROM page_texts WHERE file_id = 'f2'").first<{ n: number }>())!.n, 0);
	assert.equal((await find('capacitor')).length, 0);
});
