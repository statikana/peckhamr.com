/** For tests: the very ffmpeg the browser gets, run here. It isn't the machine's own, which is newer and can do more. */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { known, type Known } from './known.ts';

const at = dirname(createRequire(import.meta.url).resolve('@ffmpeg/core'));
const wasm = new WebAssembly.Module(readFileSync(join(at, 'ffmpeg-core.wasm')));

export class Ffmpeg {
	lines: string[] = [];
	files = new Map<string, Uint8Array | string>();
	/** Each run gets a new one, as in the browser: after some runs it can fall over the next. */
	private async start(args: string[]) {
		const { default: create } = await import(join(at, '../esm/ffmpeg-core.js'));
		const core = await create({ instantiateWasm: (imports: WebAssembly.Imports, done: (i: WebAssembly.Instance) => void) => (done(new WebAssembly.Instance(wasm, imports)), {}) });
		this.lines = [];
		core.setLogger((m: { message: string }) => this.lines.push(m.message));
		core.FS.mkdir('/fonts');
		for (const set of ['latin', 'latin-ext', 'greek', 'cyrillic']) core.FS.writeFile(`/fonts/${set}.woff`, readFileSync(join(at, `../../../../@fontsource/inter/files/inter-${set}-400-normal.woff`)));
		for (const [name, data] of this.files) core.FS.writeFile(name, data);
		core.exec('-hide_banner', ...args);
		return core;
	}
	async run(...args: string[]) {
		const core = await this.start(args);
		if (core.ret) throw new Error(`${args.join(' ')}\n${this.lines.slice(-12).join('\n')}`);
		const out = args.at(-1)!;
		if (out !== '-') this.files.set(out, core.FS.readFile(out));
	}
	async about(name: string): Promise<Known> {
		await this.start(['-i', name]);
		return known(this.lines)!;
	}
	async raw(...args: string[]): Promise<ArrayBuffer> {
		await this.run(...args, 'raw');
		return (this.files.get('raw') as Uint8Array).slice().buffer;
	}
	/** Samples, mono. */
	samples = async (name: string, rate = 8000) => new Int16Array(await this.raw('-i', name, '-map', '0:a:0', '-ac', '1', '-ar', String(rate), '-f', 's16le'));
	/** One picture, as RGBA. */
	async picture(name: string, t = 0) {
		const { w, h } = (await this.about(name)).video!;
		return { data: new Uint8ClampedArray(await this.raw('-ss', String(t), '-i', name, '-frames:v', '1', '-pix_fmt', 'rgba', '-f', 'rawvideo')), w, h };
	}
}
