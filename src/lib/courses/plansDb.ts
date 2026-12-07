import { sanitizeShareablePlan } from './planShare.ts';
import type { ShareablePlanPayload, SharedPlanRecord } from './types.ts';

const initializedDbs = new WeakSet<object>();
const initPromises = new WeakMap<object, Promise<void>>();

// In-memory fallback for local dev / tests when D1 is unbound
const memorySnapshots = new Map<string, SharedPlanRecord>();
const memoryUserPlans = new Map<string, SharedPlanRecord>();

export function clearCoursesMemoryStore(): void {
	memorySnapshots.clear();
	memoryUserPlans.clear();
}

function generateShortId(): string {
	const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
	const bytes = new Uint8Array(10);
	if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
		crypto.getRandomValues(bytes);
	} else {
		for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
	}
	let out = '';
	for (let i = 0; i < bytes.length; i++) {
		out += alphabet[bytes[i] % alphabet.length];
	}
	return out;
}

export async function ensureCoursesPlansSchema(db: D1Database | undefined): Promise<void> {
	if (!db || initializedDbs.has(db)) return;
	const existing = initPromises.get(db);
	if (existing) {
		await existing;
		return;
	}
	const p = (async () => {
		await db.batch([
			db.prepare(`
				CREATE TABLE IF NOT EXISTS course_plan_snapshots (
					id TEXT PRIMARY KEY,
					title TEXT NOT NULL DEFAULT 'Shared Course Plan',
					plan_json TEXT NOT NULL,
					owner_id TEXT DEFAULT NULL,
					created_at INTEGER NOT NULL,
					updated_at INTEGER NOT NULL
				)
			`),
			db.prepare(`
				CREATE TABLE IF NOT EXISTS course_user_plans (
					user_id TEXT PRIMARY KEY,
					title TEXT NOT NULL DEFAULT 'My Course Plan',
					plan_json TEXT NOT NULL,
					created_at INTEGER NOT NULL,
					updated_at INTEGER NOT NULL
				)
			`)
		]);
		initializedDbs.add(db);
	})();
	initPromises.set(db, p);
	try {
		await p;
	} finally {
		initPromises.delete(db);
	}
}

export async function createPlanSnapshot(
	db: D1Database | undefined,
	rawPlan: unknown,
	title?: string,
	ownerId?: string | null
): Promise<SharedPlanRecord> {
	const plan = sanitizeShareablePlan(rawPlan);
	if (!plan) throw new Error('Invalid course plan payload');
	const now = Date.now();
	const id = generateShortId();
	const cleanTitle = (title || plan.title || 'Shared Course Plan').trim().slice(0, 80);
	plan.title = cleanTitle;

	const record: SharedPlanRecord = {
		id,
		title: cleanTitle,
		plan,
		created_at: now,
		updated_at: now,
		owner_id: ownerId ?? null,
		is_public: true
	};

	if (!db) {
		memorySnapshots.set(id, record);
		return record;
	}

	await ensureCoursesPlansSchema(db);
	await db
		.prepare(
			`INSERT INTO course_plan_snapshots (id, title, plan_json, owner_id, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?)`
		)
		.bind(id, cleanTitle, JSON.stringify(plan), ownerId ?? null, now, now)
		.run();
	return record;
}

export async function getPlanSnapshotById(
	db: D1Database | undefined,
	id: string
): Promise<SharedPlanRecord | null> {
	const cleanId = id.trim().toLowerCase();
	if (!/^[a-z0-9_-]{4,32}$/.test(cleanId)) return null;

	if (!db) {
		return memorySnapshots.get(cleanId) ?? null;
	}

	await ensureCoursesPlansSchema(db);
	const row = await db
		.prepare(
			`SELECT id, title, plan_json, owner_id, created_at, updated_at
			 FROM course_plan_snapshots WHERE id = ?`
		)
		.bind(cleanId)
		.first<{
			id: string;
			title: string;
			plan_json: string;
			owner_id: string | null;
			created_at: number;
			updated_at: number;
		}>();
	if (!row) return null;
	let parsed: ShareablePlanPayload | null = null;
	try {
		parsed = sanitizeShareablePlan(JSON.parse(row.plan_json));
	} catch {
		return null;
	}
	if (!parsed) return null;
	return {
		id: row.id,
		title: row.title,
		plan: parsed,
		created_at: Number(row.created_at),
		updated_at: Number(row.updated_at),
		owner_id: row.owner_id,
		is_public: true
	};
}

export async function saveUserCloudPlan(
	db: D1Database | undefined,
	userId: string,
	rawPlan: unknown,
	title?: string
): Promise<SharedPlanRecord> {
	const plan = sanitizeShareablePlan(rawPlan);
	if (!plan) throw new Error('Invalid course plan payload');
	const now = Date.now();
	const cleanTitle = (title || plan.title || 'My Course Plan').trim().slice(0, 80);
	plan.title = cleanTitle;

	if (!db) {
		const existing = memoryUserPlans.get(userId);
		const rec: SharedPlanRecord = {
			id: `user_${userId}`,
			title: cleanTitle,
			plan,
			created_at: existing?.created_at ?? now,
			updated_at: now,
			owner_id: userId,
			is_public: false
		};
		memoryUserPlans.set(userId, rec);
		return rec;
	}

	await ensureCoursesPlansSchema(db);
	const existing = await db
		.prepare('SELECT created_at FROM course_user_plans WHERE user_id = ?')
		.bind(userId)
		.first<{ created_at: number }>();
	const createdAt = existing ? Number(existing.created_at) : now;

	await db
		.prepare(
			`INSERT INTO course_user_plans (user_id, title, plan_json, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?)
			 ON CONFLICT(user_id) DO UPDATE SET
			   title = excluded.title,
			   plan_json = excluded.plan_json,
			   updated_at = excluded.updated_at`
		)
		.bind(userId, cleanTitle, JSON.stringify(plan), createdAt, now)
		.run();

	return {
		id: `user_${userId}`,
		title: cleanTitle,
		plan,
		created_at: createdAt,
		updated_at: now,
		owner_id: userId,
		is_public: false
	};
}

export async function getUserCloudPlan(
	db: D1Database | undefined,
	userId: string
): Promise<SharedPlanRecord | null> {
	if (!db) {
		return memoryUserPlans.get(userId) ?? null;
	}
	await ensureCoursesPlansSchema(db);
	const row = await db
		.prepare(
			`SELECT user_id, title, plan_json, created_at, updated_at
			 FROM course_user_plans WHERE user_id = ?`
		)
		.bind(userId)
		.first<{
			user_id: string;
			title: string;
			plan_json: string;
			created_at: number;
			updated_at: number;
		}>();
	if (!row) return null;
	let parsed: ShareablePlanPayload | null = null;
	try {
		parsed = sanitizeShareablePlan(JSON.parse(row.plan_json));
	} catch {
		return null;
	}
	if (!parsed) return null;
	return {
		id: `user_${row.user_id}`,
		title: row.title,
		plan: parsed,
		created_at: Number(row.created_at),
		updated_at: Number(row.updated_at),
		owner_id: row.user_id,
		is_public: false
	};
}

export async function deleteUserCloudPlan(
	db: D1Database | undefined,
	userId: string
): Promise<boolean> {
	if (!db) {
		return memoryUserPlans.delete(userId);
	}
	await ensureCoursesPlansSchema(db);
	const res = await db
		.prepare('DELETE FROM course_user_plans WHERE user_id = ?')
		.bind(userId)
		.run();
	return Boolean(res.success);
}
