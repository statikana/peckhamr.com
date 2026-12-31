import test from 'node:test';
import assert from 'node:assert/strict';
import { mathAt, rowsAt, scan, scanWhole } from './scan.ts';

const troubles = (tex: string) => scanWhole(tex).troubles.map((t) => `${t.at}: ${t.says}`);
/** What's open where the | is. */
const at = (tex: string) => scan(tex, 0, tex.indexOf('|')).open.map((f) => f.name);

test('what is open at a spot', () => {
	assert.deepEqual(at('a $x^{2|}$'), ['$', '{']);
	assert.deepEqual(at('\\begin{align*} a &= b \\\\ | \\end{align*}'), ['align*']);
	assert.deepEqual(at('\\[ \\text{for all | } \\]'), ['\\[', '{']);
	assert.deepEqual(at('$a$ \\(b\\) \\[c\\] $$d$$ \\begin{proof} x \\end{proof} |'), []);
	assert.deepEqual(at('costs \\$5 and \\verb+$+ |'), []);
	assert.deepEqual(at('% a $ in a comment\n|'), []);
	assert.deepEqual(at('\\begin{verbatim} $x \\end{verbatim} |'), []);
	assert.deepEqual(at('\\begin{itemize}\n\\item $a$\n\\item |'), ['itemize']);
	assert.equal(mathAt(scan('\\[ \\text{if ').open)?.name, undefined);
	assert.equal(mathAt(scan('\\[ \\text{if } x').open)?.name, '\\[');
	assert.equal(rowsAt(scan('\\[ \\begin{pmatrix} 1 & {2').open)?.name, 'pmatrix');
	assert.equal(rowsAt(scan('\\begin{align} x \\text{ a').open), null);
});

test('formulas, with where their insides are', () => {
	const tex = 'So $a_1$ and\n\\begin{align}\n b &= \\text{$c$ here}\n\\end{align}\n\\[d\\]';
	assert.deepEqual(
		scanWhole(tex).formulas.map((f) => [f.name, tex.slice(f.from, f.to).trim()]),
		[['$', 'a_1'], ['align', 'b &= \\text{$c$ here}'], ['\\[', 'd']]
	);
	assert.deepEqual(troubles(tex), []);
});

test('one mistake is one complaint, at the place where it was made', () => {
	assert.deepEqual(troubles('Let $x > 0 be real.\n\nThen $y$ too.'), ['4: $ is never closed']);
	assert.deepEqual(troubles('\\begin{align*} a \\end{align}'), ['17: \\end{align} without its \\begin{align}', '0: \\begin{align*} is never closed']);
	assert.deepEqual(troubles('\\[ \\frac{1}{2 \\]'), ['11: { is never closed']);
	assert.deepEqual(troubles('a } b'), ['2: a } too many']);
	assert.deepEqual(troubles('\\[ a $b$ \\]'), ['5: a $ inside \\[', '7: a $ inside \\[']);
	assert.deepEqual(troubles('\\begin{equation}\na\n\nb\n\\end{equation}'), ['18: an empty line inside \\begin{equation}']);
	assert.deepEqual(troubles('\\begin{pmatrix} 1 & 2 \\end{pmatrix}'), ['0: \\begin{pmatrix} outside a formula']);
	assert.deepEqual(troubles('\\) x'), ['0: a \\) without its \\(']);
});

test('math that isn’t in a formula, once a line', () => {
	assert.deepEqual(troubles('so x_1 + x_2 = \\alpha^2\nand \\frac{1}{2}'), ['4: math outside $…$', '28: math outside $…$']);
	assert.deepEqual(troubles('see \\ref{eq:my_sum}, \\includegraphics[width=3cm]{my_plot} and \\verb|a_b|, a\\_b'), []);
	assert.deepEqual(troubles('Tom & Jerry'), ['4: an & outside a table']);
	assert.deepEqual(troubles('\\begin{tabular}{ll} Tom & Jerry \\\\ $a$ & b \\end{tabular}, R\\&D'), []);
});
