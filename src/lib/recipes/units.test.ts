import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fraction, numberAt } from './numbers.ts';
import { cupsAndSpoons, G, grams, milliliters, ML, ounces, say, sticks, STICK_G, unitAt, type Term } from './units.ts';

test('numbers as cooks write them', () => {
	const read = (text: string) => numberAt(text, 0)?.value;
	for (const [text, value] of [
		['1/2', 0.5], ['½', 0.5], ['1 1/2', 1.5], ['1½', 1.5], ['1 ½', 1.5], ['1-1/2', 1.5], ['1 and 1/2', 1.5], ['1.5', 1.5], ['1,5', 1.5], ['.25', 0.25], ['1⁄4', 0.25],
		['1,000', 1000], ['two', 2], ['One', 1], ['one and a half', 1.5], ['one-half', 0.5], ['three quarters', 0.75], ['half', 0.5], ['a quarter', 0.25],
		// "1 1/2" that lost its space
		['11/2 cups', 1.5]
	] as const)
		assert.ok(Math.abs(read(text)! - value) < 1e-9, `${text} is ${value}, not ${read(text)}`);
	for (const text of ['80/20', '16/20', '1/2/2026', 'onion', 'tenth']) assert.equal(read(text), undefined, text);
	assert.deepEqual([0.125, 0.333, 1.5, 2.6667, 3, 0.2].map(fraction), ['⅛', '⅓', '1½', '2⅔', '3', '0.2']);
});

test('units by their many names, a tablespoon and a teaspoon told apart', () => {
	const names = { tbsp: 'tablespoons tbsp. Tbs T', tsp: 'teaspoon tsp t. tsps', cup: 'cups c. C', floz: 'fl oz,fl. oz.,fluid ounces', ml: 'ml mL milliliters millilitre', l: 'l L litres', g: 'g gr grams gramme', oz: 'oz. ounces', lb: 'lb lbs. pounds', stick: 'sticks' };
	for (const [unit, said] of Object.entries(names)) for (const name of said.split(said.includes(',') ? ',' : ' ')) assert.equal(unitAt(name, 0)?.unit, unit, name);
	for (const word of ['T-bone', 'cloves', 'large', 'can', 'garlic', 'c-shaped', 'grape']) assert.equal(unitAt(word, 0), null, word);
});

// What a said amount comes to again.
const TSP: Record<string, number> = { tsp: 1, tbsp: 3, cup: 48, cups: 48 };
const GRAMS: Record<string, number> = { g: 1, kg: 1000, oz: G.oz, lb: G.lb, stick: STICK_G, sticks: STICK_G, tbsp: STICK_G / 8, tsp: STICK_G / 24, ml: 1, L: 1000 };
const comesTo = (terms: Term[], sizes: Record<string, number>) => terms.reduce((sum, t) => sum + numberAt(t.n, 0)!.value * sizes[t.unit], 0);

/** Every amount from one spoon to a big pot, in steps of half a percent. */
function* amounts(from: number, to: number) {
	for (let n = from; n < to; n *= 1.005) yield n;
}

test('rounding costs at most what the top of units.ts says', () => {
	const check = (name: string, how: (n: number) => Term[], sizes: Record<string, number>, from: number, to: number, share: number, least: number | ((n: number) => number)) => {
		for (const n of amounts(from, to)) {
			const said = how(n);
			const off = Math.abs(comesTo(said, sizes) - n);
			const most = Math.max(share * n, typeof least === 'number' ? least : least(n));
			assert.ok(off <= most + 1e-6, `${n.toFixed(3)} of ${name} said as ${say(said)} is ${off.toFixed(3)} off, more than ${most.toFixed(3)}`);
		}
	};
	check('teaspoons', cupsAndSpoons, TSP, 1 / 16, 800, 0.06, (tsp) => (tsp < 3 ? 1 / 8 : 1 / 4));
	check('grams', grams, GRAMS, 0.5, 10000, 0.025, 0.5);
	check('milliliters', milliliters, GRAMS, 0.5, 10000, 0.025, 2.5);
	check('ounces', ounces, GRAMS, G.oz / 8, 10000, 0.035, G.oz / 8);
	check('butter', sticks, GRAMS, 5, 2000, 0.05, STICK_G / 16);
});

test('something to measure it with', () => {
	const tbsp = 3, cup = 48;
	for (const [tsp, said] of [
		[cup / 16, '1 tbsp'], [10, '3 tbsp + 1 tsp'], [cup / 8, '2 tbsp'], [cup / 6, '2 tbsp + 2 tsp'], [cup / 4, '¼ cup'], [cup * 0.375, '¼ cup + 2 tbsp'], [cup * 0.21, '3 tbsp + 1 tsp'],
		[cup / 3, '⅓ cup'], [cup * 2.25, '2¼ cups'], [1.5 * tbsp, '1½ tbsp'], [0.3, '¼ tsp'], [0.03, 'a pinch'], [1 / 8, '⅛ tsp']
	] as const)
		assert.equal(say(cupsAndSpoons(tsp)), said);
	assert.equal(say(grams(238.7)), '240 g');
	assert.equal(say(grams(1350)), '1.35 kg');
	assert.equal(say(milliliters(ML.cup)), '240 ml');
	assert.equal(say(milliliters(ML.quart)), '950 ml');
	assert.equal(say(ounces(1.5 * G.lb)), '1½ lb');
	assert.equal(say(ounces(18 * G.oz)), '1 lb 2 oz');
	assert.equal(say(sticks(170)), '1½ sticks');
	assert.equal(say(sticks(100)), '7 tbsp');
});
