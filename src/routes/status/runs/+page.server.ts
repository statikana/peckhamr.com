import { error, fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { OWNER_NAME } from '../../../lib/server/auth/owner.ts';
import { note } from '../../../lib/server/platform/activity.ts';
import { askRig, COMMANDS, mayRun, readRuns, readScripts, type Command } from '../../../lib/server/runner/runs.ts';
import { ownerPage } from '../../../lib/server/status/ownerPage.ts';

export const prerender = false;

export const load: PageServerLoad = ({ request, setHeaders }) =>
	ownerPage(request, setHeaders, '/status/runs/', async () => {
		const tailnet = process.env.RIG_TAILNET_URL ?? '';
		if (!(await mayRun(request))) return { may: false as const, tailnet };
		const { runs, every } = await readRuns();
		return { may: true as const, now: Date.now(), runs, scripts: await readScripts(every), commands: Object.entries(COMMANDS) };
	});

/** Leaves the wish for the rig. Only over Tailscale, whoever is signed in. */
async function ask(request: Request, make: (form: FormData) => { wish: Parameters<typeof askRig>[0]; said: string }) {
	if (!(await mayRun(request))) error(403, 'Only over Tailscale, from one of Ryan’s devices');
	const { wish, said } = make(await request.formData());
	try {
		await askRig(wish);
	} catch (err) {
		return fail(503, { problem: `The rig didn't take it: ${err instanceof Error ? err.message : err}` });
	}
	note('gpu', OWNER_NAME, said);
	return { asked: true };
}
const text = (form: FormData, name: string) => String(form.get(name) ?? '');

export const actions: Actions = {
	start: ({ request }) =>
		ask(request, (f) => {
			const run = text(f, 'run');
			return { wish: { do: 'start', run, sha256: text(f, 'sha256'), gpu: f.has('gpu'), steps_aside: f.has('steps_aside'), every: text(f, 'every') }, said: `started the run “${run}”` };
		}),
	change: ({ request }) =>
		ask(request, (f) => {
			const what = text(f, 'do');
			if (what !== 'stop' && what !== 'pause' && what !== 'go_on') error(400, 'Stop, pause or go on');
			return { wish: { do: what, id: text(f, 'id') }, said: `${{ stop: 'stopped', pause: 'paused', go_on: 'went on with' }[what]} the run “${text(f, 'run')}”` };
		}),
	forget: ({ request }) => ask(request, (f) => ({ wish: { do: 'forget', run: text(f, 'run') }, said: `ended the repeating of “${text(f, 'run')}”` })),
	command: ({ request }) =>
		ask(request, (f) => {
			const name = text(f, 'name') as Command;
			if (!Object.hasOwn(COMMANDS, name)) error(400, 'There’s no such command');
			return { wish: { do: 'command', name }, said: `restarted: ${COMMANDS[name]}` };
		})
};
