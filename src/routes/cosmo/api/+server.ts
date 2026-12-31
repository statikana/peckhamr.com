/**
 * Cosmo's API: who may ask, and which action answers. The actions are in src/lib/server/cosmo/.
 * GET ?action=..., POST {"action": ...}, or a POST/PUT with a file as its body.
 */
import type { RequestHandler } from '@sveltejs/kit';
import { isRunner, requireOwner } from '../../../lib/server/auth/auth.ts';
import { no, type Action } from '../../../lib/server/cosmo/api/call.ts';
import * as ask from '../../../lib/server/cosmo/api/ask.ts';
import * as capture from '../../../lib/server/cosmo/api/capture.ts';
import * as devices from '../../../lib/server/cosmo/api/devices.ts';
import * as files from '../../../lib/server/cosmo/api/files.ts';
import * as jobs from '../../../lib/server/cosmo/api/jobs.ts';
import * as links from '../../../lib/server/cosmo/api/links.ts';
import { list } from '../../../lib/server/cosmo/api/list.ts';
import * as organize from '../../../lib/server/cosmo/api/organize.ts';
import * as playback from '../../../lib/server/cosmo/api/playback.ts';
import * as uploads from '../../../lib/server/cosmo/api/uploads.ts';
import { cosmoRoom } from '../../../lib/server/cosmo/room.ts';
import { API_CORS_HEADERS } from '../../../lib/server/platform/http.ts';
import { services } from '../../../lib/server/platform/services.ts';

export const trailingSlash = 'ignore';

/** For anyone: a job's id can't be guessed, and what was sent in checks for itself who asks. */
const PUBLIC_GET = new Map(Object.entries({ device_status: jobs.deviceStatus, studio_job: jobs.studioJob, studio_download: jobs.studioDownload }));

const GET_ACTIONS = new Map<string, Action>(
	Object.entries({ list, download: files.download, locate: files.locate, transcript: files.transcript, zip: files.zip, place: playback.place, keys: links.keys, clipboard: devices.clipboard, push_devices: devices.pushDevices, captures: capture.captures, capture_words: capture.captureWords, asks: ask.asks, ask: ask.conversation, ask_about: ask.about, ask_photo: ask.photo })
);

/** These rename, move or remove things: nothing else may touch the folder meanwhile. */
const TREE_ACTIONS = new Map<string, Action>(
	Object.entries({
		create_folder: organize.createFolder,
		rename: organize.rename,
		move: organize.move,
		trash: organize.trash,
		restore: organize.restore,
		delete_forever: organize.deleteForever,
		empty_trash: organize.emptyTrash
	})
);

const POST_ACTIONS = new Map<string, Action>(
	Object.entries({
		star: organize.star,
		keep_copies: organize.keepCopies,
		place: playback.setPlace,
		place_off: playback.placeOff,
		upload_start: uploads.uploadStart,
		upload_complete: uploads.uploadComplete,
		upload_abort: uploads.uploadAbort,
		studio_cancel: jobs.studioCancel,
		create_key: links.create,
		update_key: links.update,
		revoke_key: links.revoke,
		clipboard: devices.setClipboard,
		push_status: devices.pushStatus,
		push_subscribe: devices.pushSubscribe,
		push_unsubscribe: devices.pushUnsubscribe,
		push_remove: devices.pushRemove,
		laptop_copy: devices.laptopCopy,
		capture_retry: capture.captureRetry,
		capture_link: capture.captureLink,
		ask: ask.ask,
		ask_again: ask.again,
		ask_stop: ask.stop,
		ask_delete: ask.remove
	})
);

/** An empty folder id means all of My Drive, which none of these may be aimed at. */
const NEEDS_ID = new Set(['rename', 'move', 'star', 'trash', 'restore', 'delete_forever', 'place', 'place_off', 'capture_retry']);

const call = (request: Request, url: URL) => ({ db: services().site, files: services().files, tree: services().cosmo, now: Date.now(), url, request, body: {} as Record<string, any> });

export const OPTIONS: RequestHandler = async () => new Response(null, { status: 204, headers: API_CORS_HEADERS });

export const GET: RequestHandler = async ({ url, request }) => {
	const c = call(request, url);
	const name = url.searchParams.get('action') || 'list';
	const open = PUBLIC_GET.get(name);
	if (open) return open(c);

	const guard = await requireOwner(request);
	if (!guard.ok) return guard.response;
	return (GET_ACTIONS.get(name) ?? list)({ ...c, ownerId: guard.auth.user.id });
};

export const POST: RequestHandler = async ({ url, request }) => {
	const c = call(request, url);
	const type = (request.headers.get('content-type') || '').toLowerCase();
	const json = type.includes('application/json');
	const size = Number(request.headers.get('content-length') || 0);
	// The server takes requests of gigabytes, for results from the rig. Nothing sent here needs that.
	if (size > (json ? 20 : 1024) * 1024 ** 2) return no('Too big for one request. Send it in parts (upload_start), or put it in Cosmo’s folder (~/Cosmo on the laptop)', 413);

	const runner = await isRunner(request);
	const guard = runner ? null : await requireOwner(request);
	if (guard && !guard.ok) return guard.response;
	if (json) c.body = ((await request.json().catch(() => null)) as Record<string, any> | null) ?? {};

	// The rig runner's own token opens its job calls and nothing else. The owner can stand in for it.
	const job = json ? await jobs.runnerAction(c) : null;
	if (job) {
		// A saved result waits as a blob until this moves it into the folder.
		if (job.ok && c.body.action === 'runner_complete') await c.tree.sync();
		return job;
	}
	if (!guard?.ok) return no('This key only runs jobs', 403);
	const owned = { ...c, ownerId: guard.auth.user.id };

	if (!json) {
		if (size > (await cosmoRoom(c.files))) return no('Cosmo’s disk is full', 507);
		const take = request.headers.get('x-studio-job') === '1' ? jobs.studioSubmit : type.includes('multipart/form-data') ? uploads.uploadForm : uploads.uploadRaw;
		const res = await take(owned);
		if (res.ok) await c.tree.sync(); // moves what came in from a blob into the folder
		return res;
	}

	const name = String(c.body.action || '');
	c.body.id = String(c.body.id || '').trim();
	if (NEEDS_ID.has(name) && !c.body.id) return no('Missing id');
	const inTree = TREE_ACTIONS.get(name);
	if (inTree) return c.tree.change(() => inTree(owned));
	const act = POST_ACTIONS.get(name);
	return act ? act(owned) : no(`Unknown drive POST action: ${name}`);
};

/** A raw body with a real Content-Type passes SvelteKit's CSRF check without an Origin header. */
export const PUT: RequestHandler = async ({ url, request }) => {
	const c = call(request, url);
	const name = url.searchParams.get('action');
	if (name === 'runner_output' && (await isRunner(request))) return jobs.runnerOutput(c);
	const guard = await requireOwner(request);
	if (!guard.ok) return guard.response;
	if (name === 'runner_output') return jobs.runnerOutput(c);
	if (name === 'upload_part') return uploads.uploadOnePart({ ...c, ownerId: guard.auth.user.id });
	return no('Unknown PUT action');
};
