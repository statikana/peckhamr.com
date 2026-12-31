/** Starts the engine in a worker, so the page never freezes. */
import { serve } from './serve.ts';
import type { FromWorker, ToWorker } from './talk.ts';

const scope = self as unknown as { postMessage(message: FromWorker, give: Transferable[]): void; onmessage: ((e: MessageEvent<ToWorker>) => void) | null };
const on = serve((message, give = []) => scope.postMessage(message, give));
scope.onmessage = (e) => on(e.data);
