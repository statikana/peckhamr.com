import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { STARTER, escapeHtml, parseColumnSpec, firstErrorLine, readGroup, stripComments, texToPreviewHtml } from './preview.ts';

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
	assert.match(r.html, /<table class="tp-table"><tr class="tp-hl"><td class="tp-l tp-bl tp-br">a<\/td><td class="tp-r tp-br">b<\/td><\/tr><tr class="tp-hlb"><td class="tp-l tp-bl tp-br">c<\/td><td class="tp-r tp-br">d<\/td><\/tr><\/table>/);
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

test('user macros: arguments, optional defaults, nesting, math and text', () => {
	const out = html(String.raw`\newcommand{\ket}[1]{|#1\rangle}
\newcommand\dg{^{\dagger}}
\newcommand{\ah}{\hat a}
\newcommand{\greet}[2][Hi]{#1, \textbf{#2}}
\def\R{\mathbb{R}}
\DeclareMathOperator{\Var}{Var}
\DeclarePairedDelimiter{\abs}{\lvert}{\rvert}
\begin{document}
$\ket\alpha$ $\ket{0}$ $\ah\dg$ $\Var q$ $x\in\R^n$ $\abs*{x}$ \greet{you} \greet[Yo]{me}
\end{document}`);
	assert.match(out, /\[I:\|\\alpha\\rangle\]/);
	assert.match(out, /\[I:\|0\\rangle\]/);
	assert.match(out, /\[I:\\hat a\^\{\\dagger\}\]/);
	assert.match(out, /\[I:\\operatorname\{Var\} q\]/);
	assert.match(out, /\[I:x\\in\\mathbb\{R\}\^n\]/);
	assert.match(out, /\[I:\\left\\lvert x\\right\\rvert\]/);
	assert.match(out, /Hi, <strong>you<\/strong> Yo, <strong>me<\/strong>/);
	assert.doesNotMatch(out, /newcommand|DeclareMathOperator/);
});

test('macros that recurse forever stop instead of hanging', () => {
	const out = html(String.raw`\newcommand{\loop}{a\loop}\begin{document}x \loop y\end{document}`);
	assert.match(out, /x a+/);
});

test('custom environments, enumitem labels and nested lists', () => {
	const out = html(String.raw`\newenvironment{steps}{\begin{enumerate}[label=\alph*.,leftmargin=9pt]}{\end{enumerate}}
\begin{document}
\begin{steps}\item one \begin{itemize}\item inner a \item inner b\end{itemize} \item two\end{steps}
\end{document}`);
	assert.match(out, /<ol class="tp-enumerate" style="list-style-type:lower-alpha"><li>one\s*<ul class="tp-itemize"><li>inner a<\/li><li>inner b<\/li><\/ul><\/li><li>two<\/li><\/ol>/);
});

test('headings built from colorbox and parbox, switches, sizes and colors', () => {
	const out = html(String.raw`\newcommand{\sect}[1]{\par\vspace{2pt}\noindent
  \colorbox{black}{\parbox{\dimexpr\linewidth-2\fboxsep\relax}{\color{white}\bfseries\strut #1}}\par\nobreak}
\begin{document}\sect{STATES}
Text {\small small \itshape both} after. \textcolor{red!30}{tint} \color{url(x)}{bad}
\end{document}`);
	assert.match(out, /<p><span class="tp-colorbox" style="background:black"><span class="tp-parbox tp-full"><span style="color:white"><strong>STATES<\/strong><\/span><\/span><\/span><\/p>/);
	assert.match(out, /<span style="font-size:0\.9em">small <em>both<\/em><\/span> after/);
	assert.match(out, /style="color:color-mix\(in srgb, red 30%, white\)">tint/);
	assert.doesNotMatch(out, /url\(/, 'unknown colors never reach a style attribute');
});

test('tables: column specs with @{} and p{}, \\[1pt], multicolumn', () => {
	assert.deepEqual(
		parseColumnSpec('@{}l|c|p{3cm}|r@{}').map((c) => `${c.align}${c.bl ? '<' : ''}${c.br ? '>' : ''}`),
		['l>', 'c>', 'l>', 'r']
	);
	assert.equal(parseColumnSpec('*{3}{c}').length, 3);
	const out = html(String.raw`line\\[1pt]
\begin{tabular}{@{}l|c@{}}
x & y\\\hline
\multicolumn{2}{c}{wide}
\end{tabular}`);
	assert.doesNotMatch(out, /\[1pt\]|@\{\}|l\|c/);
	assert.match(out, /<tr><td class="tp-l tp-br">x<\/td><td class="tp-c">y<\/td><\/tr><tr class="tp-hl"><td colspan="2" class="tp-c">wide<\/td><\/tr>/);
});

test('multicols, minipage, theorems, proofs, pictures and boxes', () => {
	const out = html(String.raw`\newtheorem{thm}{Theorem}
\begin{document}
\begin{multicols*}{2}text\end{multicols*}
\begin{minipage}[t]{0.48\linewidth}m\end{minipage}
\begin{thm}[Big] A.\end{thm}\begin{thm}B.\end{thm}
\begin{proof}Easy.\end{proof}
\begin{tikzpicture}\draw (0,0) -- (1,1);\end{tikzpicture}
\begin{tcolorbox}[title=Note]boxed\end{tcolorbox}
\end{document}`);
	assert.match(out, /<div class="tp-cols" style="columns:14em 2"><p>text<\/p><\/div>/);
	assert.match(out, /<div class="tp-minipage" style="width:48%"><p>m<\/p><\/div>/);
	assert.match(out, /<strong>Theorem 1 \(Big\)\.<\/strong> A\./);
	assert.match(out, /<strong>Theorem 2\.<\/strong> B\./);
	assert.match(out, /<em>Proof\.<\/em> Easy\.<span class="tp-qed">∎<\/span>/);
	assert.match(out, /tikzpicture picture \(drawn in the PDF\)/);
	assert.match(out, /<div class="tp-box-title">Note<\/div><p>boxed<\/p>/);
	assert.doesNotMatch(out, /\\draw|multicols/);
});

test('math environments stay math, accents, verb, siunitx, physics', () => {
	const out = html(String.raw`\usepackage{physics}\begin{document}
$\begin{pmatrix}a&b\end{pmatrix}$ caf\'e na\"{\i}ve \verb|a_b%| \SI{3}{\kilo\meter\per\second} $\dv{f}{x}$
\end{document}`);
	assert.match(out, /\[I:\\begin\{pmatrix\}a&b\\end\{pmatrix\}\]/);
	assert.match(out, /café naïve/);
	assert.match(out, /<code class="tp-tt">a_b%<\/code>/, '% inside \\verb is not a comment');
	assert.match(out, /3&thinsp;km\/s/);
	assert.match(out, /\\frac\{\\mathrm\{d\}f\}\{\\mathrm\{d\}x\}/);
});

test('a dense two-column exam sheet renders without leaking TeX', () => {
	const src = readFileSync(new URL('./fixtures/exam-sheet.tex', import.meta.url), 'utf8');
	const out = html(src);
	const text = out.replace(/\[[ID]:[^\]]*\]/g, '').replace(/<[^>]+>/g, '');
	for (const leak of ['\\', '@{}', '[1pt]', 'multicols', 'steps', 'label=']) assert.ok(!text.includes(leak), `leaked ${leak}: ${text.slice(text.indexOf(leak) - 60, text.indexOf(leak) + 60)}`);
	assert.match(out, /tp-colorbox[^>]*><span class="tp-parbox tp-full"><span style="color:white"><strong>CONVENTIONS AND STATES/);
	assert.match(out, /\[I:\\hat q=\\tfrac12\(\\hat a\+\\hat a\^\{\\dagger\}\)\]/);
	assert.match(out, /<div class="tp-cols"/);
	assert.match(out, /<em>Why:<\/em>/);
});

test('a place in the source is found back in the preview', () => {
	/** What comes right after the spot where the | was. */
	const at = (src: string) => {
		const out = texToPreviewHtml(src.replace('|', ''), math, src.indexOf('|')).html;
		assert.doesNotMatch(out, /\uE000/);
		return out.split('<span class="tp-spot"></span>')[1]?.replace(/<[^>]*>/g, '').trim().slice(0, 12);
	};
	assert.equal(at('One.\n\n|Two $a$.'), 'Two [I:a].');
	assert.equal(at('One.\n|\\[ x \\]'), '[D:x]');
	assert.equal(at('\\begin{align*}\na &= b \\\\\n|c &= d\n\\end{align*}'), '[D:\\begin{al');
	assert.equal(at('\\begin{itemize}\n\\item one\n|\\item two\n\\end{itemize}'), 'two');
	assert.equal(at('|\\section{Two}\nThree'), 'Two\nThree'.trim());
});
