/** The newest things in the Inbox, as the site tells it. Asks again while something is still to come. */
import type { Captured, Wait } from '../../server/inbox/list';
import { driveAction } from '../drive/api';
import type { Capture } from './outbox';
import type { Filed } from './send';

const FIRST = 3_000;
const MOST = 60_000;

class Latest {
	files = $state.raw<Captured[]>([]);
	/** The Inbox's id in Cosmo, '' before there is one. */
	folder = $state('');
	wait = $state.raw<Wait>({ why: '', until: null });
	/** '': it's all there. */
	state = $state<'loading' | 'offline' | 'signed-out' | 'failed' | ''>('loading');
	/** The last one moved to the trash, to take it back. */
	trashed = $state.raw<Captured | null>(null);
	#timer: ReturnType<typeof setTimeout> | undefined;
	#pause = FIRST;
	#asked = 0;
	#open = false;

	open(): () => void {
		this.#open = true;
		const back = () => {
			this.#pause = FIRST;
			if (document.visibilityState === 'visible') void this.refresh();
			else clearTimeout(this.#timer);
		};
		document.addEventListener('visibilitychange', back);
		addEventListener('online', back);
		back();
		return () => {
			this.#open = false;
			clearTimeout(this.#timer);
			document.removeEventListener('visibilitychange', back);
			removeEventListener('online', back);
		};
	}

	/** One just arrived: it's shown at once, and what becomes of it follows. */
	add(c: Capture, f: Filed) {
		const kind = c.kind === 'recording' ? 'recording' : c.mime.startsWith('image/') ? 'picture' : 'file';
		if (!this.files.some((x) => x.id === f.id)) this.files = [{ id: f.id, name: f.name, mime_type: c.mime, size_bytes: c.size, created_at: c.at, updated_at: 0, kind, state: '', words: '', more: false, pct: 0, error: '', again: false }, ...this.files];
		this.#pause = FIRST;
		if (this.#open) void this.refresh();
	}

	async trash(f: Captured) {
		await driveAction({ action: 'trash', target_type: 'file', id: f.id });
		this.trashed = f;
		await this.refresh();
	}
	async takeBack() {
		await driveAction({ action: 'restore', target_type: 'file', id: this.trashed!.id });
		this.trashed = null;
		await this.refresh();
	}

	refresh = async () => {
		clearTimeout(this.#timer);
		const n = ++this.#asked;
		const res = await fetch('/cosmo/api?action=captures').catch(() => null);
		const d = (await res?.json().catch(() => null)) as { ok?: boolean; files: Captured[]; folder: string; wait: Wait } | null;
		if (n !== this.#asked) return; // asked again meanwhile
		if (d?.ok) {
			if (JSON.stringify(d.files) !== JSON.stringify(this.files)) this.#pause = FIRST;
			this.files = d.files;
			this.folder = d.folder;
			this.wait = d.wait;
			this.state = '';
		} else this.state = !res ? 'offline' : res.status === 401 || res.status === 403 ? 'signed-out' : 'failed';
		if (!this.#open || document.visibilityState !== 'visible' || !this.files.some((f) => f.state === 'waiting' || f.state === 'working')) return;
		this.#timer = setTimeout(this.refresh, this.#pause);
		this.#pause = Math.min(MOST, this.#pause * 1.3);
	};
}

export const latest = new Latest();
