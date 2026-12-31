import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Cue } from '../../cosmo/transcript.ts';
import { openSqlite } from '../platform/sqlite.ts';
import type { CourseDate } from './dates.ts';
import { examKey, examTalk, hideMention, readNextTalk } from './examTalk.ts';
import { alike, checkMentions, linesOf, numbersIn, stretches, whichExam } from './examWords.ts';
import { courseOverview } from './overview.ts';

/** Made-up lectures, the way people talk. */
const lecture = (name: string): Cue[] =>
	readFileSync(new URL(`./fixtures/${name}.txt`, import.meta.url), 'utf8').trim().split('\n').map((l) => {
		const [, m, s, words] = /^(\d+):(\d\d) (.*)/.exec(l)!;
		return [Number(m) * 60 + Number(s), words];
	});
const heard = (...words: string[]) => stretches(linesOf(words.map((w, i) => [i * 20, w]))).length > 0;

test('only talk of an exam is worth the model’s time', () => {
	for (const s of ['so for the midterm uh bring a pen', 'the mid term is next week', 'will this be on the final', 'the final is cumulative', 'there’s a quiz on Friday', 'you’ll see that on the test, okay', 'that won’t be on it', 'one cheat sheet, both sides', 'I posted a study guide', 'do the practice problems', 'test two is harder']) assert.ok(heard(s), s);
	for (const s of ['the test statistic is a number', 'we test the hypothesis that p is a half', 'the final answer is seven', 'and that’s a final example before we stop', 'on the test set the error goes up', 'he examines the druids', 'the next test statistic', 'the final state is a superposition', 'the final and most important step', 'this example is on the axis']) assert.ok(!heard(s), s);
	const parts = stretches(linesOf(lecture('stats')));
	assert.deepEqual(parts.map((p) => p[0].at), [500], 'one part, without the test statistic at the start and the final example at the end');
	// A whole hour about it goes in parts.
	const long = stretches(linesOf(Array.from({ length: 360 }, (_, i) => [i * 10, 'and this is on the exam as well, so look at it'])));
	assert.ok(long.length > 6 && long.every((p) => p.at(-1)!.at - p[0].at < 480));
	assert.equal(long.flat().length, 360, 'nothing twice, nothing left out');
});

test('numbers, in digits and in words', () => {
	const n = (s: string, loose = false) => [...numbersIn(s, loose)].sort((a, b) => a - b);
	assert.deepEqual(n('fifty minutes and eight questions, chapters 1-6'), [1, 6, 8, 50]);
	assert.deepEqual(n('a hundred and twenty minutes, on the twenty-first'), [21, 120]);
	assert.deepEqual(n('at 1:30 on October 14th'), [1, 14, 30]);
	assert.deepEqual(n('a sheet, both sides, at one thirty', true).filter((x) => [1, 2, 30].includes(x)), [1, 2, 30]);
	assert.deepEqual(n('nothing at all'), []);
});

test('a remark is kept only if it was said there', () => {
	const [lines] = stretches(linesOf(lecture('stats')));
	const at = (words: string) => lines.findIndex((l) => l.text.includes(words)) + 1;
	const r = (line: number, said: string, about = 'form', exam = 'midterm') => ({ line, said, about, exam });
	const kept = (...remarks: unknown[]) => checkMentions({ remarks }, lines).map((m) => m.text);
	assert.deepEqual(
		checkMentions({ remarks: [r(at('fifty minutes'), 'It’s 50 minutes with 8 questions.')] }, lines).map(({ about, exam }) => [about, exam]),
		[['form', 'midterm']]
	);
	assert.deepEqual(kept(r(at('fifty minutes'), 'It lasts 75 minutes.')), [], 'another number');
	assert.deepEqual(kept(r(at('note card'), 'You can bring one handwritten note card.', 'bring')), ['You can bring one handwritten note card.']);
	assert.deepEqual(kept(r(at('note card'), 'You can bring your textbook and laptop.', 'bring')), [], 'made up');
	assert.deepEqual(kept(r(at('note card'), 'Bring the note card to Angell Hall.', 'bring')), [], 'a name nobody said');
	assert.deepEqual(kept(r(at('chapters one'), 'Chapters one through six.', 'not on it'), r(at('hypothesis tests are'), 'Hypothesis tests won’t be on it.', 'on it')), [], 'the label and the sentence disagree');
	assert.deepEqual(kept(r(at('hypothesis tests are'), 'Hypothesis tests are not on it.', 'not on it')), ['Hypothesis tests are not on it.']);
	assert.deepEqual(kept(r(at('back to the null'), 'The test rejects in the tail.', 'study'), r(at('note card'), 'Expect one of those.', 'on it')), [], 'the lecture itself, and nothing in particular');
	assert.deepEqual(kept(r(at('last year'), 'Last year the bootstrap was on it.', 'on it')), [], 'another year');
	assert.deepEqual(kept(r(at('calculator'), 'You can bring a real calculator.', 'bring'), r(at('calculator'), 'Bring a real calculator, not your phone.', 'bring')).length, 1, 'once');
	assert.deepEqual(kept(r(0, 'You can bring one note card.'), r(999, 'You can bring one note card.'), r(at('note card'), 'You can bring one note card.', 'party'), null, r(at('note card'), 'There is an exam.')), []);
	assert.deepEqual(checkMentions({ remarks: [r(at('note card'), 'You can bring one note card.', 'bring', 'midterm 3')] }, lines).map((m) => m.exam), [''], 'an exam nobody named');
	// From another lecture, as the small model gave them.
	const last = stretches(linesOf(lecture('algebra'))).at(-1)!;
	const given = [r(1, 'The final exam is cumulative.', 'form', 'final'), r(3, 'The final exam lasts one hundred and twenty minutes and no calculators are allowed.', 'form', 'final'), r(5, 'See you on Thursday.', 'when', ''), r(4, 'The lecturer once posted a review.', 'study', '')];
	assert.deepEqual(checkMentions({ remarks: given }, last).map((m) => [m.text, m.exam]), given.slice(0, 2).map((g) => [g.said, 'final']));
	assert.deepEqual([checkMentions(null, lines), checkMentions({ remarks: 'no' }, lines)], [[], []]);
	assert.ok(!alike('It covers chapters 1 to 4.', 'It covers chapters 1 to 5.'));
});

test('which exam it’s about', () => {
	const d = (day: string, title: string, kind: CourseDate['kind'] = 'exam') => ({ day, time: '', title, kind });
	const dates = [d('2026-09-18', 'Quiz 1', 'quiz'), d('2026-10-08', 'Midterm I'), d('2026-10-20', 'Quiz 2', 'quiz'), d('2026-11-12', 'Midterm II'), d('2026-12-01', 'Talks', 'project'), d('2026-12-15', 'Final Exam')];
	const which = (day: string, exam: string, of = dates) => whichExam({ day, exam }, of)?.title ?? null;
	assert.equal(which('2026-10-01', ''), 'Midterm I');
	assert.equal(which('2026-10-08', ''), 'Midterm II', 'the day itself is too late');
	assert.equal(which('2026-10-10', 'the exam'), 'Midterm II', 'a quiz isn’t called that');
	assert.equal(which('2026-10-10', 'quiz'), 'Quiz 2');
	assert.equal(which('2026-10-01', 'midterm two'), 'Midterm II');
	assert.equal(which('2026-10-01', 'the second midterm'), 'Midterm II');
	assert.equal(which('2026-10-01', 'final'), 'Final Exam');
	assert.equal(which('2026-11-20', 'midterm'), null);
	assert.equal(which('2026-11-20', ''), 'Final Exam');
	assert.equal(which('2025-10-01', ''), null, 'another year');
	assert.equal(which('', ''), null, 'a recording without a day');
	assert.equal(which('', 'midterm 1'), 'Midterm I');
	assert.equal(which('2026-10-01', 'exam 3'), null);
	assert.equal(which('2026-09-01', 'midterm 2', [d('2026-10-08', 'Fall midterm'), d('2026-11-12', 'Midterm before the break')]), 'Midterm before the break', 'by order, when they have no numbers');
	assert.equal(which('2026-10-01', 'final', []), null);
});

test('from the transcript to the exam, and out of sight for good', async (t) => {
	const site = openSqlite(':memory:', { migrate: ['drive'] });
	const index = openSqlite(':memory:', { migrate: ['index'] });
	t.after(() => (site.close(), index.close()));
	const dbs = { site, index };
	const courses = { stats: 'STATS 412 Probability' };
	await index.prepare("INSERT INTO notes (path, course, title, content, sha256, updated_at, doc_date) VALUES ('stats/a.md', 'stats', 'A', '', '', 0, '')").run();
	const put = async (id: string, name: string, cues: Cue[], at = 1) => {
		await site.prepare("INSERT OR REPLACE INTO drive_files (id, folder_id, owner_id, name, mime_type, r2_key, created_at, updated_at) VALUES (?, '', 'me', ?, 'video/mp4', ?, 1, 1)").bind(id, name, `cosmo:${id}`).run();
		await site.prepare("INSERT OR REPLACE INTO drive_file_text (file_id, owner_id, source, text, cues, updated_at) VALUES (?, 'me', 'transcript', '', ?, ?)").bind(id, JSON.stringify(cues), at).run();
	};
	await put('new', 'STATS 412 2026-10-01.mp4', lecture('stats'));
	await put('old', 'STATS 412 2026-09-24.mp4', [[2000, 'so the midterm will have eight questions, I think'], [2010, 'and bring a note card']]);
	await put('none', 'STATS 412 2026-09-22.mp4', [[1, 'the test statistic is a number']]);
	await put('trip', 'holiday.mp4', [[1, 'and then the exam was over']]);

	const asked: string[] = [];
	let say = (prompt: string): unknown => ({
		remarks: prompt.includes('October 1, 2026')
			? [{ line: 2, said: 'It’s 50 minutes with 8 questions.', about: 'form', exam: 'midterm' }, { line: 3, said: 'You can bring one handwritten note card.', about: 'bring', exam: '' }]
			: [{ line: 1, said: 'It will have eight questions.', about: 'form', exam: 'midterm' }]
	});
	const fetcher = (async (_: string, init: RequestInit) => {
		const said = (JSON.parse(String(init.body)) as { messages: Array<{ content: string }> }).messages[0].content;
		asked.push(said);
		const answer = say(said);
		return answer === null ? new Response('', { status: 503 }) : Response.json({ message: { content: typeof answer === 'string' ? answer : JSON.stringify(answer) } });
	}) as unknown as typeof fetch;
	const next = (free = true) => readNextTalk(dbs, courses, { now: 5, free: async () => free, fetcher });

	assert.deepEqual([await next(false), asked.length], [{ quiet: 0, read: null }, 0], 'someone else has the GPU');
	assert.deepEqual(await next(), { quiet: 0, read: { parts: 1, given: 2, kept: 2 } }, 'the newest lecture first');
	assert.match(asked[0], /STATS 412 Probability, given on Thursday, October 1, 2026/);
	assert.deepEqual(await next(), { quiet: 0, read: { parts: 1, given: 1, kept: 1 } });
	assert.deepEqual(await next(), { quiet: 1, read: null }, 'without the model');
	assert.deepEqual([await next(), asked.length], [{ quiet: 0, read: null }, 2], 'each once');

	let [talk] = (await examTalk(dbs, courses)).get('stats')!;
	assert.equal(talk.exam, null, 'no date yet');
	assert.deepEqual(talk.said.map((s) => [s.day, s.about]), [['2026-09-24', 'form'], ['2026-10-01', 'form'], ['2026-10-01', 'bring']]);
	assert.equal((await courseOverview(dbs, Date.UTC(2026, 9, 2))).courses.stats.about, 3);

	// The syllabus arrives.
	await site.prepare("INSERT INTO drive_files (id, folder_id, owner_id, name, mime_type, r2_key, created_at, updated_at) VALUES ('p', '', 'me', 'syllabus.pdf', 'application/pdf', 'cosmo:p', 1, 1)").run();
	await index.prepare("INSERT INTO indexed_files (file_id, stamp, passages, error, indexed_at) VALUES ('p', 'v', 1, '', 1)").run();
	await index.prepare("INSERT INTO course_dates (file_id, stamp, course, dates, read_at) VALUES ('p', 'v', 'stats', ?, 1)").bind(JSON.stringify([{ day: '2026-10-15', time: '', title: 'Midterm', kind: 'exam' }])).run();
	[talk] = (await examTalk(dbs, courses)).get('stats')!;
	assert.deepEqual([examKey(talk.exam), talk.said.length], ['2026-10-15 Midterm', 3]);
	const seen = async (day: number) => (({ next, over, about }) => [next[0]?.said, over[0]?.said, about])((await courseOverview(dbs, Date.UTC(2026, 9, day, 16))).courses.stats);
	assert.deepEqual([await seen(15), await seen(16)], [[3, undefined, 0], [undefined, 3, 0]]);

	// One is wrong. It stays away, also when the recording is read again and it comes back a bit different.
	const { file, at, text: said } = talk.said[1];
	await hideMention(site, { file, at, said, hidden: true }, 9);
	await hideMention(site, { file, at, said, hidden: true }, 9);
	assert.deepEqual(await seen(15), [2, undefined, 0]);
	await put('new', 'STATS 412 2026-10-01.mp4', lecture('stats'), 2);
	say = () => null;
	assert.deepEqual(await next(), { quiet: 0, read: null }, 'the model is away');
	assert.deepEqual(await seen(15), [2, undefined, 0], 'what was known stays');
	say = () => ({ remarks: [{ line: 1, said: 'It has 8 questions in 50 minutes.', about: 'form', exam: '' }] });
	assert.deepEqual((await next()).read, { parts: 1, given: 1, kept: 1 });
	assert.deepEqual(await seen(15), [1, undefined, 0]);
	await hideMention(site, { file, at, said, hidden: false }, 9);
	assert.deepEqual(await seen(15), [2, undefined, 0]);

	await site.prepare("UPDATE drive_files SET trashed_at = 1 WHERE id = 'new'").run();
	say = () => '{"remarks": [{"li';
	await put('old', 'STATS 412 2026-09-24.mp4', lecture('algebra'), 3);
	assert.equal((await next()).read?.kept, 0, 'an answer that broke off is no answer');
	assert.equal((await index.prepare('SELECT COUNT(*) AS n FROM exam_mentions').first<{ n: number }>())!.n, 2, 'one that’s gone takes its remarks along');
});
