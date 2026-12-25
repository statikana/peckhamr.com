/** Between the owner's devices: the shared clipboard, and notifications on the phone. */
import { readClipboard, waitForClipboard, writeClipboard } from '../clipboard.ts';
import { getVapidKeys, notifyOwner, savePushSubscription } from '../../platform/webPush.ts';
import { no, ok, type Action } from './call.ts';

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

export const pushUnsubscribe: Action = async ({ db, ownerId, body }) => {
	await db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND owner_id = ?').bind(String(body.endpoint || ''), ownerId).run();
	return ok();
};
