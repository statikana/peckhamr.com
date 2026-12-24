import test from 'node:test';
import assert from 'node:assert/strict';
import { makeResolver } from './links.ts';

test('wikilinks find their note', () => {
	const find = makeResolver([
		{ path: 'quantum/topics/Beam Splitters.md', course: 'quantum' },
		{ path: 'quantum/Crib Sheet.md', course: 'quantum' },
		{ path: 'physics/Crib Sheet.md', course: 'physics' }
	]);
	const from = 'quantum/notes/L1.md';
	assert.deepEqual(find('classes/physics/Crib Sheet', from), { path: 'physics/Crib Sheet.md', heading: '' });
	assert.deepEqual(find('Crib Sheet#Key Equations', from), { path: 'quantum/Crib Sheet.md', heading: 'Key Equations' });
	assert.equal(find('Crib Sheet', 'physics/a.md')!.path, 'physics/Crib Sheet.md');
	assert.equal(find('../topics/Beam Splitters.md', from)!.path, 'quantum/topics/Beam Splitters.md');
	assert.deepEqual(find('#Slide 3', from), { path: from, heading: 'Slide 3' });
	assert.equal(find('career/Resume', from), null);
	assert.equal(find('../../career/x', from), null);
});
