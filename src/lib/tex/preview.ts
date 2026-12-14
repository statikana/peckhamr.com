/**
 * A fast, approximate LaTeX preview for the /tex editor: turns a document into HTML as you
 * type. Math goes through a callback (KaTeX in the browser); structure (title, sections,
 * lists, emphasis, links, citations, simple tables, figure placeholders) is rendered here.
 * It is not a TeX engine: the real PDF comes from the rig runner. Unknown commands keep their
 * argument text and drop the command, so the preview degrades instead of breaking.
 */

export type RenderMath = (tex: string, display: boolean) => string;

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
export function escapeHtml(s: string): string {
	return s.replace(/[&<>"]/g, (c) => ESC[c]);
}

/** Removes % comments (not \%). */
export function stripComments(src: string): string {
	return src
		.split('\n')
		.map((line) => {
			for (let i = 0; i < line.length; i++) {
				if (line[i] === '\\') {
					i++;
					continue;
				}
				if (line[i] === '%') return line.slice(0, i);
			}
			return line;
		})
		.join('\n');
}

/** Reads a {...} group starting at `i` (which must be '{'). Returns [content, index after '}']. */
export function readGroup(s: string, i: number): [string, number] {
	if (s[i] !== '{') return ['', i];
	let depth = 0;
	for (let j = i; j < s.length; j++) {
		const c = s[j];
		if (c === '\\') {
			j++;
			continue;
		}
		if (c === '{') depth++;
		else if (c === '}') {
			depth--;
			if (depth === 0) return [s.slice(i + 1, j), j + 1];
		}
	}
	return [s.slice(i + 1), s.length];
}

function readOptional(s: string, i: number): [string, number] {
	if (s[i] !== '[') return ['', i];
	const end = s.indexOf(']', i);
	return end < 0 ? ['', i] : [s.slice(i + 1, end), end + 1];
}

const DISPLAY_ENVS = new Set(['equation', 'equation*', 'align', 'align*', 'gather', 'gather*', 'multline', 'multline*', 'displaymath', 'eqnarray', 'eqnarray*', 'flalign', 'flalign*']);
const ALIGNED_ENVS = new Set(['align', 'align*', 'flalign', 'flalign*', 'eqnarray', 'eqnarray*']);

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

export function texToPreviewHtml(source: string, renderMath: RenderMath): PreviewResult {
	let src = stripComments(source.replace(/\r\n/g, '\n'));
	const meta: Meta = { title: '', author: '', date: '' };
	for (const k of ['title', 'author', 'date'] as const) {
		const at = src.search(new RegExp(`\\\\${k}\\s*\\{`));
		if (at >= 0) meta[k] = readGroup(src, src.indexOf('{', at))[0];
	}
	const begin = src.indexOf('\\begin{document}');
	const end = src.lastIndexOf('\\end{document}');
	if (begin >= 0) src = src.slice(begin + '\\begin{document}'.length, end > begin ? end : undefined);

	const citations: string[] = [];
	const ctx = { renderMath, meta, citations };
	const html = renderBlocks(src, ctx);
	return { html, citations };
}

interface Ctx {
	renderMath: RenderMath;
	meta: Meta;
	citations: string[];
}

/** Splits into paragraphs and block constructs (sections, display math, lists, tables). */
function renderBlocks(src: string, ctx: Ctx): string {
	const out: string[] = [];
	let para = '';
	const flush = () => {
		const t = para.trim();
		if (t) out.push(`<p>${renderInline(t, ctx)}</p>`);
		para = '';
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
			out.push(`<div class="tp-display">${ctx.renderMath(body, true)}</div>`);
			i = stop < 0 ? src.length : stop + 2;
			continue;
		}
		if (src[i] === '\\') {
			const m = /^\\([a-zA-Z]+\*?)/.exec(src.slice(i, i + 40));
			const name = m?.[1] || '';
			if (name === 'maketitle') {
				flush();
				const { title, author, date } = ctx.meta;
				out.push(
					`<header class="tp-title">${title ? `<h1>${renderInline(title, ctx)}</h1>` : ''}${author ? `<p class="tp-author">${renderInline(author.replace(/\\and/g, ', '), ctx)}</p>` : ''}${date ? `<p class="tp-date">${renderInline(date.replace(/\\today/g, new Date().toLocaleDateString()), ctx)}</p>` : ''}</header>`
				);
				i += m![0].length;
				continue;
			}
			const level = { section: 2, 'section*': 2, subsection: 3, 'subsection*': 3, subsubsection: 4, 'subsubsection*': 4, paragraph: 5, 'paragraph*': 5, chapter: 2, 'chapter*': 2 }[name];
			if (level) {
				flush();
				let j = i + m![0].length;
				j = readOptional(src, j)[1];
				const [title, after] = readGroup(src, src.indexOf('{', j) === j ? j : j);
				out.push(`<h${level}>${renderInline(title, ctx)}</h${level}>`);
				i = after;
				continue;
			}
			if (name === 'begin') {
				const [env, afterEnv] = readGroup(src, i + 6);
				const close = `\\end{${env}}`;
				const stop = findEnd(src, env, afterEnv);
				const body = src.slice(afterEnv, stop < 0 ? undefined : stop);
				const next = stop < 0 ? src.length : stop + close.length;
				const block = renderEnv(env, body, ctx);
				if (block !== null) {
					flush();
					out.push(block);
					i = next;
					continue;
				}
			}
		}
		para += src[i];
		i++;
	}
	flush();
	if (ctx.citations.length && !out.some((b) => b.includes('tp-refs'))) {
		out.push(`<section class="tp-refs"><h2>References</h2><ol>${ctx.citations.map((c) => `<li>${escapeHtml(c)}</li>`).join('')}</ol></section>`);
	}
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

function renderEnv(env: string, body: string, ctx: Ctx): string | null {
	if (DISPLAY_ENVS.has(env)) {
		const inner = body.replace(/\\label\{[^}]*\}/g, '').replace(/\\nonumber|\\notag/g, '');
		const tex = ALIGNED_ENVS.has(env) ? `\\begin{aligned}${inner.replace(/&=/g, '&=')}\\end{aligned}` : env.startsWith('gather') ? `\\begin{gathered}${inner}\\end{gathered}` : inner;
		return `<div class="tp-display">${ctx.renderMath(tex, true)}</div>`;
	}
	if (env === 'itemize' || env === 'enumerate' || env === 'description') {
		const tag = env === 'enumerate' ? 'ol' : 'ul';
		const items = splitItems(body).map(({ label, text }) => {
			const content = renderBlocks(text, { ...ctx, citations: ctx.citations }).replace(/^<p>|<\/p>$/g, '');
			return env === 'description' && label ? `<li><strong>${renderInline(label, ctx)}</strong> ${content}</li>` : `<li>${content}</li>`;
		});
		return `<${tag} class="tp-${env}">${items.join('')}</${tag}>`;
	}
	if (env === 'abstract') return `<div class="tp-abstract"><strong>Abstract.</strong> ${renderBlocks(body, ctx)}</div>`;
	if (env === 'quote' || env === 'quotation') return `<blockquote>${renderBlocks(body, ctx)}</blockquote>`;
	if (env === 'center') return `<div class="tp-center">${renderBlocks(body, ctx)}</div>`;
	if (env === 'verbatim' || env === 'lstlisting' || env === 'minted') return `<pre class="tp-verbatim">${escapeHtml(body.replace(/^\n/, ''))}</pre>`;
	if (env === 'figure' || env === 'figure*' || env === 'table' || env === 'table*') {
		const cap = /\\caption\{/.exec(body);
		const caption = cap ? readGroup(body, cap.index + cap[0].length - 1)[0] : '';
		const inner = body.replace(/\\caption\{[^}]*\}/, '').replace(/\\(centering|label\{[^}]*\})/g, '');
		return `<figure class="tp-figure">${renderBlocks(inner, ctx)}${caption ? `<figcaption>${renderInline(caption, ctx)}</figcaption>` : ''}</figure>`;
	}
	if (env === 'tabular' || env === 'tabular*' || env === 'tabularx' || env === 'array') {
		const content = body.replace(/^\s*(\{[^}]*\}\s*)+/, ''); // column spec
		const rows = content
			.split(/\\\\/)
			.map((r) => r.replace(/\\(hline|toprule|midrule|bottomrule|cline\{[^}]*\})/g, '').trim())
			.filter(Boolean);
		return `<table class="tp-table">${rows.map((r) => `<tr>${r.split(/(?<!\\)&/).map((c) => `<td>${renderInline(c.trim(), ctx)}</td>`).join('')}</tr>`).join('')}</table>`;
	}
	if (env === 'thebibliography') {
		const items = splitItems(body.replace(/^\s*\{[^}]*\}/, ''));
		return `<section class="tp-refs"><h2>References</h2><ol>${items.map((it) => `<li>${renderInline(it.text, ctx)}</li>`).join('')}</ol></section>`;
	}
	return null; // unknown environment: render its body as ordinary text
}

function splitItems(body: string): Array<{ label: string; text: string }> {
	const parts = body.split(/\\(?:item|bibitem)\b/).slice(1);
	return parts.map((p) => {
		let label = '';
		let text = p;
		const opt = /^\s*\[([^\]]*)\]/.exec(text);
		if (opt) {
			label = opt[1];
			text = text.slice(opt[0].length);
		}
		const key = /^\s*\{([^}]*)\}/.exec(text); // \bibitem{key}
		if (key && body.includes('\\bibitem')) text = text.slice(key[0].length);
		return { label, text: text.trim() };
	});
}

const SIMPLE: Record<string, string> = {
	LaTeX: 'L<sup>A</sup>T<sub>E</sub>X',
	TeX: 'T<sub>E</sub>X',
	ldots: '…',
	dots: '…',
	today: '',
	quad: '&emsp;',
	qquad: '&emsp;&emsp;',
	newline: '<br>',
	par: '<br>',
	noindent: '',
	centering: '',
	hfill: '',
	vfill: '',
	medskip: '',
	bigskip: '',
	smallskip: '',
	newpage: '',
	clearpage: '',
	tableofcontents: '',
	S: '§',
	copyright: '©',
	textbackslash: '\\'
};

const WRAP: Record<string, [string, string]> = {
	textbf: ['<strong>', '</strong>'],
	textit: ['<em>', '</em>'],
	emph: ['<em>', '</em>'],
	textsl: ['<em>', '</em>'],
	underline: ['<u>', '</u>'],
	texttt: ['<code>', '</code>'],
	textsc: ['<span class="tp-sc">', '</span>'],
	textsuperscript: ['<sup>', '</sup>'],
	textsubscript: ['<sub>', '</sub>'],
	mbox: ['', ''],
	text: ['', ''],
	textrm: ['', ''],
	textsf: ['', '']
};

/** Inline text: math, formatting commands, special characters. Output is escaped HTML. */
export function renderInline(src: string, ctx: Ctx): string {
	let out = '';
	let i = 0;
	while (i < src.length) {
		const c = src[i];
		if (c === '$' || src.startsWith('\\(', i)) {
			const closer = c === '$' ? '$' : '\\)';
			const start = i + (c === '$' ? 1 : 2);
			let stop = src.indexOf(closer, start);
			while (stop > 0 && src[stop - 1] === '\\') stop = src.indexOf(closer, stop + 1);
			const body = src.slice(start, stop < 0 ? undefined : stop);
			out += `<span class="tp-math">${ctx.renderMath(body, false)}</span>`;
			i = stop < 0 ? src.length : stop + closer.length;
			continue;
		}
		if (c === '\\') {
			const next = src[i + 1] || '';
			if ('%&_#${}'.includes(next) && next) {
				out += escapeHtml(next);
				i += 2;
				continue;
			}
			if (next === '\\') {
				out += '<br>';
				i += 2;
				continue;
			}
			if (next === ' ' || next === ',') {
				out += next === ',' ? '&thinsp;' : ' ';
				i += 2;
				continue;
			}
			const m = /^\\([a-zA-Z]+)\*?\s*/.exec(src.slice(i, i + 60));
			if (!m) {
				i++;
				continue;
			}
			const name = m[1];
			let j = i + m[0].length;
			if (name in SIMPLE) {
				out += SIMPLE[name];
				i = j;
				continue;
			}
			if (name in WRAP) {
				const [inner, after] = readGroup(src, j);
				out += WRAP[name][0] + renderInline(inner, ctx) + WRAP[name][1];
				i = after;
				continue;
			}
			if (name === 'url') {
				const [u, after] = readGroup(src, j);
				const safe = /^(https?:|mailto:)/i.test(u.trim()) ? escapeHtml(u.trim()) : '#';
				out += `<a href="${safe}" target="_blank" rel="noopener">${escapeHtml(u)}</a>`;
				i = after;
				continue;
			}
			if (name === 'href') {
				const [u, a1] = readGroup(src, j);
				const [t, a2] = readGroup(src, a1);
				const safe = /^(https?:|mailto:)/i.test(u.trim()) ? escapeHtml(u.trim()) : '#';
				out += `<a href="${safe}" target="_blank" rel="noopener">${renderInline(t, ctx)}</a>`;
				i = a2;
				continue;
			}
			if (name === 'cite' || name === 'citep' || name === 'citet') {
				j = readOptional(src, j)[1];
				const [keys, after] = readGroup(src, j);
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
			if (name === 'ref' || name === 'eqref' || name === 'pageref' || name === 'autoref' || name === 'cref') {
				const [, after] = readGroup(src, j);
				out += name === 'eqref' ? '(?)' : '?';
				i = after;
				continue;
			}
			if (name === 'footnote') {
				const [inner, after] = readGroup(src, j);
				out += `<span class="tp-footnote">(${renderInline(inner, ctx)})</span>`;
				i = after;
				continue;
			}
			if (name === 'includegraphics') {
				j = readOptional(src, j)[1];
				const [file, after] = readGroup(src, j);
				out += `<span class="tp-figbox">${escapeHtml(file || 'figure')}</span>`;
				i = after;
				continue;
			}
			if (['label', 'vspace', 'hspace', 'setlength', 'bibliographystyle', 'usepackage', 'thispagestyle', 'pagestyle'].includes(name)) {
				j = readOptional(src, j)[1];
				let after = readGroup(src, j)[1];
				if (name === 'setlength') after = readGroup(src, after)[1];
				i = after;
				continue;
			}
			if (name === 'bibliography' || name === 'printbibliography') {
				i = src[j] === '{' ? readGroup(src, j)[1] : j;
				continue;
			}
			// Unknown command: keep its argument text, drop the command.
			i = j;
			continue;
		}
		if (c === '{' || c === '}') {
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
