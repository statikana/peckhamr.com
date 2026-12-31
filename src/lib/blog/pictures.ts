/** Puts a picture in Cosmo's Blog folder and gives its name there. Photos are drawn again first: smaller, and without where they were taken. */
import { smallPhoto } from '../photo';

export async function sendPicture(file: File): Promise<string> {
	const picture = file.type === 'image/gif' ? file : await smallPhoto(file, 2000, { type: file.type === 'image/png' ? 'image/png' : 'image/jpeg' });
	const stem = file.name.replace(/\.[^.]*$/, '').normalize('NFD').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 40).toLowerCase() || 'picture';
	const name = `${stem}-${Date.now().toString(36)}.${{ 'image/png': 'png', 'image/gif': 'gif' }[picture.type] ?? 'jpg'}`;
	const d = await fetch('/cosmo/api', { method: 'POST', headers: { 'Content-Type': picture.type, 'X-Folder-Name': 'Blog', 'X-Filename': name, 'X-Source-Device': 'blog' }, body: picture }).then((r) => r.json(), () => null);
	if (!d?.ok) throw new Error(d?.error || 'The picture didn’t get there. The site isn’t answering.');
	return name;
}
