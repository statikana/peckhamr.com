/**
 * What the site does by itself, over and over (server/site/main.ts starts it). Each task runs apart
 * from the others: one that takes long isn't started twice, and one that fails doesn't stop the rest.
 * How each went last is kept here for the status page, and alerts.ts speaks up about one that keeps
 * failing.
 */
export interface TaskState {
	name: string;
	/** Milliseconds between two runs. */
	every: number;
	/** When it last ended, and when it last ended well; 0 = not yet. */
	ran: number;
	ok: number;
	took: number;
	/** What went wrong the last time, or ''. */
	error: string;
	/** Since when it has kept failing; 0 = it hasn't. */
	failing: number;
	running: boolean;
}

/** On globalThis: server/site/main.ts and the app are bundles of their own (platform.ts). */
const KEY = Symbol.for('peckhamr.tasks');
const all = ((globalThis as { [KEY]?: Map<string, TaskState> })[KEY] ??= new Map());

export const taskStates = (): TaskState[] => [...all.values()].map((t) => ({ ...t }));

/** One run of a task, unless it's still at it. For tests and for `every`. */
export async function runTask(state: TaskState, work: () => Promise<unknown>, now: () => number = Date.now): Promise<void> {
	if (state.running) return;
	state.running = true;
	const began = now();
	try {
		await work();
		Object.assign(state, { ok: now(), error: '', failing: 0 });
	} catch (err) {
		console.error(`[peckhamr] ${state.name} failed:`, err);
		state.error = (err instanceof Error ? err.message : String(err)).slice(0, 300);
		state.failing ||= began;
	} finally {
		Object.assign(state, { running: false, ran: now(), took: now() - began });
	}
}

/** Runs `work` now and then every `ms`. `name` is what people read on the status page. */
export function every(ms: number, name: string, work: () => Promise<unknown>): Promise<void> {
	const state: TaskState = { name, every: ms, ran: 0, ok: 0, took: 0, error: '', failing: 0, running: false };
	all.set(name, state);
	setInterval(() => void runTask(state, work), ms).unref();
	return runTask(state, work);
}
