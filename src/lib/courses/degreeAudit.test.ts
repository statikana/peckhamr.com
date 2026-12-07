import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	extractAuditGeometryFromOperatorList,
	extractReferencedCourses,
	getRemainingAuditCourses,
	isDegreeAuditText,
	parseUmichDegreeAuditPages,
	parseUmichDegreeAuditText,
	type PdfOpsConstants,
	type PdfPageLayoutData
} from './degreeAudit.ts';

describe('UMich Degree Audit Checklist parser (SAA_STD_DS.pdf)', () => {
	it('detects degree audit checklists vs unofficial transcripts', () => {
		assert.equal(isDegreeAuditText('Degree Audit Checklist Report\nFor: Student'), true);
		assert.equal(
			isDegreeAuditText('Program Requirement Term Expected Grad Term Degree Checkout Status'),
			true
		);
		assert.equal(
			isDegreeAuditText(
				'THE UNIVERSITY OF MICHIGAN - ANN ARBOR\nUnofficial Transcript - Not an Official Transcript'
			),
			false
		);
	});

	it('extracts referenced catalog courses without false-matching credit counts or level numbers', () => {
		assert.deepEqual(extractReferencedCourses('OPTION 1: CHEM 125, 126, & 130. C or better.'), [
			'CHEM 125',
			'CHEM 126',
			'CHEM 130'
		]);
		assert.deepEqual(
			extractReferencedCourses('MATH 214, 215, 217, 417 or 419. C or better.'),
			['MATH 214', 'MATH 215', 'MATH 217', 'MATH 417', 'MATH 419']
		);
		assert.deepEqual(
			extractReferencedCourses('Core Electives: Select two courses - EECS 281, 351, 312, 373'),
			['EECS 281', 'EECS 351', 'EECS 312', 'EECS 373']
		);
		assert.deepEqual(
			extractReferencedCourses(
				'The PES Requirement: Select one of the following: EECS 311, 312, 320, 414 or 418.'
			),
			['EECS 311', 'EECS 312', 'EECS 320', 'EECS 414', 'EECS 418']
		);
		assert.deepEqual(
			extractReferencedCourses('Select one course: EECS 301, MATH 425, STATS 412 (C or higher)'),
			['EECS 301', 'MATH 425', 'STATS 412']
		);
		assert.deepEqual(
			extractReferencedCourses('3 credits in the Humanities or LACs must be at the 300 level or above'),
			[]
		);
		assert.deepEqual(
			extractReferencedCourses('Minimum 7.0 Credits ULEEEs at 400-Level or Higher'),
			[]
		);
		assert.deepEqual(
			extractReferencedCourses('30 units 300 or higher technical courses taken at UM-AA while enrolled in CoE'),
			[]
		);
		assert.deepEqual(
			extractReferencedCourses("128 req'd. See top of audit for sum of completed CTP. [CS BSE]"),
			[]
		);
	});

	it('parses multi-page EE audit with directed transfer credits, wrapped headers, page-break general electives, and Not Used rows', () => {
		const pages: PdfPageLayoutData[] = [
			{
				pageNumber: 1,
				width: 612,
				height: 792,
				items: [
					{ str: 'Degree Audit Checklist Report', x: 241, y: 731 },
					{ str: 'For:', x: 215, y: 720 },
					{ str: 'Alex Rivera', x: 235, y: 720 },
					{ str: 'Generated On:', x: 287, y: 720 },
					{ str: '12/06/2026', x: 352, y: 720 },
					{ str: 'UMID:', x: 224, y: 710 },
					{ str: '12345678', x: 253, y: 710 },
					{ str: 'Uniqname:', x: 298, y: 710 },
					{ str: 'ARIVERA', x: 347, y: 710 },
					{ str: 'CTP', x: 217, y: 699 },
					{ str: ': 72.00', x: 235, y: 699 },
					{ str: 'In Progress:', x: 268, y: 699 },
					{ str: '31.00', x: 322, y: 699 },
					{ str: 'GPA', x: 350, y: 699 },
					{ str: ': 0.000', x: 370, y: 699 },
					{ str: 'Program', x: 109, y: 648 },
					{ str: 'Requirement Term', x: 239, y: 648 },
					{ str: 'Expected Grad Term', x: 331, y: 648 },
					{ str: 'Degree Checkout Status', x: 415, y: 648 },
					{ str: 'Engineering UG Degree Program', x: 109, y: 640 },
					{ str: 'Fall 2026', x: 239, y: 640 },
					{ str: 'Winter 2028', x: 343, y: 640 },
					{ str: 'Electrical Engineering BSE', x: 121, y: 633 },
					{ str: 'Fall 2026', x: 239, y: 633 },
					{ str: '- Complete', x: 365, y: 616 },
					{ str: '- Not Complete', x: 433, y: 616 },
					{ str: '- In Progress', x: 519, y: 616 },
					// Section & groups
					{ str: 'COMMON REQUIREMENTS', x: 36, y: 597 },
					{ str: 'Credits: 37.00 completed/in-progress', x: 36, y: 588 },
					{ str: 'Complete', x: 36, y: 575 },
					{ str: ':', x: 68, y: 575 },
					{ str: 'FYWR & ENGR 101 for EECS Department Majors', x: 72, y: 575 },
					// Row 1: FYWR satisfied by ENGLISH 125
					{ str: 'ENGR 100 or FYWR course. C or better.', x: 75, y: 560 },
					{ str: 'FA 2026', x: 317, y: 562 },
					{ str: 'ENGLISH', x: 367, y: 562 },
					{ str: '125', x: 405, y: 562 },
					{ str: 'Writing&Academic Inq', x: 426, y: 562 },
					{ str: '4.00', x: 531, y: 562 },
					{ str: 'T', x: 554, y: 562 },
					// Row 2: ENGR 101 satisfied by directed EECS 101X
					{ str: 'ENGR 101, 151 or alternate. C or better.', x: 75, y: 535 },
					{ str: 'FA 2026', x: 317, y: 540 },
					{ str: 'EECS', x: 381, y: 540 },
					{ str: '101X', x: 405, y: 540 },
					{ str: 'Departmental', x: 426, y: 540 },
					{ str: '4.00', x: 531, y: 540 },
					{ str: 'T', x: 554, y: 540 },
					{ str: 'EECS 101X has been directed to this line.', x: 318, y: 531 },
					// Row 3: MATH 115 satisfied by MATH 120
					{ str: 'MATH 115. C or better.', x: 75, y: 505 },
					{ str: 'FA 2026', x: 317, y: 507 },
					{ str: 'MATH', x: 380, y: 507 },
					{ str: '120', x: 405, y: 507 },
					{ str: 'Exam Calc Credit I', x: 426, y: 507 },
					{ str: '4.00', x: 531, y: 507 },
					{ str: 'T', x: 554, y: 507 },
					// Residency + Total credits
					{ str: 'RESIDENCY REQUIREMENT', x: 36, y: 470 },
					{ str: 'Not Complete: 50 credits minimum residency taken at UM-AA campus', x: 36, y: 457 },
					{ str: '50 credits from the Ann Arbor Campus', x: 75, y: 440 },
					{ str: '31.00', x: 545, y: 442 },
					{ str: 'CREDIT AND GPA REQUIREMENTS', x: 36, y: 410 },
					{ str: 'Not Complete: ENG Total Credits, and GPA requirements', x: 36, y: 397 },
					{ str: "128 req'd. See top of audit for CTP. [EE BSE]", x: 75, y: 380 },
					{ str: '103.00', x: 540, y: 382 }
				],
				rowBoxes: [
					{ yBottom: 553, yTop: 573, splitX: 314.5 },
					{ yBottom: 525, yTop: 553, splitX: 314.5 },
					{ yBottom: 495, yTop: 520, splitX: 314.5 },
					{ yBottom: 430, yTop: 452, splitX: 314.5 },
					{ yBottom: 370, yTop: 392, splitX: 314.5 }
				],
				icons: [
					// Legend icons
					{ name: 'img_p0_1', x: 355, y: 616, w: 9.7, h: 8.2 },
					{ name: 'img_p0_2', x: 425, y: 616, w: 8.2, h: 7.4 },
					{ name: 'img_p0_3', x: 508, y: 616, w: 10.3, h: 8.3 },
					// Row status icons
					{ name: 'img_p0_1', x: 58.6, y: 561, w: 9.7, h: 8.2 },
					{ name: 'img_p0_1', x: 58.6, y: 538, w: 9.7, h: 8.2 },
					{ name: 'img_p0_1', x: 58.6, y: 506, w: 9.7, h: 8.2 },
					{ name: 'img_p0_2', x: 58.7, y: 441, w: 9.6, h: 9.7 },
					{ name: 'img_p0_2', x: 58.7, y: 381, w: 9.6, h: 9.7 }
				]
			},
			{
				pageNumber: 2,
				width: 612,
				height: 792,
				items: [
					{ str: 'Degree Audit Checklist Report', x: 241, y: 731 },
					{ str: 'CTP : 72.00 In Progress: 31.00 GPA : 0.000', x: 217, y: 699 },
					{ str: 'ELECTRICAL ENGINEERING MAJOR REQUIREMENTS', x: 36, y: 669 },
					{
						str: 'Not Complete: Upper Level Technical Electives - Minimum of 1 course from at least 2 categories:',
						x: 36,
						y: 655
					},
					{ str: 'Computers; Electromagnetics and Optics; Power', x: 36, y: 647 },
					{ str: 'Courses: 2.00 required, 1.00 completed/in-progress, 1.00 needed', x: 36, y: 639 },
					{ str: 'EECS 200', x: 75, y: 620 },
					{ str: 'WN 2027 EECS 200 Elec Eng Sys Des I 2.00 *', x: 317, y: 622 },
					{ str: 'EECS 215', x: 75, y: 595 },
					{
						str: 'The PES Requirement: Select one of the following: EECS 311, 312, 320, 414 or 418.',
						x: 75,
						y: 565
					},
					{ str: 'ELECTRICAL ENGINEERING RESIDENCY, GPA REQUIREMENTS', x: 36, y: 525 },
					{ str: 'Not Complete: Electrical Engineering Residency and GPA requirements', x: 36, y: 512 },
					{ str: '30 units 300 or higher technical courses taken at UM-AA while enrolled in CoE', x: 75, y: 495 },
					{ str: '10.00', x: 545, y: 497 },
					{ str: 'Page 2 of 3', x: 538, y: 38 }
				],
				rowBoxes: [
					{ yBottom: 612, yTop: 634, splitX: 314.5 },
					{ yBottom: 586, yTop: 612, splitX: 314.5 },
					{ yBottom: 552, yTop: 586, splitX: 314.5 },
					{ yBottom: 485, yTop: 508, splitX: 314.5 }
				],
				icons: [
					// Renamed XObject IDs on page 2 — must resolve via learned/known dimensions
					{ name: 'g_d0_img_p1_1', x: 57.6, y: 621, w: 11.9, h: 9.7 }, // in_progress
					{ name: 'g_d0_img_p1_2', x: 58.7, y: 596, w: 9.6, h: 9.7 }, // not_complete
					{ name: 'g_d0_img_p1_2', x: 58.7, y: 566, w: 9.6, h: 9.7 }, // not_complete
					{ name: 'g_d0_img_p1_2', x: 58.7, y: 496, w: 9.6, h: 9.7 } // not_complete
				]
			},
			{
				pageNumber: 3,
				width: 612,
				height: 792,
				items: [
					{ str: 'Degree Audit Checklist Report', x: 241, y: 731 },
					{ str: 'CTP : 72.00 In Progress: 31.00 GPA : 0.000', x: 217, y: 699 },
					{ str: 'General Electives (minimum 11 credits)', x: 73, y: 630 },
					{ str: '25.00', x: 545, y: 675 },
					{ str: 'FA 2026 EECS 401X Departmental 4.00 T', x: 317, y: 660 },
					{ str: 'FA 2026 ECE 598 Special Topics 4.00 *', x: 317, y: 645 },
					{ str: '(Resonant MEMS)', x: 426, y: 635 },
					{
						str: 'Not Used for Graduation Requirement, Withdrawals, Failures, Incompletes, Not for Credit',
						x: 73,
						y: 560
					},
					{ str: 'FA 2026 ECON 101 Prin Econ I 4.00 W', x: 317, y: 562 },
					{ str: 'Page 3 of 3', x: 538, y: 38 }
				],
				rowBoxes: [
					{ yBottom: 590, yTop: 685, splitX: 314.5 },
					{ yBottom: 545, yTop: 590, splitX: 314.5 }
				],
				icons: []
			}
		];

		const res = parseUmichDegreeAuditPages(pages);
		assert.equal(res.documentType, 'degree_audit');
		assert.equal(res.detectedProgram, 'ee');
		assert.equal(res.detectedProgramLabel, 'B.S.E. Electrical Engineering');

		// Directed & FYWR & exam equivalencies mapped cleanly without duplicates
		assert.deepEqual(res.completed, ['ENGR 100', 'ENGR 101', 'MATH 115']);
		assert.deepEqual(res.inProgress, ['ECE 598', 'EECS 200']);
		assert.ok(res.mappedEquivalents.some((m) => m.from === 'ENGLISH 125' && m.to === 'ENGR 100'));
		assert.ok(res.mappedEquivalents.some((m) => m.from === 'EECS 101X' && m.to === 'ENGR 101'));
		assert.ok(res.mappedEquivalents.some((m) => m.from === 'MATH 120' && m.to === 'MATH 115'));

		// Withdrawn course in Not Used row & unmapped EECS 401X must NOT enter completed/inProgress
		assert.ok(!res.completed.includes('ECON 101'));
		assert.ok(!res.completed.includes('EECS 401X'));
		assert.ok(res.ignored.some((i) => i.code === 'ECON 101' && i.grade === 'W'));
		assert.ok(res.ignored.some((i) => i.code === 'EECS 401X'));

		const audit = res.degreeAudit!;
		assert.equal(audit.ctp, 72);
		assert.equal(audit.inProgressCredits, 31);
		assert.equal(audit.gpa, 0);
		assert.equal(audit.residencyCredits, 31);
		assert.equal(audit.residencyRequired, 50);
		assert.equal(audit.totalCountedCredits, 103);
		assert.equal(audit.totalRequiredCredits, 128);
		assert.equal(audit.upperTechResidencyCredits, 10);
		assert.equal(audit.upperTechResidencyRequired, 30);
		assert.equal(audit.expectedGradTerm, 'Winter 2028');
		assert.deepEqual(audit.inProgressByTerm, {
			'FA 2026': ['ECE 598'],
			'WN 2027': ['EECS 200']
		});

		// Verify wrapped multi-line group header & page-3 General Electives section split
		const majorSec = audit.sections.find((s) => s.title.includes('ELECTRICAL ENGINEERING MAJOR'));
		assert.ok(majorSec);
		assert.ok(majorSec.groups[0].title.includes('Electromagnetics and Optics; Power'));
		assert.ok(majorSec.groups[0].metaLine?.includes('2.00 required'));
		assert.equal(majorSec.groups[0].rows[0].status, 'in_progress');
		assert.equal(majorSec.groups[0].rows[1].status, 'not_complete');

		const genSec = audit.sections.find((s) => s.title === 'GENERAL ELECTIVES');
		assert.ok(genSec, 'Page 3 General Electives should become its own section');
		const ece598 = genSec.groups[0].rows[0].courses.find((c) => c.code === 'ECE 598');
		assert.equal(ece598?.subtitle, 'Resonant MEMS');
		assert.equal(genSec.groups[0].rows[1].isNotUsedRow, true);

		// Remaining catalog courses from not_complete rows
		assert.deepEqual(getRemainingAuditCourses(audit), [
			'EECS 215',
			'EECS 311',
			'EECS 312',
			'EECS 320',
			'EECS 414',
			'EECS 418'
		]);
		assert.deepEqual(getRemainingAuditCourses(audit, undefined, new Set(['EECS 215'])), [
			'EECS 311',
			'EECS 312',
			'EECS 320',
			'EECS 414',
			'EECS 418'
		]);
	});

	it('parses CE audit with multi-line topic subtitle, page-spanning GPA row, split credits, and Major GPA', () => {
		const pages: PdfPageLayoutData[] = [
			{
				pageNumber: 1,
				width: 612,
				height: 792,
				items: [
					{ str: 'Degree Audit Checklist Report', x: 241, y: 731 },
					{ str: 'For: Jordan Lee Generated On: 12/06/2026', x: 208, y: 720 },
					{ str: 'UMID: 99999999 Uniqname: JLEE', x: 219, y: 710 },
					{ str: 'CTP : 56.00 In Progress: 36.00 GPA : 3.347', x: 217, y: 699 },
					{ str: 'Program', x: 109, y: 648 },
					{ str: 'Requirement Term', x: 239, y: 648 },
					{ str: 'Expected Grad Term', x: 331, y: 648 },
					{ str: 'Engineering UG Degree Program', x: 109, y: 640 },
					{ str: 'Fall 2025', x: 239, y: 640 },
					{ str: 'Winter 2029', x: 343, y: 640 },
					{ str: 'Computer Engineering BSE', x: 121, y: 633 },
					{ str: 'Fall 2025', x: 239, y: 633 },
					{ str: '- Complete', x: 365, y: 616 },
					{ str: '- Not Complete', x: 433, y: 616 },
					{ str: '- In Progress', x: 519, y: 616 },
					{ str: 'COMMON REQUIREMENTS', x: 36, y: 597 },
					{ str: 'Complete: FYWR & ENGR 101', x: 36, y: 580 },
					{ str: 'ENGR 100 or FYWR course. C or better.', x: 75, y: 558 },
					{ str: 'WN 2026 ENGR 100 Intr Engineering 4.00 A', x: 317, y: 568 },
					{ str: '(Solar Energy SelfPwr', x: 426, y: 558 },
					{ str: 'Wireless)', x: 426, y: 549 },
					{ str: 'INTELLECTUAL BREADTH', x: 36, y: 520 },
					{ str: 'Complete: Intellectual Breadth', x: 36, y: 505 },
					{ str: '16 Credits Required', x: 75, y: 485 },
					{ str: 'WN 2026 ASIANLAN 102 1st Yr Chinese II 4.00 A', x: 317, y: 487 },
					{ str: 'CREDIT AND GPA REQUIREMENTS', x: 36, y: 450 },
					{ str: 'Not Complete: ENG Total Credits, and GPA requirements', x: 36, y: 437 },
					// Note UMich template typo "[CS BSE]" — program must still resolve to 'ce'!
					{ str: "128 req'd. See top of audit for sum of completed CTP. [CS BSE]", x: 75, y: 420 },
					{ str: '92.00', x: 545, y: 422 }
				],
				rowBoxes: [
					{ yBottom: 545, yTop: 576, splitX: 314.5 },
					{ yBottom: 472, yTop: 498, splitX: 314.5 },
					{ yBottom: 410, yTop: 432, splitX: 314.5 }
				],
				icons: [
					{ name: 'img_p0_1', x: 355, y: 616, w: 9.7, h: 8.2 },
					{ name: 'img_p0_2', x: 425, y: 616, w: 8.2, h: 7.4 },
					{ name: 'img_p0_3', x: 508, y: 616, w: 10.3, h: 8.3 },
					{ name: 'img_p0_1', x: 58.6, y: 562, w: 9.7, h: 8.2 },
					{ name: 'img_p0_1', x: 58.6, y: 486, w: 9.7, h: 8.2 },
					{ name: 'img_p0_2', x: 58.7, y: 421, w: 9.6, h: 9.7 }
				]
			},
			{
				pageNumber: 2,
				width: 612,
				height: 792,
				items: [
					{ str: 'Degree Audit Checklist Report', x: 241, y: 731 },
					{ str: 'CTP : 56.00 In Progress: 36.00 GPA : 3.347', x: 217, y: 699 },
					// Continuation row from Page 1's CREDIT AND GPA REQUIREMENTS
					{ str: 'Cumulative GPA of 2.00 or higher', x: 75, y: 671 },
					{ str: '3.347', x: 545, y: 675 },
					{ str: 'COMPUTER ENGINEERING MAJOR REQUIREMENTS', x: 36, y: 647 },
					{ str: 'Not Complete: Core Electives', x: 36, y: 634 },
					{ str: 'Core Electives: Select two courses - EECS 281, 351, 312, 373', x: 75, y: 615 },
					{ str: 'WN 2027 EECS 281 Data Struct&Algor 4.00 *', x: 317, y: 618 },
					{ str: 'Not Complete: Computer Engineering Major Requirements', x: 36, y: 590 },
					{ str: 'Flexible Technical Electives: Select seven credits', x: 75, y: 565 },
					{ str: '4.00', x: 549, y: 576 },
					{ str: 'FA 2026 EECS 498 Special Topics 3.00 *', x: 317, y: 568 },
					{ str: '(Quantum Photonics)', x: 426, y: 558 },
					{ str: 'COMPUTER ENGINEERING RESIDENCY, GPA REQUIREMENTS', x: 36, y: 520 },
					{ str: 'Not Complete: Computer Engineering Residency and GPA requirements', x: 36, y: 507 },
					{ str: 'Major GPA. See your departmental advisor.', x: 75, y: 485 },
					{ str: '3.300', x: 545, y: 487 },
					{ str: 'Complete: General Electives and Courses Not Used for Graduation', x: 36, y: 455 },
					{ str: 'General Electives (minimum 13 credits)', x: 73, y: 430 },
					{ str: '6.00', x: 549, y: 444 },
					{ str: 'FA 2025 STATS 180 AP Statistics 3.00 T', x: 317, y: 435 },
					{ str: 'WN 2026 ASIANLAN 102 1st Yr Chinese II 1.00 A', x: 317, y: 424 }
				],
				rowBoxes: [
					{ yBottom: 664, yTop: 686, splitX: 314.5 },
					{ yBottom: 604, yTop: 628, splitX: 314.5 },
					{ yBottom: 550, yTop: 582, splitX: 314.5 },
					{ yBottom: 472, yTop: 500, splitX: 314.5 },
					{ yBottom: 416, yTop: 450, splitX: 314.5 }
				],
				icons: [
					{ name: 'g_d0_img_p1_1', x: 57.6, y: 673, w: 11.9, h: 9.7 },
					{ name: 'g_d0_img_p1_3', x: 58.7, y: 616, w: 9.6, h: 9.7 },
					{ name: 'g_d0_img_p1_3', x: 58.7, y: 566, w: 9.6, h: 9.7 },
					{ name: 'g_d0_img_p1_1', x: 57.6, y: 486, w: 11.9, h: 9.7 }
				]
			}
		];

		const res = parseUmichDegreeAuditPages(pages);
		assert.equal(res.detectedProgram, 'ce');
		assert.deepEqual(res.completed, ['ASIANLAN 102', 'ENGR 100', 'STATS 250']);
		assert.deepEqual(res.inProgress, ['EECS 281', 'EECS 498']);
		assert.ok(res.mappedEquivalents.some((m) => m.from === 'STATS 180' && m.to === 'STATS 250'));

		const audit = res.degreeAudit!;
		assert.equal(audit.gpa, 3.347);
		assert.equal(audit.majorGpa, 3.3);
		assert.deepEqual(Object.keys(audit.inProgressByTerm), ['FA 2026', 'WN 2027']);

		const engr100 = audit.sections[0].groups[0].rows[0].courses[0];
		assert.equal(engr100.subtitle, 'Solar Energy SelfPwr Wireless');

		const creditSec = audit.sections.find((s) => s.title === 'CREDIT AND GPA REQUIREMENTS');
		assert.ok(creditSec);
		assert.equal(
			creditSec.groups[0].rows.length,
			2,
			'Page 2 Cumulative GPA row should attach to Page 1 CREDIT AND GPA REQUIREMENTS group'
		);
		assert.equal(creditSec.groups[0].rows[1].valueText, '3.347');
	});

	it('extracts table row boxes and status icons from PDF operator lists', () => {
		const OPS: PdfOpsConstants = {
			save: 10,
			restore: 11,
			transform: 12,
			paintImageXObject: 85,
			paintInlineImageXObject: 86,
			constructPath: 91,
			fill: 22
		};
		const ops = {
			fnArray: [
				OPS.save,
				OPS.transform,
				OPS.paintImageXObject,
				OPS.restore,
				OPS.constructPath,
				OPS.constructPath
			],
			argsArray: [
				[],
				[9.7, 0, 0, 8.2, 58.6, 561.7],
				['img_p0_1', 20, 20],
				[],
				[OPS.fill, [], [314.2, 553.0, 314.7, 573.1]],
				[OPS.fill, [], [53.2, 553.0, 566.7, 553.5]]
			]
		};

		const geom = extractAuditGeometryFromOperatorList(ops, OPS);
		assert.equal(geom.icons.length, 1);
		assert.equal(geom.icons[0].name, 'img_p0_1');
		assert.equal(geom.rowBoxes.length, 1);
		assert.equal(geom.rowBoxes[0].yBottom, 553.0);
		assert.equal(geom.rowBoxes[0].yTop, 573.1);
	});

	it('falls back cleanly to plain-text parsing when uploading a copy-pasted audit .txt file', () => {
		const lines = [
			'Degree Audit Checklist Report',
			'For: Taylor Kim Generated On: 12/06/2026',
			'UMID: 11112222 Uniqname: TKIM',
			'CTP: 40.00 In Progress: 16.00 GPA: 3.750',
			'Program Requirement Term Expected Grad Term Degree Checkout Status',
			'Engineering UG Degree Program Fall 2025 Winter 2029',
			'Computer Engineering BSE Fall 2025',
			'- Complete - Not Complete - In Progress',
			'COMMON REQUIREMENTS',
			'Complete: Mathematics for Computer Engineering',
			'MATH 115. C or better. FA 2025 MATH 120 Exam Calc Credit I 4.00 T',
			'MATH 216. C or better. WN 2027 MATH 216 Intro Diff Equat 4.00 *',
			'COMPUTER ENGINEERING MAJOR REQUIREMENTS',
			'Not Complete: Core Electives',
			'Core Electives: Select two courses - EECS 281, 351, 312, 373 WN 2027 EECS 281 Data Struct&Algor 4.00 *'
		];

		const res = parseUmichDegreeAuditText(lines);
		assert.equal(res.documentType, 'degree_audit');
		assert.equal(res.detectedProgram, 'ce');
		assert.deepEqual(res.completed, ['MATH 115']);
		assert.deepEqual(res.inProgress, ['EECS 281', 'MATH 216']);
		assert.equal(res.degreeAudit?.ctp, 40);
		assert.equal(res.degreeAudit?.gpa, 3.75);
	});
});
