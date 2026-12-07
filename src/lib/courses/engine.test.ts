import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	buildFlowchartAsync,
	evaluateProgressAsync,
	getBootstrapAsync,
	getCourseDetailAsync,
	parsePrereqRawToExpr,
	searchCoursesAsync
} from './engine.ts';
import { detectPrereqDiscrepancy } from './prereqDiff.ts';

describe('courses engine (sharded full-UMich catalog)', () => {
	it('loads all 23 UMich programs (16 CoE B.S.E. + LSA/SI/Ross + Custom Explorer) and all 23 schools', async () => {
		const boot = await getBootstrapAsync();
		const keys = new Set(boot.programs.map((p) => p.key));
		for (const expected of [
			'ce', 'cs_eng', 'ds_eng', 'ee',
			'aero', 'bme', 'che', 'cee', 'enve', 'clasp', 'ioe', 'me', 'mse', 'name', 'ners', 'rob',
			'cs_lsa', 'ds_lsa', 'math', 'econ', 'si', 'ross_bba', 'custom'
		]) {
			assert.ok(keys.has(expected), `missing program ${expected}`);
		}
		assert.ok(boot.schools.length >= 20, `Expected >=20 UMich schools, got ${boot.schools.length}`);
		assert.ok(boot.total_courses >= 8000, `Expected >=8000 indexed courses, got ${boot.total_courses}`);
		assert.ok(boot.subjects.length >= 250, `Expected >=250 UMich subjects, got ${boot.subjects.length}`);
		assert.ok(boot.subjects.includes('ECON'));
		assert.ok(boot.subjects.includes('SI'));
		assert.ok(boot.subjects.includes('FIN'));
		assert.ok(boot.subjects.includes('AEROSP'));
		assert.ok(boot.subjects.includes('PSYCH'));

		// Smoke-test every new CoE B.S.E. major builds a real track flowchart + custom explorer builds cleanly
		for (const progKey of ['aero', 'bme', 'che', 'cee', 'enve', 'clasp', 'ds_eng', 'ioe', 'me', 'mse', 'name', 'ners', 'rob']) {
			const res = await buildFlowchartAsync({ program: progKey, mode: 'track' });
			assert.ok(res.graph.nodes.length >= 8, `Expected >=8 nodes for ${progKey} default track, got ${res.graph.nodes.length}`);
			assert.ok(res.graph.edges.length >= 5, `Expected >=5 prereq edges for ${progKey} default track, got ${res.graph.edges.length}`);
		}

		const customExplore = await buildFlowchartAsync({
			program: 'custom',
			mode: 'custom',
			courses: ['MECHENG 240', 'PSYCH 111']
		});
		assert.ok(customExplore.mermaid.includes('MECHENG_240'));
		assert.ok(customExplore.mermaid.includes('PSYCH_111'));
		assert.equal(customExplore.progress.rule_progress?.length ?? 0, 0);
	});

	it('searches courses across all 23 schools/subjects and retrieves detail drawer data', async () => {
		const hits = await searchCoursesAsync({ q: 'quantum' });
		assert.ok(hits.some((c) => c.code === 'EECS 479'));

		const econHits = await searchCoursesAsync({ subject: 'ECON', q: '401' });
		assert.ok(econHits.some((c) => c.code === 'ECON 401'));

		const aeroHits = await searchCoursesAsync({ school: 'ENG', subject: 'AEROSP', limit: 20 });
		assert.ok(aeroHits.length > 0, 'Expected AEROSP courses under ENG');
		assert.ok(aeroHits.every((c) => c.code.startsWith('AEROSP ')));

		const psychHits = await searchCoursesAsync({ school: 'LSA', subject: 'PSYCH', q: '111' });
		assert.ok(psychHits.some((c) => c.code === 'PSYCH 111'), 'Expected PSYCH 111 under LSA');

		const detail = await getCourseDetailAsync('eecs370', 'ce');
		assert.ok(detail);
		assert.equal(detail.code, 'EECS 370');
		assert.ok(detail.unlocks.includes('EECS 373'));
	});

	it('builds real prerequisite flowcharts for newly scraped CoE Bulletin departments (MECHENG, AEROSP, BIOMEDE)', async () => {
		const me = await buildFlowchartAsync({ mode: 'course', course: 'MECHENG 240' });
		assert.ok(me.mermaid.includes('MECHENG_240'));
		assert.ok(me.graph.nodes.length >= 3, 'MECHENG 240 should expand its real CoE Bulletin prerequisites');

		const aero = await buildFlowchartAsync({ mode: 'course', course: 'AEROSP 305' });
		assert.ok(aero.mermaid.includes('AEROSP_305'));
		assert.ok(aero.graph.nodes.length >= 3, 'AEROSP 305 should expand its real CoE Bulletin prerequisites');
	});

	it('hydrates non-CoE prerequisites and descriptions from Atlas #course-props-data overrides', async () => {
		const expr = parsePrereqRawToExpr('[(PSYCH 111 or PSYCH 112) and STATS 250; (C or better)]');
		assert.ok(expr);
		assert.equal(expr.type, 'and');

		const res = await buildFlowchartAsync({
			mode: 'course',
			course: 'PSYCH 240',
			completed: ['PSYCH 111'],
			atlas_overrides: {
				'PSYCH 240': {
					description: 'Introduction to Cognitive Psychology',
					enforced_raw: 'PSYCH 111 or PSYCH 112',
					credits: '4',
					median_grade: 'A-'
				}
			}
		});
		assert.ok(res.mermaid.includes('PSYCH_111'), 'Atlas enforced_raw should expand PSYCH 111 node');
		assert.ok(res.mermaid.includes('PSYCH_112'), 'Atlas enforced_raw should expand PSYCH 112 node');
		assert.equal(res.progress.courses['PSYCH 240']?.status, 'eligible');
	});

	it('builds flowcharts for non-engineering majors (LSA Econ, Ross BBA, SI)', async () => {
		const econ = await buildFlowchartAsync({ program: 'econ', mode: 'track', track: 'econometrics' });
		assert.ok(econ.mermaid.includes('ECON_401'));
		assert.ok(econ.mermaid.includes('ECON_452'));
		assert.ok(econ.mermaid.includes('★ Seminar'));

		const ross = await buildFlowchartAsync({ program: 'ross_bba', mode: 'track', track: 'finance' });
		assert.ok(ross.mermaid.includes('FIN_300'));
		assert.ok(ross.mermaid.includes('ACC_300'));
		assert.ok(ross.mermaid.includes('BA_453'));

		const si = await buildFlowchartAsync({ program: 'si', mode: 'track', track: 'ux_design' });
		assert.ok(si.mermaid.includes('SI_487'));
		assert.ok(si.mermaid.includes('SI_497'));
		assert.ok(si.mermaid.includes('SI_338'));
	});

	it('supports custom user-defined prerequisite links for any course plan', async () => {
		const custom = await buildFlowchartAsync({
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

	it('evaluates co-requisite eligibility accurately', async () => {
		const prog = await evaluateProgressAsync(['MATH 115', 'MATH 116', 'ENGR 101', 'EECS 280']);
		assert.equal(prog.courses['EECS 215']?.status, 'eligible_with_coreq');
		assert.deepEqual(prog.courses['EECS 215']?.needed_coreqs, ['PHYSICS 240']);
	});

	it('filters courses eligible next semester assuming current in-progress courses pass', async () => {
		const res = await buildFlowchartAsync({
			program: 'ce',
			mode: 'track',
			track: 'quantum',
			completed: ['MATH 115', 'MATH 116', 'MATH 215', 'ENGR 101', 'PHYSICS 140', 'EECS 203'],
			in_progress: ['EECS 280', 'PHYSICS 240'],
			only_eligible_next: true,
			next_term: 'WN27'
		});

		const eligibleCodes = new Set(res.eligible_next.map((c) => c.code));
		assert.ok(eligibleCodes.has('EECS 370'), 'EECS 370 should be eligible next semester');
		assert.ok(eligibleCodes.has('EECS 215'), 'EECS 215 should be eligible next semester');
		assert.ok(eligibleCodes.has('EECS 270'), 'EECS 270 should be eligible next semester');
		assert.ok(!eligibleCodes.has('EECS 479'), 'EECS 479 should still be locked');
		assert.ok(!eligibleCodes.has('EECS 428'), 'EECS 428 is FA26 only');
		assert.ok(res.mermaid.includes('EECS_370'));
		assert.ok(res.mermaid.includes('eligibleCourse'));
		assert.ok(!res.mermaid.includes('EECS_479'));
	});

	it('explains exact requirement reasons, nuances, and satisfied slots for CE & Quantum track', async () => {
		const res = await buildFlowchartAsync({
			program: 'ce',
			mode: 'track',
			track: 'quantum',
			completed: [
				'MATH 115',
				'MATH 116',
				'MATH 215',
				'ENGR 100',
				'ENGR 101',
				'CHEM 130',
				'CHEM 125',
				'CHEM 126',
				'PHYSICS 140',
				'PHYSICS 141',
				'EECS 203',
				'TCHNCLCM 300'
			],
			in_progress: ['EECS 280', 'PHYSICS 240', 'PHYSICS 241', 'STATS 412'],
			only_eligible_next: true
		});

		const byCode = new Map(res.eligible_next.map((c) => [c.code, c]));

		const c370 = byCode.get('EECS 370');
		assert.ok(c370, 'EECS 370 should be eligible');
		assert.equal(c370.necessity, 'strictly_required');
		assert.ok(c370.reasons.some((r) => r.kind === 'required' && r.min_grade === 'C'));
		assert.ok(
			c370.reasons.some((r) => r.kind === 'prereq_for' && r.detail.includes('EECS 479')),
			'EECS 370 should note it unlocks EECS 479 even when only_eligible_next trims locked nodes'
		);

		const c301 = byCode.get('EECS 301');
		if (c301) {
			assert.equal(c301.necessity, 'slot_satisfied');
			assert.ok(
				c301.reasons.some(
					(r) =>
						r.kind === 'choose_n' &&
						r.satisfied === true &&
						r.satisfied_by?.some((s) => s.includes('STATS 412'))
				),
				'EECS 301 should explicitly show CE Prob & Stats is satisfied by STATS 412'
			);
		}

		const tc496 = res.course_reasons['TCHNCLCM 496'];
		assert.ok(tc496);
		assert.equal(tc496.necessity, 'senior_design_concurrent');
		assert.ok(
			tc496.reasons.some((r) => r.kind === 'policy' && r.detail.includes('concurrently')),
			'TCHNCLCM 496 should warn about concurrent MDE capstone requirement'
		);

		const c470 = res.course_reasons['EECS 470'];
		assert.ok(c470);
		assert.ok(!c470.reasons.some((r) => r.kind === 'capstone'), 'EECS 470 is no longer an MDE after FA25');
		assert.ok(c470.reasons.some((r) => r.kind === 'min_credits' && r.detail.includes('10')));
		assert.ok(c470.reasons.some((r) => r.kind === 'track' && r.detail.includes('Quantum')));

		const c472 = res.course_reasons['EECS 472'];
		assert.ok(c472);
		assert.ok(c472.reasons.some((r) => r.kind === 'capstone'), 'EECS 472 is the WN26+ Architecture MDE Capstone');
		assert.ok(c472.reasons.some((r) => r.kind === 'min_credits' && r.detail.includes('10')));
		assert.ok(c472.reasons.some((r) => r.kind === 'track' && r.detail.includes('Quantum')));

		const m214 = res.course_reasons['MATH 214'];
		assert.ok(m214);
		assert.equal(m214.necessity, 'prereq_for_track');
		assert.ok(m214.reasons.some((r) => r.kind === 'prereq_for' && r.detail.includes('ECE 549')));

		const c428 = res.course_reasons['EECS 428'];
		assert.ok(c428);
		assert.ok(c428.reasons.some((r) => r.kind === 'advisory_missing' && r.detail.includes('MATH 216')));
		assert.ok(c428.reasons.some((r) => r.kind === 'policy' && r.badge.includes('FA26')));

		const probRule = res.progress.rule_progress?.find((r) => r.id === 'ce_prob_stats');
		assert.ok(probRule);
		assert.equal(probRule.satisfied_projected, true);
		assert.ok(probRule.status_text.includes('STATS 412'));
	});

	it('identifies CE Core Electives rollover, advisory-only EECS 201, and non-engineering rules', async () => {
		const ceFull = await buildFlowchartAsync({
			program: 'ce',
			mode: 'full',
			completed: ['MATH 115', 'MATH 116', 'ENGR 101', 'EECS 203', 'EECS 280']
		});

		const c281 = ceFull.course_reasons['EECS 281'];
		assert.ok(c281);
		assert.ok(
			c281.reasons.some((r) => r.kind === 'choose_n' && r.rollover_note?.includes('rolls over')),
			'EECS 281 should include Core Elective rollover nuance'
		);

		const c201 = ceFull.course_reasons['EECS 201'];
		assert.ok(c201);
		assert.equal(c201.necessity, 'advisory_only');
		assert.ok(c201.reasons.some((r) => r.kind === 'advisory_for' && r.detail.includes('EECS 281')));

		const econ = await buildFlowchartAsync({
			program: 'econ',
			mode: 'full',
			completed: ['MATH 115', 'ECON 101', 'ECON 102', 'STATS 250', 'ECON 251']
		});
		const econ451 = econ.course_reasons['ECON 451'];
		assert.ok(econ451);
		assert.ok(
			econ451.reasons.some((r) => r.kind === 'choose_n' && r.satisfied === true),
			'ECON 451 should show Econometrics Core is already satisfied by ECON 251'
		);
	});

	it('always includes CE Core Electives (e.g. EECS 281) in Quantum & other tracks until 2 of 4 are satisfied', async () => {
		const q0 = await buildFlowchartAsync({
			program: 'ce',
			mode: 'track',
			track: 'quantum',
			completed: ['MATH 115', 'MATH 116', 'MATH 215', 'ENGR 100', 'ENGR 101', 'EECS 203'],
			in_progress: ['EECS 280', 'PHYSICS 240'],
			only_eligible_next: true
		});
		const q281 = q0.eligible_next.find((c) => c.code === 'EECS 281');
		assert.ok(q281, 'EECS 281 must appear in Quantum track eligible_next when < 2 Core Electives done');
		assert.equal(q281.necessity, 'requirement_pool');
		assert.ok(q281.reasons.some((r) => r.kind === 'choose_n' && r.badge.includes('Choose 2 of 4')));

		const emb = await buildFlowchartAsync({
			program: 'ce',
			mode: 'track',
			track: 'embedded',
			completed: ['MATH 115', 'MATH 116', 'MATH 215', 'ENGR 100', 'ENGR 101', 'EECS 203'],
			in_progress: ['EECS 280', 'PHYSICS 240'],
			only_eligible_next: true
		});
		assert.ok(
			emb.eligible_next.some((c) => c.code === 'EECS 281'),
			'Embedded track must also surface EECS 281 as an eligible CE Core Elective when < 2/2 done'
		);

		const q2 = await buildFlowchartAsync({
			program: 'ce',
			mode: 'track',
			track: 'quantum',
			completed: [
				'MATH 115',
				'MATH 116',
				'MATH 215',
				'MATH 216',
				'ENGR 100',
				'ENGR 101',
				'PHYSICS 140',
				'PHYSICS 240',
				'EECS 203',
				'EECS 215',
				'EECS 270',
				'EECS 280',
				'EECS 370',
				'EECS 281',
				'EECS 373'
			],
			only_eligible_next: true
		});
		const q312 = q2.eligible_next.find((c) => c.code === 'EECS 312');
		assert.ok(q312, 'EECS 312 is eligible once 215 + 270 are done');
		assert.equal(q312.necessity, 'slot_satisfied', 'EECS 312 should be slot_satisfied once 2/2 Core Electives are done');
	});

	it('scores non-strictly-required courses by importance (EECS 281 high vs one-off elective low) and incorporates Atlas stats', async () => {
		const res = await buildFlowchartAsync({
			program: 'ce',
			mode: 'full',
			completed: [
				'MATH 115',
				'MATH 116',
				'MATH 215',
				'MATH 216',
				'ENGR 100',
				'ENGR 101',
				'EECS 203',
				'EECS 215',
				'EECS 216',
				'EECS 270',
				'EECS 280',
				'STATS 412'
			]
		});

		assert.equal(res.course_reasons['EECS 370']?.importance, null);

		const imp281 = res.course_reasons['EECS 281']?.importance;
		assert.ok(imp281, 'EECS 281 should receive an importance score');
		assert.ok(imp281.score >= 75, `Expected EECS 281 score >= 75, got ${imp281.score}`);
		assert.equal(imp281.tier, 'essential');

		const imp475 = res.course_reasons['EECS 475']?.importance;
		assert.ok(imp475);
		assert.ok(imp475.score <= 35, `Expected EECS 475 score <= 35, got ${imp475.score}`);
		assert.ok(imp281.score > imp475.score + 35);

		const imp301 = res.course_reasons['EECS 301']?.importance;
		assert.ok(imp301);
		assert.ok(imp301.score <= 34);

		const det281 = await getCourseDetailAsync('EECS 281', 'ce');
		assert.ok((det281?.enrollment_capacity ?? 0) >= 400, 'Expected real SoC lecture capacity for EECS 281');

		const withAtlas = await buildFlowchartAsync({
			program: 'ce',
			mode: 'track',
			track: 'quantum',
			completed: ['MATH 115', 'MATH 116', 'ENGR 101', 'EECS 203', 'EECS 280'],
			atlas_overrides: {
				'EECS 281': {
					median_grade: 'B+',
					workload_pct: 89,
					major_take_pct: { ce: 91 }
				}
			}
		});
		const e281 = withAtlas.eligible_next.find((c) => c.code === 'EECS 281');
		assert.ok(e281);
		assert.equal(e281.atlas_stats?.median_grade, 'B+');
		assert.equal(e281.atlas_stats?.major_take_pct?.ce, 91);
		assert.ok(
			e281.importance?.factors.some((f) => f.detail.includes('91% of CE students (UMich Atlas)')),
			'Importance score should cite Atlas major adoption % when imported'
		);
	});

	it('breaks down direct and transitive unlocks within a selected track', async () => {
		const res = await buildFlowchartAsync({
			program: 'ce',
			mode: 'track',
			track: 'quantum',
			completed: ['MATH 115', 'MATH 116', 'ENGR 101', 'EECS 203']
		});

		const u370 = res.course_reasons['EECS 370']?.unlocks_breakdown;
		assert.ok(u370);
		assert.equal(u370.track_key, 'quantum');
		const direct370 = new Set(u370.in_track_direct.map((e) => e.code));
		assert.ok(direct370.has('EECS 373'));
		assert.ok(direct370.has('EECS 470'));
		assert.ok(direct370.has('EECS 479'));

		const u280 = res.course_reasons['EECS 280']?.unlocks_breakdown;
		assert.ok(u280);
		assert.ok(u280.in_track_direct.some((e) => e.code === 'EECS 281'));
		assert.ok(u280.in_track_direct.some((e) => e.code === 'EECS 479'));
		const t470 = u280.in_track_transitive.find((e) => e.code === 'EECS 470');
		assert.ok(t470, 'EECS 280 should transitively unlock EECS 470 in Quantum track');
		assert.deepEqual(t470.via, ['EECS 370']);

		const u215 = res.course_reasons['EECS 215']?.unlocks_breakdown;
		assert.ok(u215);
		assert.ok(u215.in_track_direct.some((e) => e.code === 'EECS 320'));
		const t351 = u215.in_track_transitive.find((e) => e.code === 'EECS 351');
		assert.ok(t351, 'EECS 215 should transitively unlock EECS 351 via EECS 216');
		assert.deepEqual(t351.via, ['EECS 216']);

		const sys281 = await getCourseDetailAsync('EECS 281', 'ce', 'systems');
		assert.ok(sys281?.unlocks_breakdown);
		const sysDirect = new Set(sys281.unlocks_breakdown.in_track_direct.map((e) => e.code));
		assert.ok(sysDirect.has('EECS 482'));
		assert.ok(sysDirect.has('EECS 485'));
		assert.ok(sysDirect.has('EECS 489'));
	});

	it('marks unlocked courses as eligible when assume_in_progress_pass is enabled without trimming the graph', async () => {
		const res = await buildFlowchartAsync({
			program: 'ce',
			mode: 'track',
			track: 'quantum',
			completed: ['MATH 115', 'MATH 116', 'ENGR 101', 'EECS 203'],
			in_progress: ['EECS 280', 'PHYSICS 240'],
			assume_in_progress_pass: true,
			only_eligible_next: false
		});

		assert.ok(res.mermaid.includes('EECS_479'));
		assert.equal(res.progress.courses['EECS 280']?.status, 'in_progress');
		assert.equal(res.progress.courses['EECS 370']?.status, 'eligible');
		assert.equal(res.progress.courses['EECS 281']?.status, 'eligible');
		assert.ok(res.mermaid.includes('EECS_370["<b>▶ EECS 370</b>'));
	});

	it('places OR/AND choice junction boxes inside their closest category regions instead of floating outside', async () => {
		const full = await buildFlowchartAsync({ program: 'ce', mode: 'full' });
		const junctionIds = full.graph.nodes
			.filter((n) => n.kind === 'or' || n.kind === 'and')
			.map((n) => n.id);
		assert.ok(junctionIds.length > 0, 'Expected OR/AND junctions in CE Full Major');

		const subgraphNodeIds = new Set(full.graph.subgraphs.flatMap((sg) => sg.node_ids));
		for (const jid of junctionIds) {
			assert.ok(subgraphNodeIds.has(jid), `Expected junction ${jid} to be placed inside a category subgraph`);
		}
		assert.ok(
			!full.mermaid.includes('%% OR / AND choice junctions'),
			'Categorized flowcharts should not emit floating top-level OR/AND junctions'
		);

		// Senior design MDE OR feeding EECS 400 should live directly inside senior_design
		const seniorSg = full.graph.subgraphs.find((sg) => sg.id === 'senior_design');
		assert.ok(seniorSg);
		assert.ok(
			seniorSg.node_ids.some((id) => id.startsWith('OR_')),
			'Expected senior_design subgraph to contain its OR junction box'
		);
	});

	it('narrows cross-department OR equivalents (e.g. BIOMEDE 211 / EECS 314) out of CE while keeping them in BME/ME and single-course mode', async () => {
		const ceQuantum = await buildFlowchartAsync({
			program: 'ce',
			mode: 'track',
			track: 'quantum'
		});
		const ceCodes = new Set(
			ceQuantum.graph.nodes.filter((n) => n.kind === 'course').map((n) => n.code)
		);
		assert.ok(ceCodes.has('EECS 215'), 'CE Quantum must include EECS 215');
		assert.ok(!ceCodes.has('BIOMEDE 211'), 'BIOMEDE 211 should not pollute CE Quantum via EECS 216 OR branch');
		assert.ok(!ceCodes.has('EECS 314'), 'EECS 314 should not pollute CE Quantum via EECS 216 OR branch');

		// Single-course view of EECS 216 still shows all official UMich alternatives
		const single216 = await buildFlowchartAsync({ mode: 'course', course: 'EECS 216' });
		const singleCodes = new Set(
			single216.graph.nodes.filter((n) => n.kind === 'course').map((n) => n.code)
		);
		assert.ok(singleCodes.has('EECS 215'));
		assert.ok(singleCodes.has('BIOMEDE 211'));
		assert.ok(singleCodes.has('EECS 314'));
	});

	it('detects Atlas vs. Bulletin prerequisite discrepancies while ignoring formatting-only differences', () => {
		const same = detectPrereqDiscrepancy(
			'(EECS 203 or EECS 270) and EECS 280; (C or better)',
			'EECS 280 and (EECS 270 or EECS 203)',
			'EECS 370'
		);
		assert.equal(same.hasBoth, true);
		assert.equal(same.differs, false);

		const diff = detectPrereqDiscrepancy(
			'EECS 280 and EECS 203',
			'EECS 280 and EECS 203 and MATH 214',
			'EECS 281'
		);
		assert.equal(diff.hasBoth, true);
		assert.equal(diff.differs, true);
		assert.deepEqual(diff.onlyInAtlas, ['MATH 214']);
		assert.deepEqual(diff.onlyInBulletin, []);

		const missing = detectPrereqDiscrepancy('None', 'PSYCH 111', 'PSYCH 240');
		assert.equal(missing.hasBoth, false);
		assert.equal(missing.differs, false);
	});

	it('treats cross-listed courses as equivalent for prerequisites and requirement rules without double-counting credits', async () => {
		const math425 = await getCourseDetailAsync('MATH 425', 'ce');
		assert.ok(math425?.cross_listed?.includes('STATS 425'), 'Expected live M-Pathways cross-listing MATH 425 <-> STATS 425');

		const prog = await evaluateProgressAsync(['STATS 425'], [], new Set(['MATH 425']), 'ce');
		assert.equal(prog.courses['MATH 425']?.status, 'completed');
		assert.equal(prog.credits_completed, 3, 'Should count 3 credits once, never double-count cross-listed peer');
		const probRule = prog.rule_progress?.find((r) => r.id === 'ce_prob_stats');
		assert.ok(probRule?.satisfied_now, 'Completing STATS 425 should satisfy CE Prob & Stats via MATH 425 cross-listing');
	});

	it('verifies every track across all 22 UMich degree majors builds cleanly with valid catalog courses and updated 2026-2027 curricula', async () => {
		const boot = await getBootstrapAsync();
		const progMap = new Map(boot.programs.map((p) => [p.key, p]));

		let trackCount = 0;
		for (const prog of boot.programs) {
			if (prog.key === 'custom') continue;
			assert.ok(prog.tracks.length >= 2, `Expected >=2 tracks for ${prog.key}`);
			for (const trk of prog.tracks) {
				trackCount++;
				for (const noteKey of Object.keys(trk.course_notes ?? {})) {
					assert.ok(
						trk.courses.includes(noteKey),
						`Orphan course_note ${noteKey} in ${prog.key}.${trk.key}`
					);
				}
				const res = await buildFlowchartAsync({ program: prog.key, mode: 'track', track: trk.key });
				assert.ok(
					res.graph.nodes.length >= 5,
					`Expected >=5 nodes for ${prog.key}.${trk.key}, got ${res.graph.nodes.length}`
				);
				assert.ok(
					res.graph.edges.length >= 5,
					`Expected >=5 edges for ${prog.key}.${trk.key}, got ${res.graph.edges.length}`
				);
			}
		}
		assert.ok(trackCount >= 100, `Expected >=100 verified tracks across all majors, got ${trackCount}`);

		// Verify every track has explicit track_kind + official_note provenance
		for (const prog of boot.programs) {
			if (prog.key === 'custom') continue;
			for (const trk of prog.tracks) {
				assert.ok(trk.track_kind, `Missing track_kind on ${prog.key}.${trk.key}`);
				assert.ok(trk.official_note, `Missing official_note on ${prog.key}.${trk.key}`);
			}
		}

		// Spot-check primary-source 2025-2027 curriculum rules across majors
		const ce = progMap.get('ce')!;
		assert.ok(ce.mde_courses.includes('EECS 472') && !ce.mde_courses.includes('EECS 470'));
		assert.ok(!ce.mde_courses.includes('EECS 401'));

		const ee = progMap.get('ee')!;
		for (const m of ['EECS 411', 'EECS 413', 'EECS 425', 'EECS 427', 'EECS 430', 'EECS 438', 'EECS 452', 'EECS 472', 'EECS 473']) {
			assert.ok(ee.mde_courses.includes(m), `EE should include MDE ${m}`);
		}
		assert.ok(ee.tracks.some((t) => t.key === 'power_energy'));
		assert.ok(ee.tracks.some((t) => t.key === 'computers'));
		assert.ok(ee.tracks.some((t) => t.key === 'biomedical'));
		assert.ok(!ee.requirement_rules?.find((r) => r.id === 'ee_upper_electives')?.courses.includes('EECS 479'));

		const csEng = progMap.get('cs_eng')!;
		assert.equal(csEng.tracks.filter((t) => t.track_kind === 'official_track').length, 8);
		assert.ok(csEng.tracks.every((t) => t.courses.includes('EECS 295')));
		const csEngProf = await evaluateProgressAsync(['EECS 441', 'EECS 295', 'TCHNCLCM 497'], [], undefined, 'cs_eng');
		assert.equal(csEngProf.senior_design_ready, true);

		const dsEng = progMap.get('ds_eng')!;
		assert.ok(dsEng.tracks.every((t) => t.courses.includes('STATS 485') && t.courses.includes('EECS 295')));

		const econ = progMap.get('econ')!;
		assert.deepEqual(econ.mde_courses, ['ECON 495']);
		assert.equal(econ.tracks.find((t) => t.key === 'honors')?.track_kind, 'official_submajor');

		const si = progMap.get('si')!;
		assert.ok(si.requirement_rules?.find((r) => r.id === 'si_core_req')?.courses.includes('SI 261'));
		assert.ok(!si.mde_courses.includes('SI 405'), 'SI 405 is Applied GenAI (selective), not capstone');
		assert.ok(si.tracks.find((t) => t.key === 'info_analysis')?.courses.includes('SI 485'));
		assert.ok(si.tracks.find((t) => t.key === 'info_analysis')?.courses.includes('SI 495'));
		assert.ok(si.tracks.find((t) => t.key === 'ux_design')?.courses.includes('SI 487'));
		assert.ok(si.tracks.find((t) => t.key === 'ux_design')?.courses.includes('SI 497'));

		const rob = progMap.get('rob')!;
		assert.deepEqual(
			rob.tracks.map((t) => t.key),
			['perception_reasoning', 'dynamics_control', 'hardware_sensors', 'hri', 'full_stack']
		);
		assert.ok(rob.tracks.every((t) => t.track_kind === 'official_concentration'));

		const math = progMap.get('math')!;
		for (const sub of ['pure_math', 'honors_math', 'applied_math', 'discrete_cs', 'quant_finance', 'actuarial', 'secondary_teaching']) {
			assert.equal(math.tracks.find((t) => t.key === sub)?.track_kind, 'official_submajor');
		}

		const ross = progMap.get('ross_bba')!;
		const rossCore = ross.requirement_rules?.find((r) => r.id === 'ross_core_req')?.courses ?? [];
		assert.ok(rossCore.includes('BE 300') && rossCore.includes('BCOM 350'));
		assert.ok(!ross.tracks.find((t) => t.key === 'finance')?.courses.includes('FIN 302'));

		const enve = progMap.get('enve')!;
		assert.deepEqual(enve.mde_courses, ['CEE 402']);

		const clasp = progMap.get('clasp')!;
		assert.equal(clasp.tracks.filter((t) => t.track_kind === 'mandatory_concentration').length, 4);

		const che = progMap.get('che')!;
		assert.equal(che.tracks.filter((t) => t.track_kind === 'official_concentration').length, 4);

		const me = progMap.get('me')!;
		assert.equal(me.tracks.filter((t) => t.track_kind === 'official_concentration').length, 3);
		assert.ok(me.mde_courses.includes('MECHENG 450') && me.mde_courses.includes('MECHENG 455'));

		const ioe = progMap.get('ioe')!;
		assert.ok(ioe.requirement_rules?.find((r) => r.id === 'ioe_core_req')?.courses.includes('IOE 474'));
		assert.equal(ioe.tracks.find((t) => t.key === 'financial_eng')?.track_kind, 'official_concentration');

		const ners = progMap.get('ners')!;
		assert.ok(ners.requirement_rules?.find((r) => r.id === 'ners_coe_core')?.courses.includes('NERS 320'));
		assert.ok(ners.tracks.every((t) => t.courses.includes('NERS 491') && t.courses.includes('NERS 492')));
	});
});
