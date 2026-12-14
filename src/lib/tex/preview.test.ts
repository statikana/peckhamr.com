import test from 'node:test';
import assert from 'node:assert/strict';
import { STARTER, escapeHtml, firstErrorLine, readGroup, stripComments, texToPreviewHtml } from './preview.ts';

const math = (tex: string, display: boolean) => `[${display ? 'D' : 'I'}:${tex.trim()}]`;
const html = (src: string) => texToPreviewHtml(src, math).html;

test('groups, comments and escaping', () => {
	assert.deepEqual(readGroup('{a{b}c}d', 0), ['a{b}c', 7]);
	assert.deepEqual(readGroup('{a\\}b}x', 0), ['a\\}b', 6]);
	assert.equal(stripComments('a % comment\nb \\% kept % gone'), 'a \nb \\% kept ');
	assert.equal(escapeHtml('<script>"&'), '&lt;script&gt;&quot;&amp;');
});

test('document structure: title, sections, paragraphs', () => {
	const out = html(String.raw`\title{Hi \& bye}\author{A \and B}\begin{document}\maketitle
\section{One}
First para.

Second \textbf{bold} and \emph{em}.
\subsection*{Two}
\end{document}`);
	assert.match(out, /<h1>Hi &amp; bye<\/h1>/);
	assert.match(out, /tp-author">A ,  B</);
	assert.match(out, /<h2>One<\/h2>/);
	assert.match(out, /<p>First para\.<\/p>/);
	assert.match(out, /<strong>bold<\/strong> and <em>em<\/em>/);
	assert.match(out, /<h3>Two<\/h3>/);
});

test('math: inline, display, equation and align', () => {
	const out = html(String.raw`a $x^2$ b \(y\) c $$z$$ \[w\]
\begin{equation}\label{e}E=mc^2\end{equation}
\begin{align*}a&=b\\c&=d\end{align*}`);
	assert.match(out, /\[I:x\^2\]/);
	assert.match(out, /\[I:y\]/);
	assert.match(out, /\[D:z\]/);
	assert.match(out, /\[D:w\]/);
	assert.match(out, /\[D:E=mc\^2\]/, 'label removed');
	assert.match(out, /\[D:\\begin\{aligned\}a&=b\\\\c&=d\\end\{aligned\}\]/);
	assert.match(html('price \\$5 and $a$'), /price \$5 and/);
});

test('lists, citations, links, tables and figures', () => {
	const r = texToPreviewHtml(
		String.raw`\begin{itemize}\item one \item two\end{itemize}
\begin{enumerate}\item[x] a\end{enumerate}
See \cite{knuth,lamport} and \cite{knuth}. \url{https://x.y} \href{javascript:alert(1)}{bad}
\begin{tabular}{|l|r|}\hline a & b \\ c & d \\\hline\end{tabular}
\begin{figure}\centering\includegraphics[width=2cm]{fig.png}\caption{A dot}\end{figure}`,
		math
	);
	assert.match(r.html, /<ul class="tp-itemize"><li>one<\/li><li>two<\/li><\/ul>/);
	assert.match(r.html, /<ol class="tp-enumerate">/);
	assert.match(r.html, /See \[1, 2\] and \[1\]/);
	assert.deepEqual(r.citations, ['knuth', 'lamport']);
	assert.match(r.html, /<a href="https:\/\/x\.y"/);
	assert.match(r.html, /<a href="#"[^>]*>bad<\/a>/, 'no javascript: links');
	assert.match(r.html, /<table class="tp-table"><tr><td>a<\/td><td>b<\/td><\/tr><tr><td>c<\/td><td>d<\/td><\/tr><\/table>/);
	assert.match(r.html, /tp-figbox">fig\.png<\/span>/);
	assert.match(r.html, /<figcaption>A dot<\/figcaption>/);
	assert.match(r.html, /tp-refs/);
});

test('unknown commands keep their text, raw HTML is escaped', () => {
	assert.match(html('\\mycmd{kept} <b>x</b>'), /kept &lt;b&gt;x&lt;\/b&gt;/);
	assert.match(html('a---b--c ``q\'\''), /a—b–c “q”/);
});

test('the starter document renders without throwing', () => {
	const out = html(STARTER);
	assert.match(out, /<h2>Introduction<\/h2>/);
	assert.match(out, /\[D:\\int_0\^\\infty/);
});

test('first error line from a TeX log', () => {
	assert.deepEqual(firstErrorLine('(./main.tex\n./main.tex:12: Undefined control sequence.\nl.12 \\foo'), { line: 12, message: 'Undefined control sequence.' });
	assert.deepEqual(firstErrorLine('! Missing $ inserted.\n<inserted text>\nl.7 x^2'), { line: 7, message: 'Missing $ inserted.' });
	assert.equal(firstErrorLine('Output written on main.pdf'), null);
});
