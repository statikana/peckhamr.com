/**
 * What some actions have beyond the controls that come from their values: a part over the picture, and
 * controls of their own on the card. Both only exist while the card is open, and get the same `Part`.
 */
import type { Component } from 'svelte';
import type { Values } from '../action.ts';
import type { Step } from '../stack.ts';
import Corners from './Corners.svelte';
import CropControls from './CropControls.svelte';
import CropFrame from './CropFrame.svelte';
import Level from './Level.svelte';
import RotateControls from './RotateControls.svelte';
import type { Stage } from './stage.svelte.ts';

export interface Part {
	step: Step;
	/** Changes values. With `more`, further changes are coming, and all of them are one step to undo. */
	set(values: Values, more?: boolean): void;
	/** The picture's place on the screen (`stage.view`), and one finger or the mouse for a tool (`stage.use`). */
	stage: Stage;
	/** The picture as it goes into the step, in pixels. */
	size: { w: number; h: number };
	/** For what both parts need to know, and nobody else: whether a tool is in use, what's selected. It's a $state, and gone when the card closes. */
	mine: Record<string, any>;
}
export interface Parts {
	/** Over the picture, in a box exactly as big as it: 100% is the picture's width. */
	over?: Component<{ part: Part }>;
	/** On the card, above the controls that come from its values. */
	controls?: Component<{ part: Part }>;
	/** What the stage shows while the card is open: the picture as it comes out, or as it goes in ('before'). */
	shows?: (mine: Part['mine']) => 'before' | 'after';
}

export const PARTS: Record<string, Parts> = {
	crop: { over: CropFrame, controls: CropControls, shows: () => 'before' },
	straighten: { over: Corners, shows: () => 'before' },
	rotate: { over: Level, controls: RotateControls }
};
