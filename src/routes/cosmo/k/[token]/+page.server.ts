import type { PageServerLoad } from './$types';
import { getDriveDb } from '../../../../lib/server/cf.ts';
import { KeyError, getKey, keyInfo, listKeyFiles, type KeyFile, type KeyInfo } from '../../../../lib/server/driveKeys.ts';

/**
 * Renders what the key allows into the HTML (limits, file list, instructions), so tools that
 * read the page without running JavaScript (scripts, AI agents) can use it too.
 */
export const load: PageServerLoad = async ({ params, platform, setHeaders }) => {
	setHeaders({ 'cache-control': 'no-store' });
	const db = getDriveDb(platform);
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
