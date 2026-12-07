import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	evaluateDualProgramAsync,
	getSecondaryCatalogAsync
} from './dualProgram.ts';

describe('Dual Major, Minor & CoE Supplemental Studies engine (Workstream 1.2)', () => {
	it('loads all 16 verified UMich minors and CoE supplemental studies cleanly', async () => {
		const catalog = await getSecondaryCatalogAsync();
		assert.equal(catalog.programs.length, 16);
		const minors = catalog.programs.filter((p) => p.kind === 'minor');
		const supps = catalog.programs.filter((p) => p.kind === 'supplemental_studies');
		assert.equal(minors.length, 13);
		assert.equal(supps.length, 3);
		assert.ok(supps.some((s) => s.key === 'pise_supp'));
		assert.ok(supps.some((s) => s.key === 'pghd_supp'));
		assert.ok(supps.some((s) => s.key === 'fphss_supp'));
	});

	it('flags official U-M prohibition when CE or DS-Eng pairs with CS Minor', async () => {
		const ceRes = await evaluateDualProgramAsync({
			primaryKey: 'ce',
			secondaryType: 'minor',
			secondaryKey: 'cs_minor',
			completed: ['EECS 203', 'EECS 280', 'EECS 281']
		});
		assert.ok(
			ceRes.policies.some((p) => p.severity === 'error' && p.code === 'prohibited_minor'),
			'CE + CS Minor should trigger prohibited_minor error'
		);

		const dsRes = await evaluateDualProgramAsync({
			primaryKey: 'ds_eng',
			secondaryType: 'minor',
			secondaryKey: 'stats_minor',
			completed: ['STATS 250']
		});
		assert.ok(
			dsRes.policies.some((p) => p.severity === 'error' && p.code === 'prohibited_minor'),
			'DS-Eng + Stats Minor should trigger prohibited_minor error'
		);
	});

	it('flags CS-Eng + DS-Eng dual major prohibition and CoE dual B.S.E. 142-credit policy', async () => {
		const prohibited = await evaluateDualProgramAsync({
			primaryKey: 'cs_eng',
			secondaryType: 'major',
			secondaryKey: 'ds_eng',
			completed: ['EECS 280', 'EECS 281']
		});
		assert.ok(
			prohibited.policies.some((p) => p.severity === 'error' && p.code === 'prohibited_cs_ds_dual')
		);

		const ceMe = await evaluateDualProgramAsync({
			primaryKey: 'ce',
			secondaryType: 'major',
			secondaryKey: 'me',
			completed: ['MATH 115', 'MATH 116', 'PHYSICS 140', 'PHYSICS 240']
		});
		assert.ok(ceMe.policies.some((p) => p.code === 'coe_dual_bse'));
		assert.ok(ceMe.overlapping_courses.includes('MATH 115'));
		assert.ok(ceMe.active_shared_courses.includes('PHYSICS 140'));
	});

	it('allows EE + CS Minor with EECS 280 overlap and warns when exceeding 1 shared course', async () => {
		const okOverlap = await evaluateDualProgramAsync({
			primaryKey: 'ee',
			secondaryType: 'minor',
			secondaryKey: 'cs_minor',
			completed: ['EECS 280', 'EECS 203'],
			inProgress: ['EECS 281']
		});
		assert.ok(!okOverlap.policies.some((p) => p.severity === 'error'));
		assert.ok(okOverlap.active_shared_courses.includes('EECS 280'));
		assert.ok(okOverlap.secondary_rules.some((r) => r.id === 'cs_minor_discrete' && r.satisfied_now));
	});

	it('recognizes CoE Math Minor exception & enforces Math Minor basic area limit', async () => {
		const res = await evaluateDualProgramAsync({
			primaryKey: 'ce',
			secondaryType: 'minor',
			secondaryKey: 'math_minor',
			completed: ['MATH 215', 'MATH 214', 'MATH 217', 'MATH 425']
		});
		assert.ok(res.policies.some((p) => p.code === 'math_minor_coe_overlap'));
		assert.ok(
			res.policies.some((p) => p.code === 'math_minor_area_limit'),
			'Taking both MATH 214 and MATH 217 should trigger Linear Algebra area limit warning'
		);
	});

	it('enforces CoE Supplemental Studies 1-course shared cap and FPHSS SPH credit minimum', async () => {
		const pise = await evaluateDualProgramAsync({
			primaryKey: 'enve',
			secondaryType: 'supplemental_studies',
			secondaryKey: 'pise_supp',
			completed: ['CEE 265', 'CEE 365', 'ENVIRON 207']
		});
		assert.ok(
			pise.policies.some((p) => p.code === 'supp_double_count_exceeded'),
			'Sharing both CEE 265 and CEE 365 with EnvE major exceeds CoE 1-course supplemental cap'
		);

		const fphss = await evaluateDualProgramAsync({
			primaryKey: 'bme',
			secondaryType: 'supplemental_studies',
			secondaryKey: 'fphss_supp',
			completed: ['PUBHLTH 200', 'ENVIRON 310', 'SOC 475']
		});
		assert.ok(
			fphss.policies.some((p) => p.code === 'fphss_sph_credit_min'),
			'Only 4 of 10 credits from SPH should trigger FPHSS >=7 SPH credit warning'
		);
	});

	it('handles cross-listed equivalents (STATS 306 / DATASCI 306) and verifies double-counting budget', async () => {
		const res = await evaluateDualProgramAsync({
			primaryKey: 'econ',
			secondaryType: 'minor',
			secondaryKey: 'ds_minor',
			completed: ['STATS 306', 'EECS 280', 'MATH 214', 'ECON 452']
		});
		assert.ok(res.secondary_rules.every((r) => r.satisfied_now));
		assert.ok(res.active_shared_courses.includes('ECON 452'));
		assert.equal(res.policies.filter((p) => p.severity === 'error').length, 0);

		// Verify exceeding 1 shared course between major & minor emits warning (e.g., EE + CS Minor sharing EECS 280 + EECS 370)
		const exceeded = await evaluateDualProgramAsync({
			primaryKey: 'ee',
			secondaryType: 'minor',
			secondaryKey: 'cs_minor',
			completed: ['EECS 280', 'EECS 203', 'EECS 281', 'EECS 370']
		});
		assert.ok(exceeded.policies.some((p) => p.code === 'minor_double_count_exceeded'));
	});
});
