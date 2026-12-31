/** Sets what the file is saved as. In the middle of a stack it really happens there: what follows gets the picture as that file has it. */
import { choice, color, number, pictureAction } from '../action.ts';
import { FORMATS, type Format, type SaveAs } from '../formats.ts';
import { fillUnder, solid } from '../pixels/pixels.ts';
import { atMost } from '../pixels/resize.ts';

const lossy = (v: { to: Format }) => FORMATS[v.to].lossy;
const size = (kb: number) => (kb >= 1000 ? `${kb / 1000} MB` : `${kb} KB`);
/** Icons end at 256 pixels. */
const fitting = (to: Format, w: number, h: number): [number, number] => {
	const k = to === 'ico' ? Math.min(1, 256 / Math.max(w, h)) : 1;
	return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
};

export const convert = pictureAction({
	id: 'convert',
	name: 'Convert',
	group: 'Save as',
	icon: 'M7 4 3.5 7.5 7 11M3.5 7.5H20M17 13l3.5 3.5L17 20M20.5 16.5H4',
	words: 'format save as export compress smaller file size quality jpg jpeg png webp avif pdf ico icon favicon bmp tiff megabytes kilobytes limit',
	quiet: true,
	values: {
		to: choice('Format', 'jpg', Object.fromEntries(Object.entries(FORMATS).map(([to, f]) => [to, f.name])) as Record<Format, string>),
		by: choice('Set', 'quality', { quality: 'The quality', size: 'The size' }, { when: lossy }),
		quality: number('Quality', 85, { min: 1, max: 100, step: 5, usual: [60, 75, 85, 95, 100], when: (v) => lossy(v) && v.by === 'quality' }),
		most: number('At most', 1000, { min: 5, max: 100_000, step: 100, unit: ' KB', usual: [200, 500, 1000, 2000, 5000].map((kb): [number, string] => [kb, size(kb)]), when: (v) => lossy(v) && v.by === 'size' }),
		fill: color('Under see-through parts', '#ffffff', { when: (v) => !FORMATS[v.to as Format].clear }),
		page: choice('Page', 'fit', { fit: 'As big as the picture', letter: 'Letter', a4: 'A4' }, { when: (v) => v.to === 'pdf' })
	},
	says: (v) => `Convert to ${FORMATS[v.to].name}${lossy(v) ? (v.by === 'size' ? `, at most ${size(v.most)}` : `, quality ${v.quality}`) : ''}`,
	saves: (v): SaveAs => ({ to: v.to, quality: v.quality, most: v.by === 'size' ? v.most * 1000 : 0, fill: v.fill, page: v.page }),
	size: (v, w, h) => fitting(v.to, w, h),
	run(p, v) {
		if (!FORMATS[v.to].clear && !solid(p)) {
			fillUnder(p, v.fill);
			p.note = `${FORMATS[v.to].name} has no see-through parts, so they’re ${v.fill === '#ffffff' ? 'white' : 'filled'}`;
		}
		const [fullW, fullH] = fitting(v.to, p.fullW, p.fullH);
		return { ...(fullW < p.fullW ? atMost(p, 256) : p), fullW, fullH, note: p.note };
	}
});
