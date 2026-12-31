/**
 * A photo made smaller in the browser before it's sent: a phone's are 3 to 12 MB, and what looks at them
 * doesn't need that. It's drawn again, so it's upright and no longer says where it was taken.
 */
export async function smallPhoto(photo: Blob, longest: number, { type = 'image/jpeg', quality = 0.86 } = {}): Promise<Blob> {
	const bitmap = await createImageBitmap(photo).catch(() => null);
	if (!bitmap) throw new Error('This browser can’t open that picture. Try a JPEG or PNG.');
	const scale = Math.min(1, longest / Math.max(bitmap.width, bitmap.height));
	const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(bitmap.width * scale)), height: Math.max(1, Math.round(bitmap.height * scale)) });
	const ctx = canvas.getContext('2d')!;
	ctx.imageSmoothingQuality = 'high';
	if (type === 'image/jpeg') {
		// What's see-through would come out black.
		ctx.fillStyle = '#fff';
		ctx.fillRect(0, 0, canvas.width, canvas.height);
	}
	ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
	bitmap.close();
	const drawn = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, quality));
	if (!drawn) throw new Error('That picture is too big for this browser.');
	return drawn;
}

let chooser: HTMLInputElement | undefined;
/**
 * Take one or choose one: a phone offers both. Nothing chosen gives an empty list. Call it from a tap
 * or click itself: after waiting for something else, a browser no longer opens it.
 */
export const choosePhotos = ({ many = false } = {}): Promise<File[]> => choose('image/*', many);
/** The same for files of any kind. */
export const chooseFiles = (): Promise<File[]> => choose('', true);

function choose(accept: string, multiple: boolean): Promise<File[]> {
	// Kept outside, or Safari can throw it away while the camera is open.
	const input = (chooser = Object.assign(document.createElement('input'), { type: 'file', accept, multiple }));
	return new Promise((done) => {
		input.onchange = () => done([...(input.files ?? [])]);
		input.oncancel = () => done([]);
		input.click();
	});
}

/** The pictures in what was pasted (`clipboardData`) or dropped (`dataTransfer`). */
export const photosIn = (data: DataTransfer | null): File[] => [...(data?.files ?? [])].filter((f) => f.type.startsWith('image/'));

/** For the rig's model, which takes pictures as base64. */
export async function inBase64(data: Blob): Promise<string> {
	const url = await new Promise<string>((done, fail) => {
		const r = new FileReader();
		r.onload = () => done(String(r.result));
		r.onerror = () => fail(r.error);
		r.readAsDataURL(data);
	});
	return url.slice(url.indexOf(',') + 1);
}
