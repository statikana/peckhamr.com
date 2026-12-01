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
});
