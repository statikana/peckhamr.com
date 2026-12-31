/**
 * Sends a file to the server in parts: Cosmo's own uploads and uploads through links. Phones lose
 * their connection all the time, so a part is sent again until it arrives or it's clearly hopeless.
 */
export interface Part {
	part_number: number;
	etag: string;
}

/** `final`: trying again won't help (the server said no). */
export class SendError extends Error {
	readonly final: boolean;
	constructor(message: string, final = false) {
		super(message);
		this.final = final;
	}
}

export const cancelled = () => new DOMException('Cancelled', 'AbortError');
export const isCancelled = (err: unknown) => (err as Error)?.name === 'AbortError';

type Put = (n: number, blob: Blob, onSent: (bytes: number) => void, signal: AbortSignal) => Promise<Part>;

const TRIES = 9;
/** 1, 2, 4 ... 30 seconds: about two and a half minutes in all, enough for a deploy or a tunnel. */
const pause = (attempt: number) => Math.min(30_000, 1000 * 2 ** (attempt - 1));

export function wait(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		const done = () => {
			clearTimeout(timer);
			signal.removeEventListener('abort', stop);
			globalThis.removeEventListener?.('online', go);
		};
		const go = () => (done(), resolve());
		const stop = () => (done(), reject(cancelled()));
		const timer = setTimeout(go, ms);
		if (signal.aborted) return stop();
		signal.addEventListener('abort', stop);
		// Back online: no reason to sit out the rest.
		globalThis.addEventListener?.('online', go);
	});
}

/** Runs `fn` until it works, someone cancels, or it's hopeless. */
export async function persist<T>(fn: () => Promise<T>, signal: AbortSignal, sleep = wait): Promise<T> {
	for (let attempt = 1; ; attempt++) {
		if (signal.aborted) throw cancelled();
		try {
			return await fn();
		} catch (err) {
			if (signal.aborted) throw cancelled();
			if (isCancelled(err) || (err as SendError).final || attempt >= TRIES) throw err;
			await sleep(pause(attempt), signal);
		}
	}
}

/** A file, or anything that can read a stretch of itself when it's needed. */
export interface Source {
	size: number;
	slice(from: number, to: number): Blob | Promise<Blob>;
}

/** `have`: parts that are there already, from an earlier try. */
export async function sendParts(
	file: Source,
	plan: { parts: number; part_bytes: number; have?: Part[] },
	put: Put,
	{ signal, onProgress, atOnce = 3, sleep = wait }: { signal: AbortSignal; onProgress: (sent: number) => void; atOnce?: number; sleep?: typeof wait }
): Promise<Part[]> {
	const there = new Map(plan.have?.map((p) => [p.part_number, p]));
	const out: Part[] = [];
	const sent = new Map<number, number>();
	const tell = (n: number, bytes: number) => {
		sent.set(n, bytes);
		onProgress([...sent.values()].reduce((a, b) => a + b, 0));
	};
	// One part failing for good stops the others too.
	const stop = new AbortController();
	const pass = () => stop.abort();
	if (signal.aborted) throw cancelled();
	signal.addEventListener('abort', pass);
	let next = 1;
	const lane = async () => {
		while (next <= plan.parts) {
			const n = next++;
			const [from, to] = [(n - 1) * plan.part_bytes, Math.min(file.size, n * plan.part_bytes)];
			const had = there.get(n);
			if (had) {
				out.push(had);
				tell(n, to - from);
				continue;
			}
			const blob = await file.slice(from, to);
			out.push(
				await persist(
					() => {
						tell(n, 0);
						return put(n, blob, (bytes) => tell(n, Math.min(bytes, blob.size)), stop.signal);
					},
					stop.signal,
					sleep
				)
			);
			tell(n, blob.size);
		}
	};
	try {
		let first: unknown;
		await Promise.all(
			Array.from({ length: Math.min(atOnce, plan.parts) }, () =>
				lane().catch((err) => {
					first ??= err;
					stop.abort();
				})
			)
		);
		if (first) throw signal.aborted ? cancelled() : first;
	} finally {
		signal.removeEventListener('abort', pass);
	}
	return out.sort((a, b) => a.part_number - b.part_number);
}

const STALLED_MS = 60_000;

/** One part as a PUT. XMLHttpRequest, because fetch can't say how much has been sent. */
export function putPart(url: string, blob: Blob, onSent: (bytes: number) => void, signal: AbortSignal): Promise<Part> {
	return new Promise((resolve, reject) => {
		const xhr = new XMLHttpRequest();
		let watch: ReturnType<typeof setTimeout>;
		// A connection that died without saying so would hang forever.
		const alive = () => {
			clearTimeout(watch);
			watch = setTimeout(() => (fail(new SendError('The connection stalled')), xhr.abort()), STALLED_MS);
		};
		const over = () => {
			clearTimeout(watch);
			signal.removeEventListener('abort', stop);
		};
		const fail = (err: Error) => (over(), reject(err));
		const stop = () => (fail(cancelled()), xhr.abort());
		if (signal.aborted) return reject(cancelled());
		signal.addEventListener('abort', stop);
		xhr.open('PUT', url);
		xhr.setRequestHeader('Content-Type', 'application/octet-stream');
		xhr.upload.onprogress = (e) => {
			alive();
			onSent(e.loaded);
		};
		xhr.onload = () => {
			let d: { ok?: boolean; error?: string } & Partial<Part> = {};
			try {
				d = JSON.parse(xhr.responseText);
			} catch {
				// an error page
			}
			if (xhr.status < 300 && d.ok && d.part_number && d.etag) {
				over();
				resolve({ part_number: d.part_number, etag: d.etag });
			} else fail(new SendError(d.error || `Upload failed (${xhr.status})`, isFinal(xhr.status)));
		};
		xhr.onerror = () => fail(new SendError('The connection dropped'));
		alive();
		xhr.send(blob);
	});
}

/** The server understood and refused. Timeouts and "too many" pass. */
export const isFinal = (status: number) => status >= 400 && status < 500 && status !== 408 && status !== 429;
