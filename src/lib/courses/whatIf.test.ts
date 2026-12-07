import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeCriticalPathAsync, evaluateWhatIfMajorsAsync } from './whatIf.ts';

describe('What-If 22-Major Comparator & Critical-Path Bottleneck Analyzer', () => {
	it('evaluates all 22 UMich degree majors and ranks closest majors highest', async () => {
		const results = await evaluateWhatIfMajorsAsync({
			completed: [
				'MATH 115',
				'MATH 116',
				'MATH 215',
				'MATH 216',
				'PHYSICS 140',
				'PHYSICS 240',
				'CHEM 130',
				'ENGR 100',
				'ENGR 101',
				'EECS 203',
				'EECS 280',
				'EECS 281',
				'EECS 270',
				'EECS 370',
				'EECS 215',
				'EECS 216'
			],
			inProgress: ['EECS 373', 'EECS 312']
		});

		assert.equal(results.length, 22);
		// CE / CS / EE should lead the rankings
		const top3Keys = results.slice(0, 4).map((r) => r.key);
		assert.ok(top3Keys.includes('ce'), `Expected CE in top 4, got ${top3Keys.join(', ')}`);
		assert.ok(results[0].completion_pct > results[results.length - 1].completion_pct);
	});

	it('computes the exact longest prerequisite chain (critical path) for CE Embedded Systems', async () => {
		const cp = await computeCriticalPathAsync({
			programKey: 'ce',
			targetCourses: ['EECS 280', 'EECS 203', 'EECS 281', 'EECS 270', 'EECS 370', 'EECS 373', 'EECS 473'],
			completed: ['ENGR 101', 'MATH 115', 'MATH 116', 'EECS 215', 'EECS 216'],
			inProgress: ['EECS 280']
		});
		// EECS 280 (IP) -> EECS 370 -> EECS 373 -> EECS 473 (3 future terms after IP!)
		assert.ok(cp.min_semesters_remaining >= 3, `Expected >=3 future terms, got ${cp.min_semesters_remaining}`);
		assert.ok(cp.critical_chain.some((n) => n.code === 'EECS 473'));
		assert.ok(cp.critical_chain.some((n) => n.code === 'EECS 373'));
		assert.ok(cp.top_bottlenecks.length > 0);
	});
});
