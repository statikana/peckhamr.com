/** Arrows, boxes, a pen, text, numbers and covers. Drawn on the picture: ui/Marks.svelte. What they are: markup/shapes.ts. */
import { own, pictureAction } from '../action.ts';
import { cleanShapes, type Shape } from '../markup/shapes.ts';

export const markup = pictureAction({
	id: 'markup',
	name: 'Mark up',
	group: 'Draw',
	icon: 'M4 20l1-4.2L16.3 4.5a1.8 1.8 0 0 1 2.5 0l.7.7a1.8 1.8 0 0 1 0 2.5L8.2 19zM14 6.8l3.2 3.2M13 20h7',
	words: 'annotate draw arrow line box circle oval pen highlighter highlight text write number dots cover redact censor hide black out name label point',
	empty: (v) => !v.shapes.length,
	values: { shapes: own<Shape[]>([], cleanShapes) },
	says: ({ shapes: { length } }) => `Mark up${length ? `, ${length} ${length === 1 ? 'thing' : 'things'}` : ''}`,
	async run(p, v) {
		if (!v.shapes.length) return p;
		// The font's file is named by the build, which node has nothing to do with.
		const [{ font }, { stamp }] = await Promise.all([import('../markup/font.ts'), import('../markup/paint.ts')]);
		if (v.shapes.some((s) => s.kind === 'text' || s.kind === 'dot')) await font();
		stamp(p, v.shapes, { w: p.fullW, h: p.fullH });
		return p;
	}
});
