import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	buildStatelessShareUrl,
	decodeShareablePlan,
	encodeShareablePlan,
	encodeShareablePlanSync,
	extractPlanTokenFromHash,
	sanitizeShareablePlan
} from './planShare.ts';
import {
	clearCoursesMemoryStore,
	createPlanSnapshot,
	deleteUserCloudPlan,
	getPlanSnapshotById,
	getUserCloudPlan,
	saveUserCloudPlan
} from './plansDb.ts';
import { createSqliteD1 } from '../server/sqliteD1.ts';

describe('Shareable Plan URLs & Optional Cloud Sync (Workstream 1.3)', () => {
	it('sanitizes payloads and strips any PII / unknown fields', () => {
		const clean = sanitizeShareablePlan({
			v: 1,
			title: 'CE Quantum Plan',
			program: 'CE',
			mode: 'track',
			track: 'quantum',
			secondary: { type: 'minor', key: 'math_minor' },
			completed: ['eecs 280', 'EECS 280', 'not a course!!!', 'MATH 215'],
			in_progress: ['eecs 281'],
			studentName: 'Should Be Stripped',
			umid: '12345678',
			grades: { 'EECS 280': 'A' }
		});
		assert.ok(clean);
		assert.equal(clean.program, 'ce');
		assert.deepEqual(clean.completed, ['EECS 280', 'MATH 215']);
		assert.deepEqual(clean.in_progress, ['EECS 281']);
		assert.equal('studentName' in (clean as unknown as Record<string, unknown>), false);
		assert.equal('umid' in (clean as unknown as Record<string, unknown>), false);
	});

	it('round-trips stateless URL hash tokens (both compressed and uncompressed)', async () => {
		const original = sanitizeShareablePlan({
			v: 1,
			title: '4-Year CE + Math Minor',
			program: 'ce',
			mode: 'track',
			track: 'quantum',
			secondary: { type: 'minor', key: 'math_minor' },
			completed: ['MATH 115', 'MATH 116', 'MATH 215', 'MATH 216', 'EECS 203', 'EECS 280'],
			in_progress: ['EECS 281', 'EECS 270'],
			roadmap: [
				{ id: 'FA26', label: 'Fall 2026', courses: ['EECS 370', 'EECS 373', 'MATH 217'] },
				{ id: 'WN27', label: 'Winter 2027', courses: ['EECS 473', 'EECS 400', 'TCHNCLCM 496'] }
			]
		})!;

		const syncTok = encodeShareablePlanSync(original);
		assert.ok(syncTok.startsWith('u.'));
		const decodedSync = await decodeShareablePlan(syncTok);
		assert.deepEqual(decodedSync, original);

		const asyncTok = await encodeShareablePlan(original);
		const url = buildStatelessShareUrl('https://peckhamr.com/courses', asyncTok);
		const hash = url.slice(url.indexOf('#'));
		const extracted = extractPlanTokenFromHash(hash);
		assert.equal(extracted, asyncTok);
		const decodedAsync = await decodeShareablePlan(extracted!);
		assert.deepEqual(decodedAsync, original);
	});

	it('stores and retrieves opt-in short snapshots and user cloud plans via sqliteD1', async () => {
		const sqlite = createSqliteD1(':memory:', { migrate: ['notes'] });
		try {
			const db = sqlite as unknown as D1Database;
			const plan = {
				v: 1,
				title: 'Shared Quantum Plan',
				program: 'ce',
				mode: 'track',
				track: 'quantum',
				completed: ['EECS 280', 'EECS 203'],
				in_progress: ['EECS 281'],
				roadmap: [{ id: 'FA26', courses: ['EECS 370', 'EECS 373'] }]
			};

			const snap = await createPlanSnapshot(db, plan, 'CE Quantum Snapshot');
			assert.ok(snap.id.length >= 8);
			const fetchedSnap = await getPlanSnapshotById(db, snap.id);
			assert.ok(fetchedSnap);
			assert.equal(fetchedSnap.title, 'CE Quantum Snapshot');
			assert.deepEqual(fetchedSnap.plan.completed, ['EECS 280', 'EECS 203']);

			// Optional signed-in user cloud sync (create -> upsert -> delete)
			const saved1 = await saveUserCloudPlan(db, 'user_123', plan, 'Cloud V1');
			assert.equal(saved1.title, 'Cloud V1');
			const saved2 = await saveUserCloudPlan(
				db,
				'user_123',
				{ ...plan, completed: ['EECS 280', 'EECS 203', 'EECS 281'] },
				'Cloud V2'
			);
			assert.equal(saved2.title, 'Cloud V2');
			const fetchedUser = await getUserCloudPlan(db, 'user_123');
			assert.ok(fetchedUser);
			assert.deepEqual(fetchedUser.plan.completed, ['EECS 280', 'EECS 203', 'EECS 281']);

			await deleteUserCloudPlan(db, 'user_123');
			assert.equal(await getUserCloudPlan(db, 'user_123'), null);
		} finally {
			sqlite.close();
			clearCoursesMemoryStore();
		}
	});
});
