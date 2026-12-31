/** Every action on pictures, in the order they're shown in. One line each. */
import type { PictureAction } from '../action.ts';
import { blur } from './blur.ts';
import { convert } from './convert.ts';
import { rotate } from './rotate.ts';

export const PICTURE_ACTIONS: PictureAction[] = [rotate, blur, convert];
export const byId = new Map(PICTURE_ACTIONS.map((a) => [a.id, a]));
