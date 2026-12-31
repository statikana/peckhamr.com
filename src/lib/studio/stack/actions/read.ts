/** Reads the words in the picture as it is at this point. They're shown on the card (ui/ReadControls.svelte): the picture stays as it is. */
import { pictureAction } from '../action.ts';

export const read = pictureAction({
	id: 'read',
	name: 'Read the text',
	group: 'Save as',
	icon: 'M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16M8 9h8M8 12h8M8 15h5',
	words: 'ocr words transcribe copy text extract recognize scan latex handwriting',
	quiet: true,
	values: {},
	says: () => 'Read the text',
	run: (p) => p
});
