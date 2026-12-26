/**
 * Class notes made on the rig: a photo of handwriting (`note_photo`) or a lecture recording
 * (`lecture_notes`). The rig runner reads them; the vault service there writes the note. This queues
 * the job and hands the result over. The site itself can't write in the vault.
 *
 * Photos wait in note_uploads (notes database):
 *   queued    on its way to the rig, or being read
 *   filed     in the vault; routed_to says where
 *   waiting   read, but the course isn't clear or the vault didn't take it: someone has to say
 *   personal  not study material
 *   error     couldn't be read
 * What was read is JSON in `summary` (ReadPage), and the cleaned scan is next to the photo.
 */
import { getCourseMeta } from '../../notes/organization.ts';
import { randomHex } from '../platform/crypto.ts';
import { KeyError } from '../cosmo/keys.ts';
import { notifyOwner, type PushMessage } from '../platform/webPush.ts';
import { queueJob, type JobInput, type JobRow } from '../runner/jobs.ts';
import { placeInVault, type Place } from './vault.ts';

export interface ReadPage {
	kind: 'notes' | 'homework' | 'slide_or_board' | 'document' | 'personal';
	course: string;
	sure: 'high' | 'medium' | 'low';
	title: string;
	/** Written on the page. */
	date: string;
	/** From the camera. */
	taken: string;
	text: string;
}

interface UploadRow {
	id: string;
	filename: string;
	mime_type: string;
	r2_key: string;
	course_hint: string;
	note_text: string;
	size_bytes: number;
	status: string;
	routed_to: string;
	badge: string;
	summary: string;
	created_at: number;
}

const label = (slug: string) => {
	const m = getCourseMeta(slug);
	return m.code === slug.toUpperCase() ? m.name : `${m.code} ${m.name}`;
};

/** The vault's courses, and what each is about: words the model would otherwise misread. */
export async function noteCourses(indexDb: Database): Promise<{ courses: Record<string, string>; topics: Record<string, string> }> {
	const rows = (await indexDb.prepare('SELECT course, path, title FROM notes ORDER BY path').all<{ course: string; path: string; title: string }>()).results;
	const courses: Record<string, string> = {};
	const topics: Record<string, string> = {};
	for (const r of rows) {
		courses[r.course] ??= label(r.course);
		if (/\/(topics|recordings)\//.test(r.path)) topics[r.course] = `${topics[r.course] ? `${topics[r.course]}; ` : ''}${r.path.split('/').pop()!.replace(/\.md$/, '').replace(/^Lecture \d+ - /, '')}`.slice(0, 1500);
	}
	return { courses, topics };
}

export async function addPhoto(
	dbs: { site: Database; index: Database },
	bucket: FileStore,
	input: { ownerId: string; name: string; mime: string; bytes: ArrayBuffer; course: string; hint: string; taken?: string; runnerSecret: string },
	now: number
): Promise<string> {
	if (!input.mime.startsWith('image/') && !/\.(jpe?g|png|heic|heif|webp)$/i.test(input.name)) throw new KeyError('Send a photo of the page', 415);
	const id = `nup_${now.toString(36)}_${randomHex(4)}`;
	const key = `note-uploads/${id}/file`;
	await bucket.put(key, input.bytes);
	await dbs.site
		.prepare(
			`INSERT INTO note_uploads (id, filename, mime_type, r2_key, course_hint, note_text, size_bytes, status, created_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?)`
		)
		.bind(id, input.name.slice(0, 180), input.mime, key, input.course, input.hint.slice(0, 500), input.bytes.byteLength, now)
		.run();
	const { courses, topics } = await noteCourses(dbs.index);
	const options = { upload: id, courses, topics, course: input.course, hint: input.hint.slice(0, 500), taken: input.taken || '' };
	await queueJob(dbs.site, bucket, { ownerId: input.ownerId, key: null, op: 'note_photo', name: input.name, mime: input.mime, options, saveFolderId: null, runnerSecret: input.runnerSecret }, input.bytes, now);
	return id;
}

export async function queueLecture(
	dbs: { site: Database; index: Database },
	bucket: FileStore,
	/** cosmoFileId: the recording in Cosmo, which then gets the transcript as its search text (keepText). */
	input: { ownerId: string; name: string; mime: string; from: JobInput; course: string; date: string; runnerSecret: string; cosmoFileId?: string; batch?: boolean },
	now: number
): Promise<string> {
	const { courses } = await noteCourses(dbs.index);
	if (!courses[input.course]) throw new KeyError('Pick one of your courses', 400);
	if (input.date && !isDay(input.date)) throw new KeyError('The date has to look like 2026-12-24', 400);
	const options = { course: input.course, course_name: courses[input.course], course_code: getCourseMeta(input.course).code, date: input.date };
	return queueJob(dbs.site, bucket, { ownerId: input.ownerId, key: null, op: 'lecture_notes', name: input.name, mime: input.mime, options, saveFolderId: null, runnerSecret: input.runnerSecret, cosmoFileId: input.cosmoFileId, batch: input.batch }, input.from, now);
}

const isDay = (s: string) => /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(s);
const dayOf = (ms: number) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/Detroit' });

/**
 * The day a page is about; '' if nothing says. A handwritten date can be misread, so it has to be near
 * when the photo was taken. The day it was uploaded says nothing: old pages get sent too.
 */
export function pageDay(page: Pick<ReadPage, 'date' | 'taken'>, uploadedAt: number): string {
	const taken = isDay(page.taken) && Date.parse(page.taken) <= uploadedAt + 86_400_000 ? page.taken : '';
	if (!isDay(page.date)) return taken;
	const before = (Date.parse(taken || dayOf(uploadedAt)) - Date.parse(page.date)) / 86_400_000;
	return before >= -1 && before <= (taken ? 60 : 200) ? page.date : taken;
}

const pageOf = (summary: string): (ReadPage & { error?: string }) | null => {
	try {
		return summary ? JSON.parse(summary) : null;
	} catch {
		return null;
	}
};

/** Called when the runner has finished (or given up on) a job. Other kinds of jobs are none of its business. */
export async function noteJobDone(dbs: { site: Database; index: Database }, bucket: FileStore, jobId: string, now: number, place: Place = placeInVault): Promise<void> {
	const job = await dbs.site.prepare('SELECT * FROM studio_jobs WHERE id = ?').bind(jobId).first<JobRow>();
	if (!job || (job.op !== 'note_photo' && job.op !== 'lecture_notes')) return;
	const options = JSON.parse(job.options_json || '{}') as { upload?: string; course?: string; date?: string; taken?: string; cosmo_file?: string };
	const summary = JSON.parse(job.summary_json || '{}') as { note?: Partial<ReadPage>; error?: string };
	const ok = job.status === 'converted' && !!summary.note;
	const out = ok ? await bucket.get(job.output_r2_key) : null;

	if (job.op === 'lecture_notes') {
		// Without a result its error is on the job.
		if (out) {
			try {
				const { path } = await place({ kind: 'lecture', course: options.course || '', date: options.date || dayOf(job.created_at), title: String(summary.note!.title || ''), recording: options.cosmo_file || '' }, await out.bytes());
				await dbs.site.prepare('UPDATE studio_jobs SET summary_json = ? WHERE id = ?').bind(JSON.stringify({ ...summary, note_path: path }), jobId).run();
			} catch (err) {
				await dbs.site.prepare('UPDATE studio_jobs SET save_error = ? WHERE id = ?').bind(`The notes are ready but couldn’t be filed: ${(err as Error).message}`, jobId).run();
			}
		}
		const news = await lectureNews(dbs.site, job, now);
		if (news) await notifyOwner(dbs.site, job.owner_id, news).catch((err) => console.warn('push', err));
		return;
	}

	const id = options.upload || '';
	const set = (status: string, more: Partial<Pick<UploadRow, 'summary' | 'routed_to'>> = {}) =>
		dbs.site.prepare("UPDATE note_uploads SET status = ?, summary = COALESCE(?, summary), routed_to = COALESCE(?, routed_to), synced_at = ? WHERE id = ?").bind(status, more.summary ?? null, more.routed_to ?? null, now, id).run();
	if (!out) return void (await set('error', { summary: JSON.stringify({ error: summary.error || 'The photo couldn’t be read' }) }));
	const page = summary.note as ReadPage;
	page.taken ||= options.taken || ''; // no camera data in it: the file's own date
	await bucket.put(`note-uploads/${id}/scan`, await out.arrayBuffer());
	await set(page.kind === 'personal' ? 'personal' : 'waiting', { summary: JSON.stringify(page) });
	if (page.kind !== 'personal' && page.course && page.sure !== 'low' && pageDay(page, job.created_at)) await fileUpload(dbs.site, bucket, id, {}, now, place).catch(() => {}); // it stays waiting, with the reason
}

/**
 * What to tell Ryan when a lecture is through: right away for one that was asked for by itself, and
 * for a batch once, when nothing of it is left. Null: nothing yet.
 */
export async function lectureNews(db: Database, job: Pick<JobRow, 'id' | 'batch' | 'created_at'>, now: number): Promise<PushMessage | null> {
	let which = 'id = ?';
	let value: string | number = job.id;
	if (job.batch) {
		if (await db.prepare("SELECT 1 FROM studio_jobs WHERE op = 'lecture_notes' AND batch = 1 AND status IN ('queued', 'running') LIMIT 1").first()) return null;
		const told = await db.prepare("SELECT updated_at FROM device_state WHERE key = 'lectures_told'").first<{ updated_at: number }>();
		await db.prepare("INSERT INTO device_state (key, value, updated_at) VALUES ('lectures_told', '', ?) ON CONFLICT(key) DO UPDATE SET updated_at = excluded.updated_at").bind(now).run();
		which = "op = 'lecture_notes' AND batch = 1 AND updated_at > ?";
		value = told?.updated_at ?? job.created_at - 1;
	}
	const rows = (await db.prepare(`SELECT filename, summary_json FROM studio_jobs WHERE ${which} ORDER BY updated_at, created_at`).bind(value).all<{ filename: string; summary_json: string }>()).results;
	const all = rows.map((r) => ({ name: r.filename, ...(JSON.parse(r.summary_json || '{}') as { note?: { title?: string }; note_path?: string; error?: string }) })).filter((r) => r.error !== 'Cancelled');
	const ready = all.filter((r) => r.note_path);
	const wrong = all.length - ready.length;
	// One that failed by itself says so where it was started.
	if (!ready.length && !(job.batch && wrong)) return null;
	const titles = ready.map((r) => r.note?.title || r.name);
	const list = titles.slice(0, 3).join(', ') + (titles.length > 3 ? ` and ${titles.length - 3} more` : '');
	return {
		title: !ready.length ? 'Lecture notes didn’t work' : ready.length === 1 ? 'Lecture notes are ready' : `Notes of ${ready.length} lectures are ready`,
		body: [list, wrong && `${wrong} didn’t work`].filter(Boolean).join('. '),
		url: ready.length === 1 ? `/cosmo#notes=${encodeURIComponent(ready[0].note_path!.replace(/^classes\//, ''))}` : '/cosmo#notes',
		tag: job.batch ? 'lectures' : job.id
	};
}

/** Files a page that was read, where it seems to belong or where someone says. */
export async function fileUpload(siteDb: Database, bucket: FileStore, id: string, where: { course?: string; date?: string }, now: number, place: Place = placeInVault): Promise<{ path: string }> {
	const row = await siteDb.prepare('SELECT * FROM note_uploads WHERE id = ?').bind(id).first<UploadRow>();
	if (!row) throw new KeyError('That photo is gone', 404);
	if (row.status === 'filed') return { path: row.routed_to };
	const page = pageOf(row.summary);
	const scan = await bucket.get(`note-uploads/${id}/scan`);
	if (!page || !scan) throw new KeyError('This photo hasn’t been read yet', 409);
	if (where.date && !isDay(where.date)) throw new KeyError('The date has to look like 2026-12-24', 400);
	const course = where.course || page.course;
	const date = where.date || pageDay(page, row.created_at);
	if (!course || !date) throw new KeyError(course ? 'Say which day it’s from' : 'Say which course it’s for', 400);
	try {
		const { path } = await place({ kind: 'photo', course, date, title: page.title, text: page.text, name: row.filename }, await scan.bytes());
		await siteDb.prepare("UPDATE note_uploads SET status = 'filed', routed_to = ?, synced_at = ? WHERE id = ?").bind(path, now, id).run();
		return { path };
	} catch (err) {
		await siteDb.prepare("UPDATE note_uploads SET status = 'waiting', summary = ? WHERE id = ?").bind(JSON.stringify({ ...page, error: (err as Error).message }), id).run();
		throw new KeyError((err as Error).message, 502);
	}
}

export async function listUploads(siteDb: Database) {
	const rows = (await siteDb.prepare('SELECT * FROM note_uploads ORDER BY created_at DESC LIMIT 60').all<UploadRow>()).results;
	return rows.map((r) => {
		const page = pageOf(r.summary);
		return { id: r.id, name: r.filename, status: r.status, path: r.routed_to, created_at: r.created_at, error: page?.error || '', page: page?.kind ? { ...page, date: pageDay(page, r.created_at) } : null };
	});
}
export type NoteUpload = Awaited<ReturnType<typeof listUploads>>[number];

export async function deleteUpload(siteDb: Database, bucket: FileStore, id: string): Promise<void> {
	const row = await siteDb.prepare('SELECT id FROM note_uploads WHERE id = ?').bind(id).first();
	if (!row) return;
	await bucket.delete([`note-uploads/${id}/file`, `note-uploads/${id}/scan`, `note-uploads/${id}/voice`]);
	await siteDb.prepare('DELETE FROM note_uploads WHERE id = ?').bind(id).run();
}
