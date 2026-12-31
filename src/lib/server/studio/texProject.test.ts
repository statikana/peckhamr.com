import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { readZip } from '../search/zip.ts';
import { filesNamed, texProject, texSources } from './texProject.ts';

function folder(t: { after(fn: () => void): void }, files: Record<string, string>): string {
	const dir = mkdtempSync(join(tmpdir(), 'tex-'));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	for (const [name, text] of Object.entries(files)) {
		mkdirSync(dirname(join(dir, name)), { recursive: true });
		writeFileSync(join(dir, name), text);
	}
	return dir;
}

test('a document brings what it names, and what those name', async (t) => {
	const dir = folder(t, {
		'main.tex': String.raw`\documentclass{article}
\usepackage{amsmath, mine}
\graphicspath{{figs/}}
% \input{never}
\begin{document}\input{chapters/one}\includegraphics[width=\linewidth]{plot}
\bibliography{refs}\include{gone} 50\% \input{never2}
\end{document}`,
		'chapters/one.tex': String.raw`\includegraphics{photo.jpg}\input chapters/two`,
		'chapters/two.tex': 'last',
		'figs/plot.png': 'png',
		'figs/photo.jpg': 'jpg',
		'mine.sty': '',
		'refs.bib': '',
		'never.tex': '',
		'never2.tex': 'a percent sign that is escaped starts no comment',
		'other homework.pdf': 'not named'
	});
	const zip = readZip(Buffer.from((await texProject(dir, 'main.tex', 1e6))!));
	assert.deepEqual([...zip.keys()].sort(), ['chapters/one.tex', 'chapters/two.tex', 'figs/photo.jpg', 'figs/plot.png', 'main.tex', 'mine.sty', 'never2.tex', 'refs.bib']);
	assert.equal(zip.get('figs/plot.png')!().toString(), 'png');
});

test('a document by itself needs no zip, and nothing outside its folder is read', async (t) => {
	const dir = folder(t, { 'inner/a.tex': String.raw`\input{../secret}\input{/etc/passwd}\input{missing}`, 'secret.tex': 'no' });
	assert.equal(await texProject(join(dir, 'inner'), 'a.tex', 1e6), null);
	await assert.rejects(texProject(join(dir, 'inner'), 'b.tex', 1e6), /isn’t there/);
});

test('too much is refused', async (t) => {
	const dir = folder(t, { 'a.tex': String.raw`\includegraphics{big}`, 'big.png': 'x'.repeat(3000) });
	await assert.rejects(texProject(dir, 'a.tex', 1000), /over 0 MB/);
});

test('the text that goes with a document, and with a chapter of it', async (t) => {
	const root = folder(t, {
		'secret.tex': String.raw`\documentclass{article}\input{thesis/main}\input{thesis/parts/one}`,
		'thesis/main.tex': String.raw`\documentclass{book}\usepackage{mine}\input{parts/one}\input{parts/two}\includegraphics{big}`,
		'thesis/mine.sty': String.raw`\newcommand{\R}{\mathbb{R}}`,
		'thesis/big.png': 'x'.repeat(100),
		'thesis/parts/one.tex': 'one',
		'thesis/parts/two.tex': 'two',
		'thesis/parts/loose.tex': 'in nothing',
		'alone.tex': 'just this'
	});
	assert.deepEqual((await texSources(root, 'thesis/main.tex')).sort(), [String.raw`\newcommand{\R}{\mathbb{R}}`, 'one', 'two']);
	const chapter = await texSources(root, 'thesis/parts/one.tex');
	assert.equal(chapter.length, 3);
	assert.ok(chapter[0].includes('{book}') && !chapter.includes('one'));
	assert.deepEqual(await texSources(root, 'thesis/parts/loose.tex'), []);
	assert.deepEqual(await texSources(root, 'alone.tex'), []);
	await assert.rejects(texSources(root, 'gone.tex'), /isn’t there/);
});

test('names in all the ways LaTeX has them', () => {
	const names = filesNamed(String.raw`\includegraphics*[width=3cm][x]{a}\addbibresource[label=x]{b.bib}\inputminted{python}{c.py}\addplot table[x=t]{d.csv};\usepackage[T1]{fontenc}`).map((n) => n.name);
	assert.deepEqual(names.sort(), ['a', 'b.bib', 'c.py', 'd.csv', 'fontenc']);
});
