/**
 * A .tex that lies in Cosmo, with what it needs from its folder: chapters, figures, bibliographies
 * and packages of its own. Only files it names come along, so a document in a folder full of other
 * things builds as quickly as one that has a folder to itself.
 */
import { lstat, readFile, readdir } from 'node:fs/promises';
import { posix } from 'node:path';
import { zipStream, type ZipItem } from '../platform/zipStream.ts';

/** Commands that name files, and what LaTeX adds to a name without an ending. */
const NAMES: Array<[RegExp, string[]]> = [
	[/\\(?:input|include|subfile|InputIfFileExists)\s*\{([^}]*)\}/g, ['.tex']],
	[/\\input\s+([^\s{}\\%]+)/g, ['.tex']],
	[/\\includegraphics\s*\*?\s*(?:\[[^\]]*\]\s*)*\{([^}]*)\}/g, ['.pdf', '.png', '.jpg', '.jpeg', '.eps']],
	[/\\includepdf\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g, ['.pdf']],
	[/\\(?:bibliography|addbibresource)\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g, ['.bib']],
	[/\\bibliographystyle\s*\{([^}]*)\}/g, ['.bst']],
	[/\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g, ['.sty']],
	[/\\(?:documentclass|LoadClass)\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g, ['.cls']],
	[/\\(?:lstinputlisting|verbatiminput|VerbatimInput|inputminted\s*(?:\[[^\]]*\])?\s*\{[^}]*\})\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g, []],
	[/\btable\s*(?:\[[^\]]*\])?\s*\{([^}\\]+\.(?:csv|dat|txt))\}/g, []]
];
const MOST_FILES = 300;

/** What a source names: each with the endings to try. Comments don't count. */
export function filesNamed(tex: string): Array<{ name: string; endings: string[] }> {
	const src = tex.replace(/(^|[^\\])%.*$/gm, '$1');
	const out: Array<{ name: string; endings: string[] }> = [];
	for (const [re, endings] of NAMES) for (const m of src.matchAll(re)) for (const name of m[1].split(',')) if (name.trim()) out.push({ name: name.trim(), endings });
	return out;
}

/** \graphicspath{{figures/}{img/}} */
const picturesIn = (tex: string) => [...(/\\graphicspath\s*\{((?:\s*\{[^}]*\})+)\s*\}/.exec(tex)?.[1] ?? '').matchAll(/\{([^}]*)\}/g)].map((m) => m[1].trim());

/** Inside the folder, or null: nothing above it comes along. */
function inside(name: string): string | null {
	const p = posix.normalize(name.replace(/\\/g, '/'));
	return p.startsWith('/') || p === '..' || p.startsWith('../') ? null : p.replace(/^\.\//, '');
}

/** Everything the document needs from its folder `dir`, and the text of what's LaTeX in it. */
async function gather(dir: string, main: string, maxBytes: number, only = /./): Promise<{ items: Map<string, ZipItem>; texts: Map<string, string> }> {
	const items = new Map<string, ZipItem>();
	const texts = new Map<string, string>();
	let bytes = 0;
	const take = async (rel: string): Promise<boolean> => {
		if (items.has(rel)) return true;
		if (!only.test(rel)) return false;
		const path = posix.join(dir, rel);
		const st = await lstat(path).catch(() => null);
		if (!st?.isFile()) return false;
		bytes += st.size;
		if (bytes > maxBytes || items.size >= MOST_FILES) throw new Error(`This document and its figures are over ${Math.round(maxBytes / 1024 ** 2)} MB`);
		items.set(rel, { name: rel, mtime: st.mtimeMs, file: { path, size: st.size } });
		return true;
	};
	const read = async (rel: string, pictures: string[]): Promise<void> => {
		const tex = await readFile(posix.join(dir, rel), 'utf8');
		texts.set(rel, tex);
		const folders = ['', ...pictures, ...picturesIn(tex)];
		for (const { name, endings } of filesNamed(tex)) {
			const tries = folders.flatMap((f) => [name, ...endings.map((e) => name + e)].map((n) => inside(posix.join(f, n))));
			for (const rel2 of tries) {
				if (!rel2 || items.has(rel2)) continue;
				if (!(await take(rel2))) continue;
				if (/\.(tex|sty|cls)$/i.test(rel2)) await read(rel2, folders.slice(1));
				break;
			}
		}
	};
	if (!(await take(main))) throw new Error('That file isn’t there any more');
	await read(main, []);
	return { items, texts };
}

/**
 * The document as a zip, or null when it needs nothing but itself. `dir` is its folder on disk.
 * Files it names that aren't there are left for LaTeX to complain about, with a line number.
 */
export async function texProject(dir: string, main: string, maxBytes: number): Promise<ArrayBuffer | null> {
	const { items } = await gather(dir, main, maxBytes);
	if (items.size === 1) return null;
	const parts: Buffer[] = [];
	for await (const b of zipStream(items.values())) parts.push(b);
	const all = Buffer.concat(parts);
	return all.buffer.slice(all.byteOffset, all.byteOffset + all.byteLength) as ArrayBuffer;
}

/**
 * The text of the other LaTeX files that go with one, for the commands in them. A chapter's are in the
 * document that brings it in, which is next to it or a folder up. `rel` is its path under `root`,
 * and nothing above that is looked at.
 */
export async function texSources(root: string, rel: string): Promise<string[]> {
	const others = async (dir: string, main: string, but: string) => {
		const { texts } = await gather(posix.join(root, dir), main, 4 * 1024 ** 2, /\.(tex|sty|cls)$/i);
		return { all: texts, rest: [...texts].filter(([name]) => name !== but).map(([, text]) => text) };
	};
	const dir = posix.dirname(rel);
	const own = await others(dir, posix.basename(rel), posix.basename(rel));
	if (/\\documentclass/.test(own.all.get(posix.basename(rel))!)) return own.rest;
	for (const up of new Set([dir, posix.dirname(dir)])) {
		const but = posix.relative(up, rel);
		for (const name of (await readdir(posix.join(root, up))).filter((n) => /\.tex$/i.test(n) && n !== but).slice(0, 40)) {
			const whole = await others(up, name, but).catch(() => null);
			if (whole?.all.has(but) && /\\documentclass/.test(whole.all.get(name)!)) return whole.rest;
		}
	}
	return own.rest;
}
