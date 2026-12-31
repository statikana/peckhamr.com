/** Ask: questions about everything in Cosmo and the notes. They're kept, and answered to the end, by search/conversations.ts. */
import { services } from '../../platform/services.ts';
import { streamFile } from '../../platform/streamFile.ts';
import * as asking from '../../search/conversations.ts';
import { subjectOf } from '../../search/scope.ts';
import { no, ok, refusals, type Action, type Call } from './call.ts';

const stores = (c: Call): asking.Stores => ({ site: c.db, index: services().index, files: c.files });

/** Earlier conversations, or those with every word of a search in them: ?q=&limit=, and for the next page the last one's ?at=&id= */
export const asks: Action = async ({ db, url: { searchParams: q } }) =>
	ok({
		...(await asking.list(db, {
			q: q.get('q') ?? '',
			after: q.get('at') ? { at: Number(q.get('at')), id: q.get('id') ?? '' } : undefined,
			limit: Math.min(40, Math.max(1, Number(q.get('limit')) || 40))
		}))
	});

/** One conversation, and what's being written in it as it comes: a line of JSON each. */
export const conversation: Action = async ({ db, url }) => {
	const lines = await asking.follow(db, url.searchParams.get('id') ?? '');
	return lines ? new Response(lines, { headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' } }) : no('This conversation isn’t there any more.', 404);
};

/** What a file, folder or note is called, and why it can't be asked about, if it can't. */
export const about: Action = async (c) => {
	const { name, why, soon, note, picture } = await subjectOf(stores(c), c.url.searchParams.get('about') ?? '');
	return ok({ name, why, soon, note, picture });
};

export const photo: Action = async (c) => {
	const kept = await asking.photoOf(stores(c), c.url.searchParams.get('id') ?? '', Number(c.url.searchParams.get('n')));
	return kept ? streamFile(c.files, kept.key, `Photo.${kept.type.slice(6)}`, kept.type, c.request, false) : no('That photo isn’t there any more.', 404);
};

const JPEG = Buffer.from('ffd8ff', 'hex');
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
/** The page sends a JPEG of at most 1,600 pixels (src/lib/photo.ts), so anything big isn't one of those. */
const MAX_PHOTO = 8 * 1024 ** 2;

/** {id, n, question, about, photo}: the n-th question of a conversation, whose id the page makes up. The photo is a JPEG or PNG in base64. */
export const ask: Action = (c) =>
	refusals(async () => {
		const { id, n, photo } = c.body;
		if (!asking.isAskId(id) || !Number.isInteger(n) || n < 1) return no('Missing id');
		const question = String(c.body.question ?? '').trim().slice(0, 2000);
		const bytes = photo ? Buffer.from(String(photo), 'base64') : null;
		const type = !bytes ? '' : bytes.subarray(0, 3).equals(JPEG) ? 'image/jpeg' : bytes.subarray(0, 8).equals(PNG) ? 'image/png' : null;
		if (type === null) return no('That’s no photo. It has to be a JPEG or PNG.', 415);
		if (bytes && bytes.length > MAX_PHOTO) return no('That photo is too big.', 413);
		if (!question && !bytes) return no('Ask something');
		await asking.start(stores(c), { id, n, question, about: String(c.body.about ?? '').slice(0, 1000), photo: bytes && type ? { type, bytes } : undefined }, c.now);
		return ok();
	});

/** {id, n}: a question that didn't get its answer, once more. */
export const again: Action = (c) =>
	refusals(async () => {
		await asking.again(stores(c), c.body.id, Number(c.body.n), c.now);
		return ok();
	});

export const stop: Action = async (c) => {
	asking.stop(c.body.id);
	return ok();
};

export const remove: Action = async (c) => {
	if (!asking.isAskId(c.body.id)) return no('Missing id');
	await asking.remove(stores(c), c.body.id);
	return ok();
};
