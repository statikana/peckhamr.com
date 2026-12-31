import test from 'node:test';
import assert from 'node:assert/strict';
import { readSteps } from '../stack.ts';
import { byId } from '../actions/index.ts';
import { between, broken, cleanShapes, counted, fewer, handlesOf, moved, pulled, smooth, straight, thickness, topAt, touches, type Measure, type Shape } from './shapes.ts';

const picture = { w: 1000, h: 500 };
/** Half as wide as high, every letter. */
const measure: Measure = (text) => ({ w: Math.max(...text.split('\n').map((l) => l.length)) / 2, h: text.split('\n').length * 1.2 });
const look = { color: '#e5342b', size: 1 };
const dot = (n: number, x = 0.5): Shape => ({ kind: 'dot', x, y: 0.5, n, ...look });
const box: Shape = { kind: 'box', x: 0.2, y: 0.2, w: 0.4, h: 0.4, ...look };

test('a list from a link is made usable, and what isn’t a mark is left out', () => {
	const from = { v: 1, steps: [{ do: 'markup', on: true, values: { shapes: [
		{ kind: 'arrow', from: { x: 0.1, y: 0.1 }, to: { x: 99, y: 0.5 }, color: 'url(evil)', size: 1e9 },
		{ kind: 'arrow', from: { x: 0.1, y: 0.1 } },
		{ kind: 'box', x: 0.1, y: 0.1, w: -1, h: 0.2 },
		{ kind: 'cover', x: 0, y: 0, w: 0.5, h: 0.5, way: 'nothing' },
		{ kind: 'pen', points: [0.1, 0.2, 'x', 0.3] },
		{ kind: 'pen', points: [0.1, 0.2, 0.3] },
		{ kind: 'text', x: 0.1, y: 0.1, text: '  \n' },
		{ kind: 'text', x: 0.1, y: 0.1, text: 'a\r\nb' },
		{ kind: '__proto__' }, null, 7
	] } }] };
	const shapes = readSteps(from, byId)![0].values.shapes as Shape[];
	assert.deepEqual(shapes.map((s) => s.kind), ['arrow', 'cover', 'text']);
	assert.deepEqual(shapes[0], { kind: 'arrow', from: { x: 0.1, y: 0.1 }, to: { x: 2, y: 0.5 }, color: '#e5342b', size: 12 });
	assert.equal(shapes[1].kind === 'cover' && shapes[1].way, 'solid');
	assert.equal(shapes[2].kind === 'text' && shapes[2].text, 'a\nb');
	assert.deepEqual(cleanShapes({ length: 3 }), []);
	assert.equal(cleanShapes(Array(9999).fill(dot(1))).length, 500);
});

test('numbers close the gap, and keep their order when one goes to the front', () => {
	const n = (all: Shape[]) => all.map((s) => (s.kind === 'dot' ? s.n : 0));
	assert.deepEqual(n(counted([dot(1), dot(3), box, dot(4)])), [1, 2, 0, 3]);
	assert.deepEqual(n(counted([dot(2), dot(3), dot(1)])), [2, 3, 1]);
	assert.deepEqual(n(counted([dot(1), dot(2), dot(Infinity)])), [1, 2, 3]);
	const same = [dot(1), box];
	assert.ok(counted(same).every((s, i) => s === same[i]), 'what stays the same is the same thing: that’s what isn’t drawn again');
});

test('a tap finds the line of a box, not its empty middle, and what’s in front first', () => {
	assert.ok(touches(box, { x: 0.2, y: 0.4 }, picture, 5, measure));
	assert.ok(!touches(box, { x: 0.4, y: 0.4 }, picture, 5, measure));
	assert.ok(touches({ ...box, kind: 'cover', way: 'solid' }, { x: 0.4, y: 0.4 }, picture, 5, measure));
	const oval: Shape = { ...box, kind: 'oval' } as Shape;
	assert.ok(touches(oval, { x: 0.4, y: 0.2 }, picture, 5, measure));
	assert.ok(!touches(oval, { x: 0.21, y: 0.21 }, picture, 5, measure));
	const line: Shape = { kind: 'line', from: { x: 0.1, y: 0.4 }, to: { x: 0.9, y: 0.4 }, ...look };
	assert.equal(topAt([box, line], { x: 0.2, y: 0.4 }, picture, 5, measure), 1);
	assert.equal(topAt([box, line], { x: 0.95, y: 0.9 }, picture, 5, measure), -1);
	assert.ok(touches({ kind: 'text', x: 0.1, y: 0.1, text: 'hello', ...look }, { x: 0.13, y: 0.13 }, picture, 0, measure));
});

test('what’s moved can’t get lost', () => {
	const far = moved(box, 5, -5, picture, measure);
	assert.deepEqual(far.kind === 'box' && [far.x + far.w / 2, far.y + far.h / 2], [1, 0]);
});

test('a handle dragged past the other side turns the box over', () => {
	const over = pulled(box, 'nw', { x: 0.8, y: 0.9 }, picture, false, measure);
	assert.deepEqual(over.kind === 'box' && [over.x, over.y, over.w, over.h], [0.6, 0.6, 0.2, 0.3]);
	const side = pulled(box, 'e', { x: 0.9, y: 0 }, picture, false, measure);
	assert.deepEqual(side.kind === 'box' && [side.x, side.y, side.w, side.h], [0.2, 0.2, 0.7, 0.4]);
	assert.equal(handlesOf(box, picture, 34, measure).length, 8);
	assert.equal(handlesOf(box, picture, 80, measure).length, 6);
});

test('with Shift a line is straight and a box even, in pixels and not in parts of the picture', () => {
	const end = straight({ x: 0, y: 0 }, { x: 0.3, y: 0.5 }, picture);
	assert.ok(Math.abs(end.x * picture.w - end.y * picture.h) < 1e-6);
	const even = between({ x: 0.5, y: 0.5 }, { x: 0.4, y: 0.1 }, picture, true);
	assert.ok(Math.abs(even.w * picture.w - even.h * picture.h) < 0.2);
	assert.ok(even.x < 0.5 && even.y < 0.5);
});

test('a stroke keeps its shape with far fewer points', () => {
	const points = Array.from({ length: 400 }, (_, i) => [i / 400, 0.5 + 0.2 * Math.sin(i / 40)]).flat();
	const few = fewer(smooth(points), picture, 1);
	assert.ok(few.length < 100, `${few.length / 2} points`);
	assert.deepEqual([few[0], few.at(-2)], [0, 0.9975]);
	for (let i = 0; i < points.length; i += 2) assert.ok(touches({ kind: 'pen', points: few, ...look, size: 0.2 }, { x: points[i], y: points[i + 1] }, picture, 1.5, measure));
	assert.deepEqual(fewer([0.5, 0.5], picture, 1).slice(0, 2), [0.5, 0.5]);
});

test('a line that’s too wide breaks at a space, and the cursor stays right', () => {
	const wide = (s: string) => s.length;
	assert.equal(broken('one two three', 8, wide), 'one two\nthree');
	assert.equal(broken('one two three four five', 8, wide), 'one two\nthree\nfour\nfive');
	assert.equal(broken('unbreakable', 5, wide), 'unbreakable');
	assert.equal(broken('kept\nas typed', 8, wide), 'kept\nas typed');
	assert.equal(broken('one two ', 7, wide).length, 'one two '.length);
});

test('thickness goes by the picture', () => {
	const at = (w: number, h: number) => thickness({ kind: 'arrow', size: 1 }, { w, h });
	assert.ok(Math.abs(at(4000, 3000) / at(2000, 1500) - 2) < 0.01);
	assert.equal(at(1000, 20_000), at(1000, 2200));
	assert.ok(at(20, 20) >= 1.5);
});
