/**
 * Markdown for Cosmo's file preview (MarkdownView.svelte): GitHub-style Markdown plus $math$,
 * and the [~] (in progress) and [!] (needs attention) task markers the Homelab lists use.
 *
 * renderMarkdown's output is NOT safe to insert as is: files can come from anyone with an upload
 * link. MarkdownView always runs it through DOMPurify with SANITIZE.
 */
import { Marked, type Tokens } from 'marked';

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

function build(): Marked {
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
					const m = /^\$\$([^\n]+?)\$\$/.exec(src) ?? /^\$(?![\s$])((?:\\.|[^\\$\n])*?(?:\\.|[^\s\\$]))\$(?!\d)/.exec(src);
					return m ? { type: 'inlineMath', raw: m[0], text: m[1] } : undefined;
				},
				renderer: (t) => `<span class="md-math">${escapeHtml(t.text)}</span>`
			}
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
				const to = href.startsWith('#') ? `#md-${href.slice(1)}` : href;
				return `<a href="${escapeHtml(to)}"${title ? ` title="${escapeHtml(title)}"` : ''}>${this.parser.parseInline(tokens)}</a>`;
			},
			image({ href, title, text }: Tokens.Image) {
				// Relative paths point at files next to the original document, which a preview can't find.
				if (!/^https?:/i.test(href)) return `<span class="md-noimg">[image: ${escapeHtml(text || href)}]</span>`;
				return `<img src="${escapeHtml(href)}" alt="${escapeHtml(text)}"${title ? ` title="${escapeHtml(title)}"` : ''}>`;
			},
			table(token: Tokens.Table) {
				const row = (cells: Tokens.TableCell[], tag: 'th' | 'td') =>
					`<tr>${cells.map((c) => `<${tag}${c.align ? ` align="${c.align}"` : ''}>${this.parser.parseInline(c.tokens)}</${tag}>`).join('')}</tr>`;
				return `<div class="md-table"><table><thead>${row(token.header, 'th')}</thead><tbody>${token.rows.map((r) => row(r, 'td')).join('')}</tbody></table></div>\n`;
			},
			checkbox: ({ checked }: Tokens.Checkbox) => box(checked ? 'x' : ' ')
		}
	});
	return md;
}

/** Markdown to HTML. Sanitize before inserting (see above). Math comes out as text in .md-math. */
export function renderMarkdown(source: string): string {
	let src = source.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
	let front = '';
	const fm = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(src);
	if (fm) {
		src = src.slice(fm[0].length);
		front = `<details class="md-front"><summary>Properties</summary><pre>${escapeHtml(fm[1])}</pre></details>\n`;
	}
	const html = build().parse(src, { async: false }) as string;
	return (
		front +
		html
			// GFM only knows [ ] and [x].
			.replace(/<li>(\s*(?:<p>)?)\[([~!])\]\s+/g, (_m, open: string, mark: string) => `<li>${open}${box(mark)} `)
			.replace(/<li>(\s*(?:<p>)?<span class="md-box )/g, '<li class="md-task">$1')
	);
}
