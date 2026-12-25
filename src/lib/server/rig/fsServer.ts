/**
 * HTTP over a Unix socket in front of fs.ts. Only the site can reach the socket (file
 * permissions); it checks who is asking (src/lib/server/rig/files.ts), this decides what may be read.
 *
 *   /places   /list?path   /info?path   /file?path (Range)   /search?path&q&hidden
 *   /sizes?path   /zip?path&path...
 */
import { constants, createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { RigFsError, info, list, openable, places, search, sizes, zipItems, type Place } from './fs.ts';
import { zipStream } from '../platform/zipStream.ts';

function json(res: ServerResponse, data: unknown, status = 200) {
	res.writeHead(status, { 'Content-Type': 'application/json' });
	res.end(JSON.stringify(data));
}

/** Pull the first item before sending headers, so a bad path is still a proper error. */
async function primed<T>(gen: AsyncGenerator<T>): Promise<AsyncGenerator<T>> {
	const first = await gen.next();
	return (async function* () {
		try {
			if (first.done) return;
			yield first.value;
			yield* gen;
		} finally {
			await gen.return(undefined);
		}
	})();
}

async function* lines(gen: AsyncGenerator<unknown>): AsyncGenerator<string> {
	for await (const x of gen) yield JSON.stringify(x) + '\n';
}

async function sendFile(req: IncomingMessage, res: ServerResponse, raw: string | null) {
	const path = await openable(raw);
	// O_NONBLOCK: opening a pipe must not hang. O_NOFOLLOW: `path` is already the real one.
	const fh = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW).catch((err) => {
		const code = (err as NodeJS.ErrnoException).code;
		if (code === 'EACCES' || code === 'EPERM') throw new RigFsError('No permission to open this', 403);
		throw err;
	});
	try {
		const st = await fh.stat();
		if (!st.isFile()) throw new RigFsError(st.isDirectory() ? 'That is a folder' : 'That is not a regular file', 400);
		const headers: Record<string, string | number> = {
			'Accept-Ranges': 'bytes',
			ETag: `"${st.size.toString(36)}-${Math.round(st.mtimeMs).toString(36)}"`,
			'Last-Modified': st.mtime.toUTCString()
		};
		const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
		let start = 0;
		let end = st.size - 1;
		if (m && (m[1] || m[2])) {
			if (m[1]) {
				start = Number(m[1]);
				if (m[2]) end = Math.min(end, Number(m[2]));
			} else start = Math.max(0, st.size - Number(m[2]));
			if (start > end) {
				res.writeHead(416, { 'Content-Range': `bytes */${st.size}` });
				res.end();
				return;
			}
			headers['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
			res.statusCode = 206;
		}
		headers['Content-Length'] = Math.max(0, end - start + 1);
		res.writeHead(res.statusCode, headers);
		if (req.method === 'HEAD' || st.size === 0) {
			res.end();
			return;
		}
		await pipeline(createReadStream('', { fd: fh, start, end, autoClose: false, highWaterMark: 1 << 18 }), res);
	} finally {
		await fh.close().catch(() => {});
	}
}

export function createRigFilesServer(allPlaces: Place[], log: (msg: string) => void = () => {}): Server {
	async function handle(req: IncomingMessage, res: ServerResponse) {
		if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, { ok: false, error: 'Read only' }, 405);
		const url = new URL(req.url || '/', 'http://rig');
		const q = url.searchParams;
		const path = q.get('path');
		const left = new AbortController();
		res.on('close', () => left.abort());
		const stream = async (gen: AsyncGenerator<unknown>) => {
			const ready = await primed(gen);
			res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
			await pipeline(Readable.from(lines(ready)), res);
		};
		switch (url.pathname) {
			case '/places':
				return json(res, { ok: true, places: await places(allPlaces) });
			case '/list':
				return json(res, { ok: true, ...(await list(path)) });
			case '/info':
				return json(res, { ok: true, ...(await info(path)) });
			case '/search':
				return stream(search(path, q.get('q') ?? '', q.get('hidden') === '1', left.signal));
			case '/sizes':
				return stream(sizes(path, left.signal));
			case '/file':
				if (!req.headers.range) log(`read ${JSON.stringify(path)}`);
				return sendFile(req, res, path);
			case '/zip': {
				const paths = q.getAll('path');
				if (!paths.length) throw new RigFsError('Pick something to download', 400);
				log(`zip ${JSON.stringify(paths)}`);
				const ready = await primed(zipStream(zipItems(paths)));
				res.writeHead(200, { 'Content-Type': 'application/zip' });
				return pipeline(Readable.from(ready, { objectMode: false }), res);
			}
			default:
				return json(res, { ok: false, error: 'Not found' }, 404);
		}
	}
	return createServer((req, res) => {
		handle(req, res).catch((err) => {
			if (res.destroyed) return; // the visitor left
			const code = (err as NodeJS.ErrnoException)?.code;
			if (code === 'ERR_STREAM_PREMATURE_CLOSE' || code === 'ERR_STREAM_DESTROYED' || code === 'ECONNRESET') return;
			if (!(err instanceof RigFsError)) console.error('[rig-files]', err);
			// Cut the connection rather than let half a file look finished.
			if (res.headersSent) return void res.destroy();
			json(res, { ok: false, error: err instanceof RigFsError ? err.message : "The rig couldn't read that" }, err instanceof RigFsError ? err.status : 500);
		});
	});
}
