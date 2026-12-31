/**
 * What a model writes as LaTeX, made fit to go into a document: `tidied` takes off what it wraps around
 * it and mends what can only be meant one way, `troublesOf` says what still wouldn't build. Every formula
 * is read by KaTeX with the document's own commands, the same way the preview shows it.
 */
import katex from 'katex';
import { DISPLAY_ENVS, NEEDS_MATH, mathAt, rowsAt, rowsIn, scan, scanWhole, type Frame, type Trouble } from '../../tex/scan.ts';
import { displayTex } from '../../tex/preview.ts';
import { collectDefinitions, expandMacros, type Definitions } from '../../tex/macros.ts';

const words = (table: Record<string, string>) => new Map(Object.entries(table).map(([k, v]) => [k, new Set(v.split(' '))]));
/** Right in LaTeX, but KaTeX hasn't got them. By the package they're from. */
const NOT_IN_KATEX = words({
	'': 'mbox makebox framebox hfill hdotsfor idotsint ref eqref label intertext vspace smallskip medskip bigskip noindent ensuremath displaybreak footnote footnotemark cite emph sideset',
	mathtools: 'shortintertext mathclap mathllap mathrlap prescript MoveEqLeft Aboxed',
	physics: 'dd dv pdv fdv vb va vu grad div curl laplacian mel matrixel ev expval dyad ketbra innerproduct ip outerproduct op acomm acommutator comm commutator pb poissonbracket qty rank erf Res eval flatfrac qq qif qand qc mqty pmqty bmqty vmqty dmat admat imat order',
	siunitx: 'SI si qty unit num ang SIrange qtyrange numrange',
	mhchem: 'ce',
	dsfont: 'mathds',
	bbm: 'mathbbm',
	tensor: 'tensor indices',
	cleveref: 'cref Cref'
});
/** KaTeX has them by itself, LaTeX only with the package: right in the preview, and then no PDF. */
const FROM_PACKAGE = words({
	amsmath: 'text dfrac tfrac cfrac binom dbinom tbinom operatorname iint iiint boxed substack overset underset xrightarrow xleftarrow dotsb dotsc dotsm dotsi dotso lvert rvert lVert rVert implies impliedby boldsymbol tag notag align align* gather gather* multline multline* equation* alignat alignat* flalign flalign* aligned alignedat gathered split cases matrix pmatrix bmatrix Bmatrix vmatrix Vmatrix smallmatrix',
	amssymb: 'mathbb mathfrak therefore because leqslant geqslant lesssim gtrsim nexists varnothing square blacksquare checkmark complement ltimes rtimes nmid subsetneq supsetneq preccurlyeq succcurlyeq triangleq twoheadrightarrow rightsquigarrow leadsto Vdash vDash bigstar varkappa ulcorner urcorner',
	mathtools: 'coloneqq eqqcolon dcases',
	bm: 'bm',
	cancel: 'cancel bcancel xcancel',
	braket: 'bra ket braket Bra Ket Braket set Set',
	stmaryrd: 'llbracket rrbracket',
	xcolor: 'textcolor color colorbox',
	hyperref: 'href url'
});
/** What a package brings of another one. */
const BRINGS: Array<[RegExp, string[]]> = [
	[/^(?:mathtools|physics|empheq)$/, ['amsmath']],
	[/^physics$/, ['braket']],
	[/^(?:amsfonts|unicode-math|mathpazo|mathdesign|newtxmath|newpxmath|txfonts|pxfonts|stix2?|fourier|kpfonts|libertinust1math)$/, ['amssymb']],
	[/^(?:unicode-math|newtxmath|newpxmath)$/, ['amsmath']],
	[/^(?:color|tikz|tcolorbox|pgfplots|mdframed)$/, ['xcolor']]
];
/** Classes that load nothing of all this. With another one, there's no telling. */
const BARE_CLASS = /\\documentclass\s*(?:\[[^\]]*\])?\s*\{(?:article|report|book|letter|extarticle|extreport|scrartcl|scrreprt|scrbook)\}/;
/** KaTeX's own, mostly from HTML. LaTeX knows none of them. */
const ONLY_KATEX = new Set('argmax argmin plim R N Z Reals reals Complex cnums natnums infin alef alefsym sdot sub sube supe thetasym weierp lang rang exist isin empty real image clubs diamonds hearts spades bull plusmn sect larr rarr uarr darr harr Larr Rarr Uarr Darr Harr lArr rArr uArr dArr hArr lrarr lrArr Lrarr Alpha Beta Epsilon Zeta Eta Iota Kappa Mu Nu Omicron Rho Tau Chi'.split(' '));
/** Units and amounts: siunitx reads what's in them its own way. */
const AMOUNT = /\\(?:SI|si|qty|unit|num|ang|SIrange|qtyrange|numrange)\s*(?:\[[^\]]*\])?(?:\{(?:[^{}]|\{[^{}]*\})*\}){1,3}/g;

/** The document something new goes into, with the files that belong to it. */
export interface Doc {
	defs: Definitions;
	packages: string[];
	/** The packages something new can use, or null when that can't be known. */
	loaded: Set<string> | null;
	/** Every command and environment that's in it somewhere, so it has them. */
	used: Set<string>;
}
export function docOf(sources: string[]): Doc {
	const all = sources.join('\n').replace(/(^|[^\\])%.*$/gm, '$1');
	const packages = [...new Set([...all.matchAll(/\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g)].flatMap((m) => m[1].split(',').map((p) => p.trim())))].filter(Boolean);
	return {
		defs: collectDefinitions(all).defs,
		packages,
		loaded: BARE_CLASS.test(all) ? new Set([...packages, ...packages.flatMap((p) => BRINGS.flatMap(([re, more]) => (re.test(p) ? more : [])))]) : null,
		used: new Set([...namesIn(all)].map((n) => n.name))
	};
}

/** The commands and environments in a text, each with where it is first. */
function* namesIn(tex: string): Generator<{ name: string; at: number; shown: string }> {
	const seen = new Set<string>();
	for (const m of tex.matchAll(/\\begin\s*\{([^{}]*)\}|\\([a-zA-Z]+)/g)) {
		const name = m[1] ?? m[2];
		if (!seen.has(name)) yield { name, at: m.index, shown: m[0] };
		seen.add(name);
	}
}
const withoutComments = (tex: string) => tex.replace(/(^|[^\\])%.*$/gm, (line, before: string) => before + ' '.repeat(line.length - before.length));

/** Packages it can't do without, that the document doesn't load. That's for the writer to settle: asked again, the model would write something else than what's on the page. */
export function packagesMissing(tex: string, { defs, loaded, used }: Doc): Array<Trouble & { needs: string }> {
	if (!loaded) return [];
	const out: Array<Trouble & { needs: string }> = [];
	for (const { name, at, shown } of namesIn(withoutComments(tex))) {
		if (used.has(name) || defs.macros.has(name)) continue;
		const from = [...FROM_PACKAGE].find(([, names]) => names.has(name))?.[0];
		if (from && !loaded.has(from) && !out.some((t) => t.needs === from)) out.push({ at, says: `${shown} needs \\usepackage{${from}}`, needs: from });
	}
	return out;
}

/** Takes the model's wrapping off, and mends what's sure. `inside`: what's open where it goes. */
export function tidied(said: string, inside: Frame[]): string {
	let tex = said.replace(/\r\n?/g, '\n');
	tex = /```[a-z]*[ \t]*\n([\s\S]*?)(?:\n[ \t]*```|$)/i.exec(tex)?.[1] ?? tex;
	tex = tex.slice(tex.indexOf('\\begin{document}') + 1 ? tex.indexOf('\\begin{document}') + 16 : 0).replace(/\\end\{document\}[\s\S]*$/, '');
	tex = tex.replace(/^[ \t]*\\(?:documentclass|usepackage|title|author|date|maketitle|pagestyle)(?![a-zA-Z]).*\n?/gm, '');
	tex = tex.replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').replace(/^\n+|\n+$/g, '');
	// 95% would turn what's behind it into a comment, and # is only right in a definition.
	tex = tex.replace(/(\d ?)%/g, '$1\\%').replace(/(^|[^\\])#/g, '$1\\#');
	// A \\ after the last row makes an empty one, with a number of its own.
	tex = tex.replace(/\s*\\\\(\s*\\end\{(?:align|gather|eqnarray|flalign|multline|split|cases)[a-z]*\*?\})/g, '$1');

	// What's open already isn't opened again.
	const math = mathAt(inside);
	const rows = rowsAt(inside);
	const whole = /^\s*\\begin\{([a-zA-Z]+\*?)\}([\s\S]*)\\end\{\1\}\s*$/.exec(tex);
	const same = inside.at(-1)?.kind === 'env' && inside.at(-1)!.name === whole?.[1] && !/^(?:itemize|enumerate|description)$/.test(whole[1]);
	const asGood = math && (rows ? /^(?:align|gather|aligned|gathered|split)\*?$/ : /^(?:equation|displaymath|math)\*?$/).test(whole?.[1] ?? '');
	if (whole && (same || asGood)) tex = rowsIn(whole[1], whole[2]).replace(/^\n+|\s+$/g, '');
	if (math) tex = tex.trim().replace(/(\\(?:begin|end)\{)(align|gather)\*?\}/g, '$1$2ed}');
	tex = mended(withoutEmptyLines(tex, inside), inside);
	return math ? tex.trim() : tex;
}

/** An empty line can't be in a formula. */
function withoutEmptyLines(tex: string, inside: Frame[]): string {
	for (;;) {
		const at = /\n[ \t]*\n/g;
		let m;
		while ((m = at.exec(tex))) {
			const math = mathAt(scan(tex, 0, m.index, inside).open);
			// Not in $…$: there a $ is missing, and the paragraph is right.
			if (math && math.name !== '$') break;
			at.lastIndex = m.index + 1;
		}
		if (!m) return tex;
		tex = tex.slice(0, m.index) + tex.slice(m.index + m[0].length - 1);
	}
}

/** Signs that are in the way: a $ inside a formula goes, an & in text was meant as itself. */
function mended(tex: string, inside: Frame[]): string {
	let out = '';
	let last = 0;
	for (const { at, says } of scan(tex, 0, tex.length, inside).troubles.sort((a, b) => a.at - b.at)) {
		if (at < last) continue;
		const sign = mathAt(inside) ? /^(?:\$\$?|\\[()[\]])/.exec(tex.slice(at))?.[0] : undefined;
		if (sign) [out, last] = [out + tex.slice(last, at), at + sign.length];
		else if (tex[at] === '&' && says.startsWith('an &')) [out, last] = [`${out}${tex.slice(last, at)}\\&`, at + 1];
	}
	return out + tex.slice(last);
}

/** What wouldn't build, first to last. */
export function troublesOf(tex: string, inside: Frame[], { defs, packages, used }: Doc): Trouble[] {
	const bare = withoutComments(tex);
	/** Also one of the document's own, when it's made of what needs a formula. */
	const mathy = (name: string) => {
		const own = defs.macros.get(name)?.body;
		return own === undefined ? NEEDS_MATH.test(name) : !/\$|\\ensuremath|\\text/.test(own) && (/[\^_]/.test(own) || [...own.matchAll(/\\([a-zA-Z]+)/g)].some((m) => NEEDS_MATH.test(m[1])));
	};
	const s = scanWhole(tex, inside, mathy);
	const math = mathAt(inside);
	const formulas = math ? [{ at: 0, from: 0, to: tex.length, name: rowsAt(inside) ? 'align' : math.name }] : s.formulas;
	const known = new Set([...used, ...['', ...packages].flatMap((p) => [...(NOT_IN_KATEX.get(p) ?? [])])]);
	const out = [...s.troubles];
	for (const { name, at, shown } of namesIn(bare)) if (ONLY_KATEX.has(name) && !known.has(name) && !defs.macros.has(name)) out.push({ at, says: `${shown} isn’t a command in LaTeX` });
	for (const f of formulas) {
		// Its brackets don't add up, so KaTeX would only say that again.
		if (s.troubles.some((t) => t.at >= f.at && t.at <= f.to)) continue;
		const t = parse(tex.slice(f.from, f.to), f.name, defs, known);
		if (t) out.push({ at: f.from + t.at, says: t.says });
	}
	// KaTeX and the preview take a θ or → as it is, LaTeX doesn't.
	if (!packages.some((p) => p === 'unicode-math')) {
		const strange = (from: number, to: number, which: RegExp) => {
			const m = which.exec(bare.slice(from, to));
			if (m) out.push({ at: from + m.index, says: `“${m[0]}” has to be a command` });
		};
		let last = 0;
		for (const f of formulas) {
			strange(last, f.at, /[\u0370-\u03ff\u2070-\u209f\u2190-\u22ff]/);
			strange(f.from, f.to, /[^\x00-\x7f]/u);
			last = f.to;
		}
		strange(last, bare.length, /[\u0370-\u03ff\u2070-\u209f\u2190-\u22ff]/);
	}
	return out.sort((a, b) => a.at - b.at);
}

/** One formula through KaTeX. */
function parse(formula: string, name: string, defs: Definitions, known: Set<string>): Trouble | null {
	const tex = expandMacros(displayTex(DISPLAY_ENVS.has(name) ? name : '', formula.replace(AMOUNT, '1')), defs).replace(/\\ensuremath(?![a-zA-Z])/g, '');
	/** What KaTeX hasn't got, and the document has: read as nothing. */
	const macros: Record<string, string> = {};
	for (;;) {
		try {
			katex.renderToString(tex, { displayMode: name !== '$' && name !== '\\(', throwOnError: true, strict: 'ignore', output: 'mathml', macros: { ...macros } });
			return null;
		} catch (err) {
			if (!(err instanceof katex.ParseError)) throw err;
			const { rawMessage, position = 0 } = err as Error & { rawMessage: string; position?: number };
			const unknown = /^Undefined control sequence: (\\[a-zA-Z]+)/.exec(rawMessage)?.[1];
			if (unknown && known.has(unknown.slice(1)) && !(unknown in macros)) {
				macros[unknown] = '';
				continue;
			}
			// With the document's commands written out only the line is still the same. What's missing at
			// the end of one is only missed on the next.
			const lines = formula.split('\n');
			const line = Math.min(lines.length, tex.slice(0, position).trimEnd().split('\n').length) - 1;
			const at = unknown ? formula.indexOf(unknown) : -1;
			const near = tex.slice(Math.max(0, position - 12), position + 12).replace(/\s+/g, ' ').trim();
			return {
				at: at >= 0 ? at : lines.slice(0, line).join('\n').length + (line ? 1 : 0) + /^\s*/.exec(lines[line])![0].length,
				says: unknown ? `${unknown} isn’t a command this document has` : `${rawMessage.replace(/^Expected 'EOF', got '(.+)'$/, '$1 isn’t right here')}${near ? `, near ${near}` : ''}`
			};
		}
	}
}
