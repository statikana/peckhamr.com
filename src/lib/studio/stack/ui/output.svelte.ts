/** The finished file and where it goes: down to the device, to Cosmo, on the clipboard, or to whoever it's shared with. */
import { byId } from '../actions/index.ts';
import { toCosmo } from '../cosmo.ts';
import type { Made } from '../engine/talk.ts';
import { download } from '../save.ts';
import type { Work } from '../work.svelte.ts';
import { stem } from './words.ts';

/** Whether this device has a sheet to share files with. */
export const shares = typeof navigator !== 'undefined' && !!navigator.canShare?.({ files: [new File([''], 'a.png', { type: 'image/png' })] }) && matchMedia('(pointer: coarse)').matches;

/** Only PNG can go on the clipboard. */
async function png(m: Made): Promise<Blob> {
	if (m.blob.type === 'image/png') return m.blob;
	const image = await createImageBitmap(m.blob);
	const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
	canvas.getContext('2d')!.drawImage(image, 0, 0);
	image.close();
	const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
	if (!blob) throw new Error('This picture is too big to copy');
	return blob;
}

export class Output {
	#work: Work;
	#called: () => string;
	/** A name typed by the person. Without one it's called like the file. */
	named = $state('');
	/** What's going on: 'save', 'cosmo', 'share' or 'copy'. */
	waiting = $state('');
	said = $state('');
	/** Where it went, and which result that was: another one can be saved again. */
	sent = $state<{ key: string; id: string; folder: string } | null>(null);

	/** `called`: what it's named without a name of its own. */
	constructor(work: Work, called = () => stem(work.source!.name)) {
		this.#work = work;
		this.#called = called;
	}
	ending = (m: Made) => (m.same ? (/\.[^./]+$/.exec(this.#work.source!.name)?.[0].slice(1) ?? m.save.to) : m.save.to);
	nameOf = (m: Made) => `${this.named.trim() || this.#called()}.${this.ending(m)}`;

	/** Once the file is there. It may take a moment, with a way to stop. */
	async #when(what: string, then: (m: Made) => unknown) {
		if (this.waiting) return;
		this.waiting = what;
		this.said = '';
		try {
			await then(await this.#work.engine.file());
		} catch (err) {
			// Stopped, or put away again by the person.
			if (!['changed', 'stopped', 'AbortError'].includes((err as Error).message) && (err as Error).name !== 'AbortError') this.said = (err as Error).message;
		} finally {
			this.waiting = '';
		}
	}
	save = () => this.#when('save', (m) => download(m.blob, this.nameOf(m)));
	cosmo = () =>
		this.#when('cosmo', async (m) => {
			if (this.sent?.key === m.key) return;
			const { editor, cosmo, source } = this.#work;
			const steps = editor.steps.filter((s) => s.on).map((s) => byId.get(s.do)!.says(s.values));
			this.sent = { key: m.key, ...(await toCosmo(m.blob, this.nameOf(m), cosmo?.folder ?? '', [source!.name, ...steps].join(' · '))) };
		});
	share = () => this.#when('share', (m) => navigator.share({ files: [new File([m.blob], this.nameOf(m), { type: m.blob.type })] }));
	copy = async () => {
		if (this.waiting) return;
		this.said = '';
		this.waiting = 'copy';
		try {
			// Safari wants to be asked at the click itself, with a promise of what's coming.
			await navigator.clipboard.write([new ClipboardItem({ 'image/png': this.#work.engine.file().then(png) })]);
			this.said = 'Copied';
		} catch {
			this.said = 'This browser wouldn’t copy it';
		} finally {
			this.waiting = '';
		}
	};
}
