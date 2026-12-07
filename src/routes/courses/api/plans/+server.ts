import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { resolveAuth } from '../../../../lib/server/auth.ts';
import { getNotesDb } from '../../../../lib/server/cf.ts';
import {
	createPlanSnapshot,
	deleteUserCloudPlan,
	getUserCloudPlan,
	saveUserCloudPlan
} from '../../../../lib/courses/plansDb.ts';

export const GET: RequestHandler = async ({ request, platform }) => {
	const db = getNotesDb(platform);
	const auth = await resolveAuth(request, platform);
	const user = auth?.user ?? null;
	if (!user) {
		return json(
			{ ok: true, signed_in: false, user: null, cloud_plan: null },
			{ headers: { 'Cache-Control': 'no-store' } }
		);
	}
	const cloudPlan = await getUserCloudPlan(db, user.id);
	return json(
		{
			ok: true,
			signed_in: true,
			user: {
				id: user.id,
				username: user.username,
				provider: user.provider
			},
			cloud_plan: cloudPlan
		},
		{ headers: { 'Cache-Control': 'no-store' } }
	);
};

export const POST: RequestHandler = async ({ request, platform }) => {
	let body: { action?: 'snapshot' | 'sync'; title?: string; plan?: unknown };
	try {
		body = (await request.json()) as typeof body;
	} catch {
		return json({ ok: false, detail: 'Invalid JSON request body' }, { status: 400 });
	}

	const db = getNotesDb(platform);
	const auth = await resolveAuth(request, platform);
	const user = auth?.user ?? null;

	if (body.action === 'sync') {
		if (!user) {
			return json(
				{ ok: false, detail: 'Sign in first to enable optional cloud sync.' },
				{ status: 401 }
			);
		}
		try {
			const record = await saveUserCloudPlan(db, user.id, body.plan, body.title);
			return json({ ok: true, cloud_plan: record });
		} catch (err) {
			return json(
				{ ok: false, detail: err instanceof Error ? err.message : 'Failed to sync plan' },
				{ status: 400 }
			);
		}
	}

	// Default: opt-in read-only short share snapshot (no login required, strictly sanitized)
	try {
		const record = await createPlanSnapshot(db, body.plan, body.title, user?.id ?? null);
		return json({ ok: true, snapshot: record });
	} catch (err) {
		return json(
			{ ok: false, detail: err instanceof Error ? err.message : 'Failed to create share link' },
			{ status: 400 }
		);
	}
};

export const DELETE: RequestHandler = async ({ request, platform }) => {
	const db = getNotesDb(platform);
	const auth = await resolveAuth(request, platform);
	const user = auth?.user ?? null;
	if (!user) {
		return json({ ok: false, detail: 'Not signed in' }, { status: 401 });
	}
	await deleteUserCloudPlan(db, user.id);
	return json({ ok: true, deleted: true });
};
