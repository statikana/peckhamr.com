/**
 * What Ryan writes for the site: Markdown files in Cosmo's Blog folder, with a few properties on top.
 *
 *   ---
 *   title: The first flight
 *   published: 2026-12-25      nobody else sees it without this, or before that day
 *   about: [m-ast]             the things on the front page it belongs to (ids in home/content.ts)
 *   ---
 *
 * With `page: m-ast` instead of `about`, it isn't a post but the rest of that thing's own page.
 */
import type { NoteLinks } from '../cosmo/markdown.ts';

export interface Post {
	title: string;
	/** YYYY-MM-DD, or '' for a draft. */
	published: string;
	about: string[];
	page: string;
	/** Other properties, line by line, kept as they are. */
	extra: string[];
	body: string;
}

const FRONT = /^---[ \t]*\n([\s\S]*?)\n?---[ \t]*(?:\n|$)/;

function plain(value: string): string {
	const v = value.trim();
	if (/^".*"$/.test(v)) {
		try {
			return String(JSON.parse(v));
		} catch {}
	}
	return v.replace(/^(["'])(.*)\1$/, '$2');
}
const listOf = (value: string) => value.replace(/^\s*\[|\]\s*$/g, '').split(',').map(plain).filter(Boolean);

/** `name` is the file's, for a post that has no title of its own. */
export function parsePost(source: string, name = ''): Post {
	const text = source.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
	const post: Post = { title: '', published: '', about: [], page: '', extra: [], body: text };
	const front = FRONT.exec(text);
	if (front) {
		post.body = text.slice(front[0].length).replace(/^\n+/, '');
		const lines = front[1].split('\n');
		for (let i = 0; i < lines.length; i++) {
			const [, key = '', value = ''] = /^([\w-]+):(?:\s+(.*))?$/.exec(lines[i]) ?? [];
			// Obsidian writes lists as "- one" on lines of their own.
			const items: string[] = [];
			if (key && !value.trim()) while (/^\s*- /.test(lines[i + 1] ?? '')) items.push(lines[++i]);
			if (key === 'title') post.title = plain(value);
			else if (key === 'published') post.published = /^\d{4}-\d{2}-\d{2}/.exec(plain(value))?.[0] ?? '';
			else if (key === 'about') post.about = items.length ? items.map((s) => plain(s.replace(/^\s*- /, ''))).filter(Boolean) : listOf(value);
			else if (key === 'page') post.page = plain(value);
			else if (key || lines[i].trim()) post.extra.push(key ? `${key}:${value ? ` ${value}` : ''}` : lines[i], ...items);
		}
	}
	post.title ||= name.replace(/\.md$/i, '');
	return post;
}

export function formatPost(p: Post): string {
	const title = p.title.replace(/\s+/g, ' ').trim();
	const lines = [
		`title: ${/^[\p{L}\p{N}][^:#"'[\]{}]*$/u.test(title) ? title : JSON.stringify(title)}`,
		`published:${p.published ? ` ${p.published}` : ''}`,
		p.page ? `page: ${p.page}` : `about: [${p.about.join(', ')}]`,
		...p.extra
	];
	return `---\n${lines.join('\n')}\n---\n\n${p.body.trim()}\n`;
}

/** Can anyone read it on this day (YYYY-MM-DD)? */
export const isOut = (p: Post, today: string) => !!p.published && p.published <= today;

/** YYYY-MM-DD where this runs. */
export const dayOf = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const showDay = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });

/** A post's address, from its file's name. */
export function slugOf(name: string): string {
	const s = name.replace(/\.md$/i, '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
	// The addresses next to the posts.
	return !s || s === 'write' || s === 'picture' ? `${s || 'untitled'}-post` : s;
}

export const PICTURE = /\.(png|jpe?g|gif|webp|avif)$/i;
const decoded = (s: string) => {
	try {
		return decodeURIComponent(s);
	} catch {
		return s; // a stray %
	}
};

/** Pictures come from the Blog folder; [[Another post]] and [words](/magic) stay on the site. */
export const blogLinks: NoteLinks = {
	link(target) {
		if (target.startsWith('/')) return /^\/(blog|work)\//.test(target) ? target : `https://peckhamr.com${target}`;
		const name = target.split('#')[0].replace(/^.*\//, '');
		return name ? `/blog/${slugOf(name)}` : null;
	},
	image(target) {
		const name = decoded(target).replace(/^.*\//, '');
		return PICTURE.test(name) ? `/blog/picture/${encodeURIComponent(name)}` : null;
	}
};
