/** Files from Cosmo, and back. The server decides who may: this only asks. */
import { persist, putPart, sendParts } from '../../cosmo/sendParts.ts';

/** More than this goes in parts: what's in front of the site stops at 100 MB. */
const AT_ONCE = 25e6;

export async function fromCosmo(id: string): Promise<File> {
	const res = await fetch(`/cosmo/api?action=download&id=${encodeURIComponent(id)}`);
	if (res.status === 401 || res.status === 403) throw new Error('Sign in to Cosmo to open its files here');
	if (!res.ok) throw new Error(`That file can’t be had from Cosmo (${res.status})`);
	const named = /filename\*=UTF-8''([^;]+)/i.exec(res.headers.get('content-disposition') ?? '');
	return new File([await res.blob()], named ? decodeURIComponent(named[1]) : 'file', { type: (res.headers.get('content-type') ?? '').split(';')[0].trim() });
}

/** Into this folder, or without one into the one called Studio. */
export async function toCosmo(blob: Blob, name: string, folder: string, about: string): Promise<{ id: string; folder: string }> {
	if (blob.size > AT_ONCE) return inParts(blob, name, folder);
	const form = new FormData();
	form.append('file', blob, name);
	if (folder) form.append('folder_id', folder);
	else form.append('folder_name', 'Studio');
	form.append('source_device', 'studio');
	form.append('description', about.slice(0, 500));
	const res = await fetch('/cosmo/api', { method: 'POST', body: form });
	const d = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; files?: Array<{ id?: string; folder_id?: string }> };
	if (!d.ok) throw new Error(d.error || `Cosmo didn’t take it (${res.status})`);
	return { id: d.files?.[0]?.id ?? '', folder: d.files?.[0]?.folder_id ?? '' };
}

async function inParts(blob: Blob, name: string, folder: string): Promise<{ id: string; folder: string }> {
	const { signal } = new AbortController();
	const ask = async <T>(body: object): Promise<T> => {
		const res = await fetch('/cosmo/api', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
		const d = await res.json().catch(() => ({}));
		if (!d.ok) throw new Error(d.error || `Cosmo didn’t take it (${res.status})`);
		return d as T;
	};
	const plan = await ask<{ file_id: string; parts: number; part_bytes: number }>({ action: 'upload_start', name, size: blob.size, mime: blob.type });
	try {
		const parts = await sendParts(blob, plan, (n, part, onSent, s) => putPart(`/cosmo/api?action=upload_part&file_id=${plan.file_id}&part=${n}`, part, onSent, s), { signal, onProgress: () => {} });
		const { file } = await persist(() => ask<{ file: { id: string; folder_id?: string } }>({ action: 'upload_complete', file_id: plan.file_id, ...(folder ? { folder_id: folder } : { folder_name: 'Studio' }), parts }), signal);
		return { id: file.id, folder: file.folder_id ?? '' };
	} catch (err) {
		void ask({ action: 'upload_abort', file_id: plan.file_id }).catch(() => {});
		throw err;
	}
}
