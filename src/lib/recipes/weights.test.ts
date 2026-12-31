import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isCut, weightOf } from './weights.ts';

/** How much of a cup, what it weighs there, and what it's called here. */
type Row = [share: number, grams: number, name: string];
const TBSP = 1 / 16;
const TSP = 1 / 48;

// As they stand in the two lists.
const KING_ARTHUR: Row[] = [
	[1, 120, 'all-purpose flour'], [1, 198, 'granulated sugar'], [1, 213, 'packed brown sugar'], [1 / 2, 113, 'unsalted butter'], [TBSP, 21, 'honey'], [1 / 2, 42, 'unsweetened cocoa powder'],
	[1, 89, 'old-fashioned rolled oats'], [1, 96, 'almond flour'], [1, 113, 'confectioners’ sugar'], [1, 170, 'semisweet chocolate chips'], [TSP, 4, 'baking powder'], [2.25 * TSP, 7, 'instant yeast'],
	[1 / 2, 50, 'grated Parmesan'], [1, 163, 'semolina']
];
const USDA: Row[] = [
	[1, 244, 'whole milk'], [1, 216, 'olive oil'], [1, 237, 'water'], [1, 185, 'long-grain white rice'], [1, 160, 'chopped onion'], [1, 246, 'ricotta'], [1, 245, 'plain yogurt'], [1, 255, 'soy sauce'],
	[1, 30, 'fresh spinach'], [1, 128, 'chopped carrots'], [TSP, 6, 'salt'], [1, 315, 'maple syrup']
];

test('weights are what King Arthur Baking and USDA have', () => {
	for (const [share, grams, name] of [...KING_ARTHUR, ...USDA]) {
		const cup = weightOf(name)?.cup ?? 0;
		// A spoon in those lists is rounded to a gram.
		const off = Math.abs(cup * share - grams);
		assert.ok(off <= Math.max(0.5, grams * 0.02), `${name}: ${grams} g there, ${(cup * share).toFixed(1)} g here`);
	}
});

test('one thing by all its names', () => {
	const same = (...names: string[]) => assert.equal(new Set(names.map((n) => weightOf(n)?.cup)).size, 1, `${names.join(' / ')}: ${names.map((n) => weightOf(n)?.cup)}`);
	same('caster sugar', 'superfine sugar');
	same('powdered sugar', 'icing sugar', 'confectioners sugar, sifted');
	same('cornstarch', 'cornflour', 'corn starch');
	same('all-purpose flour', 'plain flour', 'flour, plus more for dusting', 'AP flour');
	same('heavy cream', 'heavy whipping cream', 'cold heavy cream');
	same('scallions, thinly sliced', 'sliced green onions', 'sliced spring onions');
	same('carrots, peeled and grated', 'grated carrots', 'shredded carrot');
	same('unsalted butter, softened', 'butter', 'butter at room temperature');
	same('extra-virgin olive oil', 'olive oil');
});

test('nothing is made up', () => {
	for (const name of ['love', 'cassava flour', 'apple butter', 'packed basil leaves', 'goat cheese', 'sun-dried tomatoes', '', 'butter or olive oil', 'walnuts or raisins']) assert.ok(!weightOf(name)?.cup, `${name}: ${weightOf(name)?.cup}`);
	// Both weigh the same, so it doesn't matter which one it is.
	assert.ok(weightOf('chicken or vegetable broth')?.cup);
	assert.ok(weightOf('walnuts or pecans')?.cup);
});

test('what goes in a jug, on a scale, or on a spoon', () => {
	const kinds = Object.fromEntries(['milk', 'lemon juice', 'sugar', 'rice', 'potatoes', 'cheddar', 'salt', 'baking soda', 'cinnamon'].map((n) => [n, weightOf(n)?.kind]));
	assert.deepEqual(kinds, { milk: 'pour', 'lemon juice': 'pour', sugar: 'scoop', rice: 'scoop', potatoes: 'whole', cheddar: 'whole', salt: 'spoon', 'baking soda': 'spoon', cinnamon: 'spoon' });
	assert.deepEqual(['carrots, grated', 'grated carrots', 'carrots'].map(isCut), [true, true, false]);
});
