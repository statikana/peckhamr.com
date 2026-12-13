/**
 * defaultFormat.ts: Studio's output format starts out matching the input's format,
 * mapped onto the options each tab offers.
 */

const PHOTO_OUT: Record<string, string> = {
	jpg: 'jpg', jpeg: 'jpg', jfif: 'jpg', heic: 'jpg', heif: 'jpg',
	png: 'png', webp: 'webp', avif: 'avif', bmp: 'bmp', tif: 'tiff', tiff: 'tiff', ico: 'ico',
	// Canvas can't write GIF; a still GIF keeps its lossless palette best as PNG.
	gif: 'png', svg: 'png', pdf: 'png'
};
const VIDEO_OUT: Record<string, string> = { mp4: 'mp4', m4v: 'mp4', webm: 'webm', mkv: 'mkv', mov: 'mov' };
const AUDIO_OUT: Record<string, string> = {
	mp3: 'mp3', wav: 'wav', flac: 'flac', m4a: 'm4a', aac: 'm4a', ogg: 'ogg', oga: 'ogg', opus: 'opus'
};
const MIME_EXT: Record<string, string> = {
	'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif', 'image/bmp': 'bmp',
	'image/tiff': 'tiff', 'image/gif': 'gif', 'image/heic': 'heic', 'image/x-icon': 'ico',
	'application/pdf': 'pdf', 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov',
	'video/x-matroska': 'mkv', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav',
	'audio/flac': 'flac', 'audio/mp4': 'm4a', 'audio/aac': 'm4a', 'audio/ogg': 'ogg', 'audio/opus': 'opus'
};
const FALLBACK = { photo: 'jpg', video: 'mp4', audio: 'mp3' } as const;

export type StudioKind = keyof typeof FALLBACK;

/** The output option matching the input file, or the tab's usual default when there's no match. */
export function defaultOutputFormat(name: string, mime: string, kind: StudioKind): string {
	const m = /\.([^./]+)$/.exec(name || '');
	const ext = (m ? m[1].toLowerCase() : '') || MIME_EXT[(mime || '').toLowerCase()] || '';
	const table = kind === 'photo' ? PHOTO_OUT : kind === 'video' ? VIDEO_OUT : AUDIO_OUT;
	return table[ext] ?? table[MIME_EXT[(mime || '').toLowerCase()] ?? ''] ?? FALLBACK[kind];
}
