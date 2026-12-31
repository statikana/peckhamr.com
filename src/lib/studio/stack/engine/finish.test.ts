import test from 'node:test';
import assert from 'node:assert/strict';
import { markup } from '../actions/markup.ts';
import { byId } from '../actions/index.ts';
import { saveAs } from '../formats.ts';
import { newStep, type Step } from '../stack.ts';
import { finished, untouched } from './finish.ts';

test('a photo isn’t compressed again for a step that does nothing', () => {
	const empty = newStep(markup);
	const drawn: Step = { ...empty, values: { shapes: [{ id: 'a', kind: 'line' }] } };
	assert.equal(untouched([empty]), true);
	assert.equal(untouched([{ ...drawn, on: false }]), true);
	assert.equal(untouched([drawn]), false);
	// Nor is what a Convert wrote.
	const convert = newStep(byId.get('convert')!);
	const own = saveAs('jpg', { quality: 80 });
	assert.equal(finished([convert, empty], own).length, 2);
	assert.equal(finished([convert, drawn], own).length, 3);
});
