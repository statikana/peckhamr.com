import { SendError, wait } from '../cosmo/sendParts.ts';

/**
 * Something that has to get through a connection that comes and goes: a phone that's locked and looked at
 * again, a tunnel, a restart of the site. `work` is begun again until it ends well, with longer waits, and
 * at once when the page is looked at again or the network is back: what was open before that can be dead
 * without anyone having said so. So it must do no harm twice, and stop at its signal.
 *
 * Throws only what's final: the site said no. `lost` hears of every failure, and how many there were in a row:
 * a phone that wakes up often fails once and then has its connection.
 */
export async function keepAt(work: (attempt: AbortSignal) => Promise<void>, end: AbortSignal, lost: (times: number) => void = () => {}): Promise<void> {
	for (let tries = 0; !end.aborted; ) {
		const attempt = new AbortController();
		const over = () => attempt.abort();
		const back = () => globalThis.document?.visibilityState !== 'hidden' && over();
		end.addEventListener('abort', over);
		globalThis.document?.addEventListener('visibilitychange', back);
		globalThis.addEventListener?.('online', back);
		const began = Date.now();
		try {
			return await work(attempt.signal);
		} catch (err) {
			if (end.aborted) return;
			if ((err as SendError).final) throw err;
			if (attempt.signal.aborted) continue;
			if (Date.now() - began > 10_000) tries = 0; // it had worked for a while
			lost(++tries);
			await wait(Math.min(15_000, 250 * 2 ** tries), attempt.signal).catch(() => {});
		} finally {
			end.removeEventListener('abort', over);
			globalThis.document?.removeEventListener('visibilitychange', back);
			globalThis.removeEventListener?.('online', back);
		}
	}
}

/**
 * The server says something at least every 15 seconds, if only an empty line (conversations.ts). After 40
 * seconds of nothing the connection is dead.
 */
export function watched(res: Response, silence = 40_000): Response {
	let timer: ReturnType<typeof setTimeout>;
	const listen = (c: TransformStreamDefaultController) => {
		clearTimeout(timer);
		timer = setTimeout(() => c.error(new Error('Nothing came any more')), silence);
	};
	return new Response(res.body!.pipeThrough(new TransformStream({ start: listen, transform: (chunk, c) => (listen(c), c.enqueue(chunk)), flush: () => clearTimeout(timer) })));
}
