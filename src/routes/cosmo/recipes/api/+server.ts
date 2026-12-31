/** Gets a recipe ({action: 'read'}: a line of JSON for each piece of news) and keeps one ({action: 'keep'}). */
import { error, json, type RequestHandler } from '@sveltejs/kit';
import { dayOf } from '../../../../lib/blog/post.ts';
import { emptyRecipe, plainAddress, type KeptRecipe, type Part } from '../../../../lib/recipes/recipe.ts';
import { ownerOnly } from '../../../../lib/server/auth/ownerPage.ts';
import { keep } from '../../../../lib/server/recipes/kept.ts';
import { read } from '../../../../lib/server/recipes/read.ts';

export const trailingSlash = 'ignore';

const line = (x: unknown, most = 2000) => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim().slice(0, most) : '');

/** Only what a recipe has, whatever was sent. */
function recipeIn(x: unknown): KeptRecipe | null {
	const sent = (x ?? {}) as Record<string, unknown>;
	const parts = (all: unknown): Part[] =>
		(Array.isArray(all) ? all.slice(0, 50) : [])
			.map((p) => ({ title: line(p?.title, 200), lines: (Array.isArray(p?.lines) ? p.lines.slice(0, 300) : []).map((l: unknown) => line(l)).filter(Boolean) }))
			.filter((p) => p.lines.length);
	const recipe = { ...emptyRecipe(), title: line(sent.title, 200), source: plainAddress(line(sent.source)) ?? '', servings: line(sent.servings, 100), prep: line(sent.prep, 40), cook: line(sent.cook, 40), total: line(sent.total, 40), ingredients: parts(sent.ingredients), steps: parts(sent.steps), kept: dayOf() };
	return recipe.title && (recipe.ingredients.length || recipe.steps.length) ? recipe : null;
}

export const POST: RequestHandler = async ({ request }) => {
	await ownerOnly(request);
	const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
	if (body?.action === 'keep') {
		const recipe = recipeIn(body.recipe);
		return recipe ? json(await keep(recipe)) : error(400, 'That isn’t a recipe');
	}
	if (body?.action !== 'read') error(400, 'Unknown action');

	const news = read({ from: typeof body.from === 'string' ? body.from : '', text: typeof body.text === 'string' ? body.text : '', again: body.again === true });
	const encoder = new TextEncoder();
	return new Response(
		new ReadableStream({
			async pull(out) {
				const { value, done } = await news.next();
				if (done) out.close();
				else out.enqueue(encoder.encode(`${JSON.stringify(value)}\n`));
			},
			// Whoever asked is gone. The reading goes on.
			cancel: () => void news.return(undefined)
		}),
		{ headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'private, no-store', 'X-Accel-Buffering': 'no' } }
	);
};
