/** Carries a plan out: finds out first what it needs to know, then makes it, and again if it came out too big. */
import type { Heard } from './flow.ts';
import type { Plan } from './plan.ts';

export interface Run {
	args: string[];
	files?: Map<string, string>;
	letters?: boolean;
	/** What it writes. Without one, only what it says counts. */
	out?: string;
	/** How many seconds it works through, for the progress. */
	seconds?: number;
}
/** Runs ffmpeg once. */
export type Runner<T> = (run: Run) => Promise<{ lines: string[]; out?: T }>;
/** What the file is called for ffmpeg. */
export const INPUT = '/in/file';

/** Asks until nothing is open any more. What's found stays in `heard`. */
export async function findOut<T>(run: Runner<T>, plan: () => Plan, heard: Heard, input = INPUT): Promise<Plan> {
	for (;;) {
		const p = plan();
		if (!p.wants) return p;
		heard.set(p.wants.key, p.wants.read((await run({ args: p.wants.args(input), seconds: p.duration })).lines));
	}
}
export async function carry<T>(run: Runner<T>, plan: (tight: number) => Plan, heard: Heard, sizeOf: (made: T) => number, input = INPUT): Promise<{ plan: Plan; made: T }> {
	for (let tight = 1, tries = 0; ; tries++) {
		const p = await findOut(run, () => plan(tight), heard, input);
		const out = `out.${p.to}`;
		const made = (await run({ args: p.args(input, out), files: p.files, letters: p.letters, out, seconds: p.duration })).out!;
		const size = sizeOf(made);
		if (!p.most || size <= p.most || tries === 2) return { plan: p, made };
		tight *= (p.most / size) * 0.95;
	}
}
