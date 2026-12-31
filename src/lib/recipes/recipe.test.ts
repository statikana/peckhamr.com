import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyRecipe, fileNameOf, formatRecipe, parseRecipe, servingsOf, withNotes, type KeptRecipe } from './recipe.ts';

const BARS: KeptRecipe = {
	...emptyRecipe(),
	title: 'Lemon bars',
	source: 'https://example.com/lemon-bars/?print=1&size=2',
	servings: '24 bars',
	prep: '15 min',
	cook: '1 h',
	total: '1 h 15 min',
	kept: '2026-12-31',
	ingredients: [
		{ title: 'For the crust', lines: ['1 cup (2 sticks) butter', '2 cups flour*'] },
		{ title: 'Filling', lines: ['4 eggs', '- odd one', '1. another', '5 * 3 * 2 of *these*', '[a](b) c'] }
	],
	steps: [{ title: '', lines: ['Mix. Don’t over_mix_.', '# Bake 20 min.'] }],
	notes: 'Less sugar.\n\n- and more lemon'
};

test('a kept recipe comes back as it was', () => {
	assert.deepEqual(parseRecipe(formatRecipe(BARS), 'Lemon bars.md'), BARS);
	// A name that a file can't have is in the file.
	const odd = { ...BARS, title: 'Mac "n" cheese: 50/50?' };
	assert.equal(fileNameOf(odd.title), 'Mac n cheese - 50 - 50.md');
	assert.deepEqual(parseRecipe(formatRecipe(odd), fileNameOf(odd.title)), odd);
	assert.deepEqual(['', '...', '/', 'a'.repeat(300)].map((t) => fileNameOf(t).length), [9, 9, 4, 123]);
	assert.match(formatRecipe(BARS), /^---\nsource: https:\/\/example\.com\/lemon-bars\/\?print=1&size=2\nservings: 24 bars\n.*\n---\n\n## Ingredients\n\n### For the crust\n\n- 1 cup \(2 sticks\) butter\n- 2 cups flour\*\n/s);
});

test('written by hand, in any way', () => {
	const read = (text: string) => {
		const { ingredients, steps, title, about, notes } = parseRecipe(text, 'My pancakes.md');
		return { ingredients: ingredients.map((p) => [p.title, ...p.lines]), steps: steps.map((p) => [p.title, ...p.lines]), title, about, notes };
	};
	assert.deepEqual(read('# Pancakes\n\nFrom my grandmother.\n\n- 2 cups flour\n- [ ] 2 eggs\n* 1 cup **whole** milk\nTopping:\n- butter\n\n1. Mix everything\n   until smooth.\n2) Fry.\n'), {
		ingredients: [['', '2 cups flour', '2 eggs', '1 cup whole milk'], ['Topping', 'butter']], steps: [['', 'Mix everything until smooth.', 'Fry.']], title: 'Pancakes', about: 'From my grandmother.', notes: ''
	});
	assert.deepEqual(read('## What you need\r\n2 cups flour\r\n2 eggs\r\n\r\n**For the sauce**\r\n1 cup milk\r\n\r\n## Method\r\nMix everything until\r\nsmooth.\r\n\r\nFry on *both* sides.\r\n### To serve\r\nEat.\r\n## Tips\r\nGood.\r\n### Cold\r\ntoo\r\n## Storage\r\nA week.\r\n'), {
		ingredients: [['', '2 cups flour', '2 eggs'], ['For the sauce', '1 cup milk']], steps: [['', 'Mix everything until smooth.', 'Fry on both sides.'], ['To serve', 'Eat.'], ['Storage', 'A week.']], title: 'My pancakes', about: '', notes: 'Good.\n### Cold\ntoo'
	});
	assert.deepEqual(read(''), { ingredients: [], steps: [], title: 'My pancakes', about: '', notes: '' });
	assert.deepEqual(read('Just an idea: soup.').about, 'Just an idea: soup.');
});

test('properties by other names, and an address that isn’t one', () => {
	const p = parseRecipe('---\nurl: "https://example.com/x"\nyield: 4 to 6\nprep_time: 5 min\nTotal Time: 1 h\ndate: 2026-01-02T10:00\ntags:\n  - soup\n---\n## Ingredients\n- 1 leek\n');
	assert.deepEqual([p.source, p.servings, p.prep, p.total, p.kept], ['https://example.com/x', '4 to 6', '5 min', '1 h', '2026-01-02']);
	assert.equal(parseRecipe('---\nsource: javascript:alert(1)\n---\n').source, '');
});

test('new notes, and every other byte as it was', () => {
	const file = '---\nrating: 5\n---\n\n#  Soup\n\n##   Ingredients\n* 1 leek\n\n\n## Notes\n\nold\n\n## Storage\n\nA week.\n';
	assert.equal(withNotes(file, ' new\n\nones '), file.replace('old', 'new\n\nones'));
	assert.equal(withNotes(withNotes(file, ''), 'old'), file);
	assert.equal(withNotes('## Steps\n\n1. Eat.', 'Nice'), '## Steps\n\n1. Eat.\n\n## Notes\n\nNice\n');
	assert.equal(withNotes('## Steps\n\n1. Eat.', ''), '## Steps\n\n1. Eat.');
	const kept = formatRecipe(BARS);
	assert.equal(parseRecipe(withNotes(kept, 'x')).notes, 'x');
	assert.equal(withNotes(kept, BARS.notes), kept);
});

test('how many it’s for', () => {
	for (const [said, n, what] of [
		['4', 4, ''], ['4 servings', 4, ''], ['Serves 4-6 people', 4, ''], ['Makes 24 (2-inch) cookies', 24, 'cookies'], ['8 servings (1 cup each)', 8, ''], ['one 9-inch pie', 1, '9-inch pie'], ['about 2 dozen', 2, 'dozen'], ['Yield: 1½ loaves', 1.5, 'loaves'], ['Makes 16', 16, 'pieces'], ['48 (4 dozen cookies)', 48, ''], ['3 - 4', 3, '']
	] as const)
		assert.deepEqual(servingsOf(said), { n, what }, said);
	for (const said of ['', 'a crowd'.slice(2), '0', 'many']) assert.equal(servingsOf(said), null, said);
});
