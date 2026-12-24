/**
 * Files on their way into Cosmo. One queue for the whole site, so an upload goes on while you look at
 * other folders or other pages; only closing the tab ends it. Small files go in one request, bigger
 * ones in parts (sendParts.ts).
 */
import { SendError, cancelled, isCancelled, isFinal, persist, putPart, sendParts } from '../sendParts';
import type { DriveFile } from './api';

const WHOLE_MAX = 20 * 1024 * 1024;

export type Sent = Pick<DriveFile, 'id' | 'name' | 'mime_type' | 'size_bytes' | 'folder_id'>;
export interface Batch {
	sent: Sent[];
	failed: Array<{ name: string; error: string }>;
	cancelled: boolean;
}

interface Waiting {
	file: File;
	folder: string;
}

async function call<T>(body: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
	const res = await fetch('/cosmo/api', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal }).catch((err) => {
		throw isCancelled(err) ? err : new SendError('The connection dropped');
	});
	const d = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
	if (!res.ok || !d.ok) throw new SendError(d.error || `The site answered ${res.status}`, isFinal(res.status));
	return d as T;
}

class Uploads {
	/** The file being sent, or null. */
	now = $state.raw<{ name: string; size: number } | null>(null);
	/** Bytes of it that are gone. */
	sent = $state(0);
	/** Which one it is, of how many. */
	at = $state(0);
	of = $state(0);
	/** Rough seconds left for this file; 0 = can't tell yet. */
	left = $state(0);

	#queue: Waiting[] = [];
	#stop = new AbortController();
	#lock: WakeLockSentinel | null = null;
	/** Told when a queue has run dry. Set by the Cosmo page while it's open. */
	onDone: ((b: Batch) => void) | null = null;

	get percent(): number {
		return this.now ? Math.floor((100 * this.sent) / Math.max(1, this.now.size)) : 0;
	}

	add(files: File[], folder: string) {
		this.#queue.push(...files.map((file) => ({ file, folder })));
		this.of += files.length;
		if (!this.now) void this.#run();
	}

	cancel() {
		this.#queue = [];
		this.#stop.abort();
	}

	async #run() {
		const batch: Batch = { sent: [], failed: [], cancelled: false };
		this.#stop = new AbortController();
		addEventListener('beforeunload', this.#warn);
		document.addEventListener('visibilitychange', this.#awake);
		this.#awake();
		for (let next = this.#queue.shift(); next; next = this.#queue.shift()) {
			const { file, folder } = next;
			this.at++;
			this.sent = 0;
			this.left = 0;
			this.now = { name: file.name, size: file.size };
			try {
				batch.sent.push(await (file.size > WHOLE_MAX ? this.#inParts(file, folder) : this.#whole(file, folder)));
			} catch (err) {
				if (isCancelled(err)) batch.cancelled = true;
				else batch.failed.push({ name: file.name, error: (err as Error).message });
			}
		}
		this.now = null;
		this.at = this.of = 0;
		removeEventListener('beforeunload', this.#warn);
		document.removeEventListener('visibilitychange', this.#awake);
		void this.#lock?.release().catch(() => {});
		this.#lock = null;
		this.onDone?.(batch);
	}

	async #whole(file: File, folder: string): Promise<Sent> {
		const form = new FormData();
		form.append('file', file, file.name);
		if (folder) form.append('folder_id', folder);
		form.append('source_device', 'web');
		// Not sent again by itself: it may have arrived without us hearing, and would be there twice.
		const res = await fetch('/cosmo/api', { method: 'POST', body: form, signal: this.#stop.signal }).catch((err) => {
			throw isCancelled(err) ? err : new Error('the connection dropped');
		});
		const d = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; files?: Sent[] };
		if (!d.ok || !d.files?.length) throw new Error(d.error || `the site answered ${res.status}`);
		return d.files[0];
	}

	async #inParts(file: File, folder: string): Promise<Sent> {
		const { signal } = this.#stop;
		const plan = await persist(() => call<{ file_id: string; parts: number; part_bytes: number }>({ action: 'upload_start', name: file.name, size: file.size, mime: file.type }, signal), signal);
		const began = Date.now();
		try {
			const parts = await sendParts(file, plan, (n, blob, onSent, s) => putPart(`/cosmo/api?action=upload_part&file_id=${plan.file_id}&part=${n}`, blob, onSent, s), {
				signal,
				onProgress: (sent) => {
					this.sent = sent;
					const sec = (Date.now() - began) / 1000;
					this.left = sec > 5 && sent ? Math.round((sec * (file.size - sent)) / sent) : 0;
				}
			});
			return (await persist(() => call<{ file: Sent }>({ action: 'upload_complete', file_id: plan.file_id, folder_id: folder, parts }), signal)).file;
		} catch (err) {
			void call({ action: 'upload_abort', file_id: plan.file_id }).catch(() => {});
			throw signal.aborted ? cancelled() : err;
		}
	}

	#warn = (e: BeforeUnloadEvent) => e.preventDefault();

	/** A phone that goes to sleep stops sending. Asked for again each time the page is back in view. */
	#awake = () => {
		if (document.visibilityState !== 'visible') return;
		void navigator.wakeLock
			?.request('screen')
			.then((l) => {
				if (this.now) this.#lock = l;
				else void l.release();
			})
			.catch(() => {});
	};
}

export const uploads = new Uploads();
