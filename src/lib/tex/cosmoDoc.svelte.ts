/**
 * A document that lives in Cosmo: read from there, and saved back by itself while it's being written.
 * If it changed there in the meantime (on the laptop, in another tab), nothing is overwritten until
 * the writer has said which one to keep. Building it brings its figures along and puts the PDF next
 * to it (server/studio/texProject.ts).
 */
const API = '/cosmo/api';
const WAIT_MS = 1200;

async function sha256(text: string): Promise<string> {
	const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
	return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function fetchText(id: string): Promise<string> {
	const res = await fetch(`${API}?action=download&id=${encodeURIComponent(id)}`, { cache: 'no-store' });
	if (!res.ok) throw new Error(res.status === 401 || res.status === 403 ? 'Sign in to open files from Cosmo' : 'That file isn’t in Cosmo any more');
	try {
		return new TextDecoder('utf-8', { fatal: true }).decode(await res.arrayBuffer());
	} catch {
		throw new Error('That file isn’t UTF-8 text, so it can’t be edited here');
	}
}

export class CosmoDoc {
	readonly id: string;
	readonly name: string;
	readonly folder: string;
	state = $state<'saved' | 'saving' | 'changed' | 'failed'>('saved');
	error = $state('');
	/** What Cosmo has, as far as this page knows. */
	#there: string;
	#timer: ReturnType<typeof setTimeout> | undefined;
	#saving: Promise<void> = Promise.resolve();

	private constructor(id: string, name: string, folder: string, text: string) {
		this.id = id;
		this.name = name;
		this.folder = folder;
		this.#there = text;
	}

	static async open(id: string): Promise<{ doc: CosmoDoc; text: string }> {
		const [where, text] = await Promise.all([fetch(`${API}?action=locate&id=${encodeURIComponent(id)}`, { cache: 'no-store' }).then((r) => r.json()), fetchText(id)]);
		if (!where.ok) throw new Error(where.error || 'That file isn’t in Cosmo any more');
		return { doc: new CosmoDoc(id, where.name, where.folder_id, text), text };
	}

	/** Its folder in Cosmo. */
	get href() {
		return this.folder ? `/cosmo/#folder=${this.folder}` : '/cosmo/';
	}

	/** Called on every change; saves once the typing pauses. */
	edited(text: string) {
		clearTimeout(this.#timer);
		if (text === this.#there || this.state === 'changed') return;
		this.state = 'saving';
		this.#timer = setTimeout(() => void this.save(text), WAIT_MS);
	}

	/** Saves now. Afterwards `state` says how it went. */
	save(text: string, { force = false, keepalive = false } = {}): Promise<void> {
		clearTimeout(this.#timer);
		this.#saving = this.#saving.then(() => this.#send(text, force, keepalive));
		return this.#saving;
	}

	async #send(text: string, force: boolean, keepalive: boolean) {
		if (!force && (this.state === 'changed' || text === this.#there)) {
			if (this.state === 'saving') this.state = 'saved';
			return;
		}
		this.state = 'saving';
		try {
			const res = await fetch(API, {
				method: 'POST',
				keepalive,
				headers: { 'Content-Type': 'application/x-tex', 'X-Replace-Id': this.id, 'X-Source-Device': 'tex', ...(force ? {} : { 'X-If-Sha256': await sha256(this.#there) }) },
				body: text
			});
			if (res.status === 409) return void (this.state = 'changed');
			const d = await res.json().catch(() => ({}));
			if (!res.ok || !d.ok) throw new Error(d.error || `The site answered ${res.status}`);
			this.#there = text;
			this.error = '';
			this.state = 'saved';
		} catch (err) {
			this.error = err instanceof TypeError ? 'no connection' : (err as Error).message;
			this.state = 'failed';
		}
	}

	/** Gives up what's here for what Cosmo has. */
	async reload(): Promise<string> {
		clearTimeout(this.#timer);
		this.#there = await fetchText(this.id);
		this.state = 'saved';
		return this.#there;
	}
}
