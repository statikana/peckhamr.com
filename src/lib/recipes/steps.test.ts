import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readIngredient } from './ingredient.ts';
import { brief, showIngredient, type View } from './measure.ts';
import { readSteps, showStep } from './steps.ts';

const VIEW: View = { units: 'written', times: 1 };

/** Each step as shown, with what stands under it. */
function shown(ingredients: string[], steps: string[], view = VIEW) {
	const lines = ingredients.map((l) => readIngredient(l));
	return readSteps(steps.map((text) => ({ title: '', text })), lines).map((s) => ({
		text: showStep(s, view).map((p) => p.text).join(''),
		uses: s.uses.map((i) => brief(lines[i], showIngredient(lines[i], view)))
	}));
}
const uses = (ingredients: string[], ...steps: string[]) => shown(ingredients, steps).map((s) => s.uses);

test('under a step: what it names, by the short name too', () => {
	assert.deepEqual(
		uses(
			['2 1/4 cups all-purpose flour', '1 teaspoon salt', '1 cup (2 sticks) unsalted butter, softened', '3/4 cup packed brown sugar', '2 large eggs', '1 1/2 pounds boneless, skinless chicken thighs', '1 (14.5 oz) can diced tomatoes, drained', '1/2 cup grated Parmesan cheese'],
			'Whisk the flour and salt.',
			'Beat butter and brown sugar, then add the eggs one at a time. Add flour mixture.',
			'Brown the chicken, then add tomatoes and Parmesan.'
		),
		[
			['2¼ cups all-purpose flour', '1 teaspoon salt'],
			['1 cup (2 sticks) unsalted butter', '¾ cup packed brown sugar', '2 large eggs'],
			['1½ pounds boneless, skinless chicken thighs', '1 (14.5 oz) can diced tomatoes', '½ cup grated Parmesan cheese']
		]
	);
});

test('nothing where it isn’t certain', () => {
	// Two of them, or split up, or something else that's called alike, or something you do.
	assert.deepEqual(uses(['1 tbsp olive oil', '2 tbsp vegetable oil'], 'Heat the oil.'), [[]]);
	assert.deepEqual(uses(['3 tbsp butter, divided'], 'Melt the butter.'), [[]]);
	assert.deepEqual(uses(['1 cup sugar'], 'Add half of the sugar.', 'Add the sugar.'), [[], []]);
	assert.deepEqual(uses(['1 cup milk'], 'Add the milk.', 'Add the remaining milk.'), [[], []]);
	assert.deepEqual(uses(['3 eggs', '1 lemon', '1 cup flour', '1 stick butter'], 'Whip the egg whites with lemon juice.', 'Fold in the flour mixture.', 'Butter and flour a 9-inch pan.'), [[], [], []]);
	assert.deepEqual(uses(['1 cup sugar', '1 cup brown sugar'], 'Beat the sugars.'), [[]]);
	assert.deepEqual(uses(['1 cup sugar', '1 cup brown sugar'], 'Beat the sugar.'), [['1 cup sugar']]);
	assert.deepEqual(uses(['1 tsp salt', 'Pepper to taste'], 'Season with salt and pepper.', 'Add salt.'), [[], []]);
	assert.deepEqual(uses(['1 cup broth'], 'Add ½ cup of the broth.', 'Add the broth.'), [[], []]);
});

test('butter in the crust and butter in the filling', () => {
	const lines = ['1 stick butter', '2 tbsp butter'].map((l) => readIngredient(l));
	const steps = readSteps([{ title: 'Make the filling', text: 'Melt the butter.' }, { title: 'Make the crust', text: 'Cut in the butter.' }, { title: '', text: 'Use the butter.' }], lines, (i) => ['For the crust', 'Filling'][i]);
	assert.deepEqual(steps.map((s) => s.uses), [[1], [0], []]);
});

test('amounts of an ingredient change in the steps, and nothing else does', () => {
	const ingredients = ['4 cups water', '2 cups milk', '2 tbsp olive oil', '1 cup butter, divided', '1 lb pasta'];
	const twice = (step: string) => shown(ingredients, [step], { units: 'written', times: 2 })[0].text;
	for (const [step, doubled] of [
		['Add 1 cup of the milk.', 'Add 2 cups of the milk.'],
		['Heat 1 tablespoon olive oil in a 12-inch pan for 5 minutes at 350°F.', 'Heat 2 tbsp olive oil in a 12-inch pan for 5 minutes at 350°F.'],
		['Bring 3 quarts salted water to a boil.', 'Bring 3 quarts salted water to a boil.'],
		['Boil 2 cups water.', 'Boil 4 cups water.'],
		['Melt the butter (½ cup).', 'Melt the butter (1 cup).'],
		['Add the milk, ½ cup at a time.', 'Add the milk, ½ cup at a time.'],
		['Reserve 1 cup of the pasta water.', 'Reserve 1 cup of the pasta water.'],
		['Divide into 8 pieces of 2 ounces each.', 'Divide into 8 pieces of 2 ounces each.'],
		['Scoop ¼ cup batter per pancake into the oil.', 'Scoop ¼ cup batter per pancake into the oil.']
	])
		assert.equal(twice(step), doubled);
	assert.equal(shown(ingredients, ['Add 1 cup of the milk and bake in a 9-inch pan at 350°F.'], { units: 'grams', times: 1 })[0].text, 'Add 240 ml of the milk and bake in a 23 cm (9-inch) pan at 175°C (350°F).');
});
