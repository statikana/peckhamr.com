/**
 * How a piece of LaTeX holds together: its groups, formulas and environments, what's still open at a
 * spot in it, and where it goes wrong. It reads like a person skimming, not like TeX: it never expands
 * a macro, and after a mistake it goes on, so one missing $ is one complaint and not twenty.
 */

export interface Frame {
	/** `text`: a group in a formula that holds text again, like \text{…}. */
	kind: 'group' | 'text' | 'math' | 'env';
	/** An environment's name, or what opened a formula: $, $$, \( or \[. */
	name: string;
	at: number;
}
export interface Trouble {
	at: number;
	says: string;
}
export interface Formula {
	/** Where it's opened. */
	at: number;
	/** Its inside, from its first character to after its last. */
	from: number;
	to: number;
	/** What it's between: $, $$, \(, \[ or an environment. */
	name: string;
}
export interface Scan {
	/** Open at the end, outermost first. */
	open: Frame[];
	formulas: Formula[];
	troubles: Trouble[];
	/** It ends in a comment. */
	comment: boolean;
}

/** Environments that are a formula by themselves. */
export const DISPLAY_ENVS = new Set(['equation', 'equation*', 'align', 'align*', 'gather', 'gather*', 'multline', 'multline*', 'displaymath', 'math', 'eqnarray', 'eqnarray*', 'flalign', 'flalign*', 'alignat', 'alignat*', 'dmath', 'dmath*']);
/** Only allowed inside a formula. */
export const MATH_ONLY = new Set(['pmatrix', 'bmatrix', 'Bmatrix', 'vmatrix', 'Vmatrix', 'matrix', 'smallmatrix', 'cases', 'aligned', 'alignedat', 'gathered', 'split', 'CD']);
/** Rows, with & between what's in them. */
const ROWS = /^(?:align(?:at|ed|edat)?|flalign|eqnarray|split|gather(?:ed)?|cases|array|tabular[xy]?|longtable|[pbBvV]?matrix|smallmatrix)\*?$/;
const VERBATIM = new Set(['verbatim', 'verbatim*', 'lstlisting', 'minted', 'Verbatim', 'comment']);
/** Their argument is text, also in a formula. */
const TEXT = /^(?:text(?:bf|it|rm|sf|tt|sc|up|md|normal)?|mbox|hbox|fbox|intertext|shortintertext|tag)$/;
/** Their argument is a name, so an _ in it means nothing. */
const NAME = /^(?:label|[a-zA-Z]*ref|[a-zA-Z]*cite[a-z]*|includegraphics|input|include|url|href|usepackage)$/;
/** What's easily written without the $ it needs. */
export const NEEDS_MATH = /^(?:[dt]?frac|sqrt|sum|prod|i*nt|lim|infty|partial|nabla|left|right|cdot|times|to|rightarrow|Rightarrow|implies|iff|leq?|geq?|neq?|approx|equiv|sim|pm|mp|in|notin|subset|subseteq|cup|cap|forall|exists|hat|bar|vec|tilde|dot|ddot|overline|mathbb|mathbf|mathcal|mathrm|operatorname|langle|rangle|lvert|rvert|alpha|beta|[gG]amma|[dD]elta|(?:var)?epsilon|zeta|eta|(?:var)?[tT]heta|kappa|[lL]ambda|mu|nu|[xX]i|[pP]i|rho|[sS]igma|tau|(?:var)?phi|Phi|chi|[pP]si|[oO]mega)$/;

const COMMAND = /\\(?:([a-zA-Z]+)\*?|[\s\S])/y;
const NAMED = /\\(?:begin|end)\s*\{([^{}]*)\}/y;
const VERB = /\\(?:verb|lstinline)\*?([^a-zA-Z\s*{])/y;
const EMPTY_LINE = /\n[ \t]*(?=\n)/y;
const ARGUMENT = /\s*(?:\[[^\]]*\]\s*)?\{[^{}]*\}/y;

const at = (re: RegExp, s: string, i: number) => ((re.lastIndex = i), re.exec(s));
/** As it was opened. */
export const opener = (f: Frame) => (f.kind === 'env' ? `\\begin{${f.name}}` : f.kind === 'math' ? f.name : '{');

const isMath = (f: Frame) => f.kind === 'math' || (f.kind === 'env' && DISPLAY_ENVS.has(f.name));
/** The formula this is in, or null in text. */
export function mathAt(open: Frame[]): Frame | null {
	const f = open.findLast((f) => f.kind === 'text' || isMath(f));
	return f && f.kind !== 'text' ? f : null;
}
/** The table, `align` or matrix this is in, whose rows end in \\. */
export function rowsAt(open: Frame[]): Frame | null {
	const f = open.findLast((f) => f.kind !== 'group');
	return f?.kind === 'env' && ROWS.test(f.name) ? f : null;
}

/** What's in a table or an `align`, without the columns some of them begin with: {l|p{2cm}} */
export const rowsIn = (name: string, body: string) => (/^(?:tabular|array|longtable|alignat)/.test(name) ? body.replace(/^(?:\s*(?:\[[^\]]*\]|\{(?:[^{}]|\{[^{}]*\})*\}))+/, '') : body);

/**
 * Reads `tex` from `from` up to `to`. `inside`: what was open before it began, which it may not close.
 * `mathy`: the commands that only work in a formula.
 */
export function scan(tex: string, from = 0, to = tex.length, inside: Frame[] = [], mathy = (name: string) => NEEDS_MATH.test(name)): Scan {
	const open = [...inside];
	const formulas: Formula[] = [];
	const troubles: Trouble[] = [];
	const trouble = (where: number, says: string) => void troubles.push({ at: where, says });
	/** Math in the middle of text: once a line, or a long one would be nothing but complaints. */
	let strayed = -1;
	const stray = (where: number) => {
		if (strayed <= tex.lastIndexOf('\n', where)) trouble(where, 'math outside $…$');
		strayed = where;
	};
	/** Ends the frame at `k`, and complains about what's still open in it. */
	const close = (k: number, end: number) => {
		while (open.length > k + 1) {
			const f = open.pop()!;
			trouble(f.at, `${opener(f)} is never closed`);
		}
		const f = open.pop()!;
		if (isMath(f) && !open.some(isMath)) formulas.push({ at: f.at, from: f.at + opener(f).length, to: end, name: f.name });
	};
	let i = from;
	while (i < to) {
		const c = tex[i];
		if (c === '%') {
			const end = tex.indexOf('\n', i);
			if (end < 0 || end >= to) return { open, formulas, troubles, comment: true };
			i = end;
		} else if (c === '\n') {
			const math = mathAt(open);
			// A paragraph ends here, and no formula goes on past it.
			if (math && open.length > inside.length && at(EMPTY_LINE, tex, i)) {
				if (math.kind === 'math') {
					trouble(math.at, `${opener(math)} is never closed`);
					open.length = open.lastIndexOf(math);
				} else trouble(i, `an empty line inside ${opener(math)}`);
			}
			i++;
		} else if (c === '$') {
			const math = mathAt(open);
			const two = tex[i + 1] === '$' && i + 1 < to;
			if (!math) {
				open.push({ kind: 'math', name: two ? '$$' : '$', at: i });
				i += two ? 2 : 1;
			} else if (math.name === (two ? '$$' : '$') || (math.name === '$' && two)) {
				if (open.lastIndexOf(math) < inside.length) trouble(i, 'a $ inside a formula');
				else close(open.lastIndexOf(math), i);
				i += math.name.length;
			} else {
				trouble(i, `a $ inside ${opener(math)}`);
				i += two ? 2 : 1;
			}
		} else if (c === '{') {
			open.push({ kind: 'group', name: '{', at: i });
			i++;
		} else if (c === '}') {
			const top = open[open.length - 1];
			if (open.length > inside.length && (top.kind === 'group' || top.kind === 'text')) open.pop();
			else trouble(i, 'a } too many');
			i++;
		} else if (c === '\\') i = command(i);
		else {
			if ((c === '^' || c === '_') && !mathAt(open)) stray(i);
			if (c === '&' && !mathAt(open) && !rowsAt(open)) trouble(i, 'an & outside a table');
			i++;
		}
	}
	return { open, formulas, troubles, comment: false };

	/** A command, and where reading goes on after it. */
	function command(i: number): number {
		const m = at(COMMAND, tex, i);
		if (!m) return i + 1;
		const end = i + m[0].length;
		const name = m[1] ?? m[0][1];
		const math = mathAt(open);
		if (name === 'verb' || name === 'lstinline') {
			const verb = at(VERB, tex, i);
			const stop = verb ? tex.indexOf(verb[1], i + verb[0].length) : -1;
			return stop < 0 ? end : stop + 1;
		}
		if (name === '(' || name === '[') {
			if (math) trouble(i, `a \\${name} inside ${opener(math)}`);
			else open.push({ kind: 'math', name: `\\${name}`, at: i });
			return end;
		}
		if (name === ')' || name === ']') {
			const k = open.findLastIndex((f) => f.kind === 'math' && f.name === (name === ')' ? '\\(' : '\\['));
			if (k < inside.length) trouble(i, `a \\${name} without its \\${name === ')' ? '(' : '['}`);
			else close(k, i);
			return end;
		}
		if (math && m[1] && TEXT.test(name)) {
			let k = end;
			while (k < to && /\s/.test(tex[k])) k++;
			if (tex[k] !== '{') return end;
			open.push({ kind: 'text', name: '{', at: k });
			return k + 1;
		}
		if (NAME.test(name)) return end + (at(ARGUMENT, tex, end)?.[0].length ?? 0);
		if (!math && mathy(name)) stray(i);
		if (name !== 'begin' && name !== 'end') return end;
		const env = at(NAMED, tex, i);
		if (!env) return end;
		const after = i + env[0].length;
		if (name === 'begin') {
			if (VERBATIM.has(env[1])) {
				const stop = tex.indexOf(`\\end{${env[1]}}`, after);
				if (stop >= 0 && stop < to) return stop + `\\end{${env[1]}}`.length;
				open.push({ kind: 'env', name: env[1], at: i });
				return to;
			}
			if (math && DISPLAY_ENVS.has(env[1])) trouble(i, `\\begin{${env[1]}} inside ${opener(math)}`);
			if (!math && MATH_ONLY.has(env[1])) trouble(i, `\\begin{${env[1]}} outside a formula`);
			open.push({ kind: 'env', name: env[1], at: i });
			return after;
		}
		const k = open.findLastIndex((f) => f.kind === 'env' && f.name === env[1]);
		if (k < inside.length) trouble(i, `\\end{${env[1]}} without its \\begin{${env[1]}}`);
		else close(k, i);
		return after;
	}
}

/** A piece as a whole: what it leaves open is wrong with it too. */
export function scanWhole(tex: string, inside: Frame[] = [], mathy?: (name: string) => boolean): Scan {
	const s = scan(tex, 0, tex.length, inside, mathy);
	for (const f of s.open.slice(inside.length)) s.troubles.push({ at: f.at, says: `${opener(f)} is never closed` });
	return s;
}
