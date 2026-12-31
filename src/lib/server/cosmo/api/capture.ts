/** Capture's list: what became of the newest things in the Inbox, all the words of one, and another try. */
import { newest, tryAgain, wordsOf } from '../../inbox/list.ts';
import { askForWords } from '../../inbox/recordings.ts';
import { waitUntil } from '../../platform/platform.ts';
import { env, services } from '../../platform/services.ts';
import { no, ok, refusals, type Action, type Call } from './call.ts';

const secret = () => env('RUNNER_SECRET') || env('RIG_RUNNER_SECRET');
const rig = ({ db, files, tree, ownerId }: Call) => ({ db, bucket: files, tree, ownerId, runnerSecret: secret() });
const dbs = ({ db }: Call) => ({ site: db, index: services().index });

export const captures: Action = async (call) => ok({ ...(await newest(dbs(call), call.ownerId, call.now, !!secret())) });

export const captureWords: Action = async (call) => {
	const words = await wordsOf(dbs(call), call.ownerId, (call.url.searchParams.get('id') || '').trim());
	return words === null ? no('There are no words of that', 404) : ok({ words });
};

export const captureRetry: Action = (call) =>
	refusals(async () => {
		if (!secret()) return no('The rig isn’t set up for this yet', 503);
		return ok({ asked: await tryAgain(rig(call), call.body.id, call.now) });
	});

/** A recording that just came in goes to the rig right away. The round each minute does the same for all others. */
export function cameIn(call: Call): void {
	if (secret()) waitUntil(askForWords(rig(call), call.now));
}
