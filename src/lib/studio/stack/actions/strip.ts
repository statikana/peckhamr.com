/**
 * Takes out what the file says about itself. Whatever is changed here is written anew and carries none of it
 * anyway, so this matters when nothing else is done: then the picture itself isn't touched.
 */
import { pictureAction } from '../action.ts';
import { withoutHidden } from '../hidden.ts';

export const strip = pictureAction({
	id: 'strip',
	name: 'Take out hidden data',
	group: 'Save as',
	icon: 'M7 7.5a6.5 6.5 0 0 0-1.5 3C5.5 15 12 20.5 12 20.5s2.5-2.2 4.300-4.900M9.5 4.900a6.5 6.5 0 0 1 8.800 7.300M4 4l16 16',
	words: 'exif metadata gps location place camera date privacy strip remove anonymous',
	quiet: true,
	values: {},
	says: () => 'Take out hidden data',
	file: withoutHidden,
	run: (p) => p
});
