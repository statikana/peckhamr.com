import assert from 'node:assert/strict';
import test from 'node:test';
import { parseTable } from '../table.ts';
import { around, day, show, ticks } from './axis.ts';
import { columnsOf, dateIn, errorOf, fits, guess } from './columns.ts';
import { binsFor, place, plotOf, thinLine, thinPoints } from './series.ts';

const read = (csv: string) => columnsOf(parseTable(csv, 'a.csv'));
const plot = (csv: string, change = {}) => {
	const columns = read(csv);
	return plotOf(columns, { ...guess(columns), ...change }, (n) => show(n));
};
const nums = (a: ArrayLike<number> | null) => a && Array.from(a, (n) => (Number.isNaN(n) ? null : n));

/** Two branches, four modes, two outcomes, over alpha. */
const sweep = ['alpha,branch,mode_num,symbol,outcome,count,design'];
for (const alpha of [0.1, 0.2, 0.3, 0.4, 0.5, 0.6]) for (const branch of ['a', 'b']) for (const mode of [0, 1, 2, 3]) for (const outcome of [0, 1]) sweep.push([alpha, branch, mode, 'X', outcome, Math.round(1000 * alpha) + mode + outcome, 'plain'].join());

test('it opens on something sensible', () => {
	const of = (csv: string) => (({ x, y, color, kind }) => [x, y.join(), color, kind].join(' | '))(guess(read(csv)));
	assert.equal(of(sweep.join('\n')), 'alpha | count | branch | auto');
	assert.equal(of('mode_num,p\n0,0.5\n1,0.2\n2,0.1\n3,0.05'), 'mode_num | p |  | auto');
	assert.equal(of('day,visits,errors\n2026-01-01,5,1\n2026-01-02,7,0\n2026-01-03,9,2'), 'day | visits |  | auto');
	assert.equal(of('name,score\nAda,9\n"Peck, R",120\nBo,30'), 'name | score |  | auto');
	assert.equal(of('step,loss,loss_std\n1,3,0.1\n2,2,0.1\n3,1,0.1'), 'step | loss |  | auto');
	assert.equal(of('v\n3.5\n1.5\n9.5\n2'), ' | v |  | histogram');
	assert.equal(of('who,where\nAda,home\nBo,out\nCy,home'), 'who |  |  | auto');
	assert.equal(of('height,weight\n1.7,60\n1.6,71\n1.9,80\n1.75,62'), 'height | weight |  | auto');
	assert.equal(of('group,height,weight\na,1.7,60\nb,1.6,71\na,1.9,80\nb,1.75,62'), 'height | weight | group | auto');
	assert.deepEqual([guess(read('height,weight\n1.7,60\n1.6,71\n1.9,80\n1.75,62')).rows, guess(read(sweep.join('\n'))).rows], ['every', 'mean']);
	assert.equal(of('name,width,mass\nAda,1.7,60\nBo,1.6,71\nCy,1.9,80'), 'name | mass |  | auto');
});

test('numbers, dates and words, with gaps where there is nothing', () => {
	const [a, b, c, d] = read('a,b,c,b\n1,2026-03-01,x,1\nNaN,2026-03-02,y10,2\n,2026-03-04,y9,3\n"1,200",,,4');
	assert.deepEqual([a.kind, nums(a.values)], ['number', [1, null, null, 1200]]);
	assert.deepEqual([b.kind, b.steady], ['date', true]);
	assert.deepEqual([c.kind, c.levels, nums(c.values)], ['words', ['x', 'y9', 'y10'], [0, 2, 1, null]]);
	assert.equal(d.name, 'b (2)');
	assert.equal(dateIn('2026-03-01 12:30'), Date.UTC(2026, 2, 1, 12, 30));
	assert.equal(dateIn('2026-03-01T12:30:00+02:00'), Date.UTC(2026, 2, 1, 10, 30));
	assert.equal(dateIn('2026-13-01'), null);
	assert.equal(day(Date.UTC(2026, 2, 1)), 'Mar 1, 2026');
});

test('an error column belongs to its result, and to nothing else', () => {
	const of = (head: string, y: string) => errorOf(read(`${head}\n1,2,3\n2,3,4`), y)?.name;
	assert.equal(of('x,mean,std', 'mean'), 'std');
	assert.equal(of('mean_p,x,mean_p_err', 'mean_p'), 'mean_p_err');
	assert.equal(of('a,b,b_std', 'a'), undefined);
	assert.equal(of('mean,x,std', 'mean'), undefined);
	assert.deepEqual(nums(plot('t,p,p_err\n1,5,1\n2,6,\n3,7,2').series[0].error), [1, null, 2]);
	assert.equal(plot('t,p,p_err\n1,5,1\n1,6,1\n2,7,2\n3,8,1').series[0].error, null, 'no error for a mean of rows');
});

test('rows that share an x become one, in each way', () => {
	const csv = 'x,g,y\n1,a,2\n1,a,4\n2,a,\n3,a,9\n1,b,5\n2,b,6\n3,b,7';
	const line = (rows: string) => nums(plot(csv, { x: 'x', y: ['y'], color: 'g', rows }).series[0].y);
	assert.deepEqual(line('mean'), [3, null, 9]);
	assert.deepEqual([line('sum'), line('min'), line('max')], [[6, null, 9], [2, null, 9], [4, null, 9]]);
	assert.deepEqual(line('count'), [2, 1, 1]);
	assert.deepEqual(line('every'), [2, 4, null, 9]);
	const p = plot(csv, { x: 'x', y: ['y'], color: 'g' });
	assert.deepEqual([p.yName, p.series.map((s) => s.name), nums(p.series[0].of)], ['Mean of y', ['a', 'b'], [2, 0, 1]]);
	assert.deepEqual(plot(csv, { x: 'g', y: ['y'], color: '', kind: 'bars' }).bands, ['a', 'b']);
	assert.deepEqual(plot('a,b\n1,2\n2,3\n3,1', { y: ['a', 'b'], x: '' }).series.map((s) => s.name), ['a', 'b']);
});

test('what can’t be shown is said', () => {
	const log = plot('x,y\n1,-1\n2,10\n3,100', { logY: true });
	assert.deepEqual([nums(log.series[0].y), log.wrong], [[null, 10, 100], '']);
	assert.match(log.notes[0], /^1 point isn’t shown/);
	assert.match(plot('x,y\n1,-1\n2,0\n3,-5', { logY: true }).wrong, /above zero/);
	assert.match(plot('a,b\n1,\n2,\n3,').wrong + plot('x,y\n1,2\n2,3\n3,4', { kind: 'histogram', y: [] }).wrong, /histogram is of/);
	assert.match(plot('x,y\n' + Array.from({ length: 500 }, (_, i) => `${i},1`).join('\n'), { kind: 'bars' }).wrong, /500 different values/);
	assert.equal(plot('x,y\n1,2').wrong, '');
});

test('a histogram counts every value once', () => {
	const values = Array.from({ length: 1000 }, (_, i) => Math.sin(i) * 3);
	const p = plot(`v\n${values.join('\n')}`, { kind: 'histogram', y: ['v'], x: '' });
	assert.equal(p.series[0].y.reduce((a, b) => a + b), 1000);
	assert.ok(p.series[0].y.length >= 5 && p.series[0].y.length <= 65);
	assert.deepEqual(binsFor(Float64Array.of(0, 1, 1, 2, 6), true), { start: -0.5, width: 1, count: 7 });
	assert.equal(binsFor(Float64Array.of(5, 5, 5), true).count, 1);
	const log = plot('v\n1\n10\n100\n1000\n0', { kind: 'histogram', y: ['v'], x: '', logX: true });
	assert.equal(log.series[0].y.reduce((a, b) => a + b), 4);
	assert.match(log.notes[0], /^1 row isn’t/);
});

test('ticks are round and say no more than they must', () => {
	const said = (from: number, to: number, n: number, scale: Parameters<typeof ticks>[2] = 'linear') => ticks([from, to], n, scale).map((t) => t.text).join(' ');
	assert.equal(said(0, 1, 5), '0.0 0.2 0.4 0.6 0.8 1.0');
	assert.equal(said(-3, 13, 4), '0 5 10');
	assert.equal(said(-0.3, 0.3, 3), '−0.2 0.0 0.2');
	assert.equal(said(0, 40_000, 4), '0 10\u2009000 20\u2009000 30\u2009000 40\u2009000');
	assert.equal(said(2024, 2027, 3), '2024 2025 2026 2027');
	assert.equal(said(0, 3e7, 3), '0 1 × 10⁷ 2 × 10⁷ 3 × 10⁷');
	assert.equal(said(0, 3e-6, 3), '0 1 × 10⁻⁶ 2 × 10⁻⁶ 3 × 10⁻⁶');
	assert.equal(said(0.01, 1000, 6, 'log'), '10⁻² 10⁻¹ 10⁰ 10¹ 10² 10³');
	assert.equal(said(2, 30, 6, 'log'), '2 5 10 20');
	assert.equal(said(Date.UTC(2026, 0, 1), Date.UTC(2026, 0, 5), 4, 'date'), 'Jan 1 Jan 2 Jan 3 Jan 4 Jan 5');
	assert.equal(said(Date.UTC(2025, 10, 15), Date.UTC(2026, 2, 2), 4, 'date'), 'Dec 2025 2026 Feb Mar');
	assert.equal(said(5, 5, 4), '');
	assert.deepEqual([show(1234.5678), show(-12345), show(1.5e12), show(0.1 + 0.2), show(NaN)], ['1234.57', '−12\u2009345', '1.5 × 10¹²', '0.3', 'none']);
	assert.deepEqual([around(5, 5, 'linear')[0] < 5, around(1, 10, 'linear')[0], around(-4, -2, 'linear', true)[1]], [true, 0, 0]);
});

test('thinning keeps the peaks and the gaps', () => {
	const n = 100_000;
	const x = Float64Array.from({ length: n }, (_, i) => (i / n) * 300);
	const y = Float64Array.from({ length: n }, (_, i) => (i === 54_321 ? 999 : i === 70_000 ? NaN : i % 7));
	const line = thinLine(x, y);
	assert.ok(line.length < 300 * 8 + 20 && line.includes(999) && line.some(Number.isNaN));
	assert.ok(thinPoints(x, y, 300, 200).length / 2 <= 301 * 7);
	assert.deepEqual([place(Float64Array.of(1, 3, 5), 3), place(Float64Array.of(1, 3, 5), 9)], [1, 3]);
});

test('a kept choice is dropped when its columns are gone', () => {
	const c = guess(read(sweep.join('\n')));
	assert.equal(fits(read(sweep.join('\n')), c), c);
	assert.equal(fits(read('alpha,count\n1,2\n2,3'), c), null);
	assert.equal(fits(read(sweep.join('\n')), { ...c, kind: 'pie' as never }), null);
	assert.equal(fits(read('a\n1'), undefined), null);
});
