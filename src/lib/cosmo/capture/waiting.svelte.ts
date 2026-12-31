/**
 * What's on this device and not in Cosmo yet, and its way there. It's tried when something comes in,
 * when the connection is back, when the page is opened or comes to the front again (iOS sends nothing in
 * the background), and now and then in between. Nothing is ever given up: only Cosmo's answer, or Ryan,
 * takes something away from here.
 */
import { keepAwake } from '../../awake';
import { captureName } from './names';
import { Outbox, hold, ifLeft, newId, type Capture } from './outbox';
import { StillHere, sendCapture, type Filed, type Reason } from './send';

const AGAIN_AFTER = [5_000, 15_000, 60_000, 300_000];

class Waiting {
	items = $state.raw<Capture[]>([]);
	/** What's being sent, and how many bytes of it are gone. */
	now = $state.raw<{ id: string; sent: number; size: number } | null>(null);
	/** Why the last try ended. '' while there's nothing wrong. */
	reason = $state<Reason | ''>('');
	message = $state('');
	offline = $state(false);
	/** What didn't get this far, in words. */
	notices = $state<string[]>([]);
	/** What to know before relying on it: this browser keeps nothing, or not for long. */
	warning = $state('');
	/** Told when Cosmo has one. */
	onfiled: ((c: Capture, f: Filed) => void) | null = null;

	readonly outbox = new Outbox();
	#stop: AbortController | null = null;
	#more = false;
	#tries = 0;
	#timer: ReturnType<typeof setTimeout> | undefined;
	#others: BroadcastChannel | null = null;

	/** While the page is open. Gives back what ends it: what's on its way still gets there. */
	open(): () => void {
		this.offline = !navigator.onLine;
		this.#others = new BroadcastChannel('capture');
		this.#others.onmessage = () => void this.refresh();
		const back = () => {
			this.offline = !navigator.onLine;
			if (document.visibilityState === 'visible') void this.#leftovers().then(this.send);
		};
		const gone = () => (this.offline = true);
		addEventListener('online', back);
		addEventListener('offline', gone);
		document.addEventListener('visibilitychange', back);
		back();
		void this.#check();
		return () => {
			removeEventListener('online', back);
			removeEventListener('offline', gone);
			document.removeEventListener('visibilitychange', back);
			this.#others?.close();
			this.#others = null;
		};
	}

	async refresh() {
		this.items = await this.outbox.list();
	}
	async #changed() {
		await this.refresh();
		this.#others?.postMessage('');
	}

	async #check() {
		if (!(await this.outbox.works())) {
			this.warning = 'This browser can’t store anything for this page. What you capture is only safe once it’s sent, so keep the page open until then.';
			return;
		}
		// Safari and Firefox refuse this one in a private window, and store things only until it's closed.
		const lasting = await navigator.storage?.getDirectory?.().then(() => true, () => false);
		if (lasting === false) this.warning = 'This looks like a private window. What’s still waiting here is gone when you close it.';
		const room = await navigator.storage?.estimate?.().catch(() => null);
		const left = room?.quota ? room.quota - (room.usage ?? 0) : Infinity;
		if (left < 50 * 1024 ** 2) this.warning = `There’s hardly any room left on this device (${Math.round(left / 1024 ** 2)} MB). Long recordings and big files may not fit.`;
	}

	/** What an earlier visit didn't finish: it crashed, or was closed in the middle. */
	async #leftovers() {
		for (const c of await this.outbox.list())
			if (c.state === 'filling')
				await ifLeft(c.id, async () => {
					// It may have been finished between looking and getting here.
					if ((await this.outbox.list()).find((x) => x.id === c.id)?.state !== 'filling') return;
					if (c.kind === 'recording' && c.pieces) return this.outbox.save({ ...c, state: 'ready', note: 'It was cut off here. This is what was stored until then.' });
					await this.outbox.remove(c.id);
					if (c.kind !== 'recording') this.notices.push(`“${c.name}” wasn’t stored completely before the page closed. Choose it again.`);
				}).catch((err) => console.warn('[capture]', c.id, err));
		await this.#changed();
	}

	/** Takes files in: onto this device first, then to Cosmo. */
	async add(files: File[], kind: 'photo' | 'file') {
		void navigator.storage?.persist?.().catch(() => {});
		const now = Date.now();
		const taken = files.flatMap((file, i) => {
			if (!file.size) return this.notices.push(`“${file.name}” is empty.`), [];
			const at = now + i; // so they stay in order
			return { file, c: { id: newId(at), kind, name: captureName(file, now, kind === 'photo'), mime: file.type, at, size: 0, pieces: 0, state: 'filling' } as Capture };
		});
		const holds = await Promise.all(taken.map(({ c }) => hold(c.id)));
		for (const { c } of taken) await this.outbox.save(c);
		await this.#changed();
		for (const [i, { file, c }] of taken.entries()) {
			try {
				await this.outbox.fill(c, file);
			} catch {
				await this.outbox.remove(c.id).catch(() => {});
				this.notices.push(`“${file.name}” couldn’t be read. If it’s in iCloud, open it there once and try again.`);
			}
			holds[i]();
			void this.send();
		}
		await this.#changed();
	}

	/** Ryan doesn't want this one. */
	async drop(id: string) {
		if (this.now?.id === id) this.#stop?.abort();
		await this.outbox.remove(id);
		await this.#changed();
		// Parts of it may be there already. If this doesn't arrive, the nightly sweep takes them.
		void fetch('/cosmo/api', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'upload_abort', file_id: id }) }).catch(() => {});
		void this.send();
	}

	/** Sends what's ready, oldest first. Asked again while it does, it looks once more before it ends. */
	send = async (): Promise<void> => {
		clearTimeout(this.#timer);
		if (this.#stop && !this.#stop.signal.aborted) return void (this.#more = true);
		const stop = (this.#stop = new AbortController());
		// One tab at a time, and the one in front takes over: a tab in the background may be asleep. Two at
		// once would do no harm, only send it twice.
		await navigator.locks.request('capture sending', { steal: true }, () => this.#pass(stop.signal)).catch(() => stop.abort());
		if (this.#stop === stop) this.#stop = this.now = null;
		if (stop.signal.aborted) return;
		if (this.#more) return void this.send();
		if (this.items.some((c) => c.state === 'ready')) this.#timer = setTimeout(this.send, AGAIN_AFTER[Math.min(this.#tries++, AGAIN_AFTER.length - 1)]);
	};

	async #pass(signal: AbortSignal) {
		let letSleep: (() => void) | undefined;
		let wrong: { reason: Reason; message: string } | null = null;
		const tried = new Set<string>();
		this.#more = false;
		for (;;) {
			await this.refresh();
			const c = this.items.find((x) => x.state === 'ready' && !tried.has(x.id));
			if (!c || signal.aborted) break;
			tried.add(c.id);
			letSleep ??= keepAwake();
			this.now = { id: c.id, sent: 0, size: c.size };
			try {
				const source = await this.outbox.source(c);
				const filed = await sendCapture(c, source, { signal, onProgress: (sent) => !signal.aborted && (this.now = { id: c.id, sent, size: source.size }) });
				await this.outbox.remove(c.id);
				this.#tries = 0;
				this.onfiled?.(c, filed);
				await this.#changed();
			} catch (err) {
				if (signal.aborted) break;
				wrong = { reason: err instanceof StillHere ? err.reason : 'site', message: (err as Error).message };
				// Without a connection, a sign-in or room, the others get no further.
				if (wrong.reason !== 'site') break;
			}
		}
		letSleep?.();
		if (signal.aborted) return;
		this.now = null;
		this.reason = wrong?.reason ?? '';
		this.message = wrong?.message ?? '';
	}
}

/** One for the whole site: what's being sent goes on while Ryan looks at other pages. */
export const waiting = new Waiting();
