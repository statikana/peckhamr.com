import type { RequestHandler } from './$types';
import { Readable } from 'node:stream';
import { OWNER_USER_ID } from '../../../../lib/server/auth.ts';
import { getCosmoTree, getDriveBucket, getDriveDb } from '../../../../lib/server/cf.ts';
import { copyToCosmo, type RigSource } from '../../../../lib/server/rigCopy.ts';
import { bodyOf, disposition, fileHeaders, plain, requireRigAccess, rigGet, rigJson, RigOffline, setOutsideAccess } from '../../../../lib/server/rigFiles.ts';

const JSON_OPS = new Set(['places', 'list', 'info']);
const STREAM_OPS = new Set(['search', 'sizes']);

function failed(err: unknown): Response {
	if (err instanceof RigOffline) return plain({ ok: false, error: err.message, offline: true }, 503);
	const status = (err as { status?: number })?.status;
	if (status) return plain({ ok: false, error: (err as Error).message }, status);
	console.error('[rig]', err);
	return plain({ ok: false, error: 'Something went wrong reading the rig' }, 500);
}

/** ?op=places | list | info | file | search | sizes | zip. See src/lib/server/node/rigFsServer.ts. */
export const GET: RequestHandler = async ({ url, request, platform }) => {
	const denied = await requireRigAccess(request, platform);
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
		if (op === 'file') {
			const range = request.headers.get('range');
			const res = await rigGet('/file', [['path', path]], range ? { range } : {});
			if ((res.statusCode ?? 500) >= 400 && res.statusCode !== 416) return new Response(bodyOf(res), { status: res.statusCode, headers: { 'Content-Type': 'application/json' } });
			const name = path.split('/').pop() || 'file';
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

/**
 * { action: 'outside', on }: turn access from outside Tailscale on (12 hours) or off.
 * { action: 'copy', paths, folder_id }: copy into Cosmo. Answers with one JSON line per step.
 */
export const POST: RequestHandler = async ({ request, platform }) => {
	const body = (await request.json().catch(() => null)) as { action?: string; on?: unknown; paths?: unknown; folder_id?: unknown } | null;
	if (body?.action === 'outside') return setOutsideAccess(request, platform, body.on === true);
	const denied = await requireRigAccess(request, platform);
	if (denied) return denied;
	const db = getDriveDb(platform);
	const bucket = getDriveBucket(platform);
	if (!db || !bucket) return plain({ ok: false, error: 'Cosmo’s storage isn’t available' }, 500);
	const paths = Array.isArray(body?.paths) ? body.paths.filter((p): p is string => typeof p === 'string') : [];
	if (body?.action !== 'copy' || !paths.length || paths.length > 1000) return plain({ ok: false, error: 'Pick something to copy' }, 400);

	const steps = copyToCosmo(db, bucket, OWNER_USER_ID, source, paths, String(body.folder_id ?? ''), async () => getCosmoTree(platform)?.sync());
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
