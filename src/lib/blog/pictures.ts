/** Puts a picture in Cosmo's Blog folder and gives its name there. Photos are drawn again first: smaller, and without where they were taken. */
const LONGEST = 2000;

export async function sendPicture(file: File): Promise<string> {
	let picture: Blob = file;
	if (file.type !== 'image/gif') {
		const bitmap = await createImageBitmap(file).catch(() => null);
		if (!bitmap) throw new Error('This browser can’t open that picture. Try a JPEG or PNG.');
		const scale = Math.min(1, LONGEST / Math.max(bitmap.width, bitmap.height));
		const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(bitmap.width * scale), height: Math.round(bitmap.height * scale) });
		canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
		const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
		const drawn = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.86));
		if (!drawn) throw new Error('That picture is too big for this browser.');
		picture = drawn;
	}
	const stem = file.name.replace(/\.[^.]*$/, '').normalize('NFD').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 40).toLowerCase() || 'picture';
	const name = `${stem}-${Date.now().toString(36)}.${{ 'image/png': 'png', 'image/gif': 'gif' }[picture.type] ?? 'jpg'}`;
	const d = await fetch('/cosmo/api', { method: 'POST', headers: { 'Content-Type': picture.type, 'X-Folder-Name': 'Blog', 'X-Filename': name, 'X-Source-Device': 'blog' }, body: picture }).then((r) => r.json(), () => null);
	if (!d?.ok) throw new Error(d?.error || 'The picture didn’t get there. The site isn’t answering.');
	return name;
}
