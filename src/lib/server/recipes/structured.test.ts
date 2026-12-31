import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Part } from '../../recipes/recipe.ts';
import { decodeEntities, pageLines, plainText, tokens } from './html.ts';
import { cleanLine, looseJson, minutesOf, stepsIn, structured } from './structured.ts';

const page = (json: string, body = '') => `<!doctype html><html><head><title>x</title><script type="application/ld+json">${json}</script></head><body>${body}</body></html>`;
const read = (html: string) => structured([...tokens(html)]);
const flat = (parts: Part[]) => parts.map((p) => [p.title, ...p.lines]);
const SOUP = { '@type': 'Recipe', name: 'Leek soup', recipeIngredient: ['2 leeks', '1 l stock'], recipeInstructions: 'Boil.' };

test('wherever the recipe is in the data', () => {
	for (const data of [SOUP, [SOUP], { '@graph': [{ '@type': 'WebPage' }, SOUP] }, { '@type': 'WebPage', mainEntity: SOUP }, { ...SOUP, '@type': ['Recipe', 'NewsArticle'] }, { ...SOUP, '@type': 'http://schema.org/Recipe' }]) {
		const r = read(page(JSON.stringify(data)));
		assert.deepEqual([r?.title, flat(r!.ingredients), flat(r!.steps)], ['Leek soup', [['', '2 leeks', '1 l stock']], [['', 'Boil.']]]);
	}
	const two = `${JSON.stringify({ '@type': 'Organization' })}</script><script type='application/ld+json'>${JSON.stringify([{ '@type': 'Recipe', name: 'Another', recipeIngredient: ['1 egg'] }, SOUP])}`;
	assert.equal(read(page(two))?.title, 'Leek soup');
	assert.equal(read(page('{"@type":"Article","name":"Leeks"}')), null);
	assert.equal(read('<p>No data'), null);
});

test('JSON with the usual mistakes', () => {
	const good = { name: 'A "good" soup', list: ['a', 'b'] };
	for (const text of [
		'{"name":"A \\"good\\" soup","list":["a","b",],}',
		'{"name":"A "good" soup","list":["a","b"]}',
		'<!-- {"name":"A \\"good\\" soup","list":["a","b"]} -->',
		'/*<![CDATA[*/{"name":"A \\"good\\" soup","list":["a","b"]}/*]]>*/;'
	])
		assert.deepEqual(looseJson(text), good, text);
	assert.deepEqual(looseJson('{"text":"one\ntwo\tthree"}'), { text: 'one\ntwo three' });
	assert.deepEqual(looseJson('{&quot;a&quot;:&quot;b&quot;}'), { a: 'b' });
	assert.equal(looseJson('not json'), undefined);
});

test('texts with tags, entities and leftovers', () => {
	assert.equal(plainText('&lt;p&gt;Bake at 350&amp;deg;F&lt;/p&gt;&lt;p&gt;for &amp;frac12; hour&lt;/p&gt;'), 'Bake at 350°F\nfor ½ hour');
	assert.equal(decodeEntities('&#8217;&#146;&#xBD;&eacute;&Eacute;&unknown; &amp;'), '’’½éÉ&unknown; &');
	assert.equal(plainText('Keep it < 40 and > 3<script>alert(1)</script>'), 'Keep it < 40 and > 3');
	for (const [line, clean] of [['4 cloves garlic ((minced))', '4 cloves garlic (minced)'], ['1/2 cup yogurt (, full fat)', '1/2 cup yogurt, full fat'], ['2 Tbsp butter ($0.20)', '2 Tbsp butter'], ['1 handful cilantro (optional, $0.10)', '1 handful cilantro (optional)'], ['🧈 1 stick butter', '1 stick butter']]) assert.equal(cleanLine(line), clean);
});

test('steps and sections in every form', () => {
	const steps = (recipeInstructions: unknown) => flat(read(page(JSON.stringify({ ...SOUP, recipeInstructions })))!.steps);
	const step = (text: string, name?: string) => ({ '@type': 'HowToStep', text, name });
	assert.deepEqual(steps(['Mix.', '2. Bake.']), [['', 'Mix.', 'Bake.']]);
	assert.deepEqual(steps('<ol><li>Mix.</li><li>Bake.</li></ol>'), [['', 'Mix.', 'Bake.']]);
	assert.deepEqual(steps('1. Mix. 2. Bake at 350.'), [['', 'Mix.', 'Bake at 350.']]);
	assert.deepEqual(steps([step('Mix it all.', 'Mix it…'), step('Bake it.', 'The oven'), step('Eat.', 'Step 3')]), [['', 'Mix it all.', 'The oven: Bake it.', 'Eat.']]);
	assert.deepEqual(steps([{ '@type': 'HowToSection', name: 'Dough:', itemListElement: [step('Mix.')] }, { '@type': 'HowToSection', name: 'Sauce', itemListElement: step('Boil.') }]), [['Dough', 'Mix.'], ['Sauce', 'Boil.']]);
	assert.deepEqual(steps({ '@type': 'ItemList', itemListElement: [{ '@type': 'ListItem', item: step('Mix.') }, { '@type': 'HowToTip', text: 'Use cold butter.' }] }), [['', 'Mix.'], ['Tips', 'Use cold butter.']]);
	assert.deepEqual(steps([step('Mix.'), step('PRINT THIS RECIPE'), step('Eat. See 31 more soups →')]), [['', 'Mix.', 'Eat.']]);
	const long = stepsIn('Chop the leeks into thin rings and wash them well. Melt the butter in a big pan over low heat. '.repeat(5).trim());
	assert.ok(long.length >= 5 && long.every((s) => s.length < 200));
});

test('how many and how long', () => {
	const servings = (recipeYield: unknown) => read(page(JSON.stringify({ ...SOUP, recipeYield })))!.servings;
	assert.deepEqual([4, '4 servings', ['6', '6 servings'], ['48', '4 dozen cookies'], ['3', '3 - 4'], '12 serving(s)', { '@type': 'QuantitativeValue', value: 8, unitText: 'slices' }, ['12 per loaf', '3 loaves'], ''].map(servings), ['4', '4', '6', '48 (4 dozen cookies)', '3 - 4', '12', '8 slices', '3 loaves', '']);
	assert.deepEqual(['PT1H30M', 'PT295M', 'P0Y0M0DT0H20M0.000S', 'P1DT2H', '1 hour 5 mins', '20 minutes', 'PT0S', 'overnight'].map(minutesOf), [90, 295, 20, 1560, 65, 20, 0, null]);
	const r = read(page(JSON.stringify({ ...SOUP, prepTime: 'PT10M', cookTime: 'PT0S', totalTime: 'PT26H5M' })))!;
	assert.deepEqual([r.prep, r.cook, r.total], ['10 min', '', '1 day 2 h 5 min']);
});

test('microdata on the tags, with an author inside who has a name too', () => {
	const r = read(`<div itemscope itemtype="https://schema.org/Recipe"><h1 itemprop="name">Leek soup</h1><span itemprop="author" itemscope itemtype="https://schema.org/Person"><b itemprop="name">Ann</b></span>
		<meta itemprop="recipeYield" content="4"><time itemprop="totalTime" datetime="PT40M">40 minutes</time>
		<ul><li itemprop="recipeIngredient">2 <b>leeks</b><li itemprop="recipeIngredient">1 l stock</ul><div itemprop="recipeInstructions"><p>Chop.</p><p>Boil.</p></div></div>`)!;
	assert.deepEqual([r.title, r.servings, r.total, flat(r.ingredients), flat(r.steps)], ['Leek soup', '4', '40 min', [['', '2 leeks', '1 l stock']], [['', 'Chop.', 'Boil.']]]);
});

test('headings between the ingredients come from the page', () => {
	const recipeIngredient = ['1 cup flour', '1 stick butter', '3 eggs', '2 tbsp butter'];
	const list = '<h3>Ingredients</h3><h4>For the crust</h4><ul><li>1 cup flour</li><li>1 stick butter, cold</li></ul><p><strong>Filling:</strong></p><ul><li>3 eggs</li><li>2 tbsp butter</li></ul>';
	assert.deepEqual(flat(read(page(JSON.stringify({ ...SOUP, recipeIngredient }), list))!.ingredients), [['For the crust', '1 cup flour', '1 stick butter'], ['Filling', '3 eggs', '2 tbsp butter']]);
	assert.deepEqual(flat(read(page(JSON.stringify({ ...SOUP, recipeIngredient }), '<li>1 cup flour<h2>News</h2>'))!.ingredients), [['', ...recipeIngredient]]);
});

test('a page made to hurt is still read at once', () => {
	const from = performance.now();
	for (const bad of ['<a "', '<', '<!--', '<a b=\'', '<svg>', '<b>x', '<li itemprop=name>']) pageLines(tokens(bad.repeat(1_000_000 / bad.length)));
	read(page(`{"@type":"Recipe","a":${'['.repeat(50_000)}`));
	assert.ok(performance.now() - from < 20_000);
});
