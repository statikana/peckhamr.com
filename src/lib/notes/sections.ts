/** Taking notes apart: what they embed, and their sections for search. Pure text work. */

/** Folder with lecture slides, next to classes/ in the vault. */
export const LECTURE_DATA = 'Lecture Data/';

/**
 * Where an embed or link in a note points, as a path below the vault's classes/ folder, or below the
 * vault for `Lecture Data/`. Null if it leaves both.
 */
export function resolveNotePath(notePath: string, target: string): string | null {
	let clean = target.trim().replace(/\\/g, '/').replace(/^\/+/, '');
	try {
		clean = decodeURIComponent(clean);
	} catch {
		// a stray % in a file name
	}
	if (clean.startsWith('classes/')) clean = clean.slice('classes/'.length);
	const parts = clean.startsWith(LECTURE_DATA) || target.trim().replace(/^\/+/, '').startsWith('classes/') ? [] : notePath.split('/').slice(0, -1);
	for (const seg of clean.split('/')) {
		if (!seg || seg === '.') continue;
		if (seg === '..') {
			if (!parts.length) return null;
			parts.pop();
		} else if (seg.startsWith('.')) return null;
		else parts.push(seg);
	}
	return parts.length ? parts.join('/') : null;
}

/** Every file a note shows: ![[embeds]] and ![images](links), as written. */
export function embedsOf(markdown: string): string[] {
	const out = new Set<string>();
	for (const m of markdown.matchAll(/!\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g)) if (!m[1].trim().endsWith('.base')) out.add(m[1].trim());
	for (const m of markdown.matchAll(/!\[[^\]]*\]\(<?([^)>]+?)>?(?:\s+"[^"]*")?\)/g)) if (!/^(https?:|data:)/i.test(m[1].trim())) out.add(m[1].trim());
	return [...out];
}

/** "Full Lecture Transcript" callouts: word-for-word speech, which drowns out everything else in a search. */
const TRANSCRIPT = /^> \[!\w+\][-+]? [^\n]*Transcript[^\n]*\n(?:>[^\n]*\n?)*/gm;

export function withoutFrontmatter(markdown: string): string {
	const text = markdown.replace(/\r\n/g, '\n');
	if (!text.startsWith('---\n')) return text;
	const end = text.indexOf('\n---\n', 4);
	return end < 0 ? text : text.slice(end + 5);
}

/** Links and emphasis as the words they show. */
export const plain = (s: string) => s.replace(/!?\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/(\*\*|__|==|`)/g, '').trim();

export interface Section {
	/** Without markup; '' for what comes before the first heading. */
	heading: string;
	body: string;
}

export function sectionsOf(markdown: string): Section[] {
	const text = withoutFrontmatter(markdown).replace(TRANSCRIPT, '').replace(/!\[\[[^\]]*\]\]/g, '');
	const out: Section[] = [{ heading: '', body: '' }];
	let fence = false;
	for (const line of text.split('\n')) {
		if (/^\s*(```|~~~)/.test(line)) fence = !fence;
		const h = fence ? null : /^#{1,6}\s+(.+?)\s*#*$/.exec(line);
		if (h) out.push({ heading: plain(h[1]), body: '' });
		else out[out.length - 1].body += `${line}\n`;
	}
	return out.map((s) => ({ heading: s.heading, body: s.body.replace(/\n{3,}/g, '\n\n').trim() })).filter((s, i, all) => s.body || (all.length === 1 && s.heading));
}
