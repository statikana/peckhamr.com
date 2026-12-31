/**
 * The rig's own model, through Ollama. Everything on the site that asks it something does it here, so one
 * place knows where it listens, what it's called and what to say when it isn't there.
 *
 * It's away often, and that's meant to be: a game or a long run has the GPU first. Then these throw
 * ModelAway, whose message is fit to show to who is waiting. What can wait catches it and tries again later.
 */
import { env } from './services.ts';

/** Vision, tools and thinking in one, with 32K of context: ~/nixos/modules/rig/gpu/ml.nix. */
const MODEL = 'vault';
export const ollamaUrl = (): string => env('OLLAMA_URL') || 'http://127.0.0.1:11434';

export class ModelAway extends Error {
	constructor(message = 'The rig’s AI isn’t answering. It’s off, or paused while a game streams.') {
		super(message);
		this.name = 'ModelAway';
	}
}

export interface ModelMessage {
	role: 'system' | 'user' | 'assistant';
	content: string;
	/** Pictures that go with it, in base64. A longest side of 1,600 pixels is enough to read a page. */
	images?: string[];
}
export interface ModelAsk {
	/** One message from the user, or a whole conversation. */
	messages: string | ModelMessage[];
	/** 0 for reading and sorting, the default. */
	temperature?: number;
	/** The most it may write, in tokens (about 3 characters each). */
	most: number;
	signal?: AbortSignal;
	/** Tests bring their own. */
	fetcher?: typeof fetch;
}

async function chat({ messages, temperature = 0, most, signal, fetcher = fetch }: ModelAsk, more: { stream: boolean; format?: object }): Promise<Response> {
	const res = await fetcher(`${ollamaUrl()}/api/chat`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ model: MODEL, think: false, ...more, messages: typeof messages === 'string' ? [{ role: 'user', content: messages }] : messages, options: { temperature, num_predict: most } }),
		signal
	}).catch((err) => {
		throw signal?.aborted ? err : new ModelAway();
	});
	if (!res.ok) throw res.status === 503 ? new ModelAway() : new ModelAway(`The rig’s AI answered ${res.status}`);
	return res;
}

/** The whole answer at once. */
export async function reply(ask: ModelAsk): Promise<string> {
	return ((await (await chat(ask, { stream: false })).json()) as { message: { content: string } }).message.content;
}

/** An answer in the shape of a JSON schema. Throws a SyntaxError if it broke off halfway; what's in it still has to be checked. */
export async function replyAs<T>(schema: object, ask: ModelAsk): Promise<T> {
	return JSON.parse(((await (await chat(ask, { stream: false, format: schema })).json()) as { message: { content: string } }).message.content) as T;
}

/** The answer piece by piece, as it's written. */
export async function* writing(ask: ModelAsk): AsyncGenerator<string> {
	const res = await chat(ask, { stream: true });
	const dec = new TextDecoder();
	let rest = '';
	let done = false;
	try {
		for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
			const lines = (rest + dec.decode(chunk, { stream: true })).split('\n');
			rest = lines.pop()!;
			for (const l of lines) {
				if (!l.trim()) continue;
				const d = JSON.parse(l) as { message?: { content?: string }; error?: string; done?: boolean };
				if (d.error) throw new Error(`The rig’s AI stopped: ${d.error}`);
				if (d.message?.content) yield d.message.content;
				done ||= !!d.done;
			}
		}
	} catch (err) {
		// A connection that's cut is a TypeError that only says "terminated".
		if (!(err instanceof TypeError) || ask.signal?.aborted) throw err;
	}
	if (!done) throw new ModelAway('The rig’s AI stopped halfway. It was turned off, or paused for a game.');
}
