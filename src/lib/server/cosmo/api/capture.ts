/** Capture's list: what became of the newest things in the Inbox, all the words of one, another try, and a link for the phone. */
import { INBOX } from '../../../cosmo/capture/names.ts';
import { OWNER_NAME } from '../../auth/owner.ts';
import { newest, tryAgain, wordsOf } from '../../inbox/list.ts';
import { askForWords } from '../../inbox/recordings.ts';
import { note } from '../../platform/activity.ts';
import { waitUntil } from '../../platform/platform.ts';
import { env, services } from '../../platform/services.ts';
import { createKey, listKeys, parseKeyOptions } from '../keys.ts';
import { no, ok, refusals, type Action, type Call } from './call.ts';
import { folderNamed } from './organize.ts';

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

/** A link that only adds to the Inbox, for a Shortcut on the phone. Asked again, it's the same one. */
export const captureLink: Action = ({ db, tree, ownerId, now }) =>
	refusals(async () => {
		const folder = await tree.change(() => folderNamed(db, ownerId, INBOX, now));
		const fits = (k: Awaited<ReturnType<typeof listKeys>>[number]) =>
			k.target_type === 'folder' && k.target_id === folder && k.can_add && k.can_view === 'none' && k.can_edit === 'none' && k.can_delete === 'none' && !k.can_convert && !k.can_tex && !k.max_files && !k.expires_at;
		const there = (await listKeys(db, ownerId, now)).find(fits);
		if (there) return ok({ token: there.token });
		const label = 'Shortcut to the Inbox';
		const made = await createKey(db, ownerId, parseKeyOptions({ target_type: 'folder', target_id: folder, add: true, max_file_mb: 100, label }), now);
		note('keys', OWNER_NAME, `made the link “${label}”`);
		return ok({ token: made.token });
	});

/** A recording that just came in goes to the rig right away. The round each minute does the same for all others. */
export function cameIn(call: Call): void {
	if (secret()) waitUntil(askForWords(rig(call), call.now));
}
