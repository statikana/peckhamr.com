import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	buildFlowchart,
	evaluateProgress,
	getBootstrap,
	getCourseDetail,
	searchCourses
} from './engine.ts';

describe('courses engine (umflow bundle)', () => {
	it('loads bootstrap metadata including quantum and senior_design tracks', () => {
		const boot = getBootstrap();
		assert.equal(boot.program.name, 'B.S.E. Computer Engineering');
		assert.ok(boot.courses.length >= 350);
		assert.ok(boot.tracks.some((t) => t.key === 'quantum'));
		assert.ok(boot.tracks.some((t) => t.key === 'senior_design'));
	});

	it('searches courses and retrieves detail drawer data', () => {
		const hits = searchCourses({ q: 'quantum' });
		assert.ok(hits.some((c) => c.code === 'EECS 479'));

		const detail = getCourseDetail('eecs370');
		assert.ok(detail);
		assert.equal(detail.code, 'EECS 370');
		assert.ok(detail.unlocks.includes('EECS 373'));
	});

	it('builds track, single-course, and custom flowcharts with progress overlay', () => {
		const quantum = buildFlowchart({ mode: 'track', track: 'quantum' });
		assert.ok(quantum.mermaid.includes('EECS_479'));
		assert.ok(quantum.mermaid.includes('ECE_549'));
		assert.ok(quantum.mermaid.includes('EECS_400'));

		const custom = buildFlowchart({
			mode: 'custom',
			courses: ['EECS 473', 'EECS 479'],
			completed: ['MATH 115', 'ENGR 101', 'EECS 280', 'EECS 270'],
			direction: 'LR'
		});
		assert.ok(custom.mermaid.includes('flowchart LR'));
		assert.ok(custom.mermaid.includes('completedCourse'));
		assert.equal(custom.progress.courses['EECS 370']?.status, 'eligible');
		assert.equal(custom.progress.courses['EECS 373']?.status, 'locked');
	});

	it('evaluates co-requisite eligibility accurately', () => {
		const prog = evaluateProgress(['MATH 115', 'MATH 116', 'ENGR 101', 'EECS 280']);
		assert.equal(prog.courses['EECS 215']?.status, 'eligible_with_coreq');
		assert.deepEqual(prog.courses['EECS 215']?.needed_coreqs, ['PHYSICS 240']);
	});
});
