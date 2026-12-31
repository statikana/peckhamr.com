import test from 'node:test';
import assert from 'node:assert/strict';
import { openAt } from '../../tex/place.ts';
import { docOf, packagesMissing, tidied, troublesOf } from './texCheck.ts';

const DOC = docOf([
	String.raw`\documentclass{article}
\usepackage{amsmath, physics}
\usepackage[per-mode=symbol]{siunitx} % \usepackage{mhchem}
\newcommand{\ket}[1]{\left|#1\right\rangle}
\newcommand{\eps}{\varepsilon}
\newcommand{\why}{\textit{Why:}\ }
\DeclareMathOperator{\Var}{Var}
\begin{document}
\mystrange{x}
\end{document}`
]);
/** What's open where the | is. */
const inside = (tex: string) => openAt(tex, tex.indexOf('|'));
const troubles = (tex: string, where = '|') => troublesOf(tex, inside(where), DOC).map((t) => `${tex.slice(0, t.at).split('\n').length}: ${t.says}`);

test('the wrapping comes off', () => {
	assert.equal(tidied('Here is the LaTeX:\n```latex\n\\[ a \\]\n```\nLet me know!', []), '\\[ a \\]');
	assert.equal(tidied('```\nbroke off halfw', []), 'broke off halfw');
	assert.equal(tidied('\\documentclass{article}\n\\usepackage{amsmath}\n\\title{HW}\n\\begin{document}\n\\maketitle\nHello\n\n\n\nyou\n\\end{document}\n', []), 'Hello\n\nyou');
	assert.equal(tidied('\\date\n\\dateline x', []), '\\dateline x');
});

test('inside a formula, no other is begun', () => {
	const inline = inside('Let $|$');
	const align = inside('\\begin{align*}\n|\n\\end{align*}');
	assert.equal(tidied('$x^2$', inline), 'x^2');
	assert.equal(tidied('\\[ x^2 \\]', inline), 'x^2');
	assert.equal(tidied('$$\nx \\text{ if $y$}\n$$', inline), 'x \\text{ if $y$}');
	assert.equal(tidied('\\begin{align*}\na &= b \\\\\nc &= d\n\\end{align*}', align), 'a &= b \\\\\nc &= d');
	assert.equal(tidied('\\begin{align}\na &= b\n\\end{align}', align), 'a &= b');
	assert.equal(tidied('\\begin{equation}\na\n\\end{equation}', inside('\\[ | \\]')), 'a');
	assert.equal(tidied('\\begin{align*}\na &= b\n\\end{align*}', inside('\\[ | \\]')), '\\begin{aligned}\na &= b\n\\end{aligned}');
	assert.equal(tidied('a\n\nb', align), 'a\nb');
	assert.equal(tidied('\\begin{align*}{x} &= 1\n\\end{align*}', align), '{x} &= 1');
});

test('nor a table or a proof that is open already', () => {
	const table = '\\begin{tabular}{l|p{2cm}}\na & b \\\\\nc & d\n\\end{tabular}';
	assert.equal(tidied(table, inside('\\begin{tabular}{ll} |')), 'a & b \\\\\nc & d');
	assert.equal(tidied(table, []), table);
	assert.equal(tidied('\\begin{proof}\nClear.\n\\end{proof}', inside('\\begin{proof} |')), 'Clear.');
	// A list in a list can be meant.
	assert.match(tidied('\\begin{itemize}\n\\item a\n\\end{itemize}', inside('\\begin{itemize} \\item |')), /^\\begin\{itemize\}/);
});

test('signs that can only be meant one way', () => {
	assert.equal(tidied('covers 95% of it, 5 % not', []), 'covers 95\\% of it, 5 \\% not');
	assert.equal(tidied('% Figure: a circle\nx', []), '% Figure: a circle\nx');
	assert.equal(tidied('Tom & Jerry, #1', []), 'Tom \\& Jerry, \\#1');
	assert.equal(tidied('\\begin{tabular}{ll}\na & b\n\\end{tabular} \\& c', []), '\\begin{tabular}{ll}\na & b\n\\end{tabular} \\& c');
	assert.equal(tidied('\\begin{align*}\na &= b \\\\\n&= c \\\\\n\\end{align*}', []), '\\begin{align*}\na &= b \\\\\n&= c\n\\end{align*}');
	assert.equal(tidied('\\[\na\n\n= b\n\\]\n\nnext\n\n$x$', []), '\\[\na\n= b\n\\]\n\nnext\n\n$x$');
});

test('what builds has no troubles, with the document’s own commands and packages', () => {
	assert.deepEqual(troubles('The state $\\ket{0}$ has $\\Var(x) = \\eps$, \\why it is.\n\\begin{align*}\n a &= \\dv{f}{x} \\\\ b &= \\SI{3}{\\meter\\per\\second} \\label{eq:a}\n\\end{align*}\n\\begin{itemize}\n\\item 95\\% \\& more, “quoted”, café\n\\end{itemize}'), []);
	assert.deepEqual(troubles('$\\mystrange{x} + \\text{[?]} + \\mbox{a}$'), []);
	assert.deepEqual(troubles('a &= b \\\\\nc &= d', '\\begin{align} | \\end{align}'), []);
	assert.deepEqual(troubles('1 & 2', '\\[ \\begin{pmatrix} | \\end{pmatrix} \\]'), []);
	assert.deepEqual(troubles('x^2', 'Let $|$'), []);
});

test('what doesn’t build says where and what', () => {
	assert.deepEqual(troubles('ok $a$\n\\[ x^2^3 \\]'), ['2: Double superscript, near x^2^3']);
	assert.deepEqual(troubles('$\\foo$ and\n$\\ce{H2O}$'), ['1: \\foo isn’t a command this document has', '2: \\ce isn’t a command this document has']);
	assert.deepEqual(troubles('\\[ a & b \\]'), ['1: & isn’t right here, near a & b']);
	assert.deepEqual(troubles('a_1\n\nthe state \\ket{0}'), ['1: math outside $…$', '3: math outside $…$']);
	assert.deepEqual(troubles('$θ$ and\nα → β'), ['1: “θ” has to be a command', '2: “α” has to be a command']);
	assert.deepEqual(troubles('\\begin{align*}\na &= \\ket{0 \\\\\nb &= 1\n\\end{align*}'), ['2: { is never closed']);
	// Written out, \ket has more in it than what's on the page.
	assert.deepEqual(troubles('\\begin{align*}\n\\ket{0} &= 1 \\\\\n\\ket{1} &= \\frac{1}\n\\end{align*}').map((t) => t.slice(0, 2)), ['3:']);
});

test('what only KaTeX knows would look right here and not in the PDF', () => {
	assert.deepEqual(troubles('$\\argmax_x f$ in $\\R$'), ['1: \\argmax isn’t a command in LaTeX', '1: \\R isn’t a command in LaTeX']);
	const own = docOf(['\\documentclass{article}\\newcommand{\\R}{\\mathbf{R}}\\begin{document}\\end{document}']);
	assert.deepEqual(troublesOf('$\\R$', [], own), []);
});

test('packages that are missing, once each', () => {
	const missing = (preamble: string, tex: string) => packagesMissing(tex, docOf([`${preamble}\\begin{document}`])).map((t) => t.says);
	const tex = '% \\bm\n$x \\in \\mathbb{R}$, $\\mathbb{Z}$ and \\begin{align*} a &= \\text{b} \\end{align*} $\\ket{0}$';
	assert.deepEqual(missing('\\documentclass{article}', tex), ['\\mathbb needs \\usepackage{amssymb}', '\\begin{align*} needs \\usepackage{amsmath}', '\\ket needs \\usepackage{braket}']);
	assert.deepEqual(missing('\\documentclass[11pt]{article}\\usepackage{mathtools,amsfonts}\\usepackage{physics}', tex), []);
	assert.deepEqual(missing('\\documentclass{article}\\usepackage{newtxtext,newtxmath}\\newcommand{\\ket}[1]{x}', tex), []);
	// A class of its own can load anything, and so can the document a chapter is from.
	assert.deepEqual(missing('\\documentclass{beamer}', tex), []);
	assert.deepEqual(packagesMissing(tex, docOf(['just a chapter'])), []);
});
