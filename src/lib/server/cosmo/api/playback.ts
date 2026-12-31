/** Where a recording was left (cosmo/playback.ts): asked when it's opened, kept while it plays. */
import { keepPlace, placeOf, takeOff } from '../playback.ts';
import { no, ok, type Action } from './call.ts';

export const place: Action = async ({ db, url }) => ok({ place: await placeOf(db, url.searchParams.get('id') || '') });

/** `ago`: it was playing there so many milliseconds back, so a clock that's wrong does no harm. Answers with the place that counts. */
export const setPlace: Action = async ({ db, ownerId, now, body: { id, position, length, ago } }) => {
	if (![position, length, ago].every((n) => Number.isFinite(n) && n >= 0)) return no('A place is a position, a length and how long ago');
	await keepPlace(db, ownerId, id, { position, length, at: Math.round(now - ago) });
	return ok({ place: await placeOf(db, id) });
};

/** Off "Go on watching" until it's played again, or with `off: false` back on it. */
export const placeOff: Action = async ({ db, body, now }) => {
	await takeOff(db, body.id, body.off === false ? 0 : now);
	return ok();
};
