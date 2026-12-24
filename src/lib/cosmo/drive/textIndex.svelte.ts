/** Search inside images, PDFs and recordings: their text is read in this browser and stored per file. */
import { extractSearchText, indexSourceFor, isSlowSource, type TextSource } from '../../studio/extractText';
import { count } from '../rig/paths';
import { driveAction, fileUrl, type DriveFile, type Toast } from './api';

type Item = Pick<DriveFile, 'id' | 'name' | 'mime_type' | 'size_bytes'> & { source: TextSource };

export function toIndexItem(f: Pick<DriveFile, 'id' | 'name' | 'mime_type' | 'size_bytes'>): Item | null {
	const source = indexSourceFor(f.mime_type, f.name);
	return source ? { id: f.id, name: f.name, mime_type: f.mime_type, size_bytes: f.size_bytes, source } : null;
}

export class TextIndex {
	waiting = $state<Item[]>([]);
	/** Recordings too, at roughly the speed they play. */
	withSlow = $state(false);
	running = $state(false);
	done = $state(0);
	label = $state('');
	stopping = $state(false);
	#queue: Item[] = [];
	#current = '';
	/** Files that failed (HEIC outside Safari, say) aren't tried again until the page reloads. */
	#skip = new Set<string>();
	readonly #toast: Toast;
	readonly #after: () => void;

	fast = $derived(this.waiting.filter((u) => !isSlowSource(u.source)));
	slow = $derived(this.waiting.filter((u) => isSlowSource(u.source)));
	/** With only recordings left, the button offers those instead of nothing. */
	batch = $derived(this.fast.length ? (this.withSlow ? [...this.fast, ...this.slow] : this.fast) : this.slow);
	summary = $derived([this.fast.length && count(this.fast.length, 'image or PDF', 'images and PDFs'), this.slow.length && count(this.slow.length, 'recording')].filter(Boolean).join(' and '));
	button = $derived(this.fast.length ? `Read ${count(this.batch.length, 'file')}` : `Transcribe ${count(this.batch.length, 'recording')}`);

	constructor(toast: Toast, after: () => void) {
		this.#toast = toast;
		this.#after = after;
	}

	async load() {
		const d = (await fetch('/cosmo/api?action=unindexed', { cache: 'no-store' }).then((r) => r.json()).catch(() => null)) as { ok?: boolean; files?: DriveFile[] } | null;
		if (d?.ok) this.waiting = (d.files ?? []).map(toIndexItem).filter((x): x is Item => !!x && !this.#skip.has(x.id));
	}
	/** Fresh uploads: images and PDFs are read right away on a computer; phones are too slow at it. */
	uploaded(files: DriveFile[], phone: boolean) {
		const items = files.map(toIndexItem).filter((x): x is Item => !!x);
		this.waiting = [...items, ...this.waiting];
		const quick = items.filter((i) => !isSlowSource(i.source));
		if (!phone && quick.length) this.add(quick);
	}
	forget(id: string) {
		this.waiting = this.waiting.filter((u) => u.id !== id);
	}
	add(items: Item[]) {
		const queued = new Set(this.#queue.map((q) => q.id));
		for (const it of items) if (!queued.has(it.id) && it.id !== this.#current) this.#queue.push(it);
		if (!this.running) void this.#run();
	}
	async #run() {
		this.running = true;
		this.stopping = false;
		this.done = 0;
		let failed = 0;
		while (this.#queue.length && !this.stopping) {
			const it = this.#queue.shift()!;
			this.#current = it.id;
			this.label = `${it.name}: downloading`;
			try {
				const res = await fetch(fileUrl(it));
				if (!res.ok) throw new Error(String(res.status));
				const text = await extractSearchText(new File([await res.blob()], it.name, { type: it.mime_type }), it.source, (_pct, label) => (this.label = `${it.name}: ${label}`));
				await driveAction({ action: 'set_file_text', id: it.id, source: it.source, text });
				this.done++;
			} catch {
				this.#skip.add(it.id);
				failed++;
			}
			this.forget(it.id);
		}
		this.#queue = [];
		this.#current = this.label = '';
		this.running = false;
		if (this.done || failed) this.#toast(`${count(this.done, 'file')} can be searched now${failed ? `, ${failed} couldn’t be read` : ''}`, failed && !this.done ? 'err' : 'ok');
		if (this.done) this.#after();
	}
}
