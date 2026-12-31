import assert from 'node:assert/strict';
import { test } from 'node:test';
import { heatIn, lengthsIn } from './heat.ts';

test('oven temperatures as ovens have them, with the author’s behind them', () => {
	for (const [text, celsius] of [
		['Preheat the oven to 350°F.', 'Preheat the oven to 175°C (350°F).'],
		['Preheat oven to 425 degrees F', 'Preheat oven to 220°C (425 degrees F)'],
		['Preheat oven to 400 degrees.', 'Preheat oven to 200°C (400 degrees).'],
		['Heat to 425-450°F.', 'Heat to 220–230°C (425-450°F).'],
		['until it reads 165°F', 'until it reads 74°C (165°F)'],
		['warm water (110°F)', 'warm water (43°C / 110°F)']
	])
		assert.equal(heatIn(text, 'C'), celsius);
	for (const [text, fahrenheit] of [
		['Heat oven to 180C/160C fan/gas 4.', 'Heat oven to 350°F (180C/160C fan/gas 4).'],
		['oven to 200°C (fan 180°C)', 'oven to 400°F (200°C, fan 180°C)'],
		['Set the oven to 220 °C', 'Set the oven to 425°F (220 °C)'],
		['at least 74°C', 'at least 165°F (74°C)']
	])
		assert.equal(heatIn(text, 'F'), fahrenheit);
});

test('what gives both stays as it is, and what isn’t heat too', () => {
	for (const text of ['Preheat oven to 350 degrees F (175 degrees C).', '200°C/400°F/gas mark 6', 'warm water (between 100-110°F, 38-43°C)', 'Turn the pan 180 degrees', 'Bake 350 cookies', 'Step 2: add 100 g'])
		for (const to of ['C', 'F'] as const) assert.equal(heatIn(text, to), text);
});

test('pans keep their own size next to the other, pieces just change', () => {
	for (const [text, metric] of [
		['a 9x13-inch baking dish', 'a 23 × 33 cm (9x13-inch) baking dish'],
		['an 8-inch square pan', 'a 20 cm (8-inch) square pan'],
		['a 10-by-15-inch rimmed baking sheet', 'a 25 × 38 cm (10-by-15-inch) rimmed baking sheet'],
		['a 9 x 13 pan', 'a 23 × 33 cm (9 x 13) pan'],
		['a 12" skillet', 'a 30 cm (12") skillet'],
		['cut into 1-inch pieces', 'cut into 2.5 cm pieces'],
		['cut into 1/4-inch-thick slices', 'cut into 6 mm-thick slices'],
		['1- to 2-inch pieces', '2.5–5 cm pieces'],
		['2 inches apart', '5 cm apart']
	])
		assert.equal(lengthsIn(text, 'cm'), metric);
	for (const [text, inches] of [
		['a 23 cm springform tin', 'a 9-inch (23 cm) springform tin'],
		['a 30 x 20 cm tin', 'a 12 × 8-inch (30 x 20 cm) tin'],
		['2cm cubes', '¾-inch cubes'],
		['roll out to 5mm thick', 'roll out to ¼ inch thick']
	])
		assert.equal(lengthsIn(text, 'inch'), inches);
	for (const text of ['a 20cm/8in tin', 'a 9-inch (23cm) pan', 'in 2 batches', 'serves 4 to 6', '3 in the morning']) for (const to of ['cm', 'inch'] as const) assert.equal(lengthsIn(text, to), text);
});
