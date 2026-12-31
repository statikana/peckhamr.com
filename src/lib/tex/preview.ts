/**
 * A fast, approximate LaTeX preview for the /tex editor: turns a document into HTML as you
 * type. Math goes through a callback (KaTeX in the browser); structure is rendered here:
 * user macros and environments (macros.ts), title, sections, paragraphs, lists (nested, with
 * enumitem labels), tables (column alignment, rules, \multicolumn), multicols, minipages,
 * theorems and proofs, boxes and colors, font sizes and styles, footnotes, citations, and
 * placeholders for figures and TikZ pictures.
 * It is not a TeX engine: the real PDF comes from the rig runner. Unknown commands keep their
 * argument text and drop the command, so the preview degrades instead of breaking.
 * All output is escaped HTML; styles only ever come from parsed, whitelisted values.
 */
import { readGroup } from './group.ts';
import { collectDefinitions, cssColor, expandMacros, type Definitions } from './macros.ts';
import { openAt } from './place.ts';
import { DISPLAY_ENVS, MATH_ONLY } from './scan.ts';

export { readGroup };

export type RenderMath = (tex: string, display: boolean) => string;

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
export function escapeHtml(s: string): string {
	return s.replace(/[&<>"]/g, (c) => ESC[c]);
}

/** Removes % comments (not \%, and not inside \verb|...|). */
export function stripComments(src: string): string {
	return src
		.split('\n')
		.map((line) => {
			for (let i = 0; i < line.length; i++) {
				if (line[i] === '\\') {
					const verb = /^\\verb\*?([^a-zA-Z\s*])/.exec(line.slice(i, i + 8));
					if (verb) {
						const close = line.indexOf(verb[1], i + verb[0].length);
						if (close > 0) {
							i = close;
							continue;
						}
					}
					i++;
					continue;
				}
				if (line[i] === '%') return line.slice(0, i);
			}
			return line;
		})
		.join('\n');
}

function skipSpace(s: string, i: number): number {
	while (i < s.length && /\s/.test(s[i])) i++;
	return i;
}

function readOptional(s: string, i: number): [string, number] {
	const j = skipSpace(s, i);
	if (s[j] !== '[') return ['', i];
	let depth = 0;
	for (let k = j; k < s.length; k++) {
		if (s[k] === '{') depth++;
		else if (s[k] === '}') depth--;
		else if (s[k] === ']' && depth === 0) return [s.slice(j + 1, k), k + 1];
	}
	return ['', i];
}

function readArgGroup(s: string, i: number): [string, number] {
	const j = skipSpace(s, i);
	return s[j] === '{' ? readGroup(s, j) : ['', i];
}

/** Reads arguments by spec: 'o' = optional [..], 'g' = required {..}. */
function readArgs(s: string, i: number, spec: string): [string[], number] {
	const args: string[] = [];
	for (const k of spec) {
		const [a, next] = k === 'o' ? readOptional(s, i) : readArgGroup(s, i);
		args.push(a);
		i = next;
	}
	return [args, i];
}

const ALIGNED_ENVS = new Set(['align', 'align*', 'flalign', 'flalign*', 'eqnarray', 'eqnarray*']);
const PICTURES = new Set(['tikzpicture', 'circuitikz', 'pgfpicture', 'forest', 'quantikz', 'tikzcd', 'picture', 'axis', 'feynman', 'chemfig']);
const BOXES = new Set(['tcolorbox', 'mdframed', 'framed', 'shaded', 'boxedminipage', 'fbox']);
const DEFAULT_THEOREMS: Record<string, string> = {
	theorem: 'Theorem', lemma: 'Lemma', proposition: 'Proposition', corollary: 'Corollary', definition: 'Definition', example: 'Example', remark: 'Remark', conjecture: 'Conjecture', claim: 'Claim', exercise: 'Exercise', problem: 'Problem', note: 'Note', solution: 'Solution', question: 'Question', fact: 'Fact', observation: 'Observation', notation: 'Notation', assumption: 'Assumption', hypothesis: 'Hypothesis', thm: 'Theorem', lem: 'Lemma', prop: 'Proposition', cor: 'Corollary', defn: 'Definition', dfn: 'Definition', ex: 'Example', rem: 'Remark'
};
/** Arguments each environment takes right after \begin{env}. */
const ENV_ARGS: Record<string, string> = {
	multicols: 'g', 'multicols*': 'g', minipage: 'og', tabular: 'og', 'tabular*': 'gog', tabularx: 'gg', tabulary: 'gg', longtable: 'og', array: 'og', wrapfigure: 'oog', wraptable: 'oog', figure: 'o', 'figure*': 'o', table: 'o', 'table*': 'o', subfigure: 'og', subtable: 'og', itemize: 'o', enumerate: 'o', description: 'o', tcolorbox: 'o', mdframed: 'o', thebibliography: 'g', lstlisting: 'o', minted: 'og', Verbatim: 'o', alignat: 'g', 'alignat*': 'g', tikzpicture: 'o', axis: 'o', quantikz: 'o', tikzcd: 'o', center: '', abstract: ''
};

interface Meta {
	title: string;
	author: string;
	date: string;
}

export interface PreviewResult {
	html: string;
	/** Labels of \cite keys in order of first use, for the reference list. */
	citations: string[];
}

interface Ctx {
	renderMath: RenderMath;
	meta: Meta;
	citations: string[];
	defs: Definitions;
	counters: Map<string, number>;
}

/** From Unicode's private part: nobody types it. */
const SPOT = '\uE000';
/** The source with SPOT at a place, or right before the formula that's in: there it would be typeset. */
function withSpot(source: string, at: number): string {
	at = openAt(source, at).find((f) => f.kind === 'math' || DISPLAY_ENVS.has(f.name))?.at ?? at + (/^\s*\\item(?![a-zA-Z])\s*(?:\[[^\]]*\])?/.exec(source.slice(at))?.[0].length ?? 0);
	return source.slice(0, at) + SPOT + source.slice(at);
}

/** `spot`: a place in the source to find back in the preview, as the first .tp-spot. */
export function texToPreviewHtml(source: string, renderMath: RenderMath, spot = -1): PreviewResult {
	if (spot >= 0) source = withSpot(source, spot);
	const collected = collectDefinitions(stripComments(source.replace(/\r\n/g, '\n')));
	let src = expandMacros(collected.src, collected.defs);
	const meta: Meta = { title: '', author: '', date: '' };
	for (const k of ['title', 'author', 'date'] as const) {
		const at = new RegExp(`\\\\${k}\\s*(\\[[^\\]]*\\])?\\s*\\{`).exec(src);
		if (at) meta[k] = readGroup(src, at.index + at[0].length - 1)[0];
	}
	const begin = src.indexOf('\\begin{document}');
	const end = src.lastIndexOf('\\end{document}');
	if (begin >= 0) src = src.slice(begin + '\\begin{document}'.length, end > begin ? end : undefined);

	const ctx: Ctx = { renderMath, meta, citations: [], defs: collected.defs, counters: new Map() };
	let html = renderBlocks(src, ctx);
	if (ctx.citations.length && !html.includes('tp-refs')) {
		html += `\n<section class="tp-refs"><h2>References</h2><ol>${ctx.citations.map((c) => `<li>${escapeHtml(c)}</li>`).join('')}</ol></section>`;
	}
	return { html: html.replaceAll(SPOT, '<span class="tp-spot"></span>'), citations: ctx.citations };
}

function math(ctx: Ctx, tex: string, display: boolean): string {
	return ctx.renderMath(tex.replace(/\\ensuremath(?![a-zA-Z])/g, ''), display);
}

/** Index of the closing $ of inline math opened at `from` (exclusive), skipping \$. */
function closeDollar(src: string, from: number): number {
	let stop = src.indexOf('$', from);
	while (stop > 0 && src[stop - 1] === '\\') stop = src.indexOf('$', stop + 1);
	return stop;
}

const HEADINGS: Record<string, number> = { part: 2, chapter: 2, section: 2, subsection: 3, subsubsection: 4, paragraph: 5, subparagraph: 5 };

/** Splits into paragraphs and block constructs (sections, display math, lists, tables, environments). */
function renderBlocks(src: string, ctx: Ctx): string {
	const out: string[] = [];
	let para = '';
	const flush = () => {
		const t = para.trim();
		para = '';
		if (!t) return;
		const html = renderInline(t, ctx).replace(/^(\s*<br>)+/, '').replace(/(<br>\s*)+$/, '').trim();
		if (html) out.push(`<p>${html}</p>`);
	};
	let i = 0;
	while (i < src.length) {
		// Blank line: paragraph break.
		if (src[i] === '\n' && /^\n[ \t]*\n/.test(src.slice(i, i + 40))) {
			flush();
			i = src.indexOf('\n', i + 1) + 1;
			continue;
		}
		if (src.startsWith('$$', i) || src.startsWith('\\[', i)) {
			const close = src.startsWith('$$', i) ? '$$' : '\\]';
			const stop = src.indexOf(close, i + 2);
			const body = src.slice(i + 2, stop < 0 ? undefined : stop);
			flush();
			out.push(`<div class="tp-display">${math(ctx, body, true)}</div>`);
			i = stop < 0 ? src.length : stop + 2;
			continue;
		}
		// Inline math passes through whole, so environments inside it stay math.
		if (src[i] === '$' || src.startsWith('\\(', i)) {
			const stop = src[i] === '$' ? closeDollar(src, i + 1) : src.indexOf('\\)', i + 2);
			const end = stop < 0 ? src.length : stop + (src[i] === '$' ? 1 : 2);
			para += src.slice(i, end);
			i = end;
			continue;
		}
		if (src[i] === '\\') {
			const m = /^\\([a-zA-Z]+)(\*?)/.exec(src.slice(i, i + 40));
			if (!m) {
				para += src.slice(i, i + 2); // \$ \% \\ and friends stay with their character
				i += 2;
				continue;
			}
			const name = m[1];
			if (name === 'maketitle') {
				flush();
				const { title, author, date } = ctx.meta;
				out.push(
					`<header class="tp-title">${title ? `<h1>${renderInline(title, ctx)}</h1>` : ''}${author ? `<p class="tp-author">${renderInline(author.replace(/\\and(?![a-zA-Z])/g, ', '), ctx)}</p>` : ''}${date ? `<p class="tp-date">${renderInline(date, ctx)}</p>` : ''}</header>`
				);
				i += m[0].length;
				continue;
			}
			const level = HEADINGS[name];
			if (level) {
				flush();
				const [[, title], after] = readArgs(src, i + m[0].length, 'og');
				out.push(`<h${level}>${renderInline(title, ctx)}</h${level}>`);
				i = after;
				continue;
			}
			if (name === 'par') {
				flush();
				i += m[0].length;
				continue;
			}
			if (name === 'columnbreak' || name === 'newpage' || name === 'clearpage' || name === 'pagebreak') {
				flush();
				if (name === 'columnbreak') out.push('<div class="tp-colbreak"></div>');
				i += m[0].length;
				continue;
			}
			if (name === 'begin') {
				const [env, afterEnv] = readArgGroup(src, i + m[0].length);
				const stop = findEnd(src, env, afterEnv);
				const body = src.slice(afterEnv, stop < 0 ? undefined : stop);
				flush();
				out.push(renderEnv(env, body, ctx));
				i = stop < 0 ? src.length : stop + `\\end{${env}}`.length;
				continue;
			}
		}
		para += src[i];
		i++;
	}
	flush();
	return out.join('\n');
}

/** Finds the \end{env} matching a \begin{env}, allowing nesting of the same environment. */
function findEnd(src: string, env: string, from: number): number {
	const open = `\\begin{${env}}`;
	const close = `\\end{${env}}`;
	let depth = 1;
	let i = from;
	while (i < src.length) {
		const o = src.indexOf(open, i);
		const c = src.indexOf(close, i);
		if (c < 0) return -1;
		if (o >= 0 && o < c) {
			depth++;
			i = o + open.length;
		} else {
			depth--;
			if (depth === 0) return c;
			i = c + close.length;
		}
	}
	return -1;
}

/** A width like 0.48\linewidth, 5cm or 40%, as CSS; anything else is null. */
function cssWidth(w: string): string | null {
	const t = w.trim();
	const rel = /^(\d*\.?\d+)?\s*\\(linewidth|textwidth|columnwidth|hsize)$/.exec(t);
	if (rel) return `${Math.min(100, Math.round(Number(rel[1] ?? 1) * 1000) / 10)}%`;
	if (/^\d*\.?\d+(cm|mm|in|pt|em|ex)$/.test(t)) return t;
	return null;
}

const ENUM_STYLES: Array<[RegExp, string]> = [
	[/\\alph\b/, 'lower-alpha'],
	[/\\Alph\b/, 'upper-alpha'],
	[/\\roman\b/, 'lower-roman'],
	[/\\Roman\b/, 'upper-roman'],
	[/\\arabic\b/, 'decimal']
];

/** list-style for an enumitem label=... option, or '' for the default. */
function listStyle(options: string, ctx: Ctx): string {
	const m = /label\s*=\s*(\{(?:[^{}]|\{[^{}]*\})*\}|[^,]*)/.exec(options);
	if (!m) return '';
	const label = m[1].replace(/^\{|\}$/g, '');
	for (const [re, style] of ENUM_STYLES) if (re.test(label)) return ` style="list-style-type:${style}"`;
	const text = renderInline(label, ctx).replace(/<[^>]*>/g, '');
	if (!text.trim() || text.trim() === '•') return '';
	return /^[^"\\<>&;]{1,6}$/.test(text) ? ` style="list-style-type:&quot;${text} &quot;"` : '';
}

/** The inside of a formula as KaTeX takes it: without labels, and with `aligned` for `align`. */
export function displayTex(env: string, body: string): string {
	const inner = body.replace(/\\label\{[^}]*\}/g, '').replace(/\\(nonumber|notag)(?![a-zA-Z])/g, '');
	const as = ALIGNED_ENVS.has(env) ? 'aligned' : env.startsWith('alignat') ? 'alignedat' : /^(gather|multline)/.test(env) ? 'gathered' : '';
	return as ? `\\begin{${as}}${inner}\\end{${as}}` : inner;
}

function renderEnv(env: string, rawBody: string, ctx: Ctx): string {
	const [args, start] = readArgs(rawBody, 0, ENV_ARGS[env] ?? '');
	const body = rawBody.slice(start);
	if (DISPLAY_ENVS.has(env)) return `<div class="tp-display">${math(ctx, displayTex(env, rawBody), true)}</div>`;
	// Outside $…$ these are an error in LaTeX; shown as a formula all the same.
	if (MATH_ONLY.has(env)) return `<div class="tp-display">${math(ctx, `\\begin{${env}}${rawBody}\\end{${env}}`, true)}</div>`;
	if (env === 'itemize' || env === 'enumerate' || env === 'description') {
		const tag = env === 'enumerate' ? 'ol' : 'ul';
		const style = env === 'description' ? '' : listStyle(args[0], ctx);
		const items = splitItems(body).map(({ label, text }) => {
			const content = renderBlocks(text, ctx).replace(/^<p>([\s\S]*?)<\/p>/, '$1');
			if (env === 'description') return `<li>${label ? `<strong>${renderInline(label, ctx)}</strong> ` : ''}${content}</li>`;
			return label ? `<li class="tp-custom"><span class="tp-label">${renderInline(label, ctx)}</span> ${content}</li>` : `<li>${content}</li>`;
		});
		return `<${tag} class="tp-${env}"${style}>${items.join('')}</${tag}>`;
	}
	if (env === 'abstract') return `<div class="tp-abstract"><strong>Abstract.</strong> ${renderBlocks(body, ctx)}</div>`;
	if (env === 'quote' || env === 'quotation' || env === 'verse') return `<blockquote>${renderBlocks(body, ctx)}</blockquote>`;
	if (env === 'center' || env === 'Center') return `<div class="tp-center">${renderBlocks(body, ctx)}</div>`;
	if (env === 'flushright' || env === 'FlushRight' || env === 'raggedleft') return `<div class="tp-right">${renderBlocks(body, ctx)}</div>`;
	if (env === 'flushleft' || env === 'FlushLeft' || env === 'RaggedRight' || env === 'raggedright') return `<div class="tp-left">${renderBlocks(body, ctx)}</div>`;
	if (env === 'verbatim' || env === 'verbatim*' || env === 'lstlisting' || env === 'minted' || env === 'Verbatim' || env === 'comment') {
		return env === 'comment' ? '' : `<pre class="tp-verbatim">${escapeHtml(body.replace(/^[ \t]*\n/, ''))}</pre>`;
	}
	if (env === 'figure' || env === 'figure*' || env === 'table' || env === 'table*' || env === 'wrapfigure' || env === 'wraptable' || env === 'subfigure' || env === 'subtable') {
		let inner = body;
		let caption = '';
		const cap = /\\caption\*?\s*(\[[^\]]*\])?\s*\{/.exec(inner);
		if (cap) {
			const [text, after] = readGroup(inner, cap.index + cap[0].length - 1);
			caption = text;
			inner = inner.slice(0, cap.index) + inner.slice(after);
		}
		const width = env.startsWith('sub') ? cssWidth(args[1]) : null;
		return `<figure class="tp-figure${width ? ' tp-sub' : ''}"${width ? ` style="width:${width}"` : ''}>${renderBlocks(inner, ctx)}${caption ? `<figcaption>${renderInline(caption, ctx)}</figcaption>` : ''}</figure>`;
	}
	if (env === 'tabular' || env === 'tabular*' || env === 'tabularx' || env === 'tabulary' || env === 'longtable' || env === 'array') {
		const spec = env === 'tabular*' || env === 'tabularx' || env === 'tabulary' ? args[env === 'tabular*' ? 2 : 1] : args[1];
		return renderTable(spec, body, ctx);
	}
	if (env === 'multicols' || env === 'multicols*') {
		const n = Math.max(1, Math.min(6, Number.parseInt(args[0], 10) || 2));
		return `<div class="tp-cols" style="columns:14em ${n}">${renderBlocks(body, ctx)}</div>`;
	}
	if (env === 'minipage') {
		const w = cssWidth(args[1]);
		return `<div class="tp-minipage"${w ? ` style="width:${w}"` : ''}>${renderBlocks(body, ctx)}</div>`;
	}
	if (PICTURES.has(env)) return `<div class="tp-figbox tp-pic">${env} picture (drawn in the PDF)</div>`;
	if (BOXES.has(env)) {
		const title = /title\s*=\s*(\{(?:[^{}]|\{[^{}]*\})*\}|[^,\]]*)/.exec(args[0] || '')?.[1]?.replace(/^\{|\}$/g, '');
		return `<div class="tp-box">${title ? `<div class="tp-box-title">${renderInline(title, ctx)}</div>` : ''}${renderBlocks(body, ctx)}</div>`;
	}
	if (env === 'proof') {
		const [opt, after] = readOptional(rawBody, 0);
		return `<div class="tp-proof"><em>${opt ? renderInline(opt, ctx) : 'Proof'}.</em> ${renderBlocks(rawBody.slice(after), ctx).replace(/^<p>([\s\S]*?)<\/p>/, '$1')}<span class="tp-qed">∎</span></div>`;
	}
	const starred = env.endsWith('*');
	const thm = ctx.defs.theorems.get(env) ?? DEFAULT_THEOREMS[env.replace(/\*$/, '')];
	if (thm) {
		const [opt, after] = readOptional(rawBody, 0);
		let num = '';
		if (!starred) {
			const n = (ctx.counters.get(thm) ?? 0) + 1;
			ctx.counters.set(thm, n);
			num = ` ${n}`;
		}
		return `<div class="tp-thm"><strong>${escapeHtml(thm)}${num}${opt ? ` (${renderInline(opt, ctx)})` : ''}.</strong> ${renderBlocks(rawBody.slice(after), ctx).replace(/^<p>([\s\S]*?)<\/p>/, '$1')}</div>`;
	}
	if (env === 'thebibliography') {
		const items = splitItems(body);
		return `<section class="tp-refs"><h2>References</h2><ol>${items.map((it) => `<li>${renderInline(it.text, ctx)}</li>`).join('')}</ol></section>`;
	}
	// Unknown environment (document-level wrappers like RaggedRight, custom ones): render its body.
	return `<div class="tp-env">${renderBlocks(body, ctx)}</div>`;
}

/** Splits a list body at its own \item (not those of nested lists). */
function splitItems(body: string): Array<{ label: string; text: string }> {
	const cuts: number[] = [];
	let depth = 0;
	for (const m of body.matchAll(/\\(begin|end)\s*\{[^}]*\}|\\(?:item|bibitem)(?![a-zA-Z])/g)) {
		if (m[1] === 'begin') depth++;
		else if (m[1] === 'end') depth--;
		else if (depth === 0) cuts.push(m.index);
	}
	return cuts.map((at, k) => {
		let text = body.slice(at, cuts[k + 1] ?? body.length).replace(/^\\(item|bibitem)/, '');
		const isBib = /^\\bibitem/.test(body.slice(at, at + 9));
		let label = '';
		const [opt, after] = readOptional(text, 0);
		if (after > 0) {
			label = opt;
			text = text.slice(after);
		}
		if (isBib) text = text.replace(/^\s*\{[^}]*\}/, '');
		return { label, text: text.trim() };
	});
}

interface Col {
	align: 'l' | 'c' | 'r';
	bl: boolean;
	br: boolean;
}

/** Column alignment and vertical rules from a tabular spec like {@{}l|c|p{3cm}|r@{}}. */
export function parseColumnSpec(spec: string): Col[] {
	let s = spec;
	for (let k = 0; k < 4 && /\*\{\d+\}/.test(s); k++) {
		s = s.replace(/\*\{(\d+)\}\{((?:[^{}]|\{[^{}]*\})*)\}/g, (_, n: string, x: string) => x.repeat(Math.min(30, Number(n))));
	}
	const cols: Col[] = [];
	let leftBar = false;
	let i = 0;
	while (i < s.length) {
		const c = s[i];
		if (c === '|') {
			if (cols.length) cols[cols.length - 1].br = true;
			else leftBar = true;
			i++;
		} else if ('@!><'.includes(c)) {
			i = readArgGroup(s, i + 1)[1];
		} else if ('lcrLCRXS'.includes(c) || 'pmbw'.includes(c)) {
			const align = c === 'c' || c === 'C' || c === 'S' ? 'c' : c === 'r' || c === 'R' ? 'r' : 'l';
			cols.push({ align, bl: leftBar && cols.length === 0, br: false });
			i++;
			if ('pmbw'.includes(c)) i = readArgGroup(s, i)[1];
			if (c === 'w') i = readArgGroup(s, i)[1];
		} else i++;
	}
	return cols;
}

/** Splits on a separator at brace depth 0 and outside inline math. */
function splitTop(s: string, sep: RegExp): string[] {
	const parts: string[] = [];
	let depth = 0;
	let inMath = false;
	let last = 0;
	for (let i = 0; i < s.length; i++) {
		const c = s[i];
		if (c === '\\') {
			if (depth === 0 && !inMath) {
				const m = sep.exec(s.slice(i, i + 3));
				if (m && m.index === 0) {
					parts.push(s.slice(last, i));
					i += m[0].length - 1;
					last = i + 1;
					continue;
				}
			}
			i++;
			continue;
		}
		if (c === '$') inMath = !inMath;
		else if (c === '{') depth++;
		else if (c === '}') depth--;
		else if (depth === 0 && !inMath && sep.source === '&' && c === '&') {
			parts.push(s.slice(last, i));
			last = i + 1;
		}
	}
	parts.push(s.slice(last));
	return parts;
}

const RULE = /^\s*\\(hline|toprule|midrule|bottomrule|cline\s*\{[^}]*\}|cmidrule\s*(\([^)]*\))?\s*\{[^}]*\}|addlinespace(\[[^\]]*\])?|specialrule\s*\{[^}]*\}\{[^}]*\}\{[^}]*\})/;

function renderTable(spec: string, body: string, ctx: Ctx): string {
	const cols = parseColumnSpec(spec);
	const rows: Array<{ cells: string[]; top: boolean; bottom: boolean }> = [];
	for (let raw of splitTop(body, /\\\\/)) {
		raw = raw.replace(/^\*?\s*\[[^\]]*\]/, '').replace(/^\*/, '');
		let top = false;
		let m: RegExpExecArray | null;
		while ((m = RULE.exec(raw))) {
			if (!/^\s*\\(cline|cmidrule|addlinespace)/.test(m[0])) top = true;
			raw = raw.slice(m[0].length);
		}
		raw = raw.replace(/\\(endhead|endfirsthead|endfoot|endlastfoot)(?![a-zA-Z])/g, '');
		if (!raw.trim()) {
			if (top && rows.length) rows[rows.length - 1].bottom = true;
			continue;
		}
		rows.push({ cells: splitTop(raw, /&/), top, bottom: false });
	}
	const cls = (col: Col | undefined, extra = '') => {
		const c = [`tp-${col?.align ?? 'l'}`];
		if (col?.bl) c.push('tp-bl');
		if (col?.br) c.push('tp-br');
		if (extra) c.push(extra);
		return c.join(' ');
	};
	const html = rows
		.map((row) => {
			let colIdx = 0;
			const tds = row.cells.map((cell) => {
				const mc = /^\s*\\multicolumn\s*\{(\d+)\}\s*\{((?:[^{}]|\{[^{}]*\})*)\}\s*\{/.exec(cell);
				if (mc) {
					const span = Math.max(1, Math.min(50, Number(mc[1])));
					const [text] = readGroup(cell, mc[0].length - 1);
					const col = parseColumnSpec(mc[2])[0];
					colIdx += span;
					return `<td colspan="${span}" class="${cls(col)}">${renderInline(text.trim(), ctx)}</td>`;
				}
				const col = cols[colIdx++];
				const mr = /^\s*\\multirow\s*\{[^}]*\}\s*\{[^}]*\}\s*\{/.exec(cell);
				const text = mr ? readGroup(cell, mr[0].length - 1)[0] : cell;
				return `<td class="${cls(col)}">${renderInline(text.trim(), ctx)}</td>`;
			});
			const rc = [row.top ? 'tp-hl' : '', row.bottom ? 'tp-hlb' : ''].filter(Boolean).join(' ');
			return `<tr${rc ? ` class="${rc}"` : ''}>${tds.join('')}</tr>`;
		})
		.join('');
	return `<table class="tp-table">${html}</table>`;
}

const SIMPLE: Record<string, string> = {
	LaTeX: 'L<sup>A</sup>T<sub>E</sub>X',
	LaTeXe: 'L<sup>A</sup>T<sub>E</sub>X2ε',
	TeX: 'T<sub>E</sub>X',
	BibTeX: 'BibT<sub>E</sub>X',
	XeTeX: 'XeT<sub>E</sub>X',
	LuaTeX: 'LuaT<sub>E</sub>X',
	ldots: '…',
	dots: '…',
	textellipsis: '…',
	quad: '&emsp;',
	qquad: '&emsp;&emsp;',
	enspace: '&ensp;',
	enskip: '&ensp;',
	thinspace: '&thinsp;',
	negthinspace: '',
	newline: '<br>',
	linebreak: '<br>',
	par: '<br>',
	textbullet: '•',
	textendash: '–',
	textemdash: '—',
	textdegree: '°',
	textasciitilde: '~',
	textasciicircum: '^',
	textunderscore: '_',
	textless: '&lt;',
	textgreater: '&gt;',
	textbar: '|',
	textbackslash: '\\',
	textregistered: '®',
	texttrademark: '™',
	textquoteleft: '‘',
	textquoteright: '’',
	textquotedblleft: '“',
	textquotedblright: '”',
	guillemotleft: '«',
	guillemotright: '»',
	textperiodcentered: '·',
	textpm: '±',
	textmu: 'µ',
	texttimes: '×',
	textdagger: '†',
	textdaggerdbl: '‡',
	dag: '†',
	ddag: '‡',
	S: '§',
	P: '¶',
	copyright: '©',
	pounds: '£',
	euro: '€',
	checkmark: '✓',
	ss: 'ß',
	ae: 'æ',
	AE: 'Æ',
	oe: 'œ',
	OE: 'Œ',
	o: 'ø',
	O: 'Ø',
	aa: 'å',
	AA: 'Å',
	l: 'ł',
	L: 'Ł',
	i: 'ı',
	slash: '/'
};

/** Commands that print nothing (layout, spacing, setup); their arguments are consumed. */
const DROP: Record<string, string> = {
	noindent: '', indent: '', centering: '', raggedright: '', raggedleft: '', RaggedRight: '', RaggedLeft: '', Centering: '', justifying: '', nobreak: '', strut: '', relax: '', protect: '', selectfont: '', normalfont: '', rmfamily: '', upshape: '', mdseries: '', normalsize: '',
	hfill: '', vfill: '', hrulefill: '', dotfill: '', smallskip: '', medskip: '', bigskip: '', smallbreak: '', medbreak: '', bigbreak: '', nopagebreak: '', allowbreak: '', break: '', null: '', newpage: '', clearpage: '', cleardoublepage: '', pagebreak: '', columnbreak: '', hline: '', tableofcontents: '', listoffigures: '', listoftables: '', appendix: '', frontmatter: '', mainmatter: '', backmatter: '', onecolumn: '', twocolumn: 'o', sloppy: '', fussy: '', vskip: '', hskip: '', item: 'o', footnotesep: '', printindex: '', makeindex: '', index: 'g', nocite: 'g', bibliography: 'g', printbibliography: 'o',
	vspace: 'g', hspace: 'g', setlength: 'gg', addtolength: 'gg', setcounter: 'gg', addtocounter: 'gg', stepcounter: 'g', refstepcounter: 'g', label: 'g', pagestyle: 'g', thispagestyle: 'g', pagenumbering: 'g', usepackage: 'og', RequirePackage: 'og', documentclass: 'og', usetikzlibrary: 'g', usepgfplotslibrary: 'g', tcbuselibrary: 'g', geometry: 'g', newgeometry: 'g', setlist: 'og', hypersetup: 'g', graphicspath: 'g', bibliographystyle: 'g', addbibresource: 'og', pgfplotsset: 'g', tikzset: 'g', sisetup: 'g', captionsetup: 'og', lstset: 'g', setminted: 'og', titleformat: 'gogggg', titlespacing: 'ggggo', fontsize: 'gg', linespread: 'g', enlargethispage: 'g', setmainfont: 'og', setsansfont: 'og', setmonofont: 'og', input: 'g', include: 'g', includeonly: 'g', newcounter: 'go', addvspace: 'g', phantom: 'g', hphantom: 'g', vphantom: 'g', titlelabel: 'g', newlength: 'g', settowidth: 'gg', AtBeginDocument: 'g', pretitle: 'g', posttitle: 'g', MakeOuterQuote: 'g', tcbset: 'g', colorlet: 'gg', crefname: 'ggg', Crefname: 'ggg', counterwithin: 'gg', numberwithin: 'gg', theoremstyle: 'g', allowdisplaybreaks: 'o', DeclareUnicodeCharacter: 'gg'
};

const SIZES: Record<string, string> = { tiny: '0.6', scriptsize: '0.7', footnotesize: '0.8', small: '0.9', large: '1.2', Large: '1.44', LARGE: '1.73', huge: '2.07', Huge: '2.49' };

/** Declarations that style the rest of the current group. */
const SWITCH: Record<string, [string, string]> = {
	bfseries: ['<strong>', '</strong>'],
	bf: ['<strong>', '</strong>'],
	itshape: ['<em>', '</em>'],
	it: ['<em>', '</em>'],
	em: ['<em>', '</em>'],
	slshape: ['<em>', '</em>'],
	sl: ['<em>', '</em>'],
	ttfamily: ['<span class="tp-tt">', '</span>'],
	tt: ['<span class="tp-tt">', '</span>'],
	scshape: ['<span class="tp-sc">', '</span>'],
	sc: ['<span class="tp-sc">', '</span>'],
	sffamily: ['<span class="tp-sf">', '</span>'],
	sf: ['<span class="tp-sf">', '</span>']
};

const WRAP: Record<string, [string, string]> = {
	textbf: ['<strong>', '</strong>'],
	textit: ['<em>', '</em>'],
	emph: ['<em>', '</em>'],
	textsl: ['<em>', '</em>'],
	textup: ['', ''],
	textmd: ['', ''],
	textnormal: ['', ''],
	underline: ['<u>', '</u>'],
	uline: ['<u>', '</u>'],
	sout: ['<s>', '</s>'],
	st: ['<s>', '</s>'],
	hl: ['<mark>', '</mark>'],
	texttt: ['<span class="tp-tt">', '</span>'],
	textsc: ['<span class="tp-sc">', '</span>'],
	textsf: ['<span class="tp-sf">', '</span>'],
	textsuperscript: ['<sup>', '</sup>'],
	textsubscript: ['<sub>', '</sub>'],
	enquote: ['“', '”'],
	mbox: ['', ''],
	hbox: ['', ''],
	text: ['', ''],
	textrm: ['', ''],
	MakeUppercase: ['<span class="tp-upper">', '</span>'],
	MakeLowercase: ['<span class="tp-lower">', '</span>'],
	uppercase: ['<span class="tp-upper">', '</span>'],
	fbox: ['<span class="tp-fbox">', '</span>'],
	boxed: ['<span class="tp-fbox">', '</span>'],
	centerline: ['<span class="tp-centerline">', '</span>'],
	caption: ['<span class="tp-caption">', '</span>'],
	title: ['', ''],
	section: ['<strong>', '</strong>']
};

const ACCENTS: Record<string, string> = { "'": '\u0301', '`': '\u0300', '^': '\u0302', '"': '\u0308', '~': '\u0303', '=': '\u0304', '.': '\u0307', u: '\u0306', v: '\u030C', H: '\u030B', c: '\u0327', r: '\u030A', d: '\u0323', b: '\u0331', k: '\u0328' };

const UNITS: Record<string, string> = {
	meter: 'm', metre: 'm', m: 'm', second: 's', s: 's', gram: 'g', g: 'g', kilogram: 'kg', kg: 'kg', hertz: 'Hz', Hz: 'Hz', watt: 'W', W: 'W', volt: 'V', V: 'V', ampere: 'A', A: 'A', ohm: 'Ω', kelvin: 'K', K: 'K', joule: 'J', J: 'J', newton: 'N', N: 'N', pascal: 'Pa', Pa: 'Pa', decibel: 'dB', dB: 'dB', percent: '%', mole: 'mol', mol: 'mol', celsius: '°C', degreeCelsius: '°C', degree: '°', coulomb: 'C', farad: 'F', henry: 'H', tesla: 'T', liter: 'L', litre: 'L', bit: 'bit', byte: 'B', electronvolt: 'eV', eV: 'eV', radian: 'rad', minute: 'min', hour: 'h', day: 'd', candela: 'cd', lumen: 'lm', lux: 'lx', becquerel: 'Bq', siemens: 'S', weber: 'Wb', angstrom: 'Å',
	kilo: 'k', mega: 'M', giga: 'G', tera: 'T', milli: 'm', micro: 'µ', nano: 'n', pico: 'p', femto: 'f', centi: 'c', deci: 'd',
	km: 'km', cm: 'cm', mm: 'mm', um: 'µm', nm: 'nm', pm: 'pm', ms: 'ms', us: 'µs', ns: 'ns', ps: 'ps', fs: 'fs', kHz: 'kHz', MHz: 'MHz', GHz: 'GHz', THz: 'THz', mW: 'mW', uW: 'µW', kW: 'kW', MW: 'MW', mV: 'mV', kV: 'kV', mA: 'mA', uA: 'µA', dBm: 'dBm', kJ: 'kJ', mJ: 'mJ', meV: 'meV', keV: 'keV', MeV: 'MeV', GeV: 'GeV', kohm: 'kΩ', Mohm: 'MΩ'
};

/** siunitx unit text: \kilo\meter\per\second -> km/s, \squared -> ². */
function unitText(u: string): string {
	let out = '';
	for (const m of u.matchAll(/\\([a-zA-Z]+)|([^\\\s{}]+)/g)) {
		if (m[2]) out += m[2];
		else if (m[1] === 'per') out += '/';
		else if (m[1] === 'squared') out += '²';
		else if (m[1] === 'cubed') out += '³';
		else if (m[1] === 'cdot') out += '·';
		else out += UNITS[m[1]] ?? m[1];
	}
	return escapeHtml(out);
}

function numText(n: string): string {
	return escapeHtml(n.trim().replace(/e([+-]?\d+)/i, ' × 10^$1')).replace(/\^([+-]?\d+)/, '<sup>$1</sup>');
}

/** A {style} attribute for a color argument, or '' when the color isn't understood. */
function colorStyle(prop: 'color' | 'background', spec: string, ctx: Ctx): string {
	const css = cssColor(spec, ctx.defs.colors);
	return css ? ` style="${prop}:${css}"` : '';
}

/** Inline text: math, formatting commands, special characters. Output is escaped HTML. */
export function renderInline(src: string, ctx: Ctx): string {
	let out = '';
	let i = 0;
	while (i < src.length) {
		const c = src[i];
		if (c === '$' || src.startsWith('\\(', i)) {
			const dollar = c === '$';
			const start = i + (dollar ? 1 : 2);
			const stop = dollar ? closeDollar(src, start) : src.indexOf('\\)', start);
			const body = src.slice(start, stop < 0 ? undefined : stop);
			out += `<span class="tp-math">${math(ctx, body, false)}</span>`;
			i = stop < 0 ? src.length : stop + (dollar ? 1 : 2);
			continue;
		}
		if (c === '\\') {
			const next = src[i + 1] || '';
			if (next && '%&_#${}'.includes(next)) {
				out += escapeHtml(next);
				i += 2;
				continue;
			}
			if (next === '\\') {
				out += '<br>';
				i += 2;
				if (src[i] === '*') i++;
				i = readOptional(src, i)[1];
				continue;
			}
			if (next && ' ,;:!/-@>'.includes(next) || next === '\n') {
				out += next === ',' ? '&thinsp;' : next === ' ' || next === '\n' || next === ';' || next === ':' || next === '>' ? ' ' : '';
				i += 2;
				continue;
			}
			if (next && next in ACCENTS && !/[a-zA-Z]/.test(next)) {
				let j = i + 2;
				let base: string;
				if (src[j] === '{') {
					const [g, after] = readGroup(src, j);
					base = g.replace(/^\\([ij])$/, '$1'); // accents go on the dotless i/j, which print as i/j
					j = after;
				} else {
					base = src[j] ?? '';
					j++;
				}
				out += escapeHtml((base + ACCENTS[next]).normalize('NFC'));
				i = j;
				continue;
			}
			const m = /^\\([a-zA-Z]+)(\*?)\s*/.exec(src.slice(i, i + 60));
			if (!m) {
				i++;
				continue;
			}
			const name = m[1];
			let j = i + m[0].length;
			if (name.length === 1 && name in ACCENTS && src[j] === '{') {
				const [g, after] = readGroup(src, j);
				out += escapeHtml((g + ACCENTS[name]).normalize('NFC'));
				i = after;
				continue;
			}
			if (name in SIMPLE) {
				out += SIMPLE[name];
				i = j;
				continue;
			}
			if (name === 'today') {
				out += escapeHtml(new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }));
				i = j;
				continue;
			}
			if (name in SWITCH || name in SIZES || name === 'color') {
				let open: string;
				let close: string;
				if (name === 'color') {
					const [spec, after] = readArgGroup(src, readOptional(src, j)[1]);
					j = after;
					open = `<span${colorStyle('color', spec, ctx)}>`;
					close = '</span>';
				} else if (name in SIZES) {
					open = `<span style="font-size:${SIZES[name]}em">`;
					close = '</span>';
				} else [open, close] = SWITCH[name];
				const rest = renderInline(src.slice(j), ctx);
				if (rest.trim()) out += open + rest + close; // no empty style spans (e.g. {\small} before a table)
				break;
			}
			if (name in WRAP) {
				j = readOptional(src, j)[1];
				const [inner, after] = readArgGroup(src, j);
				out += WRAP[name][0] + renderInline(inner, ctx) + WRAP[name][1];
				i = after;
				continue;
			}
			if (name === 'textcolor' || name === 'colorbox') {
				const [[, spec, text], after] = readArgs(src, j, 'ogg');
				out += name === 'textcolor' ? `<span${colorStyle('color', spec, ctx)}>${renderInline(text, ctx)}</span>` : `<span class="tp-colorbox"${colorStyle('background', spec, ctx)}>${renderInline(text, ctx)}</span>`;
				i = after;
				continue;
			}
			if (name === 'fcolorbox') {
				const [[, frame, bg, text], after] = readArgs(src, j, 'oggg');
				const f = cssColor(frame, ctx.defs.colors);
				const b = cssColor(bg, ctx.defs.colors);
				const style = [f ? `border:1px solid ${f}` : '', b ? `background:${b}` : ''].filter(Boolean).join(';');
				out += `<span class="tp-colorbox"${style ? ` style="${style}"` : ''}>${renderInline(text, ctx)}</span>`;
				i = after;
				continue;
			}
			if (name === 'parbox' || name === 'makebox' || name === 'framebox' || name === 'raisebox' || name === 'resizebox' || name === 'scalebox') {
				const spec = { parbox: 'ooog', makebox: 'oo', framebox: 'oo', raisebox: 'goo', resizebox: 'gg', scalebox: 'go' }[name];
				const [a, after] = readArgs(src, j, spec);
				const [text, end] = readArgGroup(src, after);
				if (name === 'parbox') {
					// \linewidth, 0.95\textwidth, \dimexpr\linewidth-2\fboxsep\relax: a full-width bar.
					const full = /^\s*(\\dimexpr\s*)?(\d*\.?\d+)?\s*\\(linewidth|textwidth|columnwidth|hsize)/.exec(a[3]);
					const isFull = !!full && Number(full[2] ?? 1) >= 0.9;
					out += `<span class="tp-parbox${isFull ? ' tp-full' : ''}">${renderInline(text, ctx)}</span>`;
				} else out += name === 'framebox' ? `<span class="tp-fbox">${renderInline(text, ctx)}</span>` : renderInline(text, ctx);
				i = end;
				continue;
			}
			if (name === 'verb' || name === 'lstinline' || name === 'mintinline') {
				let k = i + 1 + name.length + (m[2] ? 1 : 0);
				if (name === 'lstinline') k = readOptional(src, k)[1];
				if (name === 'mintinline') k = readArgGroup(src, readOptional(src, k)[1])[1];
				const delim = src[k];
				const close = delim === '{' ? '}' : delim;
				const stop = delim ? src.indexOf(close, k + 1) : -1;
				out += `<code class="tp-tt">${escapeHtml(src.slice(k + 1, stop < 0 ? undefined : stop))}</code>`;
				i = stop < 0 ? src.length : stop + 1;
				continue;
			}
			if (name === 'url' || name === 'nolinkurl') {
				const [u, after] = readArgGroup(src, j);
				const safe = /^(https?:|mailto:)/i.test(u.trim()) ? escapeHtml(u.trim()) : '#';
				out += `<a href="${safe}" target="_blank" rel="noopener">${escapeHtml(u)}</a>`;
				i = after;
				continue;
			}
			if (name === 'href') {
				const [[u, t], after] = readArgs(src, j, 'gg');
				const safe = /^(https?:|mailto:)/i.test(u.trim()) ? escapeHtml(u.trim()) : '#';
				out += `<a href="${safe}" target="_blank" rel="noopener">${renderInline(t, ctx)}</a>`;
				i = after;
				continue;
			}
			if (/^(cite|citep|citet|parencite|textcite|autocite|footcite|citeauthor|citeyear|Cite|Textcite|Parencite)$/.test(name)) {
				const [[, , keys], after] = readArgs(src, j, 'oog');
				const nums = keys
					.split(',')
					.map((k) => k.trim())
					.filter(Boolean)
					.map((k) => {
						if (!ctx.citations.includes(k)) ctx.citations.push(k);
						return ctx.citations.indexOf(k) + 1;
					});
				out += `[${nums.join(', ')}]`;
				i = after;
				continue;
			}
			if (/^(ref|eqref|pageref|autoref|cref|Cref|nameref|vref)$/.test(name)) {
				const [, after] = readArgGroup(src, j);
				out += name === 'eqref' ? '(?)' : '?';
				i = after;
				continue;
			}
			if (name === 'footnote' || name === 'footnotetext' || name === 'marginpar' || name === 'thanks') {
				const [[, inner], after] = readArgs(src, j, 'og');
				out += `<span class="tp-footnote">(${renderInline(inner, ctx)})</span>`;
				i = after;
				continue;
			}
			if (name === 'includegraphics' || name === 'includesvg' || name === 'includepdf') {
				const [[, file], after] = readArgs(src, j, 'og');
				out += `<span class="tp-figbox">${escapeHtml(file || 'figure')}</span>`;
				i = after;
				continue;
			}
			if (name === 'ensuremath') {
				const [inner, after] = readArgGroup(src, j);
				out += `<span class="tp-math">${math(ctx, inner, false)}</span>`;
				i = after;
				continue;
			}
			if (name === 'SI' || name === 'qty' || name === 'si' || name === 'unit' || name === 'num' || name === 'ang' || name === 'SIrange' || name === 'qtyrange') {
				const spec = { SI: 'ogg', qty: 'ogg', si: 'og', unit: 'og', num: 'og', ang: 'og', SIrange: 'oggg', qtyrange: 'oggg' }[name];
				const [a, after] = readArgs(src, j, spec);
				if (name === 'SI' || name === 'qty') out += `${numText(a[1])}&thinsp;${unitText(a[2])}`;
				else if (name === 'SIrange' || name === 'qtyrange') out += `${numText(a[1])}–${numText(a[2])}&thinsp;${unitText(a[3])}`;
				else if (name === 'num') out += numText(a[1]);
				else if (name === 'ang') out += `${numText(a[1])}°`;
				else out += unitText(a[1]);
				i = after;
				continue;
			}
			if (name === 'rule') {
				const [[, w], after] = readArgs(src, j, 'ogg');
				out += cssWidth(w) === '100%' ? '<span class="tp-rule"></span>' : '';
				i = readArgGroup(src, after)[1];
				continue;
			}
			if (name === 'hrule') {
				out += '<span class="tp-rule"></span>';
				i = j;
				continue;
			}
			if (name === 'begin') {
				const [env, afterEnv] = readArgGroup(src, j);
				const stop = findEnd(src, env, afterEnv);
				out += renderEnv(env, src.slice(afterEnv, stop < 0 ? undefined : stop), ctx);
				i = stop < 0 ? src.length : stop + `\\end{${env}}`.length;
				continue;
			}
			if (name === 'end') {
				i = readArgGroup(src, j)[1];
				continue;
			}
			if (name in DROP) {
				const [, after] = readArgs(src, j, DROP[name]);
				i = after;
				continue;
			}
			// Unknown command: keep its argument text, drop the command.
			i = j;
			continue;
		}
		if (c === '{') {
			const [inner, after] = readGroup(src, i);
			out += renderInline(inner, ctx);
			i = after;
			continue;
		}
		if (c === '}') {
			i++;
			continue;
		}
		if (c === '~') {
			out += '&nbsp;';
			i++;
			continue;
		}
		if (src.startsWith('---', i)) {
			out += '—';
			i += 3;
			continue;
		}
		if (src.startsWith('--', i)) {
			out += '–';
			i += 2;
			continue;
		}
		if (src.startsWith('``', i)) {
			out += '“';
			i += 2;
			continue;
		}
		if (src.startsWith("''", i)) {
			out += '”';
			i += 2;
			continue;
		}
		if (c === '`') {
			out += '‘';
			i++;
			continue;
		}
		out += escapeHtml(c);
		i++;
	}
	return out.replace(/\s*\n\s*/g, ' ');
}

/** The first "file.tex:LINE: message" error in a TeX log, for jumping to that line. */
export function firstErrorLine(log: string): { line: number; message: string } | null {
	const m = /(?:^|\n)(?:\.\/)?[^\n:]*\.tex:(\d+): ([^\n]*)/.exec(log);
	if (m) return { line: Number(m[1]), message: m[2].trim() };
	const bang = /(?:^|\n)! ([^\n]*)[\s\S]*?\nl\.(\d+)/.exec(log);
	return bang ? { line: Number(bang[2]), message: bang[1].trim() } : null;
}

export const STARTER = String.raw`\documentclass{article}
\usepackage{amsmath}

\title{Untitled}
\author{Ryan Peckham}
\date{\today}

\begin{document}
\maketitle

\section{Introduction}
Write here. Inline math like $e^{i\pi} + 1 = 0$, or a display:
\begin{equation}
  \int_0^\infty e^{-x^2}\,dx = \frac{\sqrt{\pi}}{2}
\end{equation}

\begin{itemize}
  \item The preview updates as you type.
  \item \textbf{Build PDF} (Ctrl+Enter) makes the real PDF on the rig.
\end{itemize}

\end{document}
`;
