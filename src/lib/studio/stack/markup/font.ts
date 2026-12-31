/**
 * The letters that go on a picture: the site's own, under a name of their own. The page and the workers each
 * load them from the same file, so a text is as wide on the stage as it is in the saved picture.
 */
import file from '@fontsource-variable/inter-tight/files/inter-tight-latin-wght-normal.woff2?url';

export const FONT = "'Studio marks', 'Inter Tight', sans-serif";
let ready: Promise<void> | undefined;
export const font = () => (ready ??= load());
async function load() {
	const fonts = typeof document === 'undefined' ? (self as unknown as { fonts?: FontFaceSet }).fonts : document.fonts;
	if (typeof FontFace === 'undefined' || !fonts) return;
	try {
		const face = new FontFace('Studio marks', `url(${new URL(file, location.href).href})`, { weight: '100 900' });
		fonts.add(await face.load());
	} catch {
		// Without a connection. The device's own letters do too, and next time it's tried again.
		ready = undefined;
	}
}
