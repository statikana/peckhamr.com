import test from 'node:test';
import assert from 'node:assert/strict';
import { editBetween, fitted, followed, lineOf, moved, shifted, spotNear } from './place.ts';

/** `tex` put in where the | is. */
function put(doc: string, tex: string): string {
	const at = doc.indexOf('|');
	const source = doc.replace('|', '');
	const { text, skip } = fitted(source, at, tex);
	const first = tex.split('\n')[0].replace(/\s*\\\\$/, '');
	assert.ok([first, first.replace(/^\\item\s+/, '')].some((l) => text.startsWith(l, skip)), 'skip leads to its first line');
	return source.slice(0, at) + text + source.slice(at);
}

test('something short goes in the line itself, and words don’t touch', () => {
	assert.equal(put('Let $|$ be real', 'x^2'), 'Let $x^2$ be real');
	assert.equal(put('Let| be real', '$x$'), 'Let $x$ be real');
	assert.equal(put('Let |be real', '$x$'), 'Let $x$ be real');
	assert.equal(put('$\\alpha|$', 'x'), '$\\alpha x$');
	assert.equal(put('$|x$', '\\beta'), '$\\beta x$');
	assert.equal(put('\\textbf{|}', 'Note'), '\\textbf{Note}');
});

test('more than a line gets lines of its own, new text an empty one around it', () => {
	const two = 'So it holds:\n\\[ a = b \\]';
	assert.equal(put('Before.|\nAfter.', two), `Before.\n\n${two}\nAfter.`);
	assert.equal(put('Before.\n\n|\n\nAfter.', two), `Before.\n\n${two}\n\nAfter.`);
	assert.equal(put('Before.\n|\n\\section{B}', two), `Before.\n\n${two}\n\n\\section{B}`);
	assert.equal(put('Before |after.', '\\[ a \\]'), 'Before \n\\[ a \\]\nafter.');
	assert.equal(put('\\begin{proof}\n|\n\\end{proof}', 'Clear.\nReally.'), '\\begin{proof}\nClear.\nReally.\n\\end{proof}');
	assert.equal(put('A.|\nB.', 'One.\nTwo.'), 'A.\n\nOne.\nTwo.\n\nB.');
	// What comes after a comment on its line would be gone.
	assert.equal(put('see | here', '% Figure: a circle'), 'see \n% Figure: a circle\n here');
});

test('rows get what goes between them, and only there', () => {
	const doc = (inside: string) => `\\begin{align*}${inside}\\end{align*}`;
	assert.equal(put(doc('\n|\n'), 'a &= b \\\\\nc &= d \\\\'), doc('\na &= b \\\\\nc &= d\n'));
	assert.equal(put(doc('\nx &= y|\n'), 'a &= b'), doc('\nx &= y \\\\\na &= b\n'));
	assert.equal(put(doc('\nx &= y \\\\\n|\nz &= 1\n'), 'a &= b'), doc('\nx &= y \\\\\na &= b \\\\\nz &= 1\n'));
	assert.equal(put(doc('\nx &= |\n'), '2y'), doc('\nx &= 2y\n'));
	assert.equal(put('\\begin{tabular}{lp{2cm}}\n|\n\\end{tabular}', 'a & b'), '\\begin{tabular}{lp{2cm}}\na & b\n\\end{tabular}');
	assert.equal(put('\\begin{tabular}{ll}\n|\\end{tabular}', 'a & b \\\\\nc & d'), '\\begin{tabular}{ll}\na & b \\\\\nc & d\n\\end{tabular}');
});

test('in a list', () => {
	const list = (inside: string) => `\\begin{itemize}\n${inside}\n\\end{itemize}`;
	assert.equal(put(list('\t\\item one\n\t|'), '\\item two\n\\item three'), list('\t\\item one\n\t\\item two\n\t\\item three'));
	// The \item that was waiting takes the first one.
	assert.equal(put(list('\\item |'), '\\item two\n\\item three'), list('\\item two\n\\item three'));
	assert.equal(put(list('\\item|'), 'two'), list('\\item two'));
});

test('a cursor where nothing can go in', () => {
	const doc = '\\documentclass{article}\n\\begin{document}\nHello there. % a note\nMore.\n\\end{document}\n';
	const near = (at: number) => doc.slice(0, spotNear(doc, at)).split('\n').pop();
	assert.equal(spotNear(doc, 0), doc.indexOf('\\end{document}'));
	assert.equal(spotNear(doc, doc.length), doc.indexOf('\\end{document}'));
	assert.equal(near(doc.indexOf('ello')), 'Hello');
	assert.equal(spotNear(doc, doc.indexOf('note')), doc.indexOf('More.'));
	assert.equal(spotNear('a chapter', 9), 9);
	assert.equal(spotNear('ends in % a comment', 15), 19);
});

test('a spot stays where it was while someone types elsewhere', () => {
	const before = 'one two three';
	const spot = (after: string, at: number, stick: 'before' | 'after' = 'before', cursor = 0) => after.slice(moved(at, editBetween(before, after, cursor)!, stick));
	assert.equal(spot('ONE MORE one two three', 4), 'two three');
	assert.equal(spot('one two three four', 4), 'two three four');
	assert.equal(spot('one new two three', 4), 'new two three');
	assert.equal(spot('one new two three', 4, 'after'), 'two three');
	// "two " went, or was it "wo t"?
	assert.equal(spot('one three', 6, 'before', 4), 'three');
	assert.equal(spot('one three', 6), 'hree');
	assert.equal(editBetween('same', 'same'), null);
	assert.deepEqual(editBetween('aa', 'aaa'), { from: 2, cut: 0, put: 1 });
	assert.deepEqual(editBetween('aa', 'aaa', 1), { from: 0, cut: 0, put: 1 });
	// A cursor that has nothing to do with it.
	assert.deepEqual(editBetween('abc', 'abXc', 4), { from: 2, cut: 0, put: 1 });
	assert.equal(lineOf('a\nb\nc', 2), 2);
});

test('what went in is known by its place, also after undo and redo', () => {
	const doc = 'ab\ncd';
	const text = '\nX';
	const now = 'ab\nX\ncd';
	const [one] = followed([{ from: 2, to: 4, text }], now, 'ab\nX\ncd, more', 13);
	assert.deepEqual(one, { from: 2, to: 4, text });
	// From the text alone it could as well have been "X\n" that went.
	const [out] = followed([one], now, doc, 2);
	assert.deepEqual(out, { from: 2, to: 2, text });
	assert.deepEqual(followed([out], doc, now, 4), [one]);
	// Typing in it makes it longer, right before or after it doesn't.
	assert.deepEqual(followed([one], now, 'ab\n\nX\ncd', 4), [{ from: 2, to: 5, text }]);
	assert.deepEqual(followed([one], now, 'ab!\nX\ncd', 3), [{ from: 3, to: 5, text }]);
	assert.deepEqual(followed([one], now, 'ab\nX!\ncd', 5), [one]);
	// Emptied by hand.
	assert.deepEqual(followed([one], now, 'ab\n\ncd', 3), [{ from: 2, to: 2, text }]);
	assert.equal(followed([one], now, now, 0)[0], one);
});

test('two photos for the same spot stay in order', () => {
	const [first, second] = [{ from: 3, to: 3 }, { from: 3, to: 3 }];
	const put = { from: 3, cut: 0, put: 5 };
	assert.equal(shifted(second, put, 'after').from, 8);
	assert.equal(shifted(first, put).from, 3);
	// Typed there while they're being read: that comes after both.
	assert.deepEqual(followed([first, second], 'abcdef', 'abc more def', 9).map((s) => s.from), [3, 3]);
});
