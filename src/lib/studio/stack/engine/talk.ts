/** What the page and its workers say to each other. */
import type { Values } from '../action.ts';
import type { SaveAs } from '../formats.ts';
import type { Step } from '../stack.ts';

/** What a stack starts from. */
export interface Source {
	id: string;
	name: string;
	/** Left out for a picture that only the page can make, like a page of a PDF: it's asked for with `open`. */
	file?: Blob;
}
/** What every order has: which picture, what's done to it (as the person set it: `finished` is up to the worker), and how many pixels there's room for. */
interface Base {
	source: Source;
	steps: Step[];
	most: number;
}

/** Small copies for the stage and the cards, right away. The newest one wins. */
export interface LookOrder extends Base {
	kind: 'look';
	/** What the stage needs, by the keys of `keysOf`. The first is the one that shows. */
	want: string[];
	/** What the stage has of those: how many pixels long. */
	has: Record<string, number>;
	/** Cards that have their picture. */
	cards: string[];
	/** How long the stage's longer side is, in pixels of the screen. */
	longest: number;
}
/** The full size: the finished file, and what's really there after a Convert or when it's zoomed in. */
export interface MakeOrder extends Base {
	kind: 'make';
	/** Whether the finished file is wanted, or only the view. */
	file: boolean;
	/** What the stage wants to have exactly, and no longer than this. */
	view: { key: string; longest: number } | null;
	/** The step that's open. What goes into it is kept, since that's what's needed next. */
	open: number;
	/** For a result that isn't for the page's own stack: it comes back with it. */
	n?: number;
	/** Bytes that may be kept. */
	room: number;
}
export type ToWorker =
	| LookOrder
	| MakeOrder
	/** Better values for a step that's about to be added after `steps`. */
	| (Base & { kind: 'begin'; n: number; do: string; values: Values; longest: number })
	/** Never mind the last `make`. */
	| { kind: 'stop' }
	/** The answer to `open`. */
	| { kind: 'opened'; id: string; picture: ImageBitmap | null };

export interface SourceInfo {
	w: number;
	h: number;
	/** The file's own size, where there isn't room for that much here. */
	was: [number, number] | null;
	/** What it's saved as without a Convert. */
	own: SaveAs;
	/** What the file says besides the picture: "the place". */
	hidden: string[];
	/** The format it came in, where that can't be written: "HEIC". */
	from: string;
}
export interface Made {
	/** Of the stack it was made by. */
	key: string;
	blob: Blob;
	w: number;
	h: number;
	save: SaveAs;
	/** What it took to stay under a size. */
	quality: number;
	/** It's the file as it came, byte for byte. */
	same: boolean;
	/** What there is to know about how it was saved. */
	note: string;
	n?: number;
}
export type FromWorker =
	| ({ kind: 'source'; id: string } & SourceInfo)
	| { kind: 'small'; key: string; picture: ImageBitmap; w: number; h: number; problem: string; note: string }
	/** `rough`: what saving did to it isn't in there. `front`: it's the one the order wanted to show. */
	| { kind: 'stage'; key: string; picture: ImageBitmap; w: number; h: number; rough: boolean; front: boolean }
	| { kind: 'begun'; n: number; values: Values }
	/** `slow`: it can't be stopped in between. */
	| { kind: 'progress'; done: number; what: string; slow: boolean }
	| ({ kind: 'made' } & Made)
	/** Please make this one, or try to open it with an <img>. */
	| { kind: 'open'; id: string }
	/** The file couldn't be opened, or the result with this key couldn't be made. */
	| { kind: 'failed'; of: 'source' | 'make'; id: string; n?: number; message: string };
export type Tell = (message: FromWorker, give?: Transferable[]) => void;
