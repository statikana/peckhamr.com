/**
 * Where something new goes in a document, how it lies against what's there, and where that is again
 * after someone typed on. For what arrives later than it was asked for (handwriting.svelte.ts).
 */
import { mathAt, opener, rowsAt, rowsIn, scan, type Frame } from './scan.ts';

const BEGIN = '\\begin{document}';
const END = '\\end{document}';

/** From where to where a document is typeset: all of it, when it's a chapter without a preamble. */
export function bodyOf(source: string): [number, number] {
	const begin = source.indexOf(BEGIN);
	if (begin < 0) return [0, source.length];
	const end = source.lastIndexOf(END);
	return [begin + BEGIN.length, end > begin ? end : source.length];
}

/** What's open at a spot, outermost first. */
export const openAt = (source: string, at: number): Frame[] => scan(source, Math.min(at, bodyOf(source)[0]), at).open;

/** The nearest spot to the cursor where something can go in: in the body, not in a comment, not halfway a word. */
export function spotNear(source: string, at: number): number {
	const [from, to] = bodyOf(source);
	// In the preamble or past the end, where a cursor is that nobody has put anywhere yet: at the end.
	if (at < from || at > to) at = to;
	while (at > from && at < to && /[\\a-zA-Z]/.test(source[at - 1]) && /[a-zA-Z]/.test(source[at])) at++;
	if (!scan(source, from, at).comment) return at;
	const next = source.indexOf('\n', at) + 1;
	return next && next <= to ? next : to;
}

/** A line that goes on as text, unlike a formula, a list or an environment. */
const isProse = (line: string) => !/^\s*(?:%|\$\$|\\(?:\[|\]|begin|end|item|\\)|$)/.test(line);
/** Where a paragraph can start without an empty line before it. */
const OPENED = /(?:^\s*|\n[ \t]*\n[ \t]*|\\begin\{[^}]*\}(?:\[[^\]]*\]|\{[^}]*\})*\s*|\\(?:item|maketitle)\s*)$/;
/** A row that isn't done yet: x &= */
const GOES_ON = /(?:\\\\(?:\[[^\]]*\])?|\\hline|[=&+\-<>(]|\\(?:leq?|geq?|approx|equiv|to))$/;

/**
 * `tex` as it goes in at `at`: something short in the line itself, the rest on lines of its own, with
 * the \\ that rows need between them and an empty line around new text. `skip`: how much comes before it.
 */
export function fitted(source: string, at: number, tex: string): { text: string; skip: number } {
	const open = openAt(source, at);
	const math = mathAt(open);
	const rows = rowsAt(open);
	const before = source.slice(bodyOf(source)[0], at);
	const after = source.slice(at);
	const line = before.slice(before.lastIndexOf('\n') + 1);
	const rest = after.split('\n', 1)[0];

	// An \item was already there, waiting for its words.
	if (/^\s*\\item\s*$/.test(line)) tex = tex.replace(/^\\item\s+/, '');
	const goal = /^\s*\\item\s*$/.test(line) ? ' ' : '\n';

	const ownLines = /\n|^\s*(?:\$\$|\\(?:\[|begin|item|section|subsection|paragraph))/.test(tex) || scan(tex, 0, tex.length, open).comment || (rows && /(?:^|[^\\])&/.test(tex)) || /^\\end/.test(rest) || !(line + rest).trim();
	if (!ownLines) {
		// Two words can't touch, and neither can `\alpha` and `x`.
		const start = (math ? /\\[a-zA-Z]+$/.test(line) && /^[a-zA-Z]/.test(tex) : /[^\s([{~]$/.test(line) && /^[^\s.,;:!?)\]]/.test(tex)) ? ' ' : '';
		const end = (math ? /\\[a-zA-Z]+$/.test(tex) && /^[a-zA-Z]/.test(rest) : /^(?:[^\s.,;:!?)\]}\\]|\\[a-zA-Z(])/.test(rest)) ? ' ' : '';
		return { text: start + tex + end, skip: start.length };
	}

	let start = line.trim() ? (/\s$/.test(line) && goal === ' ' ? '' : goal) : '';
	let end = rest.trim() ? '\n' : '';
	if (rows) {
		const above = rowsIn(rows.name, source.slice(rows.at + opener(rows).length, at)).trimEnd();
		const below = after.slice(0, Math.max(0, after.indexOf(`\\end{${rows.name}}`))).trim();
		if (above.trim() && !GOES_ON.test(above)) start = ` \\\\${start || '\n'}`;
		tex = tex.replace(/\s*\\\\\s*$/, '') + (below ? ' \\\\' : '');
	} else if (!math) {
		const lines = tex.split('\n');
		if (isProse(lines[0]) && !OPENED.test(before)) start += '\n';
		const next = rest.trim() ? rest : (after.split('\n', 2)[1] ?? '');
		// On an empty line of its own: what was apart stays apart.
		const apart = !(line + rest).trim() && /\n[ \t]*$/.test(before) && next.trim() && !/^\s*\\(?:end|item)/.test(next);
		if (apart || (isProse(lines[lines.length - 1]) && isProse(next))) end += '\n';
	}
	const indent = line.trim() ? '' : line;
	return { text: start + tex.replace(/\n(?=.)/g, `\n${indent}`) + end, skip: start.length };
}

/** An edit: at `from`, `cut` characters made way for `put` new ones. */
export interface Edit {
	from: number;
	cut: number;
	put: number;
}
/** The one edit that makes `before` into `after`. `cursor`: where that is afterwards, if it was typed. */
export function editBetween(before: string, after: string, cursor = 0): Edit | null {
	if (before === after) return null;
	const most = Math.min(before.length, after.length);
	let from = 0;
	while (from < most && before[from] === after[from]) from++;
	let same = 0;
	while (same < most - from && before[before.length - 1 - same] === after[after.length - 1 - same]) same++;
	const [cut, put] = [before.length - from - same, after.length - from - same];
	// Which of two equal letters went can't be seen from the text, but it was at the cursor.
	const typed = cursor - put;
	if (typed >= 0 && typed < from && before.slice(0, typed) + after.slice(typed, cursor) + before.slice(typed + cut) === after) from = typed;
	return { from, cut, put };
}
/** Where a spot is after an edit. When something is typed right at it, it stays before that or goes after it. */
export function moved(at: number, e: Edit, stick: 'before' | 'after'): number {
	if (at < e.from || (at === e.from && (stick === 'before' || e.cut))) return at;
	if (at >= e.from + e.cut) return at + e.put - e.cut;
	return stick === 'before' ? e.from : e.from + e.put;
}

/** Something's place in the document. While it still has to go in, `from` and `to` are the same. */
export interface Span {
	from: number;
	to: number;
	/** What went in there, if it did. */
	text?: string;
}
/** Where it is after an edit. What's typed right before or after it isn't part of it. */
export function shifted(s: Span, e: Edit, stick: 'before' | 'after' = 'before'): Span {
	if (s.from === s.to) {
		const at = moved(s.from, e, stick);
		return { ...s, from: at, to: at };
	}
	const from = moved(s.from, e, 'after');
	return { ...s, from, to: Math.max(from, moved(s.to, e, 'before')) };
}
/**
 * Where they all are after someone typed, or undid something. Undo and redo are known by what goes or
 * comes back as a whole, so taking something out with Ctrl+Z is the same as with a button.
 */
export function followed(spans: Span[], was: string, now: string, cursor: number): Span[] {
	if (was === now) return spans;
	for (const s of spans) {
		const { from, to, text } = s;
		if (to > from && now.length === was.length - (to - from) && now === was.slice(0, from) + was.slice(to)) return spans.map((o) => shifted(o, { from, cut: to - from, put: 0 }));
		if (to === from && text && now.length === was.length + text.length && now === was.slice(0, from) + text + was.slice(from)) return spans.map((o) => (o === s ? { from, to: from + text.length, text } : shifted(o, { from, cut: 0, put: text.length })));
	}
	const edit = editBetween(was, now, cursor)!;
	// Nothing left of it but the space around it: it's out.
	return spans.map((s) => shifted(s, edit)).map((s) => (now.slice(s.from, s.to).trim() ? s : { ...s, to: s.from }));
}

export const lineOf = (source: string, at: number) => source.slice(0, at).split('\n').length;
