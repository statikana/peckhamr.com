/** Every action on pictures, in the order they're shown in. One line each. */
import type { PictureAction } from '../action.ts';
import { blur } from './blur.ts';
import { border } from './border.ts';
import { convert } from './convert.ts';
import { crop } from './crop.ts';
import { denoise, grain, pixelate, scan, sharpen, vignette } from './detail.ts';
import { flip } from './flip.ts';
import { brightness, contrast, duotone, fewer, gamma, gray, hue, invert, levels, saturation, sepia, shadows, threshold, warmth } from './light.ts';
import { markup } from './markup.ts';
import { read } from './read.ts';
import { replace } from './replace.ts';
import { resize } from './resize.ts';
import { rotate } from './rotate.ts';
import { round } from './round.ts';
import { straighten } from './straighten.ts';
import { strip } from './strip.ts';

export const PICTURE_ACTIONS: PictureAction[] = [
	crop,
	resize,
	rotate,
	flip,
	straighten,
	border,
	round,
	replace,
	brightness,
	contrast,
	saturation,
	warmth,
	hue,
	gamma,
	shadows,
	levels,
	gray,
	sepia,
	invert,
	duotone,
	fewer,
	threshold,
	blur,
	pixelate,
	sharpen,
	denoise,
	vignette,
	grain,
	scan,
	markup,
	read,
	strip,
	convert
];
export const byId = new Map(PICTURE_ACTIONS.map((a) => [a.id, a]));
