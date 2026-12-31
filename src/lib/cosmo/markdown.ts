/**
 * Markdown for Cosmo's file preview and for notes (MarkdownView.svelte): GitHub-style Markdown plus
 * $math$, Obsidian's callouts and ==marks==, and the [~] (in progress) and [!] (needs attention) task
 * markers the Homelab lists use. With `notes`, also [[links]] between notes and ![[embeds]].
 *
 * renderMarkdown's output is NOT safe to insert as is: files can come from anyone with an upload
 * link. MarkdownView always runs it through DOMPurify with SANITIZE.
 */
import { Marked, type TokenizerAndRendererExtension, type Tokens } from 'marked';
import { CITED, numbersIn } from '../search/cited.ts';

export function escapeHtml(s: string): string {
	return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function slug(text: string): string {
	return text
		.toLowerCase()
		.replace(/<[^>]*>/g, '')
		.replace(/&[a-z]+;|&#\d+;/g, '')
		.replace(/[^\p{L}\p{N}\s_-]/gu, '')
		.trim()
		.replace(/\s/g, '-');
}

/** Tags and attributes a rendered file may use. No forms, frames, scripts, styles or inline CSS. */
export const SANITIZE = {
	ALLOWED_TAGS: [
		'a', 'b', 'blockquote', 'br', 'code', 'del', 'details', 'div', 'em', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i',
		'img', 'kbd', 'li', 'mark', 'ol', 'p', 'pre', 's', 'span', 'strong', 'sub', 'summary', 'sup', 'table', 'tbody', 'td',
		'th', 'thead', 'tr', 'u', 'ul'
	],
	ALLOWED_ATTR: ['href', 'src', 'alt', 'title', 'class', 'id', 'align', 'colspan', 'rowspan', 'start', 'open', 'role', 'aria-label'],
	ALLOW_DATA_ATTR: false,
	/** Not URLs, so ALLOWED_URI_REGEXP doesn't apply to them. */
	ADD_URI_SAFE_ATTR: ['align', 'colspan', 'rowspan', 'start'],
	ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|#)/i
};
/** Classes and ids are only kept when this module made them, so a file can't borrow the site's own. */
export const OWN_NAME = /^(?:md-[\p{L}\p{N}_-]+|language-[\w+#.-]+)(?: md-[\w-]+)*$/u;

/** How a note's links and pictures turn into addresses. Null: it isn't published, so only its words show. */
export interface NoteLinks {
	link(target: string): string | null;
	image(target: string): string | null;
	/** [2] in an answer: the source it names. */
	cite?(n: number): string | null;
}
/** For notes and the blog: their own pages and pictures too. */
export const SANITIZE_NOTES = {
	...SANITIZE,
	ALLOWED_ATTR: [...SANITIZE.ALLOWED_ATTR, 'width'],
	ADD_URI_SAFE_ATTR: [...SANITIZE.ADD_URI_SAFE_ATTR, 'width'],
	ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|#|\/notes\/(?:api\?action=asset&path=|\?note=)|\/blog\/|\/work\/)/i
};

const CALLOUT = /^\[!([\w-]+)\]([-+]?)[ \t]*([^\n]*)\n?/;

const TASK: Record<string, { cls: string; label: string }> = {
	' ': { cls: 'md-todo', label: 'to do' },
	x: { cls: 'md-done', label: 'done' },
	'~': { cls: 'md-doing', label: 'in progress' },
	'!': { cls: 'md-flag', label: 'needs attention' }
};
const box = (mark: string) => {
	const t = TASK[mark.toLowerCase()] ?? TASK[' '];
	return `<span class="md-box ${t.cls}" role="img" aria-label="${t.label}"></span>`;
};

function build(notes?: NoteLinks): Marked {
	const seen = new Map<string, number>();
	const md = new Marked({ gfm: true });
	md.use({
		extensions: [
			{
				name: 'blockMath',
				level: 'block',
				start: (src: string) => src.match(/^\s{0,3}\$\$/m)?.index,
				tokenizer(src: string) {
					const m = /^\s{0,3}\$\$([\s\S]+?)\$\$[ \t]*(?:\n|$)/.exec(src);
					return m ? { type: 'blockMath', raw: m[0], text: m[1].trim() } : undefined;
				},
				renderer: (t) => `<div class="md-math md-display">${escapeHtml(t.text)}</div>\n`
			},
			{
				name: 'inlineMath',
				level: 'inline',
				start: (src: string) => src.indexOf('$'),
				tokenizer(src: string) {
					// Like Pandoc: no space just inside the $s and no digit after, so "$5 and $10" stays text.
					const m = /^\$\$([^\n]+?)\$\$/.exec(src) ?? /^\$(?![\s$])((?:\\.|[^\\$\n])*?(?:\\.|[^\s\\$]))\$(?!\d)/.exec(src)
						// A space before the closing one is fine when it can only be TeX: "$\vert x \vert $".
						?? /^\$(?![\s$])((?:\\.|[^\\$\n])*?\\[a-z]+(?:\\.|[^\\$\n])*?) \$(?!\d)/i.exec(src);
					return m ? { type: 'inlineMath', raw: m[0], text: m[1] } : undefined;
				},
				renderer: (t) => `<span class="md-math">${escapeHtml(t.text)}</span>`
			},
			{
				name: 'mark',
				level: 'inline',
				start: (src: string) => src.indexOf('=='),
				tokenizer(src: string) {
					const m = /^==(?=\S)([^\n]+?)(?<=\S)==/.exec(src);
					return m ? { type: 'mark', raw: m[0], tokens: this.lexer.inlineTokens(m[1]) } : undefined;
				},
				renderer(t) {
					return `<mark>${this.parser.parseInline(t.tokens ?? [])}</mark>`;
				}
			},
			...(notes ? [wikilink(notes)] : []),
			...(notes?.cite ? [citation(notes.cite)] : [])
		],
		renderer: {
			heading({ tokens, depth }: Tokens.Heading) {
				const html = this.parser.parseInline(tokens);
				const base = slug(html) || 'section';
				const n = seen.get(base) ?? 0;
				seen.set(base, n + 1);
				return `<h${depth} id="md-${base}${n ? `-${n}` : ''}">${html}</h${depth}>\n`;
			},
			link({ href, title, tokens }: Tokens.Link) {
				const inNote = notes && !/^(?:[a-z][a-z\d+.-]*:|#|\/\/)/i.test(href) ? notes.link(decoded(href)) : null;
				const to = inNote ?? (href.startsWith('#') ? `#md-${href.slice(1)}` : href);
				return `<a href="${escapeHtml(to)}"${title ? ` title="${escapeHtml(title)}"` : ''}>${this.parser.parseInline(tokens)}</a>`;
			},
			image({ href, title, text }: Tokens.Image) {
				const own = notes && !/^https?:/i.test(href) ? notes.image(href) : null;
				if (own) return `<img src="${escapeHtml(own)}" alt="${escapeHtml(text)}">`;
				// Relative paths point at files next to the original document, which a preview can't find.
				if (!/^https?:/i.test(href)) return `<span class="md-noimg">[image: ${escapeHtml(text || href)}]</span>`;
				return `<img src="${escapeHtml(href)}" alt="${escapeHtml(text)}"${title ? ` title="${escapeHtml(title)}"` : ''}>`;
			},
			table(token: Tokens.Table) {
				const row = (cells: Tokens.TableCell[], tag: 'th' | 'td') =>
					`<tr>${cells.map((c) => `<${tag}${c.align ? ` align="${c.align}"` : ''}>${this.parser.parseInline(c.tokens)}</${tag}>`).join('')}</tr>`;
				return `<div class="md-table"><table><thead>${row(token.header, 'th')}</thead><tbody>${token.rows.map((r) => row(r, 'td')).join('')}</tbody></table></div>\n`;
			},
			/** > [!note]- Title: a box, folded with a minus. */
			blockquote({ tokens, text }: Tokens.Blockquote) {
				const m = CALLOUT.exec(text);
				if (!m) return `<blockquote>\n${this.parser.parse(tokens)}</blockquote>\n`;
				const [, kind, fold, title] = m;
				const name = title.trim() ? md.parseInline(title.trim(), { async: false }) : kind[0].toUpperCase() + kind.slice(1).toLowerCase();
				const body = md.parser(md.lexer(text.slice(m[0].length)));
				const cls = `md-callout md-call-${kind.toLowerCase()}`;
				return fold ? `<details class="${cls}"${fold === '+' ? ' open' : ''}><summary>${name}</summary>${body}</details>\n` : `<div class="${cls}"><p class="md-callout-title">${name}</p>${body}</div>\n`;
			},
			checkbox: ({ checked }: Tokens.Checkbox) => box(checked ? 'x' : ' ')
		}
	});
	return md;
}

const CITATION = new RegExp(String.raw`^${CITED}(?!\(|\[\D)`);
const citation = (cite: (n: number) => string | null): TokenizerAndRendererExtension => ({
	name: 'citation',
	level: 'inline',
	start: (src: string) => src.match(/\[\d/)?.index,
	tokenizer(src: string) {
		const m = CITATION.exec(src);
		return m ? { type: 'citation', raw: m[0], numbers: numbersIn(m[1]) } : undefined;
	},
	renderer: ({ raw, numbers }) => {
		const links = (numbers as number[]).map((n) => [n, cite(n)] as const);
		return links.some(([, to]) => to) ? `<sup class="md-cite">${links.map(([n, to]) => (to ? `<a href="${escapeHtml(to)}">${n}</a>` : n)).join(', ')}</sup>` : escapeHtml(raw);
	}
});

const decoded = (href: string) => {
	try {
		return decodeURIComponent(href);
	} catch {
		return href; // a stray %
	}
};
/** ![[picture|400]], ![[note]] and [[note#heading|words]]. */
const wikilink = (notes: NoteLinks): TokenizerAndRendererExtension => ({
	name: 'wikilink',
	level: 'inline',
	start: (src: string) => src.match(/!?\[\[/)?.index,
	tokenizer(src: string) {
		const m = /^(!?)\[\[([^\]\n|]+)(?:\\?\|([^\]\n]*))?\]\]/.exec(src);
		return m ? { type: 'wikilink', raw: m[0], embed: !!m[1], target: m[2].replace(/\\$/, '').trim(), words: (m[3] ?? '').trim() } : undefined;
	},
	renderer({ embed, target, words }) {
		const image = embed ? notes.image(target) : null;
		if (image) return `<img src="${escapeHtml(image)}" alt="${escapeHtml(/^\d+(x\d+)?$/.test(words) ? '' : words)}"${/^\d+/.test(words) ? ` width="${parseInt(words)}"` : ''}>`;
		const show = escapeHtml(words && !(embed && /^\d/.test(words)) ? words : target.replace(/^.*\//, '').replace(/\.md$/i, '').replace(/^#/, '').replace('#', ', '));
		if (/\.(base|canvas)(#|$)/i.test(target)) return `<span class="md-noimg">[${show}: open it in Obsidian]</span>`;
		const href = notes.link(target);
		return href ? `<a href="${escapeHtml(href)}">${show}</a>` : `<span class="md-gone">${show}</span>`;
	}
});

/** Markdown to HTML. Sanitize before inserting (see above). Math comes out as text in .md-math. */
export function renderMarkdown(source: string, notes?: NoteLinks): string {
	let src = source.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
	let front = '';
	const fm = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(src);
	if (fm) {
		src = src.slice(fm[0].length);
	}
	if (fm && !notes) {
		front = `<details class="md-front"><summary>Properties</summary><pre>${escapeHtml(fm[1])}</pre></details>\n`;
	}
	const html = build(notes).parse(src, { async: false }) as string;
	return (
		front +
		html
			// GFM only knows [ ] and [x].
			.replace(/<li>(\s*(?:<p>)?)\[([~!])\]\s+/g, (_m, open: string, mark: string) => `<li>${open}${box(mark)} `)
			.replace(/<li>(\s*(?:<p>)?<span class="md-box )/g, '<li class="md-task">$1')
	);
}
