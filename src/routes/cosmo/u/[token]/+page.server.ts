import type { PageServerLoad } from './$types';
import { getDriveDb } from '../../../../lib/server/cf.ts';
import { UploadLinkError, uploadLinkInfo } from '../../../../lib/server/uploadLinks.ts';

/**
 * Renders the link's limits into the HTML, so tools that read the page without running
 * JavaScript (scripts, AI agents) see them and the upload instructions.
 */
export const load: PageServerLoad = async ({ params, platform, setHeaders }) => {
	setHeaders({ 'cache-control': 'no-store' });
	const db = getDriveDb(platform);
	if (!db) return { link: null, error: 'Storage not available' };
	try {
		return { link: await uploadLinkInfo(db, params.token, Date.now()), error: '' };
	} catch (err) {
		return { link: null, error: err instanceof UploadLinkError ? err.message : 'Upload link unavailable' };
	}
};
