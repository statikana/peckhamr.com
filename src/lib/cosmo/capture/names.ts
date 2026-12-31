/**
 * What a capture is called in Cosmo: its day and time, so a folder of them stays in order, then what it
 * is. The name is made where it's captured, because only that device knows what time it is there.
 *
 * Once the rig has listened to a recording it's named after its first words (server/inbox/), but only
 * if it still has the name from here: `unnamed` knows it by its pattern.
 */
import { extOf } from '../rig/fileTypes.ts';

/** The top folder in Cosmo they all go to. */
export const INBOX = 'Inbox';

const two = (n: number) => String(n).padStart(2, '0');
const stamp = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}`;

const ENDINGS: Record<string, string> = { 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'audio/webm': 'webm', 'audio/mpeg': 'mp3', 'image/jpeg': 'jpg', 'video/quicktime': 'mov', 'text/plain': 'txt' };
function ending(name: string, mime: string): string {
	const own = extOf(name);
	if (/^[a-z0-9]{1,8}$/.test(own)) return `.${own}`;
	const type = mime.split(';')[0].trim().toLowerCase();
	const guess = ENDINGS[type] ?? type.split('/')[1] ?? '';
	return /^[a-z0-9]{2,5}$/.test(guess) ? `.${guess}` : '';
}

/** Names a phone, a camera or a clipboard makes up: "IMG_1234", "image", "20261231_140512". */
const MADE_UP = /^(?:(?:img|dsc[nf]?|pxl|mvimg|vid|mov|image|photo|picture|video|untitled|unnamed|download|blob)[\s_.()-]*[\d\s_.()-]*(?:wa\d+)?|\d{8}[_-]\d{6}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i;

export const recordingName = (at: number, mime: string) => `${stamp(new Date(at))} Recording${ending('', mime)}`;

/** `photo`: it was asked for as a photo, so that's what it is. Any other picture may be a drawing. */
export function captureName(file: { name: string; type: string; lastModified: number }, now: number, photo = false): string {
	const ext = ending(file.name, file.type);
	const own = file.name
		.slice(0, extOf(file.name) && ext ? file.name.length - ext.length : undefined)
		.replace(/[\x00-\x1f/\\]/g, ' ')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, 140);
	// A name that starts with its day is in order already.
	if (/^\d{4}-\d\d-\d\d(?!\d)/.test(own)) return own + ext;

	const kind = file.type.split('/')[0];
	const what = kind === 'image' ? (photo ? 'Photo' : 'Picture') : kind === 'video' ? 'Video' : kind === 'audio' ? 'Sound' : 'File';
	const name = !own || MADE_UP.test(own) ? what : /^screen ?shot\b/i.test(own) ? 'Screenshot' : own;
	// A photo from an hour ago or more says when it was taken. Phones stamp many with the time they're
	// picked, which is as good for one that's new. Any other file's date says nothing about today.
	const taken = (kind === 'image' || kind === 'video') && file.lastModified > Date.UTC(2000, 0) && now - file.lastModified > 3_600_000;
	return `${stamp(new Date(taken ? file.lastModified : now))} ${name}${ext}`;
}

/** A recording that still has the name it got here (Cosmo numbers a second one): its day and its ending. */
export function unnamed(name: string): { day: string; ext: string } | null {
	const m = /^(\d{4}-\d\d-\d\d) \d\d\.\d\d Recording(?: \(\d+\))?(\.\w+)$/.exec(name);
	return m && { day: m[1], ext: m[2] };
}
