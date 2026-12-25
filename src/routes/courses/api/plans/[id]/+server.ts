import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { services } from '../../../../../lib/server/platform/services.ts';
import { getPlanSnapshotById } from '../../../../../lib/courses/plansDb.ts';

export const GET: RequestHandler = async ({ params }) => {
	const db = services().notes;
	const snapshot = await getPlanSnapshotById(db, params.id);
	if (!snapshot) {
		return json({ ok: false, detail: 'Shared plan not found' }, { status: 404 });
	}
	return json(
		{ ok: true, snapshot },
		{ headers: { 'Cache-Control': 'public, max-age=60' } }
	);
};
