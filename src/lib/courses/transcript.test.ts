import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	extractTranscriptLines,
	parseUmichTranscriptLines,
	type PositionedTextItem
} from './transcript.ts';

describe('UMich transcript parser (SSR_TSRPT_SC.pdf layout)', () => {
	it('splits 2-column landscape PDF pages into left column then right column', () => {
		const items: PositionedTextItem[] = [
			// Left column (x < 396)
			{ str: 'EECS', x: 28, y: 200 },
			{ str: '203', x: 80, y: 200 },
			{ str: 'Discrete Math', x: 110, y: 200 },
			{ str: 'B+', x: 210, y: 200 },
			{ str: '4.00', x: 240, y: 200 },
			{ str: '4.00', x: 270, y: 200 },
			{ str: '4.00', x: 300, y: 200 },
			{ str: '13.20', x: 330, y: 200 },
			// Right column at same Y (x >= 396)
			{ str: 'EECS', x: 414, y: 200 },
			{ str: '280', x: 466, y: 200 },
			{ str: 'Prog&Data Struct', x: 496, y: 200 },
			{ str: '4.00', x: 600, y: 200 },
			{ str: '0.00', x: 630, y: 200 },
			{ str: '0.00', x: 660, y: 200 },
			{ str: '0.00', x: 690, y: 200 }
		];

		const lines = extractTranscriptLines(items, 792, 612);
		assert.deepEqual(lines, [
			'EECS 203 Discrete Math B+ 4.00 4.00 4.00 13.20',
			'EECS 280 Prog&Data Struct 4.00 0.00 0.00 0.00'
		]);
	});

	it('classifies completed, AP transfer equivalents, in-progress elections, and withdrawn courses', () => {
		const lines = [
			'Fall 2025 Undergraduate Engineering Grade Hours MSH CTP MHP',
			'Transfer Test Credit',
			'Advanced Placement',
			'EECS 180 Exam/Trans Comp Prog T 0.00 0.00 4.00 0.00',
			'ENGCMPTC 101X Departmental T 0.00 0.00 3.00 0.00',
			'MATH 120 Exam Calc Credit I T 0.00 0.00 4.00 0.00',
			'MATH 121 Exam Calc Credit II T 0.00 0.00 4.00 0.00',
			'STATS 180 AP Statistics T 0.00 0.00 3.00 0.00',
			'Transfer Credit Accepted: 0.00 18.00 0.00',
			'Fall 2025 Undergraduate Engineering Grade Hours MSH CTP MHP',
			'CHEM 130 G Chem&R Princ A- 3.00 3.00 3.00 11.10',
			'MATH 215 Multiv & Vector Calc C+ 4.00 4.00 4.00 9.20',
			'ECON 101 Prin Econ I W 0.00 0.00 0.00 0.00',
			'Term Total GPA: 3.175 7.00 7.00 7.00 20.30',
			'Winter 2026 Undergraduate Engineering Grade Hours MSH CTP MHP',
			'EECS 203 Discrete Math B+ 4.00 4.00 4.00 13.20',
			'ENGR 100 Intr Engineering A 4.00 4.00 4.00 16.00',
			'PHYSICS 140 General Phys I B- 4.00 4.00 4.00 10.80',
			'Fall 2026 Undergraduate Engineering Grade Hours MSH CTP MHP',
			'Elections as of: 12/01/2026',
			'EECS 280 Prog&Data Struct 4.00 0.00 0.00 0.00',
			'PHYSICS 240 General Physics II 4.00 0.00 0.00 0.00',
			'STATS 412 Intro Prob Stat 3.00 0.00 0.00 0.00',
			'Elected Term Hours 11.00',
			'Program Action History: Engineering UG Degree',
			'11/20/2026 Plan Change',
			'Computer Engineering BSE'
		];

		const parsed = parseUmichTranscriptLines(lines);

		// Completed includes graded + canonical AP equivalents (without double-counting raw exam codes)
		for (const expected of [
			'CHEM 130',
			'MATH 215',
			'EECS 203',
			'ENGR 100',
			'PHYSICS 140',
			'ENGR 101',
			'MATH 115',
			'MATH 116',
			'STATS 250'
		]) {
			assert.ok(parsed.completed.includes(expected), `expected ${expected} completed`);
		}
		assert.ok(!parsed.completed.includes('EECS 180'));
		assert.ok(!parsed.completed.includes('MATH 120'));
		assert.ok(!parsed.completed.includes('MATH 121'));
		assert.ok(!parsed.completed.includes('STATS 180'));

		// Withdrawn & departmental 101X excluded
		assert.ok(!parsed.completed.includes('ECON 101'));
		assert.ok(!parsed.completed.includes('ENGCMPTC 101X'));

		// Current elections classified as in-progress
		assert.deepEqual(parsed.inProgress, ['EECS 280', 'PHYSICS 240', 'STATS 412']);

		// Program auto-detected
		assert.equal(parsed.detectedProgram, 'ce');
		assert.ok(parsed.mappedEquivalents.some((m) => m.from === 'MATH 120' && m.to === 'MATH 115'));
		assert.ok(parsed.mappedEquivalents.some((m) => m.from === 'EECS 180' && m.to === 'ENGR 101'));
	});
});
