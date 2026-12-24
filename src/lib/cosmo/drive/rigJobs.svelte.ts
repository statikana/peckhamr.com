/** Studio jobs on files in Cosmo: the rig reads them from its own disk, so size doesn't matter. */
import { mediaKindOf } from '../../studio/convertFile';
import type { DriveFile } from './api';

export type RigOp = 'transcribe' | 'ocr';
export interface RigJob {
	id: string;
	name: string;
	op: RigOp | 'convert' | 'lecture';
	/** What it's doing, with a percentage once there is one. */
	state: string;
}

/** What the rig could read out of a file, if anything. */
export function rigOpFor(f: Pick<DriveFile, 'mime_type' | 'name'>): RigOp | null {
	if (f.mime_type === 'application/pdf' || /\.pdf$/i.test(f.name)) return 'ocr';
	const kind = mediaKindOf(f.mime_type, f.name);
	if (kind === 'image') return 'ocr';
	return (kind === 'video' && !/\.gif$/i.test(f.name)) || kind === 'audio' ? 'transcribe' : null;
}

/** What a finished job left: text it read or heard, and the file it saved. */
export interface RigResult {
	text: string;
	srt: string;
	vtt: string;
	savedId: string;
	/** Lecture notes: where in the vault. */
	note: string;
}

export class RigJobs {
	online = $state(false);
	running = $state<RigJob[]>([]);

	async check() {
		const d = await fetch('/cosmo/api?action=device_status', { cache: 'no-store' }).then((r) => r.json()).catch(() => null);
		this.online = !!d?.rig?.online;
	}

	/** Runs to the end. With `saveTo`, the result also lands in that folder. Throws what went wrong. */
	async run(f: Pick<DriveFile, 'id' | 'name'>, op: RigOp | 'convert', saveTo?: string, to?: { format: string; options: Record<string, string> }): Promise<RigResult> {
		const q = new URLSearchParams({ op, file: f.id, ...(saveTo === undefined ? {} : { save: '1', folder_id: saveTo }), ...(to ? { format: to.format, options: JSON.stringify(to.options) } : {}) });
		const sent = await fetch(`/studio/api?${q}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: 'cosmo' }).then((r) => r.json()).catch(() => null);
		if (!sent?.ok) throw new Error(sent?.error || 'Couldn’t reach the rig');
		return this.follow(sent.job.id, f.name, op);
	}

	/** Waits for a job, showing how far it is. Throws what went wrong. */
	async follow(id: string, name: string, op: RigJob['op']): Promise<RigResult> {
		this.running = [...this.running.filter((j) => j.id !== id), { id, name, op, state: 'waiting its turn' }];
		this.#remember();
		const say = (state: string) => (this.running = this.running.map((j) => (j.id === id ? { ...j, state } : j)));
		try {
			for (let misses = 0; ; ) {
				await new Promise((r) => setTimeout(r, 2000));
				const d = await fetch(`/studio/api?job=${id}`, { cache: 'no-store' }).then((r) => r.json()).catch(() => null);
				// A deploy or a dropped connection doesn't lose the job.
				if (!d?.job) {
					if (++misses > 60) throw new Error('Lost contact with the rig. The job may still finish');
					continue;
				}
				misses = 0;
				const j = d.job;
				if (j.status === 'error') throw new Error(j.error);
				if (j.status === 'converted') {
					if (j.save_error) throw new Error(j.save_error);
					return { text: j.text, srt: j.srt, vtt: j.vtt, savedId: j.saved_file_id, note: j.note_path ?? '' };
				}
				say(j.progress ? `${j.progress.what.toLowerCase() || 'working'}, ${j.progress.pct}%` : d.rig_online ? 'waiting its turn' : 'waiting for the rig');
			}
		} finally {
			this.running = this.running.filter((j) => j.id !== id);
			this.#remember();
		}
	}

	/** Lecture jobs outlast the page. */
	#remember() {
		try {
			localStorage.setItem('cosmo-lectures', JSON.stringify(this.running.filter((j) => j.op === 'lecture').map(({ id, name }) => ({ id, name }))));
		} catch {
			// private window
		}
	}
	remembered(): Array<{ id: string; name: string }> {
		try {
			return JSON.parse(localStorage.getItem('cosmo-lectures') ?? '[]');
		} catch {
			return [];
		}
	}

	cancel(id: string) {
		return fetch(`/studio/api?job=${id}`, { method: 'DELETE' });
	}
}
