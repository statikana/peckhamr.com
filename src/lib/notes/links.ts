/** Links between notes, the way Obsidian writes them: [[path or name#Heading|words]]. */
import { resolveNotePath } from './sections.ts';

export interface WikiLink {
	path: string;
	heading: string;
}

export interface LinkTarget {
	path: string;
	course: string;
}

/** Finds the note a wikilink means: by path from the vault or this note, else by name, nearest course first. */
export function makeResolver(notes: LinkTarget[]) {
	const paths = new Set(notes.map((n) => n.path));
	const byName = new Map<string, LinkTarget[]>();
	for (const n of notes) {
		const name = n.path.split('/').pop()!.replace(/\.md$/i, '').toLowerCase();
		byName.set(name, [...(byName.get(name) ?? []), n]);
	}
	return (target: string, from: string): WikiLink | null => {
		const [file, ...rest] = target.split('#');
		const heading = (rest.pop() ?? '').replace(/^\^.*/, '').trim();
		if (!file.trim()) return { path: from, heading };
		const md = /\.md$/i.test(file.trim()) ? file.trim() : `${file.trim()}.md`;
		const near = resolveNotePath(from, md);
		if (near && paths.has(near)) return { path: near, heading };
		const top = resolveNotePath('', md);
		if (top && paths.has(top)) return { path: top, heading };
		const same = byName.get(md.split('/').pop()!.replace(/\.md$/i, '').toLowerCase()) ?? [];
		const course = from.split('/')[0];
		const best = same.find((n) => n.course === course) ?? same[0];
		return best ? { path: best.path, heading } : null;
	};
}
