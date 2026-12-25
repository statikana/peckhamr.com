import type { PageServerLoad } from './$types';
import { services } from '../../../../lib/server/platform/services.ts';
import { KeyError, getKey, keyInfo, listKeyFiles, type KeyFile, type KeyInfo } from '../../../../lib/server/cosmo/keys.ts';

/**
 * Renders what the key allows into the HTML (limits, file list, instructions), so tools that
 * read the page without running JavaScript (scripts, AI agents) can use it too.
 */
export const load: PageServerLoad = async ({ params, setHeaders }) => {
	setHeaders({ 'cache-control': 'no-store' });
	const db = services().drive;
	if (!db) return { info: null as KeyInfo | null, files: [] as KeyFile[], error: 'Storage not available' };
	try {
		const now = Date.now();
		const key = await getKey(db, params.token);
		const info = await keyInfo(db, key, now);
		const files = key.can_view !== 'none' && info.status !== 'expired' ? await listKeyFiles(db, key, now) : [];
		return { info: info as KeyInfo | null, files, error: '' };
	} catch (err) {
		return { info: null as KeyInfo | null, files: [] as KeyFile[], error: err instanceof KeyError ? err.message : 'Link unavailable' };
	}
};
