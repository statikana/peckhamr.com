import test from 'node:test';
import assert from 'node:assert/strict';
import { byId } from './actions/index.ts';
import { keysOf, newStep, plain, readSteps } from './stack.ts';

const step = (id: string, values = {}) => newStep(byId.get(id)!, values);

test('a stack comes back from JSON as it was', () => {
	const steps = [step('rotate', { angle: -12.5, corners: 'cut' }), { ...step('blur'), on: false, area: { shape: 'box' as const, x: 0.1, y: 0.2, w: 0.3, h: 0.4, soft: 0.5, outside: true } }];
	const back = readSteps(JSON.parse(JSON.stringify(plain(steps))), byId)!;
	assert.deepEqual(plain(back), plain(steps));
	assert.notEqual(back[0].id, steps[0].id);
});

test('what a stranger wrote is made usable, or left out', () => {
	for (const no of [null, 1, 'x', [], {}, { v: 2, steps: [] }, { v: 1 }, { v: 1, steps: 'rotate' }]) assert.equal(readSteps(no, byId), null);
	const steps = readSteps({
		v: 1,
		steps: [
			null,
			'rotate',
			{ do: 'format the disk' },
			{ do: '__proto__' },
			{ do: 'rotate', values: { angle: 1e9, corners: '<img src=x onerror=alert(1)>', under: 'url(//evil.example)', more: 1 }, area: { x: 0 } },
			{ do: 'blur', values: { radius: 'NaN' }, on: 0, area: { shape: 'star', x: 7, y: -7, w: 0, h: 'a', soft: Infinity, outside: 'yes' } }
		]
	}, byId)!;
	assert.deepEqual(plain(steps).steps, [
		{ do: 'rotate', values: { angle: 180, corners: 'keep', under: 'none' }, on: true },
		{ do: 'blur', values: { radius: 4 }, on: true, area: { shape: 'oval', x: 0.99, y: 0, w: 0.01, h: 0.5, soft: 0.3, outside: false } }
	]);
	assert.equal(readSteps({ v: 1, steps: Array(500).fill({ do: 'blur' }) }, byId)!.length, 60);
});

test('a step has another name as soon as anything before it differs', () => {
	const [a, b] = [step('rotate'), step('blur')];
	const keys = keysOf('file', [a, b]);
	assert.equal(new Set(keys).size, 2);
	assert.deepEqual(keysOf('file', [{ ...a, id: 'another' }, b]), keys);
	const other = keysOf('file', [{ ...a, values: { ...a.values, angle: 1 } }, b]);
	assert.ok(other[0] !== keys[0] && other[1] !== keys[1]);
	assert.notEqual(keysOf('another file', [a, b])[1], keys[1]);
	// Off is as if it weren't there.
	const off = keysOf('file', [{ ...a, on: false }, b]);
	assert.deepEqual(off, ['file', keysOf('file', [b])[0]]);
});
