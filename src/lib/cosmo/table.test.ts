import test from 'node:test';
import assert from 'node:assert/strict';
import { numberIn, parseTable, sortRows } from './table.ts';

test('quotes, line breaks in a cell and Windows line ends', () => {
	const t = parseTable('\uFEFFname,says\r\n"Peck, R","a ""b""\nc"\r\nx,\r\n', 'a.csv');
	assert.deepEqual(t, { head: ['name', 'says'], rows: [['Peck, R', 'a "b"\nc'], ['x', '']], columns: 2 });
	assert.deepEqual(parseTable('a,b\n1,', 'a.csv').rows, [['1', '']]);
});

test('the separator is found, and tabs are for .tsv', () => {
	assert.deepEqual(parseTable('a;b\n1,5;2', 'a.csv').rows, [['1,5', '2']]);
	assert.deepEqual(parseTable('a, x\tb\n1\t2', 'a.tsv').head, ['a, x', 'b']);
});

test('a first row of numbers is data, not names', () => {
	assert.deepEqual(parseTable('1,2\n3,4', 'a.csv'), { head: null, rows: [['1', '2'], ['3', '4']], columns: 2 });
	assert.deepEqual(parseTable('country,1990\nNL,3', 'a.csv').head, ['country', '1990']);
});

test('half a row at the end of a cut file is left out', () => {
	assert.deepEqual(parseTable('a,b\n1,2\n3,"4', 'a.csv', true).rows, [['1', '2']]);
	assert.deepEqual(parseTable('', 'a.csv'), { head: null, rows: [], columns: 0 });
});

test('sorting: numbers by size, words after, empty last both ways', () => {
	const rows = [['10'], [''], ['b'], ['9'], ['$1,200']];
	assert.deepEqual(sortRows(rows, 0, false).flat(), ['9', '10', '$1,200', 'b', '']);
	assert.deepEqual(sortRows(rows, 0, true).flat(), ['b', '$1,200', '10', '9', '']);
	assert.deepEqual([numberIn('12%'), numberIn('-3.5e2'), numberIn('.5'), numberIn('2026-01-02'), numberIn('-'), numberIn('')], [12, -350, 0.5, null, null, null]);
});
