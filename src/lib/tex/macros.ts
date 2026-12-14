/**
 * User macro support for the /tex preview: collects \newcommand / \renewcommand / \def /
 * \DeclareMathOperator / \DeclarePairedDelimiter / \newenvironment / \newtheorem / \definecolor
 * from the whole document, removes the definitions, and expands every use (in text and math)
 * before the preview renders. Definitions that touch LaTeX internals (anything with '@') are
 * skipped, since they reconfigure the engine rather than define content.
 */
import { readGroup } from './group.ts';

export interface Macro {
	nargs: number;
	/** Default for #1 when the macro takes an optional first argument. */
	optDefault?: string;
	body: string;
	/** \DeclarePairedDelimiter macros also accept a trailing * or [\big] size. */
	paired?: boolean;
}

export interface EnvDef {
	nargs: number;
	optDefault?: string;
	begin: string;
	end: string;
}

export interface Definitions {
	macros: Map<string, Macro>;
	envs: Map<string, EnvDef>;
	/** \newtheorem{env}{Label}: env name -> printed label. */
	theorems: Map<string, string>;
	/** \definecolor{name}{model}{spec}: name -> CSS color. */
	colors: Map<string, string>;
}

const DEF_CMDS = /\\(newcommand|renewcommand|providecommand|DeclareRobustCommand|newenvironment|renewenvironment|newtheorem|definecolor|DeclareMathOperator|DeclarePairedDelimiter|def|let)(\*?)(?![a-zA-Z])/g;

function skipSpace(s: string, i: number): number {
	while (i < s.length && /\s/.test(s[i])) i++;
	return i;
}

/** Reads a command name given as {\name} or \name. */
function readName(s: string, i: number): [string, number] {
	i = skipSpace(s, i);
	if (s[i] === '{') {
		const [inner, after] = readGroup(s, i);
		return [inner.trim().replace(/^\\/, ''), after];
	}
	const m = /^\\([a-zA-Z]+|.)/.exec(s.slice(i, i + 80));
	return m ? [m[1], i + m[0].length] : ['', i];
}

function readBracket(s: string, i: number): [string | null, number] {
	const j = skipSpace(s, i);
	if (s[j] !== '[') return [null, i];
	let depth = 0;
	for (let k = j; k < s.length; k++) {
		if (s[k] === '{') depth++;
		else if (s[k] === '}') depth--;
		else if (s[k] === ']' && depth === 0) return [s.slice(j + 1, k), k + 1];
	}
	return [null, i];
}

function readArgGroup(s: string, i: number): [string, number] {
	const j = skipSpace(s, i);
	if (s[j] !== '{') return ['', i];
	return readGroup(s, j);
}

/** CSS for an xcolor spec: names, red!20 mixes, and HTML / rgb / RGB / gray models. Never raw input. */
export function cssColor(spec: string, colors: Map<string, string>): string | null {
	const s = spec.trim();
	const mix = /^([a-zA-Z]+)!(\d{1,3})(?:!([a-zA-Z]+))?$/.exec(s);
	if (mix) {
		const a = cssColor(mix[1], colors);
		const b = mix[3] ? cssColor(mix[3], colors) : 'white';
		const pct = Math.min(100, Number(mix[2]));
		return a && b ? `color-mix(in srgb, ${a} ${pct}%, ${b})` : null;
	}
	if (colors.has(s)) return colors.get(s)!;
	return NAMED.has(s) ? s.toLowerCase() : null;
}

const NAMED = new Set([
	'black', 'white', 'red', 'green', 'blue', 'cyan', 'magenta', 'yellow', 'gray', 'darkgray', 'lightgray', 'brown', 'lime', 'olive', 'orange', 'pink', 'purple', 'teal', 'violet', 'navy', 'maroon', 'gold', 'silver'
]);

function modelColor(model: string, spec: string): string | null {
	const m = model.trim();
	const v = spec.trim();
	if (m === 'HTML' && /^[0-9a-fA-F]{6}$/.test(v)) return `#${v}`;
	const nums = v.split(',').map((x) => Number(x.trim()));
	if (nums.some((n) => !Number.isFinite(n))) return null;
	if (m === 'rgb' && nums.length === 3) return `rgb(${nums.map((n) => Math.round(Math.min(1, Math.max(0, n)) * 255)).join(' ')})`;
	if (m === 'RGB' && nums.length === 3) return `rgb(${nums.map((n) => Math.round(Math.min(255, Math.max(0, n)))).join(' ')})`;
	if (m === 'gray' && nums.length === 1) return `rgb(${Array(3).fill(Math.round(Math.min(1, Math.max(0, nums[0])) * 255)).join(' ')})`;
	return null;
}

/** Packages whose common math commands KaTeX lacks; added only when the package is loaded. */
const PACKAGE_MACROS: Record<string, Record<string, Macro>> = {
	physics: {
		abs: { nargs: 1, body: '\\left|#1\\right|', paired: true },
		norm: { nargs: 1, body: '\\left\\lVert#1\\right\\rVert', paired: true },
		dv: { nargs: 2, body: '\\frac{\\mathrm{d}#1}{\\mathrm{d}#2}' },
		pdv: { nargs: 2, body: '\\frac{\\partial #1}{\\partial #2}' },
		order: { nargs: 1, body: '\\mathcal{O}\\left(#1\\right)' },
		qty: { nargs: 1, body: '\\left(#1\\right)' },
		Tr: { nargs: 0, body: '\\operatorname{Tr}' },
		tr: { nargs: 0, body: '\\operatorname{tr}' },
		expval: { nargs: 1, body: '\\left\\langle #1\\right\\rangle' },
		comm: { nargs: 2, body: '\\left[#1,#2\\right]' }
	}
};

/** Collects definitions from the source and returns it with the definitions removed. */
export function collectDefinitions(src: string): { src: string; defs: Definitions } {
	const defs: Definitions = { macros: new Map(), envs: new Map(), theorems: new Map(), colors: new Map() };
	// \makeatletter blocks reconfigure LaTeX itself; nothing in them is preview content.
	src = src.replace(/\\makeatletter[\s\S]*?(\\makeatother|$)/g, '');
	for (const m of src.matchAll(/\\usepackage(?:\[[^\]]*\])?\{([^}]*)\}/g)) {
		for (const pkg of m[1].split(',').map((p) => p.trim())) {
			for (const [name, mac] of Object.entries(PACKAGE_MACROS[pkg] || {})) defs.macros.set(name, mac);
		}
	}
	let out = '';
	let last = 0;
	DEF_CMDS.lastIndex = 0;
	let m: RegExpExecArray | null;
	while ((m = DEF_CMDS.exec(src))) {
		const kind = m[1];
		const star = m[2];
		let i = m.index + m[0].length;
		if (kind === 'newcommand' || kind === 'renewcommand' || kind === 'providecommand' || kind === 'DeclareRobustCommand') {
			const [name, a] = readName(src, i);
			const [n, b] = readBracket(src, a);
			const [opt, c] = n === null ? [null, a] : readBracket(src, b);
			const [body, d] = readArgGroup(src, n === null ? a : opt === null ? b : c);
			i = d;
			if (!body.includes('@') && name && !(kind === 'providecommand' && defs.macros.has(name))) {
				defs.macros.set(name, { nargs: Math.min(9, Number(n) || 0), optDefault: opt ?? undefined, body });
			}
		} else if (kind === 'newenvironment' || kind === 'renewenvironment') {
			const [name, a] = readArgGroup(src, i);
			const [n, b] = readBracket(src, a);
			const [opt, c] = n === null ? [null, a] : readBracket(src, b);
			const [begin, d] = readArgGroup(src, n === null ? a : opt === null ? b : c);
			const [end, e] = readArgGroup(src, d);
			i = e;
			if (!begin.includes('@') && !end.includes('@')) defs.envs.set(name.trim(), { nargs: Math.min(9, Number(n) || 0), optDefault: opt ?? undefined, begin, end });
		} else if (kind === 'newtheorem') {
			const [name, a] = readArgGroup(src, i);
			const [, b] = readBracket(src, a);
			const [label, c] = readArgGroup(src, b);
			const [, d] = readBracket(src, c);
			i = d;
			defs.theorems.set(name.trim() + star, label.trim());
		} else if (kind === 'definecolor') {
			const [name, a] = readArgGroup(src, i);
			const [model, b] = readArgGroup(src, a);
			const [spec, c] = readArgGroup(src, b);
			i = c;
			const css = modelColor(model, spec);
			if (css) defs.colors.set(name.trim(), css);
		} else if (kind === 'DeclareMathOperator') {
			const [name, a] = readName(src, i);
			const [text, b] = readArgGroup(src, a);
			i = b;
			if (name) defs.macros.set(name, { nargs: 0, body: `\\operatorname${star}{${text}}` });
		} else if (kind === 'DeclarePairedDelimiter') {
			const [name, a] = readName(src, i);
			const [l, b] = readArgGroup(src, a);
			const [r, c] = readArgGroup(src, b);
			i = c;
			if (name) defs.macros.set(name, { nargs: 1, body: `\\left${l.trim()}#1\\right${r.trim()}`, paired: true });
		} else if (kind === 'def') {
			const nm = /^\\([a-zA-Z]+)((?:#\d)*)\s*/.exec(src.slice(i, i + 80));
			if (nm) {
				const [body, after] = readArgGroup(src, i + nm[0].length);
				i = after;
				if (!body.includes('@')) defs.macros.set(nm[1], { nargs: nm[2].length / 2, body });
			}
		} else if (kind === 'let') {
			const lm = /^\s*\\([a-zA-Z]+)\s*=?\s*\\([a-zA-Z]+)/.exec(src.slice(i, i + 80));
			if (lm) {
				i += lm[0].length;
				const target = defs.macros.get(lm[2]);
				defs.macros.set(lm[1], target ?? { nargs: 0, body: `\\${lm[2]}` });
			}
		}
		// Skipped (internal) definitions are still removed from the text.
		out += src.slice(last, m.index);
		last = i;
		DEF_CMDS.lastIndex = Math.max(i, m.index + 1);
	}
	out += src.slice(last);
	return { src: out, defs };
}

/** Reads one undelimited macro argument: {group}, \controlword, or a single character. */
function readArg(s: string, i: number): [string, number] {
	i = skipSpace(s, i);
	if (s[i] === '{') return readGroup(s, i);
	if (s[i] === '\\') {
		const m = /^\\([a-zA-Z]+|.)/.exec(s.slice(i, i + 80));
		if (m) return [m[0], i + m[0].length];
	}
	return [s[i] ?? '', Math.min(s.length, i + 1)];
}

function substitute(body: string, args: string[]): string {
	return body.replace(/#(\d)/g, (_, d: string, at: number) => {
		const arg = args[Number(d) - 1] ?? '';
		// \lvert#1 with #1 = x must stay \lvert x, not become \lvertx.
		return /\\[a-zA-Z]+$/.test(body.slice(0, at)) && /^[a-zA-Z]/.test(arg) ? ` ${arg}` : arg;
	});
}

const MAX_DEPTH = 24;
const MAX_EXPANSIONS = 20000;

/** Expands user macros and environments everywhere (text and math). Verbatim content is left alone. */
export function expandMacros(src: string, defs: Definitions): string {
	if (!defs.macros.size && !defs.envs.size) return src;
	const budget = { left: MAX_EXPANSIONS };
	return expand(src, defs, 0, budget);
}

const VERBATIM = /^\\begin\{(verbatim\*?|lstlisting|minted|Verbatim)\}/;

function expand(s: string, defs: Definitions, depth: number, budget: { left: number }): string {
	let out = '';
	let i = 0;
	while (i < s.length) {
		const at = s.indexOf('\\', i);
		if (at < 0) {
			out += s.slice(i);
			break;
		}
		out += s.slice(i, at);
		const verb = VERBATIM.exec(s.slice(at, at + 40));
		if (verb) {
			const close = `\\end{${verb[1]}}`;
			const stop = s.indexOf(close, at);
			const end = stop < 0 ? s.length : stop + close.length;
			out += s.slice(at, end);
			i = end;
			continue;
		}
		const m = /^\\([a-zA-Z]+|.)/.exec(s.slice(at, at + 80));
		if (!m) {
			out += s[at];
			i = at + 1;
			continue;
		}
		const name = m[1];
		let j = at + m[0].length;
		if (depth >= MAX_DEPTH || budget.left <= 0) {
			out += m[0];
			i = j;
			continue;
		}
		if ((name === 'begin' || name === 'end') && defs.envs.size) {
			const k = skipSpace(s, j);
			if (s[k] === '{') {
				const [env, after] = readGroup(s, k);
				const def = defs.envs.get(env.trim());
				if (def) {
					budget.left--;
					if (name === 'end') {
						out += expand(def.end, defs, depth + 1, budget);
						i = after;
						continue;
					}
					const [args, next] = readArgs(s, after, def.nargs, def.optDefault);
					out += expand(substitute(def.begin, args), defs, depth + 1, budget);
					i = next;
					continue;
				}
			}
		}
		const mac = defs.macros.get(name);
		if (!mac) {
			out += m[0];
			i = j;
			continue;
		}
		budget.left--;
		if (mac.paired) {
			if (s[j] === '*') j++;
			else j = readBracket(s, j)[1];
		}
		const [args, next] = readArgs(s, j, mac.nargs, mac.optDefault);
		let body = substitute(mac.body, args);
		// A control word that ends the expansion must not run into a following letter.
		if (/\\[a-zA-Z]+$/.test(body) && /^[a-zA-Z]/.test(s.slice(next, next + 1))) body += ' ';
		out += expand(body, defs, depth + 1, budget);
		i = next;
	}
	return out;
}

function readArgs(s: string, i: number, nargs: number, optDefault: string | undefined): [string[], number] {
	const args: string[] = [];
	let n = nargs;
	if (optDefault !== undefined && n > 0) {
		const [opt, after] = readBracket(s, i);
		args.push(opt ?? optDefault);
		i = after;
		n--;
	}
	for (let k = 0; k < n; k++) {
		const [arg, after] = readArg(s, i);
		args.push(arg);
		i = after;
	}
	return [args, i];
}
