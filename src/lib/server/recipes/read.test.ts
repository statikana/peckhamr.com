import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { News } from '../../recipes/reading.ts';
import type { Part } from '../../recipes/recipe.ts';
import { ModelAway } from '../platform/model.ts';
import { OutsideError } from '../platform/outside.ts';
import { byModel } from './fromText.ts';
import { read, type Ways } from './read.ts';

const DATA = `<script type="application/ld+json">${JSON.stringify({ '@type': 'Recipe', name: 'Leek soup', recipeIngredient: ['2 leeks'], recipeInstructions: ['Boil.'] })}</script>`;
const BLOG = `<title>Grey day soup | My blog</title><p>${'I like rain. '.repeat(100)}</p><p>You will want 3 leeks, 500 g potatoes, 1 onion, 30 g butter and 1 litre stock.</p><p>Chop it all.</p><p>Boil it.</p>`;
const last = async (asked: Parameters<typeof read>[0], ways: Ways) => {
	let news: News | undefined;
	for await (news of read(asked, ways));
	return news as { reading?: { by: string; copy?: string; recipe: { title: string; source: string; ingredients: Part[]; steps: Part[] } }; error?: string; paste?: boolean };
};
let n = 0;
const link = () => `https://www.example.com/soup/${++n}?utm_source=mail`;
const page = (text: string) => async (url: string) => ({ url, text });
const answers = (answer: object): typeof byModel => (lines, title) => byModel(lines, title, { fetcher: async () => Response.json({ message: { content: JSON.stringify(answer) } }) });
const never: typeof byModel = () => assert.fail('the model wasn’t needed');
const away: typeof byModel = () => Promise.reject(new ModelAway());

test('the data for search engines, once for everyone who asks', async () => {
	let fetched = 0;
	const from = link();
	const ways: Ways = { fetchPage: async (url) => (fetched++, { url, text: DATA }), model: never };
	const [a, b] = await Promise.all([last({ from }, ways), last({ from }, ways)]);
	assert.deepEqual([a.reading?.by, a.reading?.recipe.title, a.reading?.recipe.source], ['data', 'Leek soup', from.replace(/\?.*/, '')]);
	assert.deepEqual([b, fetched], [a, 1]);
	await last({ from, again: true }, ways);
	assert.equal(fetched, 2);
});

test('a site that turns the rig away: the archive’s copy', async () => {
	const asked: string[] = [];
	const fetchPage: Ways['fetchPage'] = async (url) => {
		asked.push(url);
		if (url.startsWith('https://archive.org/')) return { url, text: '{"archived_snapshots":{"closest":{"timestamp":"20250102030405"}}}' };
		if (url.startsWith('https://web.archive.org/')) return { url, text: DATA };
		throw new OutsideError('refused', 'The site turned the rig away (403).');
	};
	const got = await last({ from: 'https://example.com/a?b=1' }, { fetchPage, model: never });
	assert.deepEqual([got.reading?.copy, got.reading?.recipe.source], ['2025-01-02', 'https://example.com/a?b=1']);
	assert.deepEqual(asked.slice(1), ['https://archive.org/wayback/available?url=https%3A%2F%2Fexample.com%2Fa%3Fb%3D1', 'https://web.archive.org/web/20250102030405id_/https://example.com/a?b=1']);
	const none = await last({ from: link() }, { fetchPage: async (url) => (url.includes('archive.org') ? { url, text: '{}' } : fetchPage(url)), model: never });
	assert.deepEqual(none, { error: 'The site turned the rig away (403).', paste: true });
});

test('the model says where, the text says what', async () => {
	// Lines 1-100 are the rain. A line that isn't there, one twice, and a title it made up.
	const lines = Array.from({ length: 120 }, (_, i) => i + 1);
	const seen: string[] = [];
	const model: typeof byModel = (l, title) =>
		byModel(l, title, {
			fetcher: async (_, init) => {
				const text = JSON.parse(String(init?.body)).messages[0].content as string;
				seen.push(text);
				const at = (words: string) => lines.find((i) => text.includes(`\n${i}: ${words}`)) ?? 0;
				return Response.json({ message: { content: JSON.stringify({ is_recipe: true, title: 'Invented stew', servings: '400', ingredient_lines: [at('3 leeks'), at('500 g'), at('30 g'), at('1 litre'), 999, at('3 leeks')], step_lines: [at('Chop'), at('Boil')] }) } });
			}
		});
	const { reading } = await last({ from: link() }, { fetchPage: page(BLOG), model });
	assert.equal(reading?.by, 'model');
	assert.equal(reading?.recipe.title, 'Grey day soup');
	// The onion it forgot stands between the others.
	assert.deepEqual(reading?.recipe.ingredients, [{ title: '', lines: ['3 leeks', '500 g potatoes', '1 onion', '30 g butter and 1 litre stock.'] }].map((p) => ({ ...p, lines: p.lines })));
	assert.deepEqual(reading?.recipe.steps, [{ title: '', lines: ['Chop it all.', 'Boil it.'] }]);
	assert.equal(seen.length, 1);
});

test('no recipe there, or the model away', async () => {
	const no = answers({ is_recipe: false, title: '', servings: '', ingredient_lines: [], step_lines: [] });
	assert.deepEqual(await last({ from: link() }, { fetchPage: page(BLOG), model: no }), { error: 'There’s no recipe on that page.', paste: true });
	assert.match((await last({ from: link() }, { fetchPage: page(BLOG), model: away })).error!, /no recipe data.*isn’t answering/);
	const half = `<script type="application/ld+json">{"@type":"Recipe","name":"Leek soup","recipeIngredient":["2 leeks"]}</script>${BLOG}`;
	assert.deepEqual((await last({ from: link() }, { fetchPage: page(half), model: away })).reading?.recipe.ingredients, [{ title: '', lines: ['2 leeks'] }]);
	assert.equal((await last({ from: 'my soup' }, {})).error, 'That isn’t a link. Paste the address of a page, or a recipe’s text.');
	assert.equal((await last({ text: `A walk in the park. ${'It rained. '.repeat(20)}` }, { model: no })).error, 'There’s no recipe in that text.');
});

test('pasted text with its headings needs no model', async () => {
	const text = 'Leek soup\nServes 4\nTotal time: 40 min\n\nIngredients\n- 3 leeks\n- 500 g potatoes\n- 1 l stock\nTo finish:\n- 2 tbsp cream\n- Salt\n\nDirections\n1. Chop the leeks and the potatoes.\n2. Boil them in the stock until soft.\n\nNotes\nFreezes well.';
	const { reading } = await last({ text }, { model: never });
	assert.equal(reading?.by, 'text');
	assert.deepEqual(reading?.recipe, {
		title: 'Leek soup', source: '', servings: '4', prep: '', cook: '', total: '40 min', kept: '', about: '', notes: '',
		ingredients: [{ title: '', lines: ['3 leeks', '500 g potatoes', '1 l stock'] }, { title: 'To finish', lines: ['2 tbsp cream', 'Salt'] }],
		steps: [{ title: '', lines: ['Chop the leeks and the potatoes.', 'Boil them in the stock until soft.'] }]
	});
	// Not quite sure, but better than nothing while the model's away.
	assert.equal((await last({ text: `${text.replace('- Salt', '- Something odd')}` }, { model: away })).reading?.by, 'text');
});
