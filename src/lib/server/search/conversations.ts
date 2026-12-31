/**
 * Ask's conversations: what was asked, what came of it and where it came from (site.sqlite: ask_*), and
 * the photos that went with it (file store: ask/<conversation>/<n>). They open and go on on any device.
 *
 * An answer is written to its end whoever is listening. `start` sets it going in this process, and its row
 * gets what's there every two seconds. `follow` gives everything so far and then the rest, to as many as
 * like. If the site stops halfway, as it does for every deploy, nothing writes that row any more, and
 * whoever reads it is told that it broke off.
 *
 * None of this is a passage (store.ts), so Ask never cites itself.
 */
import timers from 'node:timers/promises';
import { citedOf } from '../../search/cited.ts';
import { KeyError } from '../cosmo/keys.ts';
import { ModelAway } from '../platform/model.ts';
import { ask, WHERE, type AskSource } from './ask.ts';
import { subjectOf, type Subject } from './scope.ts';
import { unmarked } from './words.ts';

export interface AskTurn {
	/** 1 for the first question. */
	n: number;
	at: number;
	/** As it was typed. Empty for a photo without words. */
	question: string;
	/** What was meant, complete by itself, if that isn't the question: a follow-up, or what's on a photo. */
	whole: string;
	about: string;
	about_name: string;
	/** The type of its photo, or ''. */
	photo: string;
	/** 'unkept': asked before answers were kept. */
	state: 'looking' | 'writing' | 'done' | 'stopped' | 'failed' | 'unkept';
	error: string;
	/** How much of a file or folder it has read; '' when it looked through everything. */
	read: '' | 'whole' | 'parts';
	answer: string;
	/** What the answer names. While it's written, all it can. */
	sources: AskSource[];
	/** Only while it's looking: why it can't begin yet, and from how many passages it picks. */
	waiting?: string;
	reading?: number;
}
/** What's new in a turn; `text` comes after the answer that's there. */
export type Change = { n: number; text?: string } & Partial<AskTurn>;
/** The first line of `follow`. After it come Changes. */
export interface Conversation {
	id: string;
	turns: AskTurn[];
}

export interface Stores {
	site: Database;
	index: Database;
	files: FileStore;
}
type Photo = { type: string; bytes: Uint8Array };

/** An answer that's being written. */
interface Run {
	turn: AskTurn;
	stop: AbortController;
	/** Null when it has ended. */
	followers: Set<(change: Change | null) => void>;
}
/** By conversation: each has one answer at a time. On globalThis, or a second copy of this module would think they broke off. */
const KEY = Symbol.for('peckhamr.asking');
const runs = ((globalThis as { [KEY]?: Map<string, Run> })[KEY] ??= new Map());

const SAVE_EVERY = 2000;
/** How long a file that was just added is waited for. It's read within a minute or two (documents.ts). */
const NEW_FILE = 3 * 60_000;
const photoKey = (id: string, n: number) => `ask/${id}/${n}`;
export const isAskId = (id: string) => /^[0-9a-f]{16}$/.test(id);

type Row = Omit<AskTurn, 'sources'> & { sources: string };
const fromRow = (r: Row): AskTurn => ({ ...r, sources: JSON.parse(r.sources) as AskSource[] });

/** A conversation as it is this moment, and the answer that's being written in it. */
async function load(site: Database, id: string): Promise<{ turns: AskTurn[]; run?: Run }> {
	const had = runs.get(id);
	const rows = (await site.prepare('SELECT n, at, question, whole, about, about_name, photo, state, error, read, answer, sources FROM ask_turns WHERE conversation = ? ORDER BY n').bind(id).all<Row>()).results;
	const run = runs.get(id);
	if (had && !run) return load(site, id); // it ended meanwhile
	const turns = rows.filter((r) => r.n !== run?.turn.n).map(fromRow);
	for (const t of turns) if (t.state === 'looking' || t.state === 'writing') Object.assign(t, { state: 'failed', error: 'It broke off here: the site was restarted.', sources: citedOf(t.sources, t.answer) });
	if (run) turns.push(run.turn);
	return { turns: turns.sort((a, b) => a.n - b.n), run };
}

/**
 * A conversation as lines of JSON: first all there is (a Conversation), then each Change, until nothing is
 * being written. Null if there is none.
 */
export async function follow(site: Database, id: string): Promise<ReadableStream<Uint8Array> | null> {
	const { turns, run } = await load(site, id);
	if (!turns.length) return null;
	const enc = new TextEncoder();
	let leave = () => {};
	return new ReadableStream({
		start(c) {
			const say = (line: Conversation | Change) => c.enqueue(enc.encode(`${JSON.stringify(line)}\n`));
			say({ id, turns });
			if (!run || runs.get(id) !== run) return c.close();
			// An empty line now and then: a phone notices that the connection is gone, and nothing in between closes a quiet one.
			const beat = setInterval(() => c.enqueue(enc.encode('\n')), 15_000);
			const hear = (change: Change | null) => {
				try {
					if (change) return say(change);
					leave();
					c.close();
				} catch {
					leave(); // whoever it was is gone, and the answer goes on
				}
			};
			leave = () => (clearInterval(beat), void run.followers.delete(hear));
			run.followers.add(hear);
		},
		cancel: () => leave()
	});
}

const BUSY = 'The last question in here is still being answered.';
/** One answer at a time in a conversation. Taken before anything is waited for, so a double tap can't slip in between. */
function take(id: string, turn: Partial<AskTurn> & { n: number; at: number }): Run {
	const run: Run = { turn: { question: '', whole: '', about: '', about_name: '', photo: '', state: 'looking', error: '', read: '', answer: '', sources: [], ...turn }, stop: new AbortController(), followers: new Set() };
	runs.set(id, run);
	return run;
}
const tellAll = (run: Run, change: Change | null) => [...run.followers].forEach((f) => f(change));
function letGo(id: string, run: Run) {
	runs.delete(id);
	tellAll(run, null);
}

/** Asks. The same question sent twice (a double tap, a phone that never heard back) is asked once. */
export async function start(stores: Stores, asked: { id: string; n: number; question: string; about: string; photo?: Photo }, now: number, fetcher: typeof fetch = fetch): Promise<void> {
	const { site, files } = stores;
	const { id, n, question, about, photo } = asked;
	const same = (t: { n: number; question: string; photo: string }) => t.n === n && t.question === question && t.photo === (photo?.type ?? '');
	const running = runs.get(id);
	if (running && same(running.turn)) return;
	if (running) throw new KeyError(BUSY, 409);
	const run = take(id, { n, at: now, question, about, photo: photo?.type ?? '' });
	let stored = false;
	try {
		const last = await site.prepare('SELECT n, question, photo FROM ask_turns WHERE conversation = ? ORDER BY n DESC LIMIT 1').bind(id).first<{ n: number; question: string; photo: string }>();
		if (last && same(last)) return letGo(id, run);
		if (n !== (last?.n ?? 0) + 1) throw new KeyError(last ? 'This conversation went on somewhere else.' : 'This conversation was deleted.', 409);
		run.turn.about_name = (await subjectOf(stores, about)).name;
		if (photo) {
			await files.put(photoKey(id, n), photo.bytes);
			stored = true;
		}
		if (run.stop.signal.aborted) throw new KeyError('This conversation was deleted.', 409);
		await site.batch([
			site.prepare('INSERT INTO ask_conversations (id, asked_at) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET asked_at = excluded.asked_at').bind(id, now),
			site.prepare('INSERT INTO ask_turns (conversation, n, at, question, about, about_name, photo, state) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(id, n, now, question, about, run.turn.about_name, run.turn.photo, run.turn.state)
		]);
	} catch (err) {
		letGo(id, run);
		if (stored) await files.delete(photoKey(id, n));
		throw err;
	}
	void write(stores, id, run, fetcher);
}

/** Asks a question again that didn't get its answer, in its place. */
export async function again(stores: Stores, id: string, n: number, now: number, fetcher: typeof fetch = fetch): Promise<void> {
	const running = runs.get(id);
	if (running?.turn.n === n) return;
	if (running) throw new KeyError(BUSY, 409);
	const { site } = stores;
	const run = take(id, { n, at: now });
	try {
		const row = await site.prepare('SELECT question, about, about_name, photo, state FROM ask_turns WHERE conversation = ? AND n = ?').bind(id, n).first<Row>();
		if (!row) throw new KeyError('This conversation was deleted.', 404);
		if (row.state === 'done') return letGo(id, run);
		Object.assign(run.turn, row, { state: 'looking' });
		await site.batch([
			site.prepare('UPDATE ask_conversations SET asked_at = ? WHERE id = ?').bind(now, id),
			site.prepare("UPDATE ask_turns SET at = ?, whole = '', state = 'looking', error = '', read = '', answer = '', sources = '[]' WHERE conversation = ? AND n = ?").bind(now, id, n)
		]);
	} catch (err) {
		letGo(id, run);
		throw err;
	}
	void write(stores, id, run, fetcher);
}

export const stop = (id: string): void => runs.get(id)?.stop.abort();

/** For good, with its photos. An answer that's being written stops, and has no row left to end up in. */
export async function remove({ site, files }: Stores, id: string): Promise<void> {
	stop(id);
	await site.prepare('DELETE FROM ask_conversations WHERE id = ?').bind(id).run();
	await files.delete(await files.list(`ask/${id}/`));
}

/** The photo of a turn, for the page and for the model. */
export async function photoOf({ site, files }: Pick<Stores, 'site' | 'files'>, id: string, n: number): Promise<{ key: string; type: string } | null> {
	const row = await site.prepare("SELECT photo FROM ask_turns WHERE conversation = ? AND n = ? AND photo != ''").bind(id, n).first<{ photo: string }>();
	return row && (await files.head(photoKey(id, n))) ? { key: photoKey(id, n), type: row.photo } : null;
}

/** What it's about, once it can be read. */
async function readable(stores: Stores, about: string, signal: AbortSignal, wait: (why: string) => void): Promise<Subject> {
	for (const until = Date.now() + NEW_FILE; ; await timers.setTimeout(2000, undefined, { signal })) {
		const subject = await subjectOf(stores, about);
		if (!subject.why) return subject;
		if (!subject.soon || Date.now() > until) throw new KeyError(subject.why, 409);
		wait(subject.why);
	}
}

/** Writes one answer to its end, into its row and to whoever follows. Never throws. */
async function write(stores: Stores, id: string, run: Run, fetcher: typeof fetch): Promise<void> {
	const { site, index, files } = stores;
	const { turn, stop: { signal } } = run;
	const tell = (news: Omit<Change, 'n'>) => {
		const { text = '', ...change } = news;
		Object.assign(turn, change);
		turn.answer += text;
		tellAll(run, { n: turn.n, ...news });
	};
	tell(turn); // for who followed before it was complete
	const save = () =>
		site
			.prepare('UPDATE ask_turns SET whole = ?, state = ?, error = ?, read = ?, answer = ?, sources = ? WHERE conversation = ? AND n = ?')
			.bind(turn.whole, turn.state, turn.error, turn.read, turn.answer, JSON.stringify(turn.sources), id, turn.n)
			.run();
	try {
		const about = await readable(stores, turn.about, signal, (waiting) => turn.waiting !== waiting && tell({ waiting }));
		if (turn.waiting) tell({ waiting: '' });
		const earlier = (await site.prepare('SELECT n, question, whole, photo, state, answer FROM ask_turns WHERE conversation = ? AND n < ? ORDER BY n DESC').bind(id, turn.n).all<Row>()).results;
		const before = earlier
			.filter((t) => t.state === 'done' && t.answer)
			.slice(0, 2)
			.reverse()
			.map((t) => ({ question: t.photo ? t.whole : t.question, answer: t.answer }));
		const shown = turn.photo ? turn : earlier.find((t) => t.photo);
		const bytes = shown && (await files.get(photoKey(id, shown.n)))?.bytes();
		const photo = bytes && { data: Buffer.from(await bytes).toString('base64'), earlier: shown !== turn };
		let saved = Date.now();
		for await (const step of ask(index, { question: turn.question, before, about, photo }, signal, fetcher)) {
			tell('sources' in step ? { ...step, state: 'writing' } : step);
			if (Date.now() - saved < SAVE_EVERY) continue;
			saved = Date.now();
			await save();
		}
		tell({ state: 'done', sources: citedOf(turn.sources, turn.answer) });
	} catch (err) {
		if (!signal.aborted && !(err instanceof KeyError || err instanceof ModelAway)) console.error('[ask]', err);
		tell({ ...(signal.aborted ? { state: 'stopped' } : { state: 'failed', error: (err as Error).message }), sources: citedOf(turn.sources, turn.answer) });
	}
	await save().catch((err) => console.error('[ask]', err));
	letGo(id, run);
}

export interface Earlier {
	id: string;
	at: number;
	/** The first question, or what was on its photo. */
	title: string;
	photo: boolean;
	about: string;
	about_name: string;
	/** An answer is being written in it. */
	live: boolean;
	/** In a search: the words around the first one that isn't in the title. */
	snippet?: string;
}

/** SQLite only knows upper and lower case in ASCII, so an ü may be any letter. */
const like = (word: string) => `%${word.replace(/[\\%_]/g, '\\$&').replace(/[^\x00-\x7f]/gu, '_')}%`;
/** `text` around the first of these words in it, without markup. */
function around(text: string, words: string[]): string {
	const at = Math.min(...words.map((w) => text.toLowerCase().indexOf(w)).filter((i) => i >= 0));
	if (!Number.isFinite(at)) return '';
	const from = at < 60 ? 0 : at - text.slice(at - 60, at).replace(/^\S*\s+/, '').length;
	return `${from ? '… ' : ''}${unmarked(text.slice(from, at + 160))}`;
}

/**
 * Conversations, the one that was asked in last first; `q` finds those in which every word occurs, in a
 * question or an answer. The next page is what comes after `after`, the last one of this page.
 */
export async function list(site: Database, { q = '', after, limit = 40 }: { q?: string; after?: { at: number; id: string }; limit?: number }): Promise<{ asks: Earlier[]; more: boolean }> {
	const words = [...new Set(q.toLowerCase().split(/\s+/).filter(Boolean))].slice(0, 8);
	const has = "EXISTS (SELECT 1 FROM ask_turns s WHERE s.conversation = c.id AND (s.question LIKE ? ESCAPE '\\' OR s.whole LIKE ? ESCAPE '\\' OR s.about_name LIKE ? ESCAPE '\\' OR s.answer LIKE ? ESCAPE '\\'))";
	const rows = (
		await site
			.prepare(
				`SELECT c.id, c.asked_at AS at, t.question, t.whole, t.photo, t.about, t.about_name
				 FROM ask_conversations c JOIN ask_turns t ON t.conversation = c.id AND t.n = 1
				 WHERE (? = 0 OR (c.asked_at, c.id) < (?, ?)) ${words.map(() => `AND ${has}`).join(' ')}
				 ORDER BY c.asked_at DESC, c.id DESC LIMIT ?`
			)
			.bind(after ? 1 : 0, after?.at ?? 0, after?.id ?? '', ...words.flatMap((w) => Array(4).fill(like(w))), limit + 1)
			.all<{ id: string; at: number; question: string; whole: string; photo: string; about: string; about_name: string }>()
	).results;
	const asks = rows.slice(0, limit).map(({ question, whole, photo, ...r }): Earlier => ({ ...r, title: question || whole.replace(WHERE, '').trim() || 'A photo', photo: !!photo, live: runs.has(r.id) }));
	if (words.length) {
		const said = (await site.prepare('SELECT conversation, question, answer FROM ask_turns WHERE conversation IN (SELECT value FROM json_each(?)) ORDER BY n').bind(JSON.stringify(asks.map((a) => a.id))).all<{ conversation: string; question: string; answer: string }>()).results;
		for (const a of asks) {
			const missing = words.filter((w) => !a.title.toLowerCase().includes(w));
			const texts = said.filter((s) => s.conversation === a.id).flatMap((s, i) => (i ? [s.question, s.answer] : [s.answer]));
			a.snippet = missing.length ? texts.map((t) => around(t, missing)).find(Boolean) : undefined;
		}
	}
	return { asks, more: rows.length > limit };
}
