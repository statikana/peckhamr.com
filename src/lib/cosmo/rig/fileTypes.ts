/** What a file is, judged by its name alone (the rig browser never opens files to list them). */
export type FileKind = 'image' | 'video' | 'audio' | 'pdf' | 'markdown' | 'text' | 'archive' | 'program' | 'other';

const MIME: Record<string, string> = {
	jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
	bmp: 'image/bmp', ico: 'image/x-icon', svg: 'image/svg+xml', heic: 'image/heic', tif: 'image/tiff', tiff: 'image/tiff',
	mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska', avi: 'video/x-msvideo',
	mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', flac: 'audio/flac', ogg: 'audio/ogg', opus: 'audio/ogg', aac: 'audio/aac',
	pdf: 'application/pdf', md: 'text/markdown', markdown: 'text/markdown',
	json: 'application/json', csv: 'text/csv', html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript',
	zip: 'application/zip', gz: 'application/gzip', tar: 'application/x-tar', '7z': 'application/x-7z-compressed', rar: 'application/vnd.rar',
	docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
	xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
	pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
};
const TEXT = new Set(
	`txt log cfg conf ini toml yaml yml json jsonc json5 xml html htm css scss js mjs cjs ts tsx jsx svelte vue py rb rs go c h cc cpp hpp cs java kt
	swift lua sh bash fish zsh ps1 bat cmd sql nix tex bib csv tsv vdf acf reg inf nfo srt vtt lock properties gradle cmake mk diff patch
	gitignore gitattributes editorconfig desktop service env rst org r jl php pl asm glsl hlsl shader mcmeta lang`.split(/\s+/)
);
const TEXT_NAMES = new Set(['makefile', 'dockerfile', 'license', 'readme', 'changelog', 'authors', 'copying', 'todo', 'fstab', 'hosts', 'passwd', 'group']);
const ARCHIVE = new Set('zip gz tgz tar xz bz2 zst 7z rar iso jar cab pak vpk'.split(' '));
const PROGRAM = new Set('exe dll msi so bin sys appimage deb rpm apk com scr'.split(' '));

export function extOf(name: string): string {
	const i = name.lastIndexOf('.');
	return i < 0 ? '' : name.slice(i + 1).toLowerCase();
}

export function mimeOf(name: string): string {
	const ext = extOf(name);
	if (Object.hasOwn(MIME, ext)) return MIME[ext];
	return kindOf(name) === 'text' ? 'text/plain' : 'application/octet-stream';
}

export function kindOf(name: string): FileKind {
	const ext = extOf(name);
	const mime = Object.hasOwn(MIME, ext) ? MIME[ext] : '';
	if (mime.startsWith('image/')) return 'image';
	if (mime.startsWith('video/')) return 'video';
	if (mime.startsWith('audio/')) return 'audio';
	if (ext === 'pdf') return 'pdf';
	if (mime === 'text/markdown') return 'markdown';
	if (TEXT.has(ext) || TEXT_NAMES.has(name.toLowerCase())) return 'text';
	if (ARCHIVE.has(ext)) return 'archive';
	if (PROGRAM.has(ext)) return 'program';
	return 'other';
}

/** The same for a file that came with a type, for when its name doesn't say. */
export function kindWith(name: string, mime: string): FileKind {
	const kind = kindOf(name);
	if (kind !== 'other') return kind;
	const [type, sub] = mime.split(/[/;]/);
	if (type === 'image' || type === 'video' || type === 'audio') return type;
	if (sub === 'pdf') return 'pdf';
	if (type === 'text' || sub === 'json') return /markdown/.test(sub) ? 'markdown' : 'text';
	return 'other';
}

/** Extensions (or whole names) by the grammar that colors them, one of those in highlight.ts. */
export const CODE: Record<string, string> = {
	bash: 'sh bash fish zsh env', c: 'c h', cmake: 'cmake', cpp: 'cc cpp hpp', csharp: 'cs', css: 'css', diff: 'diff patch', dockerfile: 'dockerfile',
	dos: 'bat cmd', glsl: 'glsl hlsl shader', go: 'go', gradle: 'gradle', ini: 'ini toml cfg conf inf reg desktop service editorconfig properties',
	java: 'java', javascript: 'js mjs cjs jsx', json: 'json jsonc json5 mcmeta', julia: 'jl', kotlin: 'kt', latex: 'tex', lua: 'lua', makefile: 'makefile mk',
	nix: 'nix', perl: 'pl', php: 'php', powershell: 'ps1', python: 'py', r: 'r', ruby: 'rb', rust: 'rs', scss: 'scss', sql: 'sql', swift: 'swift',
	typescript: 'ts tsx', xml: 'xml html htm svelte vue', yaml: 'yaml yml'
};
const LANGUAGE = new Map(Object.entries(CODE).flatMap(([language, exts]) => exts.split(' ').map((e) => [e, language] as const)));

/** The language to color a text file as, or null for plain text. */
export function languageOf(name: string): string | null {
	return LANGUAGE.get(extOf(name)) ?? LANGUAGE.get(name.toLowerCase()) ?? null;
}

/**
 * The Content-Type to serve a file from disk with, on the site's own origin. Anything a browser
 * would run as a page or script goes out as plain text.
 */
export function servedType(name: string): string {
	const mime = mimeOf(name);
	if (/^(image|video|audio)\//.test(mime) || mime === 'application/pdf') return mime;
	if (mime.startsWith('text/') || mime === 'application/json') return 'text/plain; charset=utf-8';
	return 'application/octet-stream';
}
