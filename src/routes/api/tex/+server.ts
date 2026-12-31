/**
 * A photo of a page as LaTeX, for the editor at /tex (studio/handwriting.ts). Owner only.
 *
 *   POST {photo, source, at, file}   the photo as a JPEG in base64, the document and where in it the
 *                                    page goes, and the document's id if it's in Cosmo
 *
 * Answers with a line of JSON at a time: {again} when it gets a second try, then {tex, troubles} or
 * {error}. In between {} every few seconds: Cloudflare gives up on an answer that's silent for long.
 */
import type { RequestHandler } from '@sveltejs/kit';
import { requireOwner } from '../../../lib/server/auth/auth.ts';
import { COSMO_KEY } from '../../../lib/server/cosmo/tree.ts';
import { jsonResponse } from '../../../lib/server/platform/http.ts';
import { ModelAway } from '../../../lib/server/platform/model.ts';
import { services } from '../../../lib/server/platform/services.ts';
import { readPage } from '../../../lib/server/studio/handwriting.ts';
import { texSources } from '../../../lib/server/studio/texProject.ts';

const MOST_PHOTO = 12e6;
const MOST_SOURCE = 2e6;
const SILENT_MS = 10_000;

const no = (error: string, status = 400) => jsonResponse({ ok: false, error }, status);

export const POST: RequestHandler = async ({ request }) => {
	const guard = await requireOwner(request);
	if (!guard.ok) return guard.response;
	const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
	const { photo, source, at, file } = body ?? {};
	if (typeof photo !== 'string' || typeof source !== 'string' || typeof at !== 'number') return no('Send a photo, the document and a place in it');
	if (photo.length > MOST_PHOTO || source.length > MOST_SOURCE) return no('That’s too big', 413);
	if (!/^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(photo)) return no('Send the photo as a JPEG');
	const others = typeof file === 'string' && file ? await textsWith(file, guard.auth.user.id) : [];

	const stop = new AbortController();
	request.signal.addEventListener('abort', () => stop.abort());
	const enc = new TextEncoder();
	let sound: ReturnType<typeof setInterval> | undefined;
	const answer = new ReadableStream<Uint8Array>({
		async start(out) {
			const say = (o: object) => {
				if (!stop.signal.aborted) out.enqueue(enc.encode(`${JSON.stringify(o)}\n`));
			};
			say({});
			sound = setInterval(() => say({}), SILENT_MS);
			try {
				say(await readPage({ photo, source, at: Math.min(Math.max(0, Math.floor(at)), source.length), others }, { signal: stop.signal, again: () => say({ again: true }) }));
			} catch (err) {
				if (!stop.signal.aborted && !(err instanceof ModelAway)) console.error('[tex]', (err as Error).message);
				say({ error: (err as Error).message });
			}
			clearInterval(sound);
			if (!stop.signal.aborted) out.close();
		},
		cancel() {
			clearInterval(sound);
			stop.abort();
		}
	});
	return new Response(answer, { headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' } });
};

/** The LaTeX files that go with a document in Cosmo. Without them it's read all the same. */
async function textsWith(id: string, ownerId: string): Promise<string[]> {
	const { site, cosmo } = services();
	const row = await site.prepare('SELECT r2_key FROM drive_files WHERE id = ? AND owner_id = ? AND trashed_at = 0').bind(id, ownerId).first<{ r2_key: string }>();
	if (!cosmo || !row?.r2_key.startsWith(COSMO_KEY)) return [];
	return await texSources(cosmo.root, row.r2_key.slice(COSMO_KEY.length)).catch(() => []);
}
