/**
 * A photo of a page, mostly handwritten, as LaTeX for where the cursor is (/tex). The model is told what
 * the document has already: its own commands, its packages, what's open around the cursor and the text
 * there. What it gives is checked before it goes back (texCheck.ts), and with something broken it gets
 * one more try. After that it goes back as it is, with the spots named: a page that's nearly right is
 * worth more than none.
 */
import { reply, type ModelMessage } from '../platform/model.ts';
import { bodyOf, openAt } from '../../tex/place.ts';
import { collectDefinitions, type Macro } from '../../tex/macros.ts';
import { mathAt, opener, rowsAt, type Frame } from '../../tex/scan.ts';
import { docOf, packagesMissing, tidied, troublesOf } from './texCheck.ts';

/** A full page of small handwriting is about half of this. */
const MOST = 4000;
const BEFORE = 1000;
const AFTER = 400;
const COMMANDS = 6000;

const RULES = `You turn a photo of a page into LaTeX that goes into a document at the cursor. The page is mostly handwritten.

- Copy what is written, all of it, from top to bottom. Don't correct, complete, solve or explain anything.
- Give only the LaTeX for what is on the page: no preamble, no \\begin{document}, no code fence, no remarks about the photo.
- Sentences are ordinary text, with a formula in them in $...$. They never go in \\text{...} inside a formula.
- A formula on a line of its own goes in \\[...\\], and steps of one calculation below each other in align*.
- An empty line starts a new paragraph, not \\\\.
- A heading on the page becomes a heading of the kind the document has.
- Words and formulas with a line drawn through them were mistakes: leave them out.
- For a word or sign you can't read write [?], in a formula \\text{[?]}. Don't guess.
- A drawing, graph or diagram becomes one line that starts with % Figure: and says what is drawn.
- If nothing on the photo can be read, answer only NOTHING.`;

export interface Page {
	/** A JPEG, in base64. */
	photo: string;
	source: string;
	/** Where in the source it goes. */
	at: number;
	/** The files that belong to the document (texProject.ts). */
	others?: string[];
}
export interface Reading {
	tex: string;
	/** What wouldn't build, by line of `tex` from 0. `needs`: a package that's all it takes. */
	troubles: Array<{ line: number; says: string; needs?: string }>;
}

export async function readPage({ photo, source, at, others = [] }: Page, { signal, fetcher, again }: { signal?: AbortSignal; fetcher?: typeof fetch; again?: () => void } = {}): Promise<Reading> {
	const inside = openAt(source, at);
	const doc = docOf([source, ...others]);
	const messages: ModelMessage[] = [{ role: 'user', content: question(source, at, inside, others), images: [photo] }];
	const read = async () => {
		const said = await reply({ messages, most: MOST, signal, fetcher });
		const tex = notAgain(tidied(said, inside), source.slice(0, at));
		if (!tex || /^\W*NOTHING\W*$/.test(tex)) throw new Error('Nothing on this photo could be read. Is it sharp, and the right way up?');
		return { said, tex, troubles: troublesOf(tex, inside, doc) };
	};
	let best = await read();
	if (best.troubles.length) {
		again?.();
		messages.push({ role: 'assistant', content: best.said }, { role: 'user', content: `This part doesn't build:\n${best.troubles.map((t) => `${lineAt(best.tex, t.at)}\n(${t.says})`).join('\n')}\n\nGive the whole page again, with only that mended.` });
		const next = await read().catch((err) => {
			if (signal?.aborted) throw err;
			return null; // the first one is still there
		});
		// Only the mended line back isn't the page.
		if (next && next.troubles.length < best.troubles.length && next.tex.length > best.tex.length * 0.6) best = next;
	}
	return { tex: best.tex, troubles: [...best.troubles, ...packagesMissing(best.tex, doc)].map(({ at, ...t }) => ({ line: best.tex.slice(0, at).split('\n').length - 1, ...t })) };
}

/** It was shown what's above the cursor, and now and then it begins with copying the end of that. */
function notAgain(tex: string, before: string): string {
	const above = before.trimEnd().split('\n');
	const lines = tex.split('\n');
	for (let n = Math.min(above.length, lines.length); n; n--) {
		const same = lines.slice(0, n).map((l) => l.trim());
		if (same.join('').length > 8 && same.every((l, i) => l === above[above.length - n + i].trim())) return lines.slice(n).join('\n').replace(/^\n+/, '');
	}
	return tex;
}

const lineAt = (tex: string, at: number) => tex.slice(tex.lastIndexOf('\n', at - 1) + 1).split('\n', 1)[0].trim();

function question(source: string, at: number, inside: Frame[], others: string[]): string {
	const [from, to] = bodyOf(source);
	const { packages, defs } = docOf([source, ...others]);
	const commands = ownCommands([source, ...others]);
	const before = source.slice(Math.max(from, at - BEFORE), at);
	const after = source.slice(at, Math.min(to, at + AFTER));
	return [
		RULES,
		packages.length ? `The document loads these packages: ${packages.join(', ')}.` : '',
		commands ? `It has commands of its own. Use them wherever they fit, instead of writing the same thing out:\n${commands}` : '',
		defs.theorems.size ? `Its environments for theorems and the like: ${[...defs.theorems].map(([env, label]) => `${env} (${label})`).join(', ')}.` : '',
		before.trim() ? `The document right before the cursor, for its style. Don't repeat it:\n${before.trim()}` : '',
		after.trim() ? `And right after it:\n${after.trim()}` : '',
		place(inside)
	]
		.filter(Boolean)
		.join('\n\n');
}

function place(inside: Frame[]): string {
	const math = mathAt(inside);
	const rows = rowsAt(inside);
	if (rows) return `The cursor is inside ${opener(rows)}, which is open already. Give only rows for it, with & between the parts and \\\\ between the rows${math ? ', and no $' : ''}. Don't write ${opener(rows)} yourself.`;
	if (math) return `The cursor is inside a formula that is open already. Give only what belongs in that formula: no $, no \\[ and no other formula.`;
	const env = inside.findLast((f) => f.kind === 'env' && f.name !== 'document');
	return env ? `The cursor is inside ${opener(env)}, which is open already. Don't write ${opener(env)} or its \\end yourself.` : '';
}

/** What the document defines, as it would be written, what it uses most first. */
function ownCommands(sources: string[]): string {
	const text = sources.join('\n');
	// Without the packages, whose commands the model knows.
	const { macros } = collectDefinitions(text.replace(/\\usepackage[^\n]*/g, '')).defs;
	const written = ([name, m]: [string, Macro]) => `\\newcommand{\\${name}}${m.nargs ? `[${m.nargs}]` : ''}${m.optDefault === undefined ? '' : `[${m.optDefault}]`}{${m.body.trim()}}`;
	const uses = (name: string) => text.split(new RegExp(`\\\\${name}(?![a-zA-Z])`)).length;
	let out = '';
	for (const m of [...macros].filter(([name, m]) => /^[a-zA-Z]+$/.test(name) && m.body.length < 200).sort((a, b) => uses(b[0]) - uses(a[0]))) {
		const line = `${written(m)}\n`;
		if (out.length + line.length > COMMANDS) break;
		out += line;
	}
	return out.trim();
}
