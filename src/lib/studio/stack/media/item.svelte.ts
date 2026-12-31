/** One file that's open: what's in it, how it sounds, and what was found out about it. */
import { INPUT } from './carry.ts';
import { ffmpeg, lookInto } from './ffmpeg.ts';
import type { Heard } from './flow.ts';
import type { Known } from './known.ts';
import { BIN, read, type Shape } from './shape.ts';

/** Enough to see how loud it is, and little to hold. */
const RATE = 8000;
/** So many seconds are listened to at a time: 10 MB. */
const PART = 600;

export class Item {
	id = Math.random().toString(36).slice(2);
	name: string;
	/** As it's worked on. It can be another one than what came, where that one couldn't be used as it was. */
	file = $state.raw<File>(new File([], ''));
	/** Bytes of what came. */
	size: number;
	/** For playing it. */
	url = $state('');
	known = $state.raw<Known | null>(null);
	problem = $state('');
	/** It can be worked on, but how loud it is isn't known. */
	deaf = $state(false);
	/** All of it, once it's all listened to. */
	shape = $state.raw<Shape | null>(null);
	/** What's listened to by now. */
	partly = $state.raw<Shape | null>(null);
	heard: Heard = new Map();
	/** Goes up when `heard` has something new. */
	news = $state(0);
	#end = new AbortController();
	ready: Promise<void>;

	/** `listen`: its shape is wanted too. */
	constructor(file: File, listen = true) {
		this.name = file.name;
		this.size = file.size;
		this.ready = this.#open(file);
		void this.ready.then(async () => {
			if (!listen || !this.known?.audio) return;
			await this.#listen().catch(() => {
				if (this.#end.signal.aborted) return;
				this.deaf = true;
				// Nothing in it is taken for a pause then, and what waits for it goes on.
				this.shape = new Float32Array(Math.max(1, Math.round(this.known!.duration / BIN))).fill(1);
			});
		});
	}
	async #open(file: File) {
		try {
			const it = await lookInto(file);
			this.file = it.file;
			this.url = URL.createObjectURL(it.file);
			this.known = it.known;
		} catch (err) {
			this.problem = (err as Error).message;
		}
	}
	async #listen() {
		const { file, known } = this;
		const { signal } = this.#end;
		const shape = new Float32Array(Math.max(1, Math.round(known!.duration / BIN)));
		for (let from = 0; from < known!.duration; from += PART) {
			const args = [...(from ? ['-ss', String(from)] : []), '-t', String(PART), '-i', INPUT, '-map', '0:a:0', '-af', 'aresample=async=1:first_pts=0', '-ac', '1', '-ar', String(RATE), '-f', 's16le', 'sound'];
			const { out } = await ffmpeg({ args, out: 'sound' }, { file, signal });
			read(new Int16Array(await out!.arrayBuffer()), RATE, shape, from * RATE);
			this.partly = shape.subarray();
		}
		this.shape = shape;
	}
	close() {
		this.#end.abort(new Error('stopped'));
		if (this.url) URL.revokeObjectURL(this.url);
	}
}
