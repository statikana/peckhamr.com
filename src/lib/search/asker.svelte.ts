/**
 * What's being asked: one for the whole site, so what's asked in the launcher goes on in Cosmo.
 *
 * The rig writes an answer to its end whether or not anyone looks (server/search/conversations.ts), so
 * nothing here can lose one. This brings a question to the server and then follows: all there is so far,
 * and the rest as it comes. A lost connection only means that it follows again (keepAt.ts).
 */
import { driveAction, fileUrl } from '../cosmo/drive/api';
import { jsonLines } from '../cosmo/rig/paths';
import { isFinal, SendError } from '../cosmo/sendParts';
import { inBase64, smallPhoto } from '../photo';
import type { Change, Conversation } from '../server/search/conversations';
import { aboutOf, isOneThing } from './about';
import { keepAt, watched } from './keepAt';
import { isLive, take, type Photo, type Shown } from './turns';

/** What the server knows of what's asked about (server/search/scope.ts). */
interface Subject {
	name: string;
	/** Why it can't be asked about, or ''; `soon`: it can in a minute. */
	why: string;
	soon?: boolean;
	note?: string;
	picture?: boolean;
}

/** Cosmo's API. What it throws is final if the site said no. */
async function call(query: string, init: RequestInit = {}): Promise<Response> {
	const res = await fetch(`/cosmo/api${query}`, { cache: 'no-store', ...init });
	if (res.ok) return res;
	const d = (await res.json().catch(() => null)) as { error?: string } | null;
	throw new SendError(d?.error || `The site answered ${res.status}`, isFinal(res.status));
}

/** Not randomUUID, which browsers only have on https. */
const newId = () => [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('');

class Asker {
	/** The open conversation; '' for a new one. */
	id = $state('');
	turns = $state<Shown[]>([]);
	/** What the next question is about (about.ts). What follows it stays with that. */
	about = $state('');
	subject = $state.raw<Subject>({ name: '', why: '' });
	/** What's typed, and the photo that goes with it. */
	draft = $state('');
	photo = $state.raw<Photo | null>(null);
	/** A photo is being made smaller. */
	fitting = $state(false);
	/** Why the last thing didn't work. */
	problem = $state('');
	/** No connection. It goes on by itself when there is one. */
	offline = $state(false);
	/** A kept conversation is on its way. */
	opening = $state(false);
	readonly busy = $derived(this.turns.some(isLive));
	/** There's something to ask, and it can be asked. */
	readonly ready = $derived(!this.busy && !this.opening && !this.fitting && !!(this.draft.trim() || this.photo) && !(this.subject.why && !this.subject.soon));

	#line = new AbortController();
	#sending = new AbortController();

	/** A new conversation: about this, or else about the course that was chosen last. */
	begin(about = isOneThing(this.about) ? '' : this.about) {
		this.#line.abort();
		this.#held = '';
		this.#kept = 0;
		for (const t of this.turns) if (t.own) URL.revokeObjectURL(t.own.url);
		[this.id, this.turns, this.problem, this.offline, this.opening] = ['', [], '', false, false];
		this.choose(about);
	}

	/** One that was kept. */
	open(id: string) {
		if (id === this.id) return this.refresh();
		this.begin();
		[this.id, this.opening] = [id, true];
		void this.#follow();
	}

	/** Another device may have gone on with it. While an answer is written, keepAt looks after that. */
	refresh() {
		if (this.id && !this.busy) void this.#follow();
	}

	choose(about: string, name = '') {
		this.about = about;
		this.subject = { name, why: '' };
		if (isOneThing(about)) void this.#look(about);
	}
	async #look(about: string) {
		const known = (await call(`?action=ask_about&about=${encodeURIComponent(about)}`).then((r) => r.json(), () => null)) as Subject | null;
		if (!known || this.about !== about) return;
		if (known.picture && !this.id) {
			// The model sees more in a picture than what was read on it.
			this.choose('');
			const picture = await fetch(fileUrl(aboutOf(about))).then((r) => r.blob(), () => null);
			return void (picture && (await this.attach(picture)));
		}
		this.subject = { ...known, name: known.name || this.subject.name };
		if (known.soon) setTimeout(() => this.about === about && void this.#look(about), 5000);
	}

	/** Something chosen, dropped or pasted. */
	async attach(picture: Blob | undefined) {
		if (!picture) return;
		this.problem = '';
		this.fitting = true;
		try {
			if (!picture.type.startsWith('image/')) throw new Error('Only a photo can go with a question. Add a file to Cosmo, and use “Ask about this” in its menu.');
			const blob = await smallPhoto(picture, 1600);
			this.detach();
			this.photo = { blob, url: URL.createObjectURL(blob) };
		} catch (err) {
			this.problem = (err as Error).message;
		}
		this.fitting = false;
	}
	detach() {
		if (this.photo) URL.revokeObjectURL(this.photo.url);
		this.photo = null;
	}

	/** Asks what's typed. */
	send() {
		if (!this.ready) return;
		const { draft, photo } = this;
		[this.draft, this.photo] = ['', null];
		this.ask(draft, photo);
	}
	/** Asks in the open conversation, or in a new one, which has its id right away. */
	ask(question: string, photo: Photo | null = null) {
		if (this.busy) return;
		this.id ||= newId();
		const n = (this.turns.at(-1)?.n ?? 0) + 1;
		this.turns.push({ n, at: Date.now(), question: question.trim(), whole: '', about: this.about, about_name: this.subject.name, photo: photo?.blob.type ?? '', own: photo ?? undefined, state: 'looking', sending: true, error: '', read: '', answer: '', sources: [] });
		const turn = this.turns.at(-1)!; // as Svelte follows it
		void this.#bring(turn, async () => ({ action: 'ask', id: this.id, n, question: turn.question, about: turn.about, photo: photo ? await inBase64(photo.blob) : '' }));
	}
	/** Once more, for one that didn't get its answer. */
	again(turn: Shown) {
		if (this.busy) return;
		Object.assign(turn, { state: 'looking', sending: true, error: '', whole: '', read: '', answer: '', sources: [], waiting: '', reading: 0 });
		void this.#bring(turn, async () => ({ action: 'ask_again', id: this.id, n: turn.n }));
	}

	stop() {
		const { id } = this;
		const turn = this.turns.find(isLive);
		if (!turn?.sending) return void driveAction({ action: 'ask_stop', id }).catch(() => (this.problem = 'That didn’t get through, so it’s still being written.'));
		this.#sending.abort();
		this.#takeBack(turn);
		// Only the site's answer may have been lost, and then it's being written.
		void driveAction({ action: this.id ? 'ask_stop' : 'ask_delete', id }).catch(() => {});
	}

	/** For good. */
	async remove(id: string) {
		await driveAction({ action: 'ask_delete', id });
		if (id === this.id) this.begin();
	}

	/** To the server, however long that takes: it knows a question that comes twice. Then what comes of it. */
	async #bring(turn: Shown, what: () => Promise<Record<string, unknown>>) {
		const { id } = this;
		const { signal } = (this.#sending = new AbortController());
		this.problem = '';
		try {
			const body = JSON.stringify(await what());
			// keepalive: it gets there even if the page is closed right after. Browsers only do that for 64 KB.
			const init = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: body.length < 50_000 };
			await keepAt(async (attempt) => void (await call('', { ...init, signal: attempt })), signal, (times) => (this.offline = times > 1 && this.id === id));
			if (signal.aborted || this.id !== id) return;
		} catch (err) {
			if (this.id !== id) return;
			this.#takeBack(turn);
			this.problem = (err as Error).message;
		}
		turn.sending = false;
		if (this.id) await this.#follow();
	}

	/** It never got there: what was typed goes back to where it was typed. */
	#takeBack(turn: Shown) {
		this.offline = false;
		if (turn.n <= this.#kept) return void Object.assign(turn, { state: 'stopped', sending: false });
		this.draft ||= turn.question;
		this.photo ??= turn.own ?? null;
		this.turns = this.turns.filter((t) => t.n !== turn.n);
		if (!this.turns.length) this.id = '';
	}

	/** How many turns the server is known to have. */
	#kept = 0;

	async #follow() {
		this.#line.abort();
		const { signal } = (this.#line = new AbortController());
		const { id } = this;
		let missing = 0;
		try {
			await keepAt(
				async (attempt) => {
					const res = await call(`?action=ask&id=${id}`, { signal: attempt }).catch((err) => {
						// Just asked on another page, which is still sending it.
						throw this.opening && (err as SendError).final && ++missing < 4 ? new Error('Not there yet') : err;
					});
					for await (const line of jsonLines<Conversation | Change>(watched(res))) {
						if (signal.aborted) return;
						this.#hear(line);
					}
					if (this.busy) throw new Error('It ended before the answer did');
				},
				signal,
				(times) => (this.offline = times > 1 && !missing)
			);
		} catch (err) {
			if (signal.aborted) return;
			this.begin();
			this.problem = (err as Error).message;
		}
	}

	#hear(line: Conversation | Change) {
		this.offline = false;
		if ('turns' in line) this.#held = ''; // it's in there
		else if (Object.keys(line).some((k) => k !== 'n' && k !== 'text')) this.#show();
		take(this.turns, line, (turn, text) => this.#hold(turn, text));
		if (!('turns' in line)) return;
		this.#kept = line.turns.length;
		if (!this.opening) return;
		this.opening = false;
		const last = this.turns.at(-1)!;
		this.choose(last.about, last.about_name);
	}

	#held = '';
	#into: Shown | undefined;
	#shown = 0;
	#timer: ReturnType<typeof setTimeout> | undefined;
	/** Typesetting the whole answer again for every word would crawl: five times a second is enough. */
	#hold(turn: Shown, text: string) {
		this.#held += text;
		this.#into = turn;
		if (performance.now() - this.#shown > 200) this.#show();
		else this.#timer ??= setTimeout(() => this.#show(), 200);
	}
	#show() {
		clearTimeout(this.#timer);
		this.#timer = undefined;
		if (this.#held && this.#into) this.#into.answer += this.#held;
		this.#held = '';
		this.#shown = performance.now();
	}
}
export const asker = new Asker();
