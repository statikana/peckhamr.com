/** Questions about the notes and Cosmo's files. Kept while you read a source and come back; gone when the tab closes. */
import { jsonLines } from '../cosmo/rig/paths';
import type { AskSource } from '../server/search/ask';

export interface Answer {
	question: string;
	text: string;
	sources: AskSource[];
	/** Passages the model picks from, once they're found. */
	reading: number;
	state: 'looking' | 'writing' | 'done' | 'stopped' | 'failed';
	error: string;
}

class Asker {
	turns = $state<Answer[]>([]);
	busy = $state(false);
	#stop = new AbortController();

	/** `scope`: '' for everything, 'notes' for only the class notes, or a course. */
	async ask(question: string, scope: string) {
		if (this.busy || !question.trim()) return;
		const before = this.turns.filter((t) => t.text && t.state === 'done').map((t) => ({ question: t.question, answer: t.text }));
		this.turns.push({ question: question.trim(), text: '', sources: [], reading: 0, state: 'looking', error: '' });
		const turn = this.turns[this.turns.length - 1];
		this.busy = true;
		this.#stop = new AbortController();
		try {
			const res = await fetch('/notes/api', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ action: 'ask', question, course: scope === 'notes' ? '' : scope, notes_only: scope === 'notes', before: before.slice(-2) }),
				signal: this.#stop.signal
			});
			if (!res.ok || !res.headers.get('content-type')?.includes('ndjson')) throw new Error((await res.json().catch(() => null))?.error || `The site answered ${res.status}`);
			let waiting = '';
			let last = 0;
			// Typesetting the whole answer again for every word would crawl.
			const show = (now = performance.now()) => {
				turn.text += waiting;
				waiting = '';
				last = now;
			};
			for await (const l of jsonLines<{ state?: 'reading'; count?: number; sources?: AskSource[]; text?: string; done?: boolean; error?: string }>(res)) {
				if (l.state === 'reading') turn.reading = l.count ?? 0;
				if (l.sources) [turn.sources, turn.state] = [l.sources, 'writing'];
				if (l.text) waiting += l.text;
				if (waiting && performance.now() - last > 200) show();
				if (l.error) throw new Error(l.error);
				if (l.done) turn.state = 'done';
			}
			show();
			if (turn.state !== 'done') throw new Error('The answer broke off. Ask again.');
		} catch (err) {
			turn.state = this.#stop.signal.aborted ? 'stopped' : 'failed';
			turn.error = turn.state === 'failed' ? (err as Error).message : '';
		} finally {
			this.busy = false;
		}
	}
	stop() {
		this.#stop.abort();
	}
	clear() {
		this.stop();
		this.turns = [];
	}
}
export const asker = new Asker();
