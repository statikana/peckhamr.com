/** Files from Cosmo, and back. The server decides who may: this only asks. */

export async function fromCosmo(id: string): Promise<File> {
	const res = await fetch(`/cosmo/api?action=download&id=${encodeURIComponent(id)}`);
	if (res.status === 401 || res.status === 403) throw new Error('Sign in to Cosmo to open its files here');
	if (!res.ok) throw new Error(`That file can’t be had from Cosmo (${res.status})`);
	const named = /filename\*=UTF-8''([^;]+)/i.exec(res.headers.get('content-disposition') ?? '');
	return new File([await res.blob()], named ? decodeURIComponent(named[1]) : 'file', { type: (res.headers.get('content-type') ?? '').split(';')[0].trim() });
}

/** Into this folder, or without one into the one called Studio. */
export async function toCosmo(blob: Blob, name: string, folder: string, about: string): Promise<{ id: string; folder: string }> {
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
