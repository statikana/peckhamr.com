/** Links that open a file or folder for someone else (/cosmo/k/<token>), to view, add, edit or delete. */
import { createKey, listKeys, parseKeyOptions, revokeKey, updateKey, type PartStore } from '../keys.ts';
import { OWNER_NAME } from '../../auth/owner.ts';
import { note } from '../../platform/activity.ts';
import { ok, refusals, type Action } from './call.ts';

export const keys: Action = async ({ db, ownerId, now }) => ok({ keys: await listKeys(db, ownerId, now) });

const named = (label: string) => (label ? `the link “${label}”` : 'a link');

export const create: Action = ({ db, ownerId, now, body }) =>
	refusals(async () => {
		const opts = parseKeyOptions(body);
		const made = await createKey(db, ownerId, opts, now);
		note('keys', OWNER_NAME, `made ${named(opts.label)}`);
		return ok({ ...made });
	});

export const update: Action = ({ db, ownerId, now, body }) =>
	refusals(async () => {
		const opts = parseKeyOptions(body);
		const changed = await updateKey(db, ownerId, String(body.token || '').trim(), opts, now);
		note('keys', OWNER_NAME, `changed ${named(opts.label)}`);
		return ok({ ...changed });
	});

export const revoke: Action = async ({ db, files, ownerId, body }) => {
	const token = String(body.token || '').trim();
	const gone = await revokeKey(db, files as unknown as PartStore, ownerId, token);
	if (gone) note('keys', OWNER_NAME, `revoked ${named(gone.label)}`);
	return ok({ revoked: token });
};
