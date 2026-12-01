import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	buildFlowchart,
	evaluateProgress,
	getBootstrap,
	getCourseDetail,
	searchCourses
} from './engine.ts';

describe('courses engine (multi-major umflow bundle)', () => {
	it('loads all 9 UMich programs across CoE, LSA, SI, and Ross', () => {
		const boot = getBootstrap();
		const keys = new Set(boot.programs.map((p) => p.key));
		for (const expected of ['ce', 'cs_lsa', 'cs_eng', 'ds_lsa', 'ee', 'math', 'econ', 'si', 'ross_bba']) {
			assert.ok(keys.has(expected), `missing program ${expected}`);
		}
		assert.ok(boot.courses.length >= 1500);
		assert.ok(boot.subjects.includes('ECON'));
		assert.ok(boot.subjects.includes('SI'));
		assert.ok(boot.subjects.includes('FIN'));
	});

	it('searches courses across subjects and retrieves detail drawer data', () => {
		const hits = searchCourses({ q: 'quantum' });
		assert.ok(hits.some((c) => c.code === 'EECS 479'));

		const econHits = searchCourses({ subject: 'ECON', q: '401' });
		assert.ok(econHits.some((c) => c.code === 'ECON 401'));

		const detail = getCourseDetail('eecs370', 'ce');
		assert.ok(detail);
		assert.equal(detail.code, 'EECS 370');
		assert.ok(detail.unlocks.includes('EECS 373'));
	});

	it('builds flowcharts for non-engineering majors (LSA Econ, Ross BBA, SI)', () => {
		const econ = buildFlowchart({ program: 'econ', mode: 'track', track: 'econometrics' });
		assert.ok(econ.mermaid.includes('ECON_401'));
		assert.ok(econ.mermaid.includes('ECON_452'));
		assert.ok(econ.mermaid.includes('★ Seminar'));

		const ross = buildFlowchart({ program: 'ross_bba', mode: 'track', track: 'finance' });
		assert.ok(ross.mermaid.includes('FIN_300'));
		assert.ok(ross.mermaid.includes('ACC_300'));
		assert.ok(ross.mermaid.includes('BA_453'));

		const si = buildFlowchart({ program: 'si', mode: 'track', track: 'ux_design' });
		assert.ok(si.mermaid.includes('SI_487'));
		assert.ok(si.mermaid.includes('SI_339'));
	});

	it('supports custom user-defined prerequisite links for any course plan', () => {
		const custom = buildFlowchart({
			mode: 'custom',
			custom_title: 'My Custom Minor',
			courses: ['PSYCH 240'],
			custom_prereqs: {
				'PSYCH 240': [{ code: 'PSYCH 111', kind: 'enforced', coreq: false }]
			},
			completed: ['PSYCH 111']
		});
		assert.ok(custom.mermaid.includes('PSYCH_111 --> PSYCH_240'));
		assert.equal(custom.progress.courses['PSYCH 240']?.status, 'eligible');
	});

	it('evaluates co-requisite eligibility accurately', () => {
		const prog = evaluateProgress(['MATH 115', 'MATH 116', 'ENGR 101', 'EECS 280']);
		assert.equal(prog.courses['EECS 215']?.status, 'eligible_with_coreq');
		assert.deepEqual(prog.courses['EECS 215']?.needed_coreqs, ['PHYSICS 240']);
	});

	it('filters courses eligible next semester assuming current in-progress courses pass', () => {
		const res = buildFlowchart({
			program: 'ce',
			mode: 'track',
			track: 'quantum',
			completed: ['MATH 115', 'MATH 116', 'MATH 215', 'ENGR 101', 'PHYSICS 140', 'EECS 203'],
			in_progress: ['EECS 280', 'PHYSICS 240'],
			only_eligible_next: true,
			next_term: 'WN27'
		});

		const eligibleCodes = new Set(res.eligible_next.map((c) => c.code));
		// Passing EECS 280 + PHYSICS 240 unlocks EECS 370, EECS 215, EECS 270, MATH 216, MATH 214 for WN27
		assert.ok(eligibleCodes.has('EECS 370'), 'EECS 370 should be eligible next semester');
		assert.ok(eligibleCodes.has('EECS 215'), 'EECS 215 should be eligible next semester');
		assert.ok(eligibleCodes.has('EECS 270'), 'EECS 270 should be eligible next semester');
		// EECS 479 requires EECS 370, so still locked next semester
		assert.ok(!eligibleCodes.has('EECS 479'), 'EECS 479 should still be locked');
		// EECS 428 is only offered FA26, so filtered out when next_term=WN27
		assert.ok(!eligibleCodes.has('EECS 428'), 'EECS 428 is FA26 only');
		// Diagram contains EECS 370 highlighted as eligibleCourse and omits locked EECS 479
		assert.ok(res.mermaid.includes('EECS_370'));
		assert.ok(res.mermaid.includes('eligibleCourse'));
		assert.ok(!res.mermaid.includes('EECS_479'));
	});
});
