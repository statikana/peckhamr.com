/**
 * Reads other people's HTML, as far as a recipe needs it: tags and text in one pass, entities, and the page's words line by
 * line. Nothing of it is ever shown as HTML.
 *
 * A page may be made to hurt, and everything on the site waits while one is read. So this goes through it once, front to
 * back, and looks at each character a fixed number of times. No regular expression runs over a whole page.
 */

export type Token =
	| { type: 'text'; text: string }
	| { type: 'open'; name: string; attrs: string; empty: boolean }
	| { type: 'close'; name: string }
	/** What's in a <script>, a <style> and the like, which isn't HTML. */
	| { type: 'raw'; name: string; attrs: string; text: string };

const RAW = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes']);
const EMPTY = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const isLetter = (code: number) => (code >= 65 && code <= 90) || (code >= 97 && code <= 122);

export function* tokens(html: string): Generator<Token> {
	let at = 0;
	let text = 0;
	while (at < html.length) {
		const open = html.indexOf('<', at);
		if (open < 0) break;
		const next = html.charCodeAt(open + 1);
		const closing = next === 47; // a slash
		if (html.startsWith('<!--', open) || next === 33 || next === 63) {
			if (open > text) yield { type: 'text', text: html.slice(text, open) };
			const end = html.startsWith('<!--', open) ? html.indexOf('-->', open + 4) + 2 : html.indexOf('>', open + 2);
			if (end < open + 2) return;
			text = at = end + 1;
			continue;
		}
		if (!isLetter(closing ? html.charCodeAt(open + 2) : next)) {
			// "bake < 10 minutes"
			at = open + 1;
			continue;
		}
		if (open > text) yield { type: 'text', text: html.slice(text, open) };
		let i = open + (closing ? 2 : 1);
		while (i < html.length && !/[\s/>]/.test(html[i])) i++;
		const name = html.slice(open + (closing ? 2 : 1), i).toLowerCase();
		const from = i;
		// A > inside quotes doesn't end the tag, and quotes only count behind a =.
		for (let quote = '', equals = false; i < html.length; i++) {
			const c = html[i];
			if (quote) {
				if (c === quote) quote = '';
			} else if (c === '>') break;
			else if (equals && (c === '"' || c === "'")) quote = c;
			if (c === '=') equals = true;
			else if (!/\s/.test(c)) equals = false;
		}
		if (i >= html.length) return;
		const attrs = html.slice(from, i);
		text = at = i + 1;
		if (closing) yield { type: 'close', name };
		else if (RAW.has(name) && !attrs.endsWith('/')) {
			const close = new RegExp(`</${name}(?=[\\s/>])`, 'gi');
			close.lastIndex = at;
			const end = close.exec(html)?.index ?? html.length;
			yield { type: 'raw', name, attrs, text: html.slice(at, end) };
			const past = html.indexOf('>', end);
			text = at = past < 0 ? html.length : past + 1;
		} else yield { type: 'open', name, attrs, empty: attrs.endsWith('/') || EMPTY.has(name) };
	}
	if (html.length > text) yield { type: 'text', text: html.slice(text) };
}

/** An attribute's value, '' for one without a value, null when it isn't there. */
export function attr(attrs: string, name: string): string | null {
	const found = new RegExp(`(?:^|[\\s/"'])${name}(?:\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+)))?(?=[\\s/"']|$)`, 'i').exec(attrs.slice(0, 20_000));
	return found && decodeEntities(found[1] ?? found[2] ?? found[3] ?? '');
}

const LATIN =
	'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml';
const NAMED = new Map<string, string>([
	...LATIN.split(' ').map((name, i): [string, string] => [name, String.fromCharCode(160 + i)]),
	...Object.entries({
		amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„', hellip: '…', bull: '•', prime: '′', Prime: '″',
		frasl: '⁄', trade: '™', minus: '−', ensp: ' ', emsp: ' ', thinsp: ' ', zwj: '', zwnj: '', lrm: '', rlm: '', half: '½', frac13: '⅓', frac23: '⅔', frac15: '⅕', frac25: '⅖', frac35: '⅗', frac45: '⅘',
		frac16: '⅙', frac56: '⅚', frac18: '⅛', frac38: '⅜', frac58: '⅝', frac78: '⅞', oelig: 'œ', OElig: 'Œ', scaron: 'š', Scaron: 'Š', check: '✓', star: '☆', starf: '★', hearts: '♥', sol: '/', lpar: '(', rpar: ')', comma: ',', period: '.', num: '#', percnt: '%', nbhy: '-', hyphen: '-', dash: '-', rarr: '→', larr: '←', ge: '≥', le: '≤', asymp: '≈', newline: '\n', tab: '\t'
	})
]);
const windows = new TextDecoder('windows-1252');

export function decodeEntities(text: string): string {
	if (!text.includes('&')) return text;
	return text.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z][a-zA-Z0-9]{1,10}));?/g, (whole, dec?: string, hex?: string, name?: string) => {
		if (name) return NAMED.get(name) ?? NAMED.get(name.toLowerCase()) ?? whole;
		const code = dec ? Number(dec) : parseInt(hex!, 16);
		// &#146; is a ’ from an old editor.
		if (code >= 128 && code < 160) return windows.decode(Uint8Array.of(code));
		return code > 8 && code <= 0x10ffff && !(code >= 0xd800 && code < 0xe000) ? String.fromCodePoint(code) : '';
	});
}

const BLOCK = new Set('address article aside blockquote body br button caption dd details div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr legend li main nav ol option p pre section select summary table tbody td tfoot th thead tr ul'.split(' '));
/** Not the page's own words, or not shown. */
const SKIP = new Set(['nav', 'footer', 'aside', 'form', 'select', 'button', 'svg', 'noscript', 'template', 'dialog', 'audio', 'video', 'object', 'head']);

export interface Line {
	text: string;
	/** Stands in a heading or in bold: it may be what the lines after it are for. */
	head: boolean;
}

const tidy = (text: string) => decodeEntities(text).replace(/[\s\u00a0\u200b\ufeff]+/g, ' ').trim();

/** The words of a page as someone would read them, a line for each block. */
export function pageLines(source: Iterable<Token>, all = false): Line[] {
	const lines: Line[] = [];
	let line = '';
	let strong = '';
	let bold = 0;
	let skip = '';
	let depth = 0;
	const flush = () => {
		const text = tidy(line);
		if (text) lines.push({ text, head: tidy(strong) === text });
		line = strong = '';
	};
	for (const t of source) {
		if (t.type === 'raw') continue;
		if (t.type === 'text') {
			if (skip) continue;
			line += t.text;
			if (bold) strong += t.text;
			continue;
		}
		if (skip) {
			if (t.name === skip) depth += t.type === 'close' ? -1 : t.empty ? 0 : 1;
			if (!depth) skip = '';
			continue;
		}
		if (t.type === 'open' && !all && !t.empty && SKIP.has(t.name)) {
			flush();
			[skip, depth] = [t.name, 1];
			continue;
		}
		if (BLOCK.has(t.name)) flush();
		if (/^(?:h[1-6]|strong|b|dt|th|legend)$/.test(t.name)) bold = Math.max(0, bold + (t.type === 'close' ? -1 : 1));
	}
	flush();
	return lines;
}

/**
 * A text from the recipe data, without its tags and entities, a line for each block in it. Some sites wrap it twice:
 * "&lt;p&gt;Bake at 350&amp;deg;F&lt;/p&gt;".
 */
export function plainText(text: string): string {
	let now = text;
	for (let i = 0; i < 3; i++) {
		const before = now;
		now = /<[a-z/!]/i.test(now) ? pageLines(tokens(now), true).map((l) => l.text).join('\n') : decodeEntities(now);
		if (now === before) break;
	}
	return now.split('\n').map((l) => l.replace(/[\s\u00a0\u200b\ufeff]+/g, ' ').trim()).filter(Boolean).join('\n');
}
