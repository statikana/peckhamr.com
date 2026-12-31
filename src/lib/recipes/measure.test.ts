import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readIngredient } from './ingredient.ts';
import { choicesFor, showIngredient, textOf, type Choice, type Units } from './measure.ts';

const show = (line: string, units: Units, times = 1, choice?: Choice) => textOf(showIngredient(readIngredient(line), { units, times }, choice));

test('in grams and milliliters', () => {
	for (const [line, shown] of [
		// What the author gives wins over the table, which has 180 g for this.
		['1 1/2 cups (190g) all-purpose flour, sifted', '190 g all-purpose flour, sifted'],
		['1 1/2 cups all-purpose flour', '180 g all-purpose flour'],
		['1/2 cup grated Parmesan (about 2 ounces)', '57 g grated Parmesan'],
		['1 stick butter', '115 g butter'],
		['1 cup milk', '240 ml milk'],
		['3 Tablespoons (45ml) milk', '45 ml milk'],
		['1 pound ground beef', '450 g ground beef'],
		// Nobody knows what it weighs, so no grams.
		['1 cup sprinkles', '240 ml sprinkles'],
		// Too little for a scale or a jug.
		['1/2 teaspoon salt', '½ teaspoon salt'],
		['2 1/4 teaspoons yeast', '2¼ teaspoons yeast'],
		['1 tablespoon baking powder', '1 tablespoon baking powder'],
		['2 tablespoons olive oil', '2 tablespoons olive oil'],
		['1 heaping cup spinach', '1 heaping cup spinach'],
		['2 (14.5 oz) cans diced tomatoes', '2 (410 g) cans diced tomatoes'],
		['1 28-oz. can tomatoes', '1 × 800 g can tomatoes'],
		['1-inch piece of ginger', '2.5 cm piece of ginger'],
		['1 (9-inch) pie crust', '1 (23 cm) pie crust'],
		['1 1/2 to 2 cups water', '350–475 ml water'],
		['1 litre / 1¾ pints water', '1 litre water'],
		['6 oz cream cheese (3/4 of an 8 oz package)', '170 g cream cheese (¾ of a 225 g package)'],
		['5-6 medium potatoes (about 2 lb / 900 g)', '5–6 medium potatoes (about 900 g)']
	])
		assert.equal(show(line, 'grams'), shown);
});

test('in cups and spoons', () => {
	for (const [line, shown] of [
		['200g caster sugar', '1 cup caster sugar'],
		['250 ml milk', '1 cup milk'],
		['100g butter', '7 tbsp butter'],
		['1/2 cup butter', '1 stick butter'],
		['500g strong white flour', '4¼ cups strong white flour'],
		['5g salt', '¾ tsp salt'],
		// By the pound, unless it's cut up already.
		['450g potatoes', '1 lb potatoes'],
		['200g grated cheddar', '1¾ cups grated cheddar'],
		['400g mystery meat', '14 oz mystery meat'],
		['1 x 400g tin tomatoes', '1 x 14 oz tin tomatoes'],
		['2 large eggs (100 g)', '2 large eggs (3½ oz)'],
		['1.5 litres/2½ pints water', '6⅓ cups water'],
		['1 cup plus 2 tablespoons (270 g) sugar', '1 cup plus 2 tablespoons sugar']
	])
		assert.equal(show(line, 'cups'), shown);
});

test('for more or fewer people, in something there’s a spoon for', () => {
	for (const [line, times, shown] of [
		['1/4 cup sugar', 1 / 4, '1 tbsp sugar'],
		['1 cup sugar', 1 / 3, '⅓ cup sugar'],
		['1 1/2 cups (190g) flour', 2, '3 cups (380 g) flour'],
		['1 tablespoon oil', 4, '¼ cup oil'],
		['2-3 cloves garlic', 2, '4–6 cloves garlic'],
		['1 onion, 2 carrots and 1 celery stalk', 2, '2 onions, 4 carrots and 2 celery stalks'],
		['1 (14.5 oz) can tomatoes', 2, '2 (14.5 oz) cans tomatoes'],
		['1 28-oz. can tomatoes', 2, '2 × 28-oz. cans tomatoes'],
		['1 whole chicken (3 to 4 pounds)', 2, '2 whole chickens (3 to 4 pounds each)'],
		['4 chicken breasts (about 1 1/2 pounds)', 2, '8 chicken breasts (about 3 lb)'],
		['4 chicken breasts (6 oz each)', 2, '8 chicken breasts (6 oz each)'],
		['1-inch piece of ginger', 2, '2 × 1-inch pieces of ginger'],
		['Juice of 1 lemon', 3, 'Juice of 3 lemons'],
		['a pinch of salt', 1 / 2, '1 pinch of salt'],
		['2 to 3 tablespoons olive oil', 2, '4–6 tbsp olive oil'],
		['1 heaping cup spinach', 2, '2 heaping cups spinach'],
		['Salt to taste', 3, 'Salt to taste'],
		['1/2 cup (120ml) warm water (between 100-110°F)', 2, '1 cup (240 ml) warm water (between 100–110°F)']
	] as const)
		assert.equal(show(line, 'written', times), shown);
});

test('whole eggs, with a remark', () => {
	const eggs = (line: string, times: number) => {
		const shown = showIngredient(readIngredient(line), { units: 'written', times });
		return [textOf(shown), shown.note];
	};
	assert.deepEqual(eggs('3 eggs', 1 / 2), ['2 eggs', 'exactly 1½: beat the last one and use half of it']);
	assert.deepEqual(eggs('1 large egg', 1 / 2), ['1 large egg', 'exactly ½: beat it and use half']);
	assert.deepEqual(eggs('3 egg yolks', 3 / 4), ['2 egg yolks', 'exactly 2¼']);
	assert.deepEqual(eggs('2 eggs', 1 / 2), ['1 egg', undefined]);
	assert.deepEqual(eggs('3 onions', 1 / 2), ['1½ onions', undefined]);
});

test('as written is what the author wrote, with a mark where a number couldn’t be read', () => {
	assert.equal(show('1 1/2 cups (190g) all-purpose flour', 'written'), '1½ cups (190 g) all-purpose flour');
	assert.equal(show('0.5 teaspoon salt', 'written'), '½ teaspoon salt');
	assert.equal(show('.25 ounce yeast', 'written'), '¼ ounce yeast');
	assert.equal(show('1.5 kg flour', 'written'), '1.5 kg flour');
	assert.equal(show('2 cups minus 2 tablespoons cake flour', 'grams', 2), '450 g cake flour');
	for (const [line, times, unread] of [['a few sprigs of thyme', 2, true], ['Onion 1, chopped', 2, true], ['Onion 1, chopped', 1, undefined], ['Salt', 2, undefined]] as const)
		assert.equal(showIngredient(readIngredient(line), { units: 'written', times }).unread, unread, line);
});

test('one amount in every unit it makes sense in', () => {
	const choices = (line: string) => choicesFor(readIngredient(line), 1).map((c) => `${c.choice} ${c.text}`);
	assert.deepEqual(choices('1 cup sugar'), ['written 1 cup', 'g 200 g', 'oz 7 oz', 'ml 240 ml']);
	assert.deepEqual(choices('100g butter'), ['written 100 g', 'sticks 7 tbsp', 'cups ¼ cup + 3 tbsp', 'oz 3½ oz']);
	assert.deepEqual(choices('1 cup sprinkles'), ['written 1 cup', 'ml 240 ml']);
	assert.deepEqual(choices('3 onions'), []);
	assert.equal(show('1 cup sugar', 'written', 2, 'g'), '395 g sugar');
	// A choice that can't be kept to is left for what the page is set to.
	assert.equal(show('1 cup sprinkles', 'grams', 1, 'g'), '240 ml sprinkles');
});
