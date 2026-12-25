import type { RequestHandler } from './$types';
import { Readable } from 'node:stream';
import { OWNER_USER_ID } from '../../../../lib/server/auth/auth.ts';
import { services } from '../../../../lib/server/platform/services.ts';
import { COSMO_KEY } from '../../../../lib/server/cosmo/tree.ts';
import { isSnapshot, pathIn, versionName, versionsOf } from '../../../../lib/server/cosmo/versions.ts';
import { copyToCosmo, type RigSource } from '../../../../lib/server/rig/copy.ts';
import { disposition } from '../../../../lib/server/platform/http.ts';
import { bodyOf, fileHeaders, plain, requireRigAccess, rigGet, rigJson, RigOffline, setOutsideAccess } from '../../../../lib/server/rig/files.ts';

const JSON_OPS = new Set(['places', 'list', 'info']);
const STREAM_OPS = new Set(['search', 'sizes']);

function failed(err: unknown): Response {
	if (err instanceof RigOffline) return plain({ ok: false, error: err.message, offline: true }, 503);
	const status = (err as { status?: number })?.status;
	if (status) return plain({ ok: false, error: (err as Error).message }, status);
	console.error('[rig]', err);
	return plain({ ok: false, error: 'Something went wrong reading the rig' }, 500);
}

/** A file in Cosmo, and where it lies in Cosmo's folder. */
async function cosmoFile(id: string): Promise<{ name: string; folder_id: string; rel: string; size: number; mtime: number } | null> {
	const { site, files, cosmo } = services();
	await cosmo?.sync();
	const row = await site.prepare('SELECT name, folder_id, r2_key FROM drive_files WHERE id = ? AND owner_id = ? AND trashed_at = 0').bind(id, OWNER_USER_ID).first<{ name: string; folder_id: string; r2_key: string }>();
	const now = row?.r2_key.startsWith(COSMO_KEY) && (await files.head(row.r2_key));
	return row && now ? { name: row.name, folder_id: row.folder_id, rel: row.r2_key.slice(COSMO_KEY.length), size: now.size, mtime: now.uploaded.getTime() } : null;
}

/**
 * ?op=places | list | info | file | search | sizes | zip. See src/lib/server/rig/fsServer.ts.
 * ?op=versions&id= and ?op=version&id=&snapshot=: a file in Cosmo as it was (cosmo/versions.ts).
 */
export const GET: RequestHandler = async ({ url, request }) => {
	const denied = await requireRigAccess(request);
	if (denied) return denied;
	const op = url.searchParams.get('op') || 'list';
	const paths = url.searchParams.getAll('path');
	const path = paths[0] ?? '/';
	try {
		if (JSON_OPS.has(op) || STREAM_OPS.has(op)) {
			const res = await rigGet(`/${op}`, [
				['path', path],
				['q', url.searchParams.get('q') ?? ''],
				['hidden', url.searchParams.get('hidden') ?? '']
			]);
			return new Response(bodyOf(res), {
				status: res.statusCode,
				headers: {
					'Content-Type': res.headers['content-type'] || 'application/json',
					'Cache-Control': 'private, no-store, no-transform'
				}
			});
		}
		if (op === 'versions') {
			const f = await cosmoFile(url.searchParams.get('id') || '');
			return f ? plain({ ok: true, name: f.name, versions: await versionsOf(f.rel, f, source) }) : plain({ ok: false, error: 'That file isn’t in Cosmo any more' }, 404);
		}
		if (op === 'file' || op === 'version') {
			const old = op === 'version' ? await oldFile(url.searchParams.get('id') || '', url.searchParams.get('snapshot') || '') : null;
			if (op === 'version' && !old) return plain({ ok: false, error: 'That version isn’t there any more' }, 404);
			const path = old?.path ?? paths[0] ?? '/';
			const range = request.headers.get('range');
			const res = await rigGet('/file', [['path', path]], range ? { range } : {});
			if ((res.statusCode ?? 500) >= 400 && res.statusCode !== 416) return new Response(bodyOf(res), { status: res.statusCode, headers: { 'Content-Type': 'application/json' } });
			const name = old?.name ?? (path.split('/').pop() || 'file');
			return new Response(bodyOf(res), { status: res.statusCode, headers: fileHeaders(res, name, url.searchParams.get('download') === '1') });
		}
		if (op === 'zip') {
			const res = await rigGet('/zip', paths.map((p) => ['path', p]));
			const ok = res.statusCode === 200;
			const name = paths.length === 1 ? path.split('/').filter(Boolean).pop() || 'rig' : 'rig files';
			return new Response(bodyOf(res), {
				status: res.statusCode,
				headers: ok
					? { 'Content-Type': 'application/zip', 'Content-Disposition': disposition('attachment', `${name}.zip`), 'Cache-Control': 'private, no-store' }
					: { 'Content-Type': 'application/json' }
			});
		}
		return plain({ ok: false, error: 'Unknown op' }, 400);
	} catch (err) {
		return failed(err);
	}
};

const source: RigSource = {
	info: (p) => rigJson('/info', [['path', p]]),
	list: (p) => rigJson('/list', [['path', p]]),
	async open(p) {
		const res = await rigGet('/file', [['path', p]]);
		if (res.statusCode !== 200) {
			res.destroy();
			throw new Error(`rig answered ${res.statusCode}`);
		}
		return bodyOf(res);
	}
};

/** Where an old version lies, and what to call it. */
async function oldFile(id: string, snapshot: string): Promise<{ path: string; name: string; folder_id: string } | null> {
	const f = isSnapshot(snapshot) ? await cosmoFile(id) : null;
	if (!f) return null;
	const path = pathIn(snapshot, f.rel);
	const at = await source.info(path).catch(() => null);
	return at?.entry.type === 'file' ? { path, name: versionName(f.name, at.entry.mtime), folder_id: f.folder_id } : null;
}

/**
 * { action: 'outside', on }: turn access from outside Tailscale on (12 hours) or off.
 * { action: 'copy', paths, folder_id }: copy into Cosmo. Answers with one JSON line per step.
 * { action: 'bring_back', id, snapshot }: an earlier version of a file, as a copy next to it. Nothing is replaced.
 */
export const POST: RequestHandler = async ({ request }) => {
	const body = (await request.json().catch(() => null)) as { action?: string; on?: unknown; paths?: unknown; folder_id?: unknown; id?: unknown; snapshot?: unknown } | null;
	if (body?.action === 'outside') return setOutsideAccess(request, body.on === true);
	const denied = await requireRigAccess(request);
	if (denied) return denied;
	const db = services().site;
	const bucket = services().files;
	if (!db || !bucket) return plain({ ok: false, error: 'Cosmo’s storage isn’t available' }, 500);
	if (body?.action === 'bring_back') {
		const old = await oldFile(String(body.id ?? ''), String(body.snapshot ?? '')).catch(() => null);
		if (!old) return plain({ ok: false, error: 'That version isn’t there any more' }, 404);
		for await (const s of copyToCosmo(db, bucket, OWNER_USER_ID, source, [old.path], old.folder_id, async () => services().cosmo?.sync(), old.name)) {
			if ('error' in s) return plain({ ok: false, error: s.error }, 500);
			if ('done' in s && !s.copied) return plain({ ok: false, error: 'It couldn’t be copied' }, 500);
		}
		return plain({ ok: true, name: old.name });
	}
	const paths = Array.isArray(body?.paths) ? body.paths.filter((p): p is string => typeof p === 'string') : [];
	if (body?.action !== 'copy' || !paths.length || paths.length > 1000) return plain({ ok: false, error: 'Pick something to copy' }, 400);

	const steps = copyToCosmo(db, bucket, OWNER_USER_ID, source, paths, String(body.folder_id ?? ''), async () => services().cosmo?.sync());
	async function* lines() {
		try {
			for await (const s of steps) yield JSON.stringify(s) + '\n';
		} catch (err) {
			if (!(err as { status?: number }).status && !(err instanceof RigOffline)) console.error('[rig] copy', err);
			const known = err instanceof RigOffline || (err as { status?: number }).status;
			yield JSON.stringify({ error: known ? (err as Error).message : 'The copy stopped partway' }) + '\n';
		}
	}
	return new Response(Readable.toWeb(Readable.from(lines())) as unknown as ReadableStream, {
		headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'private, no-store, no-transform' }
	});
};
