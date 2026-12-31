import test from 'node:test';
import assert from 'node:assert/strict';
import { ModelAway, type ModelMessage } from '../platform/model.ts';
import { readPage } from './handwriting.ts';

const DOC = String.raw`\documentclass{article}
\usepackage{amsmath}
\newcommand{\never}{unused}
\newcommand{\ket}[1]{|#1\rangle}
\newtheorem{thm}{Theorem}
\begin{document}
The state $\ket{0}$ and $\ket{1}$.
HERE
And on.
\end{document}`;

/** Reads a page where it says HERE in `doc`, with a model that gives these answers one after the other. */
async function read(answers: Array<string | number>, doc = DOC, others: string[] = []) {
	const asked: ModelMessage[][] = [];
	let again = 0;
	const fetcher = (async (_url: string, init: RequestInit) => {
		asked.push((JSON.parse(String(init.body)) as { messages: ModelMessage[] }).messages);
		const a = answers[asked.length - 1];
		return typeof a === 'number' ? new Response('', { status: a }) : Response.json({ message: { content: a } });
	}) as unknown as typeof fetch;
	const page = await readPage({ photo: 'QUJD', source: doc.replace('HERE', ''), at: doc.indexOf('HERE'), others }, { fetcher, again: () => again++ });
	return { ...page, asked, again };
}

test('the model is told what the document has, and where the page goes', async () => {
	const { asked, tex, troubles } = await read(['```latex\nSo $\\ket{0}$.\n```'], DOC, [String.raw`\DeclareMathOperator{\Var}{Var}`]);
	assert.equal(tex, 'So $\\ket{0}$.');
	assert.deepEqual(troubles, []);
	const [{ content, images }] = asked[0];
	assert.deepEqual(images, ['QUJD']);
	assert.match(content, /packages: amsmath\./);
	assert.match(content, /\\newcommand\{\\ket\}\[1\]\{\|#1\\rangle\}[\s\S]*\\newcommand\{\\never\}/, 'what it uses most first');
	assert.match(content, /\\newcommand\{\\Var\}\{\\operatorname\{Var\}\}/, 'also from its other files');
	assert.match(content, /thm \(Theorem\)/);
	assert.match(content, /right before the cursor[\s\S]*The state \$\\ket\{0\}\$[\s\S]*right after it:\nAnd on\./);
	assert.doesNotMatch(content, /documentclass|open already/);
});

test('inside a formula or a list it’s told so', async () => {
	const inside = async (doc: string, answer: string) => {
		const { asked, tex } = await read([answer], doc);
		return [asked[0][0].content.split('\n\n').pop(), tex];
	};
	const [align, rows] = await inside('\\begin{align*}\na &= b \\\\\nHERE\n\\end{align*}', '\\begin{align*}\nc &= d\n\\end{align*}');
	assert.match(align!, /inside \\begin\{align\*\}, which is open already\. Give only rows .* and no \$/);
	assert.equal(rows, 'c &= d');
	assert.match((await inside('so $HERE$', '$x$'))[0]!, /inside a formula that is open already/);
	assert.match((await inside('\\begin{itemize}\n\\item a\nHERE\n\\end{itemize}', '\\item b'))[0]!, /inside \\begin\{itemize\}/);
});

test('something broken gets one more try, told what it was', async () => {
	const { asked, tex, troubles, again } = await read(['First\n\\[ x^2^3 \\]', 'First\n\\[ x^{2^3} \\]']);
	assert.equal(tex, 'First\n\\[ x^{2^3} \\]');
	assert.deepEqual(troubles, []);
	assert.equal(again, 1);
	assert.equal(asked[1].length, 3);
	assert.match(asked[1][2].content, /\\\[ x\^2\^3 \\\]\n\(Double superscript/);
});

test('what’s still broken comes back all the same, with the line', async () => {
	const twice = await read(['a\n\\[ x^2^3 \\]', 'a\n\\[ x^2^3 \\]', 'never asked']);
	assert.equal(twice.asked.length, 2);
	assert.equal(twice.tex, 'a\n\\[ x^2^3 \\]');
	assert.deepEqual(twice.troubles, [{ line: 1, says: 'Double superscript, near x^2^3' }]);
	// The second try is worse, gives back only a piece, or doesn't come: the first one counts.
	const first = 'One long line of text that has to stay.\n\\[ x^2^3 \\]';
	for (const second of ['One long line of text that has to stay.\n$a^2^2$ $b^2^2$', '\\[ x^{2^3} \\]', 'NOTHING', 503]) assert.equal((await read([first, second])).tex, first);
});

test('what’s above the cursor doesn’t go in twice', async () => {
	const doc = '\\begin{document}\n\\section*{Notes}\nSo far.\n\nHERE\n\\end{document}';
	assert.equal((await read(['\\section*{Notes}\nSo far.\n\nNew.'], doc)).tex, 'New.');
	assert.equal((await read(['So far.\nNew.'], doc.replace('So far.', 'So far, so good.'))).tex, 'So far.\nNew.', 'only what’s the same, line by line');
	assert.equal((await read(['\\section*{Notes}\n\nNew.'], doc.replace('So far.\n\n', ''))).tex, 'New.');
});

test('a missing package isn’t the model’s to settle', async () => {
	const { asked, tex, troubles } = await read(['x\n$\\mathbb{R}$']);
	assert.equal(asked.length, 1);
	assert.equal(tex, 'x\n$\\mathbb{R}$');
	assert.deepEqual(troubles, [{ line: 1, says: '\\mathbb needs \\usepackage{amssymb}', needs: 'amssymb' }]);
});

test('nothing to read, and no model', async () => {
	for (const nothing of ['NOTHING', 'Nothing.'.toUpperCase(), '```\n\n```', '']) await assert.rejects(read([nothing]), /could be read/);
	await assert.rejects(read([503]), ModelAway);
	const stop = new AbortController();
	const reading = readPage({ photo: '', source: '', at: 0 }, { signal: stop.signal, fetcher: ((_: string, init: RequestInit) => new Promise((_, fail) => init.signal!.addEventListener('abort', () => fail(new Error('stopped'))))) as unknown as typeof fetch });
	stop.abort();
	await assert.rejects(reading, /stopped/);
});
