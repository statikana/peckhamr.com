/** Every action on pictures, in the order they're shown in. One line each. */
import type { PictureAction } from '../action.ts';
import { blur } from './blur.ts';
import { border } from './border.ts';
import { convert } from './convert.ts';
import { crop } from './crop.ts';
import { flip } from './flip.ts';
import { resize } from './resize.ts';
import { rotate } from './rotate.ts';
import { round } from './round.ts';
import { straighten } from './straighten.ts';

export const PICTURE_ACTIONS: PictureAction[] = [
	crop,
	resize,
	rotate,
	flip,
	straighten,
	border,
	round,
	blur,
	convert
];
export const byId = new Map(PICTURE_ACTIONS.map((a) => [a.id, a]));
