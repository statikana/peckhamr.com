/** Studio's conversions on the rig: sends the job, then waits for it however long it takes. */
import type { ProgressCallback } from './browserEngine.ts';
import type { Kind, Made } from './convertHere.ts';

const API = '/cosmo/api';

export interface RigRequest {
	file: File;
	kind: Kind;
	settings: Record<string, unknown>;
	/** The file's id in Cosmo, if it's exactly that one: then the rig reads it from its own disk. */
	cosmoId: string;
	say: ProgressCallback;
	/** Once the rig has it. */
	onid: (id: string) => void;
}

export async function convertOnRig({ file, kind, settings, cosmoId, say, onid }: RigRequest): Promise<Made> {
	say(0, 'sending to the rig');
	const res = await fetch(API, {
		method: 'POST',
		headers: {
			'Content-Type': 'application/octet-stream',
			'X-Studio-Job': '1',
			'X-Filename': encodeURIComponent(file.name),
			'X-Studio-Options': encodeURIComponent(JSON.stringify(settings)),
			...(cosmoId ? { 'X-Studio-File': cosmoId } : {})
		},
		body: cosmoId ? 'cosmo' : file
	});
	const sent = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; id?: string };
	if (!sent.ok || !sent.id) throw new Error(sent.error || (res.status === 413 ? 'that is over the 100 MB upload limit. Put it in Cosmo and open it from there' : 'the rig did not take the job'));
	onid(sent.id);

	for (let misses = 0; ; ) {
		await new Promise((r) => setTimeout(r, 1500));
		const { job } = (await fetch(`${API}?action=studio_job&id=${sent.id}`, { cache: 'no-store' }).then((r) => r.json()).catch(() => ({}))) as { job?: Record<string, string> };
		// A short outage (a deploy, a dropped connection) doesn't lose the job: it's on the rig.
		if (!job) {
			if (++misses > 80) throw new Error('lost contact with the rig. The job may still finish; try again in a while');
			continue;
		}
		misses = 0;
		let about: Record<string, any> = {};
		try {
			about = JSON.parse(job.summary_json || '{}');
		} catch {
			// nothing reported yet
		}
		if (job.status === 'queued') say(0, 'waiting its turn on the rig');
		else if (job.status === 'running') say(Number(about.progress_pct) || 1, String(about.progress_what || 'starting').toLowerCase());
		else if (job.status === 'error') throw new Error(about.error || 'the rig could not do this one');
		else if (job.status === 'converted') {
			return {
				id: sent.id,
				from: file.name,
				name: job.output_filename || `converted_${file.name}`,
				kind,
				bytesBefore: file.size,
				bytes: about.output_size_bytes || 0,
				size: about.output_dimensions,
				url: `${API}?action=studio_download&id=${sent.id}&part=output`,
				text: about.transcript,
				srt: about.srt,
				vtt: about.vtt,
				seconds: about.elapsed_sec,
				by: 'the rig'
			};
		}
	}
}

export const cancelOnRig = (id: string) => fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'studio_cancel', id }) }).catch(() => {});
