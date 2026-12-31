/** Files coming in: from a form, as a raw body (the `cosmo` command, shortcuts), or big ones in parts. */
import { sha256Hex } from '../../platform/crypto.ts';
import { KeyError, UPLOAD_PART_BYTES, abortUpload, uploadPart, type PartStore } from '../keys.ts';
import { OWNER_UPLOAD, completeOwnerUpload, resumeOwnerUpload, startOwnerUpload } from '../ownerUploads.ts';
import { addFile, folderNamed, newContents, newFileId, newKey } from '../rows.ts';
import { INBOX } from '../../../cosmo/capture/names.ts';
import { cleanName, no, ok, refusals, type Action, type Call } from './call.ts';
import { cameIn } from './capture.ts';

const HASH_UP_TO = 15 * 1024 ** 2;
const hashOf = (bytes: ArrayBuffer) => (bytes.byteLength <= HASH_UP_TO ? sha256Hex(bytes) : '');
const parts = (files: FileStore) => files as unknown as PartStore;

interface Incoming {
	name: string;
	mime: string;
	bytes: ArrayBuffer;
	folderId: string;
	description: string;
	device: string;
}

async function takeIn({ db, files, ownerId, now }: Call, f: Incoming) {
	const id = newFileId(now);
	const key = newKey(ownerId, id);
	await files.put(key, f.bytes);
	await addFile(db, { id, folderId: f.folderId, ownerId, name: f.name, mime: f.mime, size: f.bytes.byteLength, key, sha256: await hashOf(f.bytes), description: f.description, from: f.device }, now).run();
	return { id, name: f.name, size_bytes: f.bytes.byteLength, folder_id: f.folderId };
}

/** By id, or by the name of a top folder. */
async function targetFolder({ db, ownerId, now }: Call, id: string, name: string): Promise<string> {
	return id || !name ? id : await folderNamed(db, ownerId, cleanName(name), now);
}

export const uploadForm: Action = async (call) => {
	const form = await call.request.formData();
	const text = (name: string, fallback = '') => String(form.get(name) || fallback);
	const files = form.getAll('file').filter((f): f is File => f instanceof File);
	if (!files.length) return no('No files provided in form upload');
	const folderId = await targetFolder(call, text('folder_id').trim(), text('folder_name').trim());
	const created = [];
	for (const f of files) {
		const mime = f.type || 'application/octet-stream';
		const file = await takeIn(call, { name: cleanName(f.name, `file_${call.now}`), mime, bytes: await f.arrayBuffer(), folderId, description: text('description').slice(0, 500), device: text('source_device', 'web').slice(0, 40) });
		created.push({ ...file, mime_type: mime });
	}
	return ok({ files: created, id: created[0].id });
};

export const uploadRaw: Action = async (call) => {
	const { db, files, ownerId, now, request } = call;
	const header = (name: string) => (request.headers.get(name) || '').trim();
	const mime = header('content-type').split(';')[0].trim().toLowerCase() || 'application/octet-stream';
	const device = (header('x-source-device') || 'cli').slice(0, 40);

	// X-Replace-Id: new contents for an existing file. It keeps its id, name, folder, star,
	// description and share links (the `cosmo` command's put and write update files this way).
	// With X-If-Sha256, only if it still holds what the sender last saw: an editor's way of saving.
	const replaceId = header('x-replace-id');
	if (replaceId) {
		const old = await db.prepare('SELECT id, name, folder_id, r2_key FROM drive_files WHERE id = ? AND owner_id = ? AND trashed_at = 0').bind(replaceId, ownerId).first<{ id: string; name: string; folder_id: string; r2_key: string }>();
		if (!old) return no('File to replace not found', 404);
		const seen = header('x-if-sha256');
		if (seen && seen !== (await sha256Hex((await (await files.get(old.r2_key))?.arrayBuffer()) ?? new ArrayBuffer(0)))) return no('It changed in Cosmo since you opened it', 409);
		const bytes = await request.arrayBuffer();
		await files.put(old.r2_key, bytes);
		await db.batch(newContents(db, old.id, { size: bytes.byteLength, sha256: await hashOf(bytes), mime, from: device }, now));
		return ok({ id: old.id, name: old.name, size_bytes: bytes.byteLength, folder_id: old.folder_id, replaced: true });
	}

	const fallback = `upload_${now}.bin`;
	const folderId = await targetFolder(call, header('x-folder-id'), decodeURIComponent(header('x-folder-name')));
	return ok(
		await takeIn(call, {
			name: cleanName(decodeURIComponent(header('x-filename') || fallback), fallback),
			mime,
			bytes: await request.arrayBuffer(),
			folderId,
			description: decodeURIComponent(header('x-note-text')).slice(0, 500),
			device
		})
	);
};

// ---- Big files: upload_start, a PUT per part, upload_complete ----

/** With a `file_id` of its own making, a page can ask again after a break and goes on where it was. */
export const uploadStart: Action = ({ db, files, ownerId, now, body }) =>
	refusals(async () => {
		const file = { name: cleanName(String(body.name || ''), `upload_${now}`), mime: String(body.mime || ''), size: Number(body.size) };
		const own = String(body.file_id || '');
		return ok(own ? await resumeOwnerUpload(db, parts(files), ownerId, own, file, now) : await startOwnerUpload(db, parts(files), ownerId, file, now));
	});

export const uploadAbort: Action = ({ db, files, body }) =>
	refusals(async () => {
		await abortUpload(db, parts(files), OWNER_UPLOAD, String(body.file_id || ''));
		return ok();
	});

export const uploadComplete: Action = (call) =>
	refusals(async () => {
		const { db, files, tree, ownerId, now, body } = call;
		const sent = Array.isArray(body.parts) ? body.parts : [];
		const name = String(body.folder_name || '').trim();
		// Asked for by name, it may have to be made: one at a time, or two uploads make two.
		const folder = name ? await tree.change(() => targetFolder(call, '', name)) : String(body.folder_id || '');
		const made = Number(body.made) > 0 ? Math.min(now, Number(body.made)) : now;
		const file = await completeOwnerUpload(db, parts(files), ownerId, String(body.file_id || ''), folder, sent, now, (fn) => tree.change(fn), made);
		if (name.toLowerCase() === INBOX.toLowerCase()) cameIn(call);
		return ok({ file });
	});

/** PUT ?action=upload_part&file_id=&part=N */
export const uploadOnePart: Action = ({ db, files, url, request }) =>
	refusals(async () => {
		const length = Number(request.headers.get('content-length') || 0);
		if (length > UPLOAD_PART_BYTES) throw new KeyError('That part is too big', 413);
		return ok(await uploadPart(db, parts(files), OWNER_UPLOAD, String(url.searchParams.get('file_id') || ''), Number(url.searchParams.get('part')), length, await request.arrayBuffer()));
	});
