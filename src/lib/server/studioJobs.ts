/**
 * Studio GPU job bridge naming. The actions were renamed from media_* to studio_*;
 * the ryan-nixos poller lives outside this repo and still sends the old names,
 * so both are accepted.
 */
const LEGACY_ACTIONS: Readonly<Record<string, string>> = {
	media_job: 'studio_job',
	media_download: 'studio_download',
	media_pending: 'studio_pending',
	media_ack: 'studio_ack',
	media_upload_output: 'studio_upload_output'
};

export function canonicalAction(raw: string): string {
	return Object.hasOwn(LEGACY_ACTIONS, raw) ? LEGACY_ACTIONS[raw] : raw;
}

/** Reads `x-studio-<name>`, falling back to the legacy `x-media-<name>` header. */
export function studioHeader(headers: Headers, name: string): string | null {
	return headers.get(`x-studio-${name}`) ?? headers.get(`x-media-${name}`);
}
