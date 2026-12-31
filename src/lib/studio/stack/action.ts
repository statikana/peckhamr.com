/**
 * What an action is. Each has one file in actions/, with everything about it: its name, its values and
 * their limits, the sentence on its card and what it does to a picture. To add one: write that file, and
 * give it a line in actions/index.ts. Its controls come from its values; one that's set on the picture
 * itself (a crop frame, a color to pick) also names its own parts in ui/parts.ts.
 */
import type { SaveAs } from './formats.ts';

// ---------------------------------------------------------------- values
/** A value an action has. `clean` makes something usable of whatever comes in: a link is written by anyone. */
interface Kind<T> {
	label: string;
	start: T;
	clean(raw: unknown): T;
	/** Shows only then, given the other values. */
	when?: (v: any) => boolean;
}
export interface NumberKind extends Kind<number> {
	kind: 'number';
	min: number;
	max: number;
	/** What − and + go by. */
	step: number;
	/** Decimals that can be typed. */
	places: number;
	unit: string;
	usual: Array<{ value: number; label: string }>;
}
export interface ChoiceKind<T extends string> extends Kind<T> {
	kind: 'choice';
	options: Array<{ value: T; label: string }>;
}
export interface ColorKind extends Kind<string> {
	kind: 'color';
	/** "See-through" is one of the choices. It's kept as 'none'. */
	clear: boolean;
	/** The value that gets the place, when the color is taken from the picture. */
	spot?: string;
}
export interface YesKind extends Kind<boolean> {
	kind: 'yes';
}
export interface TextKind extends Kind<string> {
	kind: 'text';
	hint: string;
}
/** Set by a part of the action's own (ui/parts.ts), so nothing shows for it by itself. */
export interface OwnKind<T> extends Kind<T> {
	kind: 'own';
}
export type AnyKind = NumberKind | ChoiceKind<any> | ColorKind | YesKind | TextKind | OwnKind<any>;
export type Kinds = Record<string, AnyKind>;
export type Values = Record<string, unknown>;
export type ValuesOf<K extends Kinds> = { [N in keyof K]: K[N] extends Kind<infer T> ? T : never };

type When = { when?: (v: any) => boolean };
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

export function number(label: string, start: number, o: { min: number; max: number; step?: number; places?: number; unit?: string; usual?: Array<number | [number, string]> } & When): NumberKind {
	const places = o.places ?? 0;
	const unit = o.unit ?? '';
	return {
		kind: 'number', label, start, min: o.min, max: o.max, step: o.step ?? 1, places, unit, when: o.when,
		usual: (o.usual ?? []).map((u) => (typeof u === 'number' ? { value: u, label: `${u}${unit}` } : { value: u[0], label: u[1] })),
		clean: (raw) => (typeof raw === 'number' && Number.isFinite(raw) ? Number(clamp(raw, o.min, o.max).toFixed(places)) : start)
	};
}
export const choice = <T extends string>(label: string, start: NoInfer<T>, options: Record<T, string>, more: When = {}): ChoiceKind<T> => ({
	kind: 'choice', label, start, ...more,
	options: (Object.keys(options) as T[]).map((value) => ({ value, label: options[value] })),
	clean: (raw) => (typeof raw === 'string' && Object.hasOwn(options, raw) ? (raw as T) : start)
});
export const color = (label: string, start: string, { clear = false, ...more }: { clear?: boolean; spot?: string } & When = {}): ColorKind => ({
	kind: 'color', label, start, clear, ...more,
	clean: (raw) => (typeof raw === 'string' && (/^#[0-9a-f]{6}$/i.test(raw) || (clear && raw === 'none')) ? raw.toLowerCase() : start)
});
export const yes = (label: string, start: boolean, more: When = {}): YesKind => ({ kind: 'yes', label, start, ...more, clean: (raw) => (typeof raw === 'boolean' ? raw : start) });
export const text = (label: string, { hint = '', most = 200, ...more }: { hint?: string; most?: number } & When = {}): TextKind => ({
	kind: 'text', label, start: '', hint, ...more,
	clean: (raw) => (typeof raw === 'string' ? raw.slice(0, most) : '')
});
export const own = <T>(start: T, clean: (raw: unknown) => T): OwnKind<T> => ({ kind: 'own', label: '', start, clean });

// ---------------------------------------------------------------- actions
export const GROUPS = ['Time', 'Sound', 'Shape', 'Light and color', 'Blur and detail', 'Draw', 'Save as'] as const;
export type Group = (typeof GROUPS)[number];

/** What the cards need to know. Pictures, and video and sound, each add how theirs is done. */
export interface Action<V = any> {
	id: string;
	name: string;
	group: Group;
	/** One path on a 24-unit grid, drawn as a line. */
	icon: string;
	/** What else it's called, for the search. */
	words: string;
	values: Kinds;
	/** Its card's name, with what it's set to: "Rotate 10°". */
	says(v: V): string;
}

/** Pixels, and the size they stand for: the stage works on a smaller copy of the picture. */
export interface Picture {
	/** RGBA, a byte each, colors not multiplied by how solid they are. */
	data: Uint8ClampedArray<ArrayBuffer>;
	w: number;
	h: number;
	/** The real size, in pixels. */
	fullW: number;
	fullH: number;
	/** Something to know about what was done, for the step's card. */
	note?: string;
}
/** How many pixels of this copy one real pixel is. What's given in pixels is multiplied by it. */
export const scaleOf = (p: Picture) => Math.max(p.w / p.fullW, p.h / p.fullH);

/** Why a step can't do its work, in words for its card. The rest of the stack goes on without it. */
export class CannotDo extends Error {}

/** With these values it leaves the pixels alone. */
export const isQuiet = (a: PictureAction | undefined, v: unknown) => !!a && (!!a.quiet || !!a.empty?.(v));

export interface PictureAction<V = any> extends Action<V> {
	/** It can be limited to a part of the picture. Only for what leaves the size alone. */
	area?: true;
	/** It leaves the pixels alone, so what's done before it can still be saved as it is. */
	quiet?: true;
	/** What it does to the file itself, where the picture in it stays as it is. Null when that can't be done: then it's written anew. */
	file?(bytes: Uint8Array): Uint8Array<ArrayBuffer> | null;
	/** How the file is saved from here on. What comes after gets the picture as that file has it. */
	saves?(v: V): SaveAs;
	/** Nothing is drawn or picked yet, so it does nothing. */
	empty?(v: V): boolean;
	/** It comes out a little different in every size, like grain. */
	random?: true;
	/** The size that comes out, in real pixels. Left out: the same. */
	size?(v: V, w: number, h: number): [number, number];
	/** Better values to start with, from the picture it's added to. */
	begin?(p: Picture, v: V): Partial<V>;
	/**
	 * Does it. It may write in `p.data` and give `p` back: it gets a copy where the original is still
	 * needed. Throw CannotDo with the reason when it can't.
	 */
	run(p: Picture, v: V): Picture | Promise<Picture>;
}

type With<A, K extends Kinds> = Omit<A, 'values'> & { values: K };
/** An action on pictures, with the types of its values worked out from `values`. */
export const pictureAction = <K extends Kinds>(action: With<PictureAction<ValuesOf<K>>, K>): PictureAction => action as PictureAction;

export const startValues = (action: Action): Values => Object.fromEntries(Object.entries(action.values).map(([name, kind]) => [name, structuredClone(kind.start)]));
/** Its values, each made usable. */
export const cleanValues = (action: Action, raw: unknown): Values => {
	const given = raw && typeof raw === 'object' ? (raw as Values) : {};
	return Object.fromEntries(Object.entries(action.values).map(([name, kind]) => [name, Object.hasOwn(given, name) ? kind.clean(given[name]) : structuredClone(kind.start)]));
};
