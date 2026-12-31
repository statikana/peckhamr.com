/** Everything that's open at once, with the same stack: as a ZIP, one PDF, one long picture, or into Cosmo. */
import { buildPdfFromJpegPages, type JpegPage } from '../pdf.ts';
import { stitchLayout } from '../stitch.ts';
import { startValues } from './action.ts';
import { byId } from './actions/index.ts';
import { toCosmo } from './cosmo.ts';
import type { Made } from './engine/talk.ts';
import type { SaveAs } from './formats.ts';
import { download } from './save.ts';
import type { Step } from './stack.ts';
import { stem } from './ui/words.ts';
import type { Work } from './work.svelte.ts';
import { zip } from './zip.ts';

export type How = 'zip' | 'pdf' | 'down' | 'side' | 'cosmo';
/** More than this in one picture is too much for a browser, on a phone much sooner. */
const MOST = () => (matchMedia('(pointer: coarse)').matches ? 16e6 : 80e6);
const LONGEST = 16_384;

export const nameOf = (name: string, m: Made) => (m.same ? name : `${stem(name)}.${m.save.to}`);

export class All {
	/** What's going on, or null. */
	busy = $state.raw<{ how: How; done: number; of: number } | null>(null);
	said = $state('');
	/** The folder in Cosmo they went to. */
	folder = $state('');
	#work: Work;
	constructor(work: Work) {
		this.#work = work;
	}

	async run(how: How) {
		if (this.busy) return;
		const { items, pdf } = this.#work;
		const name = pdf ? stem(pdf.file.name) : items.length > 1 ? `${stem(items[0].name)} and ${items.length - 1} more` : stem(items[0].name);
		this.said = this.folder = '';
		this.busy = { how, done: 0, of: items.length };
		try {
			if (how === 'zip') {
				const files: Array<{ name: string; blob: Blob }> = [];
				await this.#each(null, (m, of) => void files.push({ name: nameOf(of, m), blob: m.blob }));
				download(await zip(files), `${name}.zip`);
			} else if (how === 'cosmo') {
				await this.#each(null, async (m, of) => {
					this.folder = (await toCosmo(m.blob, nameOf(of, m), this.#work.cosmo?.folder ?? '', `${of}, from Studio`)).folder;
				});
				this.said = `${items.length} files are in Cosmo`;
			} else if (how === 'pdf') {
				const save = this.#saves();
				const pages: JpegPage[] = [];
				await this.#each({ to: 'jpg', quality: save.quality, fill: save.fill }, async (m) => void pages.push({ jpegBytes: new Uint8Array(await m.blob.arrayBuffer()), imgW: m.w, imgH: m.h }));
				download(buildPdfFromJpegPages(pages, save.page), `${name}.pdf`);
			} else await this.#stitch(how === 'down' ? 'vertical' : 'horizontal', name);
		} catch (err) {
			const why = (err as Error).message;
			this.said = why === 'stopped' ? 'Stopped' : why === 'changed' ? 'Stopped, because something changed' : why;
		} finally {
			this.busy = null;
		}
	}
	stop = () => this.#work.engine.stop();

	/** One after the other. `as`: in another format than the stack says. */
	async #each(as: Record<string, unknown> | null, then: (m: Made, name: string) => unknown) {
		const { items, engine, editor } = this.#work;
		const steps = as ? [...this.#withoutSaving(), convertTo(as)] : editor.steps;
		for (const [i, item] of items.entries()) {
			this.busy = { ...this.busy!, done: i };
			let made: Made;
			try {
				made = await engine.of(item, steps);
			} catch (err) {
				const why = (err as Error).message;
				throw ['stopped', 'changed'].includes(why) ? err : new Error(`${item.name}: ${why}`);
			}
			await then(made, item.name);
		}
	}
	/** Without the Convert at its end: it would only be done twice. */
	#withoutSaving(): Step[] {
		const { steps } = this.#work.editor;
		const last = steps.findLastIndex((s) => s.on && !byId.get(s.do)?.quiet);
		return steps.filter((s, i) => i <= last || !byId.get(s.do)?.saves);
	}
	/** How the stack says to save. */
	#saves(): SaveAs {
		const last = this.#work.editor.steps.findLast((s) => s.on && byId.get(s.do)?.saves);
		return byId.get('convert')!.saves!({ ...startValues(byId.get('convert')!), ...last?.values, ...(last ? {} : { to: 'pdf' }) } as never);
	}

	async #stitch(way: 'vertical' | 'horizontal', name: string) {
		const parts: Made[] = [];
		await this.#each({ to: 'png' }, (m) => void parts.push(m));
		const { width, height, positions } = stitchLayout(parts, way);
		if (Math.max(width, height) > LONGEST || width * height > MOST()) throw new Error(`Together that’s ${width} × ${height} pixels, too big for one picture. Resize them first`);
		const canvas = Object.assign(document.createElement('canvas'), { width, height });
		const ctx = canvas.getContext('2d')!;
		const last = this.#work.editor.steps.some((s) => s.on && byId.get(s.do)?.saves);
		const save = last ? this.#saves() : { ...this.#saves(), to: 'png' as const };
		if (save.to !== 'png') {
			ctx.fillStyle = save.fill;
			ctx.fillRect(0, 0, width, height);
		}
		for (const [i, { blob }] of parts.entries()) {
			const picture = await createImageBitmap(blob);
			ctx.drawImage(picture, positions[i].x, positions[i].y);
			picture.close();
		}
		const { write } = await import('./engine/write.ts');
		const { blob } = await write({ data: ctx.getImageData(0, 0, width, height).data as Uint8ClampedArray<ArrayBuffer>, w: width, h: height }, save);
		download(blob, `${name}.${save.to}`);
	}
}
const convertTo = (values: Record<string, unknown>): Step => ({ id: 'all', do: 'convert', on: true, values: { ...startValues(byId.get('convert')!), ...values } });
