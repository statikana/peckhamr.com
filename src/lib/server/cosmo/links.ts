/** Links that open a file or folder for someone else (/cosmo/k/<token>), to view, add, edit or delete. */
import { createKey, listKeys, parseKeyOptions, revokeKey, updateKey, type PartStore } from '../driveKeys.ts';
import { ok, refusals, type Action } from './call.ts';

export const keys: Action = async ({ db, ownerId, now }) => ok({ keys: await listKeys(db, ownerId, now) });

export const create: Action = ({ db, ownerId, now, body }) => refusals(async () => ok({ ...(await createKey(db, ownerId, parseKeyOptions(body), now)) }));

export const update: Action = ({ db, ownerId, now, body }) => refusals(async () => ok({ ...(await updateKey(db, ownerId, String(body.token || '').trim(), parseKeyOptions(body), now)) }));

export const revoke: Action = async ({ db, files, ownerId, body }) => {
	const token = String(body.token || '').trim();
	await revokeKey(db, files as unknown as PartStore, ownerId, token);
	return ok({ revoked: token });
};
