import { API_CORS_HEADERS, jsonResponse } from './http.ts';

function parseRangeHeader(rangeHeader: string | null, totalSize: number): { offset: number; length: number; end: number } | null {
	if (!rangeHeader || totalSize <= 0) return null;
	const m = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
	if (!m) return null;
	let start = m[1] ? Number(m[1]) : 0;
	let end = m[2] ? Number(m[2]) : totalSize - 1;
	if (!m[1] && m[2]) {
		const suffix = Number(m[2]);
		start = Math.max(0, totalSize - suffix);
		end = totalSize - 1;
	}
	if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= totalSize || end < start) {
		return null;
	}
	end = Math.min(end, totalSize - 1);
	return { offset: start, length: end - start + 1, end };
}

/** Streams a stored file with Range support (video seeking), inline or as a download. */
export async function streamFile(
	bucket: FileStore,
	r2Key: string,
	filename: string,
	mimeType: string,
	request: Request,
	asAttachment: boolean
): Promise<Response> {
	const head = await bucket.head(r2Key);
	if (!head) {
		return jsonResponse({ ok: false, error: 'File object missing in storage' }, 404);
	}
	const totalSize = head.size;
	const range = parseRangeHeader(request.headers.get('range'), totalSize);

	const obj = range
		? await bucket.get(r2Key, { range: { offset: range.offset, length: range.length } })
		: await bucket.get(r2Key);

	if (!obj) {
		return jsonResponse({ ok: false, error: 'File object missing in storage' }, 404);
	}

	const disp = asAttachment ? 'attachment' : 'inline';
	const encoded = encodeURIComponent(filename);
	const headers = new Headers({
		'Content-Type': mimeType || obj.httpMetadata?.contentType || 'application/octet-stream',
		'Content-Disposition': `${disp}; filename="${filename.replace(/"/g, '')}"; filename*=UTF-8''${encoded}`,
		'Accept-Ranges': 'bytes',
		'Cache-Control': 'private, max-age=300',
		ETag: obj.httpEtag,
		'X-Content-Type-Options': 'nosniff',
		...API_CORS_HEADERS
	});
	// Anyone with an upload link picks a file's name and type, so an HTML or SVG file must not run
	// as a page of this site. (PDFs are left alone: Chrome's viewer doesn't work in a sandbox.)
	if (!/^application\/pdf\b/i.test(headers.get('Content-Type') ?? '')) headers.set('Content-Security-Policy', 'sandbox');

	if (range) {
		headers.set('Content-Range', `bytes ${range.offset}-${range.end}/${totalSize}`);
		headers.set('Content-Length', String(range.length));
		return new Response(obj.body, { status: 206, headers });
	}

	headers.set('Content-Length', String(totalSize));
	return new Response(obj.body, { status: 200, headers });
}
