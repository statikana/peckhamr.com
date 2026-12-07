import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	autoBuildRoadmapAsync,
	createDefaultSemesters,
	validateRoadmapAsync
} from './roadmap.ts';

describe('Multi-Semester 4-Year Roadmap Planner (Workstream 1.1)', () => {
	it('detects prerequisite ordering violations when course precedes or shares term with non-coreq prereq', async () => {
		const sems = createDefaultSemesters('FA', 2026, 2);
		sems[0].courses = ['EECS 280', 'EECS 281']; // EECS 281 requires 203 & 280 strictly earlier
		const report = await validateRoadmapAsync({
			programKey: 'ce',
			semesters: sems,
			completed: ['ENGR 101', 'EECS 203']
		});
		assert.ok(
			report.issues.some((i) => i.kind === 'prereq_order' && i.course === 'EECS 281'),
			'EECS 281 concurrent with EECS 280 must fail prereq_order'
		);
		assert.ok(report.error_count >= 1);
	});

	it('passes clean prerequisite progression across semesters including cross-listed equivalents', async () => {
		const sems = createDefaultSemesters('FA', 2026, 2);
		sems[0].courses = ['EECS 280', 'EECS 203', 'EECS 215'];
		sems[1].courses = ['EECS 281', 'EECS 270', 'EECS 216'];
		const report = await validateRoadmapAsync({
			programKey: 'ce',
			semesters: sems,
			completed: ['MATH 115', 'MATH 116', 'MATH 215', 'MATH 216', 'PHYSICS 140', 'PHYSICS 240', 'ENGR 101']
		});
		const prereqErrors = report.issues.filter((i) => i.kind === 'prereq_order');
		assert.equal(prereqErrors.length, 0, `Unexpected prereq errors: ${JSON.stringify(prereqErrors)}`);
	});

	it('detects Fall-only / Winter-only cadence mismatches and sequential 2-term capstone violations', async () => {
		const sems = createDefaultSemesters('FA', 2026, 2);
		sems[0].courses = ['NERS 492', 'CEE 402']; // Both Winter-only, placed in Fall!
		sems[1].courses = ['NERS 491', 'EECS 411']; // Both Fall-only, placed in Winter!
		const report = await validateRoadmapAsync({
			programKey: 'ners',
			semesters: sems,
			completed: []
		});
		assert.ok(report.issues.some((i) => i.kind === 'cadence_mismatch' && i.course === 'NERS 492'));
		assert.ok(report.issues.some((i) => i.kind === 'cadence_mismatch' && i.course === 'EECS 411'));
		assert.ok(
			report.issues.some((i) => i.kind === 'sequential_capstone' && i.course === 'NERS 492'),
			'NERS 492 before NERS 491 must trigger sequential_capstone error'
		);
	});

	it('enforces MECHENG non-concurrency and ROB 450 strict prior TCHNCLCM 350 rules', async () => {
		const meSems = createDefaultSemesters('FA', 2026, 1);
		meSems[0].courses = ['MECHENG 250', 'MECHENG 350'];
		const meReport = await validateRoadmapAsync({
			programKey: 'me',
			semesters: meSems,
			completed: ['MECHENG 211', 'MECHENG 240']
		});
		assert.ok(meReport.issues.some((i) => i.kind === 'non_concurrency'));

		const robSems = createDefaultSemesters('FA', 2026, 1);
		robSems[0].courses = ['TCHNCLCM 350', 'ROB 450'];
		const robReport = await validateRoadmapAsync({
			programKey: 'rob',
			semesters: robSems,
			completed: ['ROB 320', 'ROB 330']
		});
		assert.ok(
			robReport.issues.some((i) => i.kind === 'non_concurrency' && i.course === 'ROB 450'),
			'ROB 450 concurrent with TCHNCLCM 350 must fail non_concurrency'
		);
	});

	it('enforces CE/EE EECS 400 + TCHNCLCM 496 + MDE same-semester concurrency', async () => {
		const sems = createDefaultSemesters('FA', 2026, 2);
		sems[0].courses = ['EECS 473', 'EECS 400'];
		sems[1].courses = ['TCHNCLCM 496'];
		const report = await validateRoadmapAsync({
			programKey: 'ce',
			semesters: sems,
			completed: ['EECS 280', 'EECS 281', 'EECS 270', 'EECS 370', 'EECS 373', 'EECS 215', 'EECS 216', 'EECS 312', 'TCHNCLCM 300']
		});
		assert.ok(report.issues.some((i) => i.kind === 'senior_design_concurrency'));
	});

	it('warns on credit overload (>18 cr) and high Atlas workload averages', async () => {
		const sems = createDefaultSemesters('FA', 2026, 1);
		sems[0].courses = ['EECS 281', 'EECS 370', 'EECS 373', 'EECS 376', 'EECS 473']; // 20 cr
		const report = await validateRoadmapAsync({
			programKey: 'ce',
			semesters: sems,
			completed: ['EECS 203', 'EECS 280', 'EECS 270', 'EECS 215', 'EECS 216', 'EECS 312'],
			atlasOverrides: {
				'EECS 281': { workload_pct: 72 },
				'EECS 373': { workload_pct: 68 },
				'EECS 473': { workload_pct: 80 }
			}
		});
		assert.ok(report.issues.some((i) => i.kind === 'credit_overload'));
		assert.ok(report.issues.some((i) => i.kind === 'high_workload'));
		assert.ok((report.semesters[0].avg_workload_pct ?? 0) >= 65);
	});

	it('auto-builds a valid multi-semester CE Quantum roadmap with 0 prerequisite or concurrency errors', async () => {
		const { semesters, report } = await autoBuildRoadmapAsync({
			programKey: 'ce',
			targetCourses: ['EECS 281', 'EECS 370', 'EECS 373', 'EECS 473', 'EECS 400', 'TCHNCLCM 496', 'EECS 479'],
			completed: ['MATH 115', 'MATH 116', 'MATH 215', 'MATH 216', 'PHYSICS 140', 'PHYSICS 240', 'ENGR 101', 'EECS 203', 'EECS 280', 'EECS 270', 'EECS 215', 'TCHNCLCM 300'],
			startSeason: 'FA',
			startYear: 2026,
			maxCreditsPerTerm: 16
		});
		assert.ok(semesters.length >= 2);
		const prereqOrConc = report.issues.filter(
			(i) => i.kind === 'prereq_order' || i.kind === 'senior_design_concurrency'
		);
		assert.equal(prereqOrConc.length, 0, `Auto-build produced errors: ${JSON.stringify(prereqOrConc)}`);
	});
});
