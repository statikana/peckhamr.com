/**
 * One-line summaries of what a folder holds, e.g. "2 documents", "1 PDF", "3 images, 1 folder",
 * "Empty". Counts only the folder's direct children; a subfolder counts as one item.
 * Shared by the Drive API (which counts) and the Cosmo page (which shows the line).
 */

export type FileKind =
	| 'pdf'
	| 'document'
	| 'spreadsheet'
	| 'presentation'
	| 'image'
	| 'video'
	| 'audio'
	| 'archive'
	| 'code'
	| 'file';

export interface FolderContents {
	folders: number;
	kinds: Partial<Record<FileKind, number>>;
}

const LABELS: Record<FileKind | 'folder', [string, string]> = {
	folder: ['folder', 'folders'],
	pdf: ['PDF', 'PDFs'],
	document: ['document', 'documents'],
	spreadsheet: ['spreadsheet', 'spreadsheets'],
	presentation: ['presentation', 'presentations'],
	image: ['image', 'images'],
	video: ['video', 'videos'],
	audio: ['audio file', 'audio files'],
	archive: ['archive', 'archives'],
	code: ['code file', 'code files'],
	file: ['file', 'files']
};

const EXT: Array<[FileKind, RegExp]> = [
	['pdf', /\.pdf$/],
	['spreadsheet', /\.(xlsx?|xlsm|csv|tsv|ods|numbers)$/],
	['presentation', /\.(pptx?|odp|key)$/],
	['document', /\.(md|markdown|txt|docx?|odt|rtf|pages|tex|epub)$/],
	['image', /\.(png|jpe?g|gif|webp|heic|heif|avif|bmp|tiff?|svg|ico)$/],
	['video', /\.(mp4|mov|mkv|webm|avi|m4v)$/],
	['audio', /\.(mp3|m4a|wav|flac|ogg|opus|aac)$/],
	['archive', /\.(zip|tar|gz|tgz|7z|rar|bz2|xz)$/],
	['code', /\.(js|mjs|ts|py|rs|c|cpp|h|go|java|json|ya?ml|toml|sh|nix|svelte|html|css|sql|ipynb)$/]
];

export function fileKind(mime: string, name: string): FileKind {
	const m = String(mime || '').toLowerCase();
	const n = String(name || '').toLowerCase();
	if (m === 'application/pdf') return 'pdf';
	for (const [kind, re] of EXT) if (re.test(n)) return kind;
	if (m.startsWith('image/')) return 'image';
	if (m.startsWith('video/')) return 'video';
	if (m.startsWith('audio/')) return 'audio';
	if (m.includes('spreadsheet') || m.includes('ms-excel') || m === 'text/csv') return 'spreadsheet';
	if (m.includes('presentation') || m.includes('powerpoint')) return 'presentation';
	if (m.includes('wordprocessing') || m === 'application/msword' || m === 'text/markdown' || m === 'text/plain') return 'document';
	if (m.includes('zip') || m.includes('compressed') || m.includes('x-tar')) return 'archive';
	return 'file';
}

function phrase(kind: FileKind | 'folder', n: number): string {
	const [one, many] = LABELS[kind];
	return `${n} ${n === 1 ? one : many}`;
}

/** "Empty", "1 PDF", "2 folders and 1 PDF", "3 images, 2 PDFs and 1 folder", "3 images, 2 PDFs and 4 more". */
export function summarize(c: FolderContents): string {
	const files = (Object.entries(c.kinds) as Array<[FileKind, number]>)
		.filter(([, n]) => n > 0)
		.sort((a, b) => b[1] - a[1]);
	const parts: Array<[FileKind | 'folder', number]> = [...files];
	if (c.folders > 0) parts.push(['folder', c.folders]);
	if (parts.length === 0) return 'Empty';
	if (parts.length <= 3) {
		const words = parts.map(([k, n]) => phrase(k, n));
		return words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
	}
	const rest = parts.slice(2).reduce((sum, [, n]) => sum + n, 0);
	return `${phrase(parts[0][0], parts[0][1])}, ${phrase(parts[1][0], parts[1][1])} and ${rest} more`;
}

/** Adds one file to a running count. */
export function addFile(c: FolderContents, mime: string, name: string) {
	const k = fileKind(mime, name);
	c.kinds[k] = (c.kinds[k] || 0) + 1;
}
