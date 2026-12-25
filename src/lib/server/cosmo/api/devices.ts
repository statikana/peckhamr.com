/** Between the owner's devices: the shared clipboard, notifications on the phone, and the laptop's daily copy. */
import { readClipboard, waitForClipboard, writeClipboard } from '../clipboard.ts';
import { getVapidKeys, notifyOwner, savePushSubscription } from '../../platform/webPush.ts';
import { sha256Hex } from '../../platform/crypto.ts';
import { saveLaptopCopy } from '../../status/laptopCopy.ts';
import { no, ok, type Action } from './call.ts';

/** How the laptop's backup went: {bytes, free, over, left_out} or {error}. */
export const laptopCopy: Action = async ({ db, now, body }) => ok({ copy: await saveLaptopCopy(db, body, now) });

/** With &since=<updated_at> the answer waits for news, up to 50 s. */
export const clipboard: Action = async ({ db, url, request }) => {
	const since = url.searchParams.get('since');
	return ok({ ...(since !== null ? await waitForClipboard(db, Number(since) || 0, request.signal) : await readClipboard(db)) });
};

export const setClipboard: Action = async ({ db, now, body }) => ok({ ...(await writeClipboard(db, String(body.text || ''), String(body.source || 'web').slice(0, 40), now)) });

export const pushStatus: Action = async ({ db, ownerId, now, body }) => {
	const [keys, devices, mine] = await Promise.all([
		getVapidKeys(db, now),
		db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE owner_id = ?').bind(ownerId).first<{ n: number }>(),
		db.prepare('SELECT 1 AS x FROM push_subscriptions WHERE endpoint = ? AND owner_id = ?').bind(String(body.endpoint || ''), ownerId).first()
	]);
	return ok({ public_key: keys.publicKey, subscribed: !!mine, devices: devices?.n ?? 0 });
};

export const pushSubscribe: Action = async ({ db, ownerId, now, body }) => {
	try {
		await savePushSubscription(db, ownerId, body.subscription || {}, String(body.device_label || ''), now);
	} catch (err) {
		return no(err instanceof Error ? err.message : 'Could not save');
	}
	const sent = await notifyOwner(db, ownerId, {
		title: 'Notifications are on',
		body: 'You’ll get one here when files arrive through an upload link, or something is wrong with the rig.',
		url: '/cosmo',
		tag: 'push-test'
	});
	return ok({ ...sent });
};

/** The devices that get notifications, for the Access list. `id`: a hash of the endpoint, to remove one. */
export const pushDevices: Action = async ({ db, ownerId }) => {
	const { results } = await db
		.prepare('SELECT endpoint, device_label, created_at, last_sent_at FROM push_subscriptions WHERE owner_id = ? ORDER BY created_at')
		.bind(ownerId)
		.all<{ endpoint: string; device_label: string; created_at: number; last_sent_at: number }>();
	return ok({
		devices: await Promise.all(results.map(async (r) => ({ id: (await sha256Hex(r.endpoint)).slice(0, 16), label: r.device_label || 'A browser', created_at: r.created_at, last_sent_at: r.last_sent_at })))
	});
};

export const pushRemove: Action = async ({ db, ownerId, body }) => {
	const { results } = await db.prepare('SELECT endpoint FROM push_subscriptions WHERE owner_id = ?').bind(ownerId).all<{ endpoint: string }>();
	for (const r of results) {
		if ((await sha256Hex(r.endpoint)).slice(0, 16) === String(body.id || '')) {
			await db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND owner_id = ?').bind(r.endpoint, ownerId).run();
			return ok();
		}
	}
	return no('That device isn’t in the list', 404);
};

export const pushUnsubscribe: Action = async ({ db, ownerId, body }) => {
	await db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND owner_id = ?').bind(String(body.endpoint || ''), ownerId).run();
	return ok();
};
